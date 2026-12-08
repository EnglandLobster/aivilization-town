import type {
  SocietyBrainLayer,
  SocietyMoneyFlowMatrix,
  SocietySectorBalance,
} from '@aivilization/observability';
import { OBSERVATION_FLOW_SECTORS } from '@aivilization/observability';
import { createEconomicCompositionPayload } from '../../../marketMetrics';
import { accountingTransactions, observationSectorOf } from './events';
import type { ObserverProviderContext } from './ports';

type Transfer = {
  readonly from: string;
  readonly to: string;
  readonly amount: number;
};

const FLOW = new Set<string>(OBSERVATION_FLOW_SECTORS);

function flowSectorOf(sector: string): (typeof OBSERVATION_FLOW_SECTORS)[number] | 'residual' {
  if (FLOW.has(sector)) return sector as (typeof OBSERVATION_FLOW_SECTORS)[number];
  return sector === 'monetary-authority' ? 'outside' : 'residual';
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function stringValue(value: Record<string, unknown>, key: string): string | undefined {
  const field = value[key];
  return typeof field === 'string' ? field : undefined;
}

function numberValue(value: Record<string, unknown>, key: string): number | undefined {
  const field = value[key];
  return typeof field === 'number' && Number.isFinite(field) ? field : undefined;
}

function pushTransfer(transfers: Transfer[], from: string, to: string, amount: number): void {
  if (!(amount > 0)) return;
  transfers.push({ from, to, amount });
}

/**
 * The honest fallback money map: the five-sector fold over the committed payloads this module
 * already replayed. It is the W0 shape of the golden-sample fixture, not Track C's full boundary
 * classification; `conservation` states exactly what was folded, so an unclassified flow shows up
 * as a nonzero residual instead of being hidden.
 */
export function fallbackMoneyFlow(context: ObserverProviderContext): SocietyMoneyFlowMatrix {
  const { state, commits, window, currency } = context;
  const composition = createEconomicCompositionPayload({
    projection: state.world,
    recordedAt: window.to,
  }).composition;
  const balances = {
    household: composition.agents,
    enterprise: composition.enterprises,
    treasury: composition.treasury,
    bank: composition.bank,
    residual:
      (composition.collectives ?? 0) +
      (composition.estates ?? 0) +
      (composition.publicServices ?? 0),
  };
  const transfers: Transfer[] = [];
  for (const commit of commits)
    for (const event of commit.worldEvents ?? []) {
      for (const transaction of accountingTransactions(event.payload))
        for (const debit of transaction.entries.filter((entry) => entry.amount < 0))
          for (const credit of transaction.entries.filter((entry) => entry.amount > 0))
            pushTransfer(
              transfers,
              observationSectorOf(debit.account.sector),
              observationSectorOf(credit.account.sector),
              Math.min(-debit.amount, credit.amount),
            );
      const payload: unknown = event.payload;
      if (!record(payload)) continue;
      if (event.type === 'ExternalTradeExecuted') {
        const trader = record(payload.trader) ? payload.trader : {};
        const sector =
          stringValue(trader, 'enterpriseId') === undefined ? 'household' : 'enterprise';
        const total = numberValue(payload, 'totalCurrency') ?? 0;
        if (stringValue(payload, 'direction') === 'import')
          pushTransfer(transfers, sector, 'outside', total);
        else pushTransfer(transfers, 'outside', sector, total);
      } else if (event.type === 'MedicalTreatmentCharged')
        pushTransfer(transfers, 'household', 'outside', numberValue(payload, 'amount') ?? 0);
      else if (event.type === 'IncomeTaxCharged')
        pushTransfer(transfers, 'household', 'treasury', numberValue(payload, 'amount') ?? 0);
      else if (event.type === 'PublicBudgetSpent')
        pushTransfer(transfers, 'treasury', 'residual', numberValue(payload, 'amount') ?? 0);
      else if (event.type === 'WagePaid') {
        const from =
          stringValue(payload, 'fundingSource') === 'mint'
            ? 'monetary-authority'
            : stringValue(payload, 'fundingSource') === 'employer'
              ? 'enterprise'
              : 'treasury';
        pushTransfer(transfers, from, 'household', numberValue(payload, 'amount') ?? 0);
      } else if (
        event.type === 'SubsidyPaid' ||
        event.type === 'SafetyNetGranted' ||
        event.type === 'PensionPaid'
      ) {
        const from =
          stringValue(payload, 'fundingSource') === 'mint' ? 'monetary-authority' : 'treasury';
        pushTransfer(transfers, from, 'household', numberValue(payload, 'amount') ?? 0);
      }
    }
  const inflow: Record<string, number> = Object.fromEntries(
    OBSERVATION_FLOW_SECTORS.map((sector) => [sector, 0]),
  );
  const outflow: Record<string, number> = { ...inflow };
  const rows = new Map<
    string,
    {
      from: (typeof OBSERVATION_FLOW_SECTORS)[number] | 'residual';
      to: (typeof OBSERVATION_FLOW_SECTORS)[number] | 'residual';
      amount: number;
      count: number;
    }
  >();
  let injections = 0;
  let withdrawals = 0;
  let boundaryNet = 0;
  for (const line of transfers) {
    if (line.from === 'monetary-authority') injections += line.amount;
    if (line.to === 'monetary-authority') withdrawals += line.amount;
    if (line.from === 'outside') boundaryNet += line.amount;
    if (line.to === 'outside') boundaryNet -= line.amount;
    const from = flowSectorOf(line.from);
    const to = flowSectorOf(line.to);
    if (from !== 'residual') inflow[from] = (inflow[from] ?? 0) + line.amount;
    if (to !== 'residual') outflow[to] = (outflow[to] ?? 0) + line.amount;
    const key = `${from}>${to}`;
    const row = rows.get(key) ?? { from, to, amount: 0, count: 0 };
    row.amount += line.amount;
    row.count += 1;
    rows.set(key, row);
  }
  const moneySupply = state.world.moneySupply;
  const monetaryAuthorityNet = injections - withdrawals;
  const residual = balances.residual;
  // The identity the fixture checks: the supply's change came from the boundary or the mint; any
  // remainder is a flow this fallback did not classify and must be visible, not folded away.
  const reconciled =
    Math.abs(moneySupply - context.openingMoneySupply - boundaryNet - monetaryAuthorityNet) < 1e-6;
  const circulatingAccounts =
    balances.household +
    balances.enterprise +
    balances.treasury +
    balances.bank +
    balances.residual;
  const sectors: SocietySectorBalance[] = OBSERVATION_FLOW_SECTORS.map((sector) => ({
    sector,
    balance: sector === 'outside' ? composition.ammPoolCurrency : balances[sector],
    inflow: inflow[sector] ?? 0,
    outflow: outflow[sector] ?? 0,
  }));
  return {
    currency,
    window,
    sectors,
    flows: [...rows.values()].sort(
      (left, right) => left.from.localeCompare(right.from) || left.to.localeCompare(right.to),
    ),
    monetaryAuthority: { injections, withdrawals, net: monetaryAuthorityNet },
    residual: {
      amount: residual,
      accounts: [
        {
          sector: 'collective',
          accountId: 'collective:*',
          balance: composition.collectives ?? 0,
        },
        { sector: 'estate', accountId: 'estate:*', balance: composition.estates ?? 0 },
        {
          sector: 'public-service',
          accountId: 'public-service:*',
          balance: composition.publicServices ?? 0,
        },
      ],
    },
    conservation: {
      moneySupply,
      circulatingAccounts,
      boundaryNet,
      monetaryAuthorityNet,
      reconciled,
    },
  };
}

/**
 * The brain layer before Track C's operations-metadata ACL is injected. The zeros are not a
 * measurement: `available: false` says the layer was not read, so nobody mistakes it for "the
 * town thought nothing".
 */
export function fallbackBrainLayer(context: ObserverProviderContext): SocietyBrainLayer {
  const residents = Object.keys(context.state.residents).length;
  const residentDays =
    residents === 0
      ? 0
      : (residents * (context.window.to - context.window.from)) / context.dayLengthMs;
  return {
    available: false,
    window: context.window,
    residentDays,
    wakes: {
      total: 0,
      byReason: [],
      perResidentDay: null,
    },
    requests: {
      total: 0,
      perResidentDay: null,
      rejected: 0,
      rejectionReasons: [],
    },
    byCategory: [{ category: 'resident', residentDays, wakes: 0, requests: 0 }],
    extrapolated: false,
  };
}
