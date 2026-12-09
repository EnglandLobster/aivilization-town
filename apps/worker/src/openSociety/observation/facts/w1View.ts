/**
 * Fold the W1 facts into the viewer's `society-observation-v1.w1` section.
 *
 * This is the same arithmetic the vitality analysis already does for `localProduction`, exposed as
 * a presentation value: flows, enterprise cards, standing orders, import share windows and transfer
 * postings. It never re-derives a domain statement: an enterprise's PnL is the report the caller
 * supplied (or absent), never a locally computed ledger. Quantities and amounts are the recorded
 * numbers; a share is the only derived value and its two inputs ride beside it.
 *
 * A historical town with no W1 fact produces `undefined`, so the viewer has nothing to render and
 * hides the W1 panels instead of drawing zeroes for data that was never recorded.
 */
import {
  OBSERVATION_FACT_KINDS_V2,
  type EnterprisePnlView,
  type ObservationFactV2,
  type SocietyW1Chain,
  type SocietyW1Enterprise,
  type SocietyW1Flow,
  type SocietyW1ImportShare,
  type SocietyW1Layer,
  type SocietyW1StandingOrder,
} from '@aivilization/observability';

/** What the projection holds about one enterprise, handed in by the live document builder. */
export type W1EnterpriseSnapshot = {
  readonly enterpriseId: string;
  readonly displayName?: string;
  readonly status: SocietyW1Enterprise['status'];
  readonly cash?: number;
  readonly inventory?: Readonly<Record<string, number>>;
  readonly employees?: readonly string[];
  readonly memberIds?: readonly string[];
};

export type BuildW1LayerInput = {
  readonly facts: readonly ObservationFactV2[];
  readonly window: { readonly from: number; readonly to: number };
  readonly enterprises?: readonly W1EnterpriseSnapshot[];
  readonly pnlByEnterprise?: Readonly<Record<string, EnterprisePnlView>>;
  readonly chains?: readonly SocietyW1Chain[];
};

type W1Kind = (typeof OBSERVATION_FACT_KINDS_V2)[number];
const W1_KINDS = new Set<string>(OBSERVATION_FACT_KINDS_V2);
const isW1Kind = (kind: string): kind is W1Kind => W1_KINDS.has(kind);

function inventoryLines(
  inventory: Readonly<Record<string, number>> | undefined,
): { commodity: string; quantity: number }[] {
  if (inventory === undefined) return [];
  return Object.entries(inventory)
    .filter(([, quantity]) => Number.isFinite(quantity) && quantity !== 0)
    .map(([commodity, quantity]) => ({ commodity, quantity }))
    .sort((a, b) => a.commodity.localeCompare(b.commodity));
}

function flowsOf(facts: readonly ObservationFactV2[]): SocietyW1Flow[] {
  const flows: SocietyW1Flow[] = [];
  for (const fact of facts) {
    if (fact.kind !== 'trade' || fact.quantity <= 0) continue;
    if (fact.seller.sector === 'outside') {
      flows.push({
        from: 'outside',
        to: fact.buyer.id ?? fact.buyer.sector,
        commodity: fact.commodity,
        quantity: fact.quantity,
        direction: 'import',
      });
    } else if (fact.buyer.sector === 'outside') {
      flows.push({
        from: fact.seller.id ?? fact.seller.sector,
        to: 'outside',
        commodity: fact.commodity,
        quantity: fact.quantity,
        direction: 'export',
      });
    } else {
      flows.push({
        from: fact.seller.id ?? fact.seller.sector,
        to: fact.buyer.id ?? fact.buyer.sector,
        commodity: fact.commodity,
        quantity: fact.quantity,
        direction: 'local',
      });
    }
  }
  return flows.sort(
    (a, b) =>
      a.direction.localeCompare(b.direction) ||
      a.commodity.localeCompare(b.commodity) ||
      a.from.localeCompare(b.from) ||
      a.to.localeCompare(b.to),
  );
}

function localProductionOf(
  facts: readonly ObservationFactV2[],
): { commodity: string; quantity: number }[] | undefined {
  const totals = new Map<string, number>();
  let seen = false;
  for (const fact of facts) {
    if (fact.kind !== 'process-output') continue;
    seen = true;
    for (const [commodity, quantity] of Object.entries(fact.outputs))
      totals.set(commodity, (totals.get(commodity) ?? 0) + quantity);
  }
  if (!seen) return undefined;
  return [...totals.entries()]
    .map(([commodity, quantity]) => ({ commodity, quantity }))
    .sort((a, b) => a.commodity.localeCompare(b.commodity));
}

function productionInRange(
  facts: readonly ObservationFactV2[],
  from: number,
  to: number,
): Map<string, number> {
  const totals = new Map<string, number>();
  for (const fact of facts) {
    if (fact.kind !== 'process-output') continue;
    if (fact.simulationTime < from || fact.simulationTime > to) continue;
    for (const [commodity, quantity] of Object.entries(fact.outputs))
      totals.set(commodity, (totals.get(commodity) ?? 0) + quantity);
  }
  return totals;
}

