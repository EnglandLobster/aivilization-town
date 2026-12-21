/**
 * The five-sector money map, folded from committed money movements.
 *
 * The write side records money two ways: double-entry accounting transactions nested in event
 * payloads, and a few events that change the money supply directly (an AMM trade, an external
 * trade, a minted wage). This module knows neither: the ACL hands it `MoneyMovement` values it has
 * already extracted. Here they are only classified, netted and reconciled.
 *
 * The accounting identity is structural and checked, not asserted:
 *
 *   moneySupply(end) − moneySupply(start)
 *     = boundary net inflow (outside) + monetary-authority net injection
 *
 * `residual` names the domestic accounts the five sectors do not cover (public services,
 * collectives, estates); it is reported on its own and never folded into a neighbour.
 */
import type {
  BopFlowCategory,
  BopFlowDirection,
  ObservationSector,
  SocietyMoneyFlow,
  SocietyMoneyFlowMatrix,
  SocietySectorBalance,
} from '@aivilization/observability';
import { bopFinancialCategoryOf } from '@aivilization/economy';
import {
  OBSERVATION_FLOW_SECTORS,
  type ObservationFinancialFlowSubject,
} from '@aivilization/observability';

/** One money movement as the ACL extracted it, in the observer's sector vocabulary. */
export type MoneyMovement = {
  readonly from: ObservationSector | 'residual';
  readonly to: ObservationSector | 'residual';
  readonly amount: number;
  /** Set when the movement crosses the circulating set boundary. */
  readonly boundary?: {
    readonly direction: BopFlowDirection;
    readonly category: BopFlowCategory;
    readonly counterparty: 'outside' | 'monetary-authority';
    readonly commodity?: string;
    readonly accountId?: string;
    readonly reason?: string;
  };
};

/** The domestic balances the map needs; every number is already a committed-state value. */
export type MoneyComposition = {
  readonly household: number;
  readonly enterprise: number;
  readonly treasury: number;
  readonly bank: number;
  readonly publicService: number;
  readonly collective: number;
  readonly estate: number;
  readonly outside: number;
};

export type MoneyFlowInput = {
  readonly currency: string;
  readonly window: { readonly from: number; readonly to: number };
  readonly openingMoneySupply: number;
  readonly closingMoneySupply: number;
  readonly composition: MoneyComposition;
  readonly movements: readonly MoneyMovement[];
};

const EPSILON = 1e-6;

/** Map an economy account sector to the observer's sector. */
export function observationSectorOf(sector: string): ObservationSector {
  switch (sector) {
    case 'agent':
      return 'household';
    case 'enterprise':
      return 'enterprise';
    case 'treasury':
      return 'treasury';
    case 'bank':
      return 'bank';
    case 'public-service':
      return 'public-service';
    case 'collective':
      return 'collective';
    case 'estate':
      return 'estate';
    case 'market':
    case 'external':
      return 'outside';
    case 'monetary-authority':
      return 'monetary-authority';
    default:
      return 'unknown';
  }
}

const FLOW_SECTORS = new Set<string>(OBSERVATION_FLOW_SECTORS);

/** The five-sector column a movement is booked under; unnamed domestic accounts are `residual`. */
function flowColumn(sector: ObservationSector | 'residual'): SocietyMoneyFlow['from'] {
  return FLOW_SECTORS.has(sector) ? (sector as SocietyMoneyFlow['from']) : 'residual';
}

function round(value: number, digits = 6): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

const sectorBalance = (
  sector: SocietySectorBalance['sector'],
  balance: number,
  inflow: number,
  outflow: number,
): SocietySectorBalance => ({
  sector,
  balance: round(balance),
  inflow: round(inflow),
  outflow: round(outflow),
});

/**
 * Fold movements into the published five-sector matrix.
 *
 * A movement whose side is `monetary-authority` is mint/burn and goes to the named authority line,
 * never into a trade flow. A movement between two domestic sectors is a transfer; one with
 * `outside` is a boundary flow. A nonzero reconciliation residual is reported as
 * `reconciled: false` rather than hidden.
 */