function importSubstitutionOf(
  facts: readonly ObservationFactV2[],
  window: { readonly from: number; readonly to: number },
): SocietyW1ImportShare[] {
  const periods = facts
    .filter(
      (fact): fact is Extract<ObservationFactV2, { kind: 'report-period' }> =>
        fact.kind === 'report-period',
    )
    .map((fact) => ({ period: fact.period, from: fact.from, to: fact.to }));
  const windows =
    periods.length > 0 ? periods : [{ period: 'window', from: window.from, to: window.to }];
  const commodities = new Set<string>();
  const imports = new Map<string, Map<string, number>>();
  const domestic = new Map<string, Map<string, number>>();
  for (const [index, period] of windows.entries()) {
    const key = `${index}:${period.period}`;
    const imported = new Map<string, number>();
    for (const fact of facts) {
      if (fact.kind !== 'port-trade-v3' || fact.direction !== 'import') continue;
      if (fact.simulationTime < period.from || fact.simulationTime > period.to) continue;
      imported.set(fact.commodity, (imported.get(fact.commodity) ?? 0) + fact.quantity);
      commodities.add(fact.commodity);
    }
    imports.set(key, imported);
    const produced = productionInRange(facts, period.from, period.to);
    domestic.set(key, produced);
    for (const commodity of produced.keys()) commodities.add(commodity);
  }
  return [...commodities]
    .sort((a, b) => a.localeCompare(b))
    .map((commodity) => ({
      commodity,
      windows: windows.map((period, index) => {
        const key = `${index}:${period.period}`;
        const imported = imports.get(key)?.get(commodity) ?? 0;
        const produced = domestic.get(key)?.get(commodity) ?? 0;
        const total = imported + produced;
        return {
          period: period.period,
          imported,
          domestic: produced,
          importShare: total > 0 ? imported / total : 0,
        };
      }),
    }));
}

function standingOrdersOf(facts: readonly ObservationFactV2[]): SocietyW1StandingOrder[] {
  const latest = new Map<string, SocietyW1StandingOrder>();
  for (const fact of facts) {
    if (fact.kind !== 'standing-order') continue;
    const against = fact.quantity !== undefined || fact.unitPrice !== undefined;
    latest.set(fact.orderId, {
      orderId: fact.orderId,
      buyerId: fact.buyerId,
      sellerId: fact.sellerId,
      ...(fact.commodity === undefined ? {} : { commodity: fact.commodity }),
      status: fact.change,
      ...(fact.reason === undefined ? {} : { stopReason: fact.reason }),
      ...(fact.change === 'executed' && against
        ? {
            lastExecution: {
              quantity: fact.quantity ?? 0,
              unitPrice: fact.unitPrice ?? 0,
              total: fact.total ?? 0,
            },
          }
        : {}),
    });
  }
  return [...latest.values()].sort((a, b) => a.orderId.localeCompare(b.orderId));
}

/**
 * Build the W1 layer; `undefined` means the town recorded no W1 fact, so the viewer hides it.
 */
export function buildW1Layer(input: BuildW1LayerInput): SocietyW1Layer | undefined {
  const { facts } = input;
  const hasW1 = facts.some((fact) => isW1Kind(fact.kind));
  if (!hasW1) return undefined;
  const standingOrders = standingOrdersOf(facts);
  const enterprises: SocietyW1Enterprise[] = (input.enterprises ?? [])
    .map((enterprise) => {
      const members = new Set([
        enterprise.enterpriseId,
        ...(enterprise.memberIds ?? []),
        ...(enterprise.employees ?? []),
      ]);
      const orders = standingOrders.filter(
        (order) => members.has(order.buyerId) || members.has(order.sellerId),
      );
      const pnl = input.pnlByEnterprise?.[enterprise.enterpriseId];
      const inventory = inventoryLines(enterprise.inventory);
      return {
        enterpriseId: enterprise.enterpriseId,
        ...(enterprise.displayName === undefined ? {} : { displayName: enterprise.displayName }),
        status: enterprise.status,
        ...(enterprise.cash === undefined ? {} : { cash: enterprise.cash }),
        ...(inventory.length === 0 ? {} : { inventory }),
        ...(enterprise.employees === undefined ? {} : { employees: enterprise.employees }),
        ...(enterprise.memberIds === undefined ? {} : { memberIds: enterprise.memberIds }),
        ...(orders.length === 0 ? {} : { standingOrderIds: orders.map((order) => order.orderId) }),
        ...(pnl === undefined ? {} : { pnl }),
      };
    })
    .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId));
  const localProduction = localProductionOf(facts);
  return {
    chains: input.chains ?? [],
    flows: flowsOf(facts),
    enterprises,
    standingOrders,
    importSubstitution: importSubstitutionOf(facts, input.window),
    transfers: facts
      .filter(
        (fact): fact is Extract<ObservationFactV2, { kind: 'transfer-posting' }> =>
          fact.kind === 'transfer-posting',
      )
      .map((fact) => ({
        ruleId: fact.ruleId,
        transferKind: fact.transferKind,
        period: fact.period,
        amount: fact.amount,
        accountId: fact.accountId,
        ...(fact.householdId === undefined ? {} : { householdId: fact.householdId }),
      }))
      .sort((a, b) => a.ruleId.localeCompare(b.ruleId) || a.period.localeCompare(b.period)),
    reportPeriods: facts
      .filter(
        (fact): fact is Extract<ObservationFactV2, { kind: 'report-period' }> =>
          fact.kind === 'report-period',
      )
      .map((fact) => ({
        period: fact.period,
        from: fact.from,
        to: fact.to,
        ...(fact.enterpriseIds === undefined ? {} : { enterpriseIds: fact.enterpriseIds }),
        ...(fact.householdIds === undefined ? {} : { householdIds: fact.householdIds }),
      }))
      .sort((a, b) => a.period.localeCompare(b.period)),
    ...(localProduction === undefined ? {} : { localProduction }),
  };
}