export function createMoneyFlowMatrix(input: MoneyFlowInput): SocietyMoneyFlowMatrix {
  const inflow: Record<string, number> = {
    household: 0,
    enterprise: 0,
    treasury: 0,
    bank: 0,
    outside: 0,
  };
  const outflow: Record<string, number> = { ...inflow };
  const flows = new Map<
    string,
    { from: SocietyMoneyFlow['from']; to: SocietyMoneyFlow['to']; amount: number; count: number }
  >();
  let injections = 0;
  let withdrawals = 0;
  let boundaryNet = 0;
  for (const movement of input.movements) {
    if (!(movement.amount > EPSILON)) continue;
    const authority =
      movement.from === 'monetary-authority' || movement.to === 'monetary-authority';
    if (movement.from === 'monetary-authority') injections += movement.amount;
    if (movement.to === 'monetary-authority') withdrawals += movement.amount;
    const from = flowColumn(movement.from);
    const to = flowColumn(movement.to);
    if (!authority) {
      if (from in inflow) outflow[from] = (outflow[from] ?? 0) + movement.amount;
      if (to in inflow) inflow[to] = (inflow[to] ?? 0) + movement.amount;
    }
    if (authority) continue;
    if (from === 'outside' && to !== 'outside') boundaryNet += movement.amount;
    else if (to === 'outside' && from !== 'outside') boundaryNet -= movement.amount;
    const key = `${from}>${to}`;
    const row = flows.get(key) ?? { from, to, amount: 0, count: 0 };
    row.amount += movement.amount;
    row.count += 1;
    flows.set(key, row);
  }
  const composition = input.composition;
  const residual = composition.publicService + composition.collective + composition.estate;
  const circulatingAccounts =
    composition.household +
    composition.enterprise +
    composition.treasury +
    composition.bank +
    residual;
  const authorityNet = injections - withdrawals;
  const change = input.closingMoneySupply - input.openingMoneySupply;
  return {
    currency: input.currency,
    window: input.window,
    sectors: [
      sectorBalance(
        'household',
        composition.household,
        inflow.household ?? 0,
        outflow.household ?? 0,
      ),
      sectorBalance(
        'enterprise',
        composition.enterprise,
        inflow.enterprise ?? 0,
        outflow.enterprise ?? 0,
      ),
      sectorBalance('treasury', composition.treasury, inflow.treasury ?? 0, outflow.treasury ?? 0),
      sectorBalance('bank', composition.bank, inflow.bank ?? 0, outflow.bank ?? 0),
      sectorBalance('outside', composition.outside, inflow.outside ?? 0, outflow.outside ?? 0),
    ],
    flows: [...flows.values()]
      .sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to))
      .map((flow) => ({ ...flow, amount: round(flow.amount) })),
    monetaryAuthority: {
      injections: round(injections),
      withdrawals: round(withdrawals),
      net: round(authorityNet),
    },
    residual: {
      amount: round(residual),
      accounts: [
        {
          sector: 'collective',
          accountId: 'collective:*',
          balance: round(composition.collective),
        },
        { sector: 'estate', accountId: 'estate:*', balance: round(composition.estate) },
        {
          sector: 'public-service',
          accountId: 'public-service:*',
          balance: round(composition.publicService),
        },
      ],
    },
    conservation: {
      moneySupply: round(input.closingMoneySupply),
      circulatingAccounts: round(circulatingAccounts),
      boundaryNet: round(boundaryNet),
      monetaryAuthorityNet: round(authorityNet),
      reconciled: Math.abs(change - boundaryNet - authorityNet) < EPSILON,
    },
  };
}

/** Map a composition payload's fields onto the map's domestic balances. */
export function compositionOf(payload: {
  readonly composition: {
    readonly agents: number;
    readonly enterprises: number;
    readonly treasury: number;
    readonly bank: number;
    readonly publicServices?: number;
    readonly collectives?: number;
    readonly estates?: number;
    readonly ammPoolCurrency: number;
  };
}): MoneyComposition {
  return {
    household: payload.composition.agents,
    enterprise: payload.composition.enterprises,
    treasury: payload.composition.treasury,
    bank: payload.composition.bank,
    publicService: payload.composition.publicServices ?? 0,
    collective: payload.composition.collectives ?? 0,
    estate: payload.composition.estates ?? 0,
    outside: payload.composition.ammPoolCurrency,
  };
}

/**
 * `observation-facts-v6` (BoP v4 financial account, RFC W4 §5): boundary flows read under the three
 * financial subjects. Before v6 the W3 outside public debt was read as a transfer; v6 names it
 * `financial:public-debt` here, and the W4 outside lender of last resort and deposit-insurance fund
 * get their own subjects. The v5 `boundary-flow` facts are untouched (v6 is a strict superset):
 * this is a read-model reclassification over them, and every amount still appears exactly once in
 * the five-sector map.
 */
export type FinancialAccountSubject = ObservationFinancialFlowSubject;
export type FinancialAccountLine = {
  readonly inflow: number;
  readonly outflow: number;
  readonly net: number;
  readonly count: number;
};
export type FinancialAccountV6 = {
  readonly subjects: Readonly<Record<FinancialAccountSubject, FinancialAccountLine>>;
  /** The amount v5 read as `transfers` that v6 reads as a financial subject. */
  readonly reclassifiedFromTransfers: number;
};

/**
 * The financial subject one boundary flow belongs to, from its recorded reason and account. W4.F:
 * a flow that records its outside account is classified by block Ⅰ's BoP v4 rule
 * (`bopFinancialCategoryOf`, the one classification of the write side); a flow without an account falls
 * back to its recorded reason.
 */
export function financialSubjectOf(flow: {
  readonly reason?: string;
  readonly accountId?: string;
}): FinancialAccountSubject | undefined {
  if (flow.accountId !== undefined) {
    const category = bopFinancialCategoryOf(flow.reason ?? '', flow.accountId);
    if (category !== undefined) return category;
  }
  const text = `${flow.reason ?? ''} ${flow.accountId ?? ''}`;
  if (text.includes('public-debt')) return 'financial:public-debt';
  if (text.includes('lender-of-last-resort') || text.includes('liquidity-window'))
    return 'financial:lender-of-last-resort';
  if (text.includes('deposit-insurance')) return 'financial:deposit-insurance';
  return undefined;
}

export function financialAccountOfFlows(facts: readonly unknown[]): FinancialAccountV6 {
  const empty = (): { inflow: number; outflow: number; count: number } => ({
    inflow: 0,
    outflow: 0,
    count: 0,
  });
  const lines: Record<FinancialAccountSubject, { inflow: number; outflow: number; count: number }> =
    {
      'financial:public-debt': empty(),
      'financial:lender-of-last-resort': empty(),
      'financial:deposit-insurance': empty(),
    };
  let reclassified = 0;
  for (const raw of facts) {
    const fact = raw as {
      readonly kind?: string;
      readonly direction?: string;
      readonly amount?: number;
      readonly category?: string;
      readonly reason?: string;
      readonly accountId?: string;
    };
    if (fact.kind !== 'boundary-flow' || typeof fact.amount !== 'number') continue;
    const subject = financialSubjectOf(fact);
    if (subject === undefined) continue;
    const line = lines[subject];
    if (fact.direction === 'in') line.inflow += fact.amount;
    else line.outflow += fact.amount;
    line.count++;
    if (fact.category === 'transfers') reclassified += fact.amount;
  }
  const done = (line: { inflow: number; outflow: number; count: number }) => ({
    inflow: round(line.inflow),
    outflow: round(line.outflow),
    net: round(line.inflow - line.outflow),
    count: line.count,
  });
  return {
    subjects: {
      'financial:public-debt': done(lines['financial:public-debt']),
      'financial:lender-of-last-resort': done(lines['financial:lender-of-last-resort']),
      'financial:deposit-insurance': done(lines['financial:deposit-insurance']),
    },
    reclassifiedFromTransfers: round(reclassified),
  };
}
