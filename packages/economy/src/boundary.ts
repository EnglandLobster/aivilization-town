/**
 * Boundary flows and the balance of payments (BoP).
 *
 * A boundary flow is an accounting entry pair with one side inside the town's circulating money
 * set and the other outside it. The circulating set is exactly the one
 * `calculateCirculatingMoneyDelta` uses (agents, enterprises, collectives, estate custody, the
 * treasury, public services and the town bank); this module never keeps a second list. So for any
 * window:
 *
 *   change in circulating money = net boundary inflow + monetary-authority net injection
 *
 * The report is a pure fold over those flows, not a ledger and not a money supply. Every flow
 * falls into the closed `bop-report-v1` classification; an outside account the classifier cannot
 * place is counted as `unclassified` with its account name, never folded into a neighbour.
 *
 * The classification is data: an outside `market` account is a goods trade, an outside `external`
 * account is classified by the recorded reason (an external trade is goods, the outside trader's
 * spread is its own line, an education/medical/housing/transit payment is a service, a migration
 * transfer is a transfer, a burn is the monetary authority), and the monetary authority is its own
 * line. A new outside reason is a finding: it becomes `unclassified` until classified here.
 */
import { CIRCULATING_MONEY_SECTORS } from './accounting';
import { bopFinancialCategoryOf } from './balanceOfPayments';
import type { EconomicAccountSector } from './accounting';

/** The closed classification of `bop-report-v1`; unknown values are never invented. */
export const BOUNDARY_FLOW_CATEGORIES = [
  'goods',
  'services',
  'transfers',
  'market-spread-and-fees',
  'monetary-authority',
  'unclassified',
] as const;
export type BoundaryFlowCategory = (typeof BOUNDARY_FLOW_CATEGORIES)[number];

/** Direction of a boundary flow from the town's point of view. */
export const BOUNDARY_FLOW_DIRECTIONS = ['in', 'out'] as const;
export type BoundaryFlowDirection = (typeof BOUNDARY_FLOW_DIRECTIONS)[number];

/** The evidence a report may claim; a script never becomes a live run. */
export const BALANCE_OF_PAYMENTS_EVIDENCE = ['scripted-town', 'live-town', 'replay'] as const;
export type BalanceOfPaymentsEvidence = (typeof BALANCE_OF_PAYMENTS_EVIDENCE)[number];

export const BALANCE_OF_PAYMENTS_REPORT_VERSION = 'bop-report-v1' as const;

/** The provenance every report carries, matching `bop-report-v1`. */
export type BalanceOfPaymentsSource = {
  readonly simulationId: string;
  readonly seed: string;
  readonly manifestDigest: string;
  readonly definitionId?: string;
  readonly definitionDigest?: string;
};

/** One classified crossing of the boundary, at one simulation instant. */
export type BoundaryFlow = {
  readonly at: number;
  readonly transactionId: string;
  readonly reason: string;
  readonly direction: BoundaryFlowDirection;
  readonly category: BoundaryFlowCategory;
  /** Positive magnitude; `direction` carries the sign. */
  readonly amount: number;
  readonly accountId: string;
  readonly sector: string;
  readonly commodity?: string;
  /** Optional trading channel kept apart from the town's physical trade (online-purchase/sale). */
  readonly channel?: 'online';
};

/** One aggregated line of the report: direction, category and (for goods) commodity. */
export type BoundaryFlowLine = {
  readonly direction: BoundaryFlowDirection;
  readonly category: BoundaryFlowCategory;
  readonly amount: number;
  readonly count: number;
  readonly commodity?: string;
  readonly channel?: 'online';
};

export type BoundaryCategoryTotal = {
  readonly category: BoundaryFlowCategory;
  readonly credits: number;
  readonly debits: number;
  readonly net: number;
};

export type BoundaryMonetaryAuthority = {
  readonly injections: number;
  readonly withdrawals: number;
  readonly net: number;
};

export type BoundaryUnclassified = {
  readonly count: number;
  readonly amount: number;
  readonly accounts: readonly string[];
};

/** The running fold an applier keeps; bounded by categories, not by transactions. */
export type BoundaryFlowFold = {
  readonly flows: Readonly<Record<string, BoundaryFlowLine>>;
  readonly credits: number;
  readonly debits: number;
  readonly byCategory: Readonly<Record<BoundaryFlowCategory, BoundaryCategoryTotal>>;
  readonly monetaryAuthority: BoundaryMonetaryAuthority;
  readonly unclassified: BoundaryUnclassified;
};

/** The `bop-report-v1` report shape, structurally compatible with the frozen observability contract. */
export type BalanceOfPaymentsReport = {
  readonly contract: typeof BALANCE_OF_PAYMENTS_REPORT_VERSION;
  readonly source: BalanceOfPaymentsSource;
  readonly evidence: BalanceOfPaymentsEvidence;
  readonly window: { readonly from: number; readonly to: number };
  readonly currency: string;
  readonly flows: readonly BoundaryFlowLine[];
  readonly totals: {
    readonly credits: number;
    readonly debits: number;
    readonly net: number;
    readonly byCategory: readonly BoundaryCategoryTotal[];
  };
  readonly monetaryAuthority: BoundaryMonetaryAuthority;
  readonly unclassified: BoundaryUnclassified;
  readonly reconciliation: {
    readonly moneySupplyChange: number;
    readonly boundaryNet: number;
    readonly monetaryAuthorityNet: number;
    readonly residual: number;
    readonly reconciled: boolean;
  };
};

const EPSILON = 1e-9;

/** True when this account sector is inside the circulating money set. */
export function isCirculatingMoneySector(sector: string): boolean {
  return CIRCULATING_MONEY_SECTORS.has(sector as EconomicAccountSector);
}

/**
 * Place one outside account in the closed classification. `category` is an explicit override for
 * flows the caller reconstructed from an event (a migration transfer, for example).
 */
export function classifyBoundaryAccount(input: {
  readonly sector: string;
  readonly accountId: string;
  readonly reason: string;
  readonly category?: BoundaryFlowCategory;
}): BoundaryFlowCategory {
  if (input.category !== undefined) return input.category;
  if (input.sector === 'monetary-authority') return 'monetary-authority';
  if (input.sector === 'market') return 'goods';
  if (input.sector !== 'external') return 'unclassified';
  const reason = input.reason.toLowerCase();
  if (reason.includes('outside-market-spread')) return 'market-spread-and-fees';
  // Money destroyed on departure or on an ownerless closure is a burn, not a trade.
  if (reason.includes('burn') || reason.includes('departure-estate')) return 'monetary-authority';
  if (reason.includes('external-trade')) return 'goods';
  if (reason.includes('online-')) return 'goods';
  // People passing through, who eat, sleep and shop here.
  if (reason === 'passers-by-purchase') return 'services';
  // What builders of ordinary houses pay in beforehand, and get back of it, is held for them; it buys
  // nothing yet.
  if (reason.startsWith('house-builders-paid')) return 'transfers';
  // What ordinary households buy of residents, and rents and nights between them and residents.
  if (reason.startsWith('ordinary-household') || input.accountId === 'external:house-builders')
    return 'services';
  // What crosses to and from a neighbour town (`interTownAccounting.ts` in the world package).
  if (reason === 'inter-town-goods') return 'goods';
  // The same goods, where two people had agreed on them.
  if (reason === 'agreement-price' && input.accountId.startsWith('external:town:')) return 'goods';
  if (reason === 'inter-town-freight' || reason === 'inter-town-fare') return 'services';
  // Power, wear and drivers of the town's buses (`packages/traffic`).
  if (reason === 'bus-running') return 'services';
  if (reason === 'inter-town-moved-money') return 'transfers';
  // Outwork boundary flows: travel fares buy an outside transport service; daily net wages paid
  // by the outside employer (v2) are outside income booked as transfers; v1 brought-home savings
  // are transfers too. A resident sending money home after a v2 wage is already domestic money,
  // so that ordinary transfer produces no boundary flow.
  if (
    reason === 'outwork-outbound-fare' ||
    reason === 'outwork-return-fare' ||
    reason === 'outwork-homebound-fare' ||
    reason === 'outwork-return-to-work-fare'
  )
    return 'services';
  if (reason === 'outwork-wage' || reason === 'outwork-savings-brought-home') return 'transfers';
  // W4.F: the outside lender of last resort and the deposit-insurance fund are financial-account
  // counterparties (BoP v4). The closed set has no financial line, so they are booked as transfers
  // exactly like W3's outside public debt, and `observation-facts-v6` reads them under their
  // financial subjects. No town before W4 has these accounts.
  if (
    bopFinancialCategoryOf(input.reason, input.accountId) === 'financial:lender-of-last-resort' ||
    bopFinancialCategoryOf(input.reason, input.accountId) === 'financial:deposit-insurance'
  )
    return 'transfers';
  // Definition transfers (RFC §4 D12): a superior grant or a remittance is a transfer.
  if (
    reason.includes('transfer') ||
    reason === 'moved-in-with-savings' ||
    reason === 'moved-away-with-money' ||
    reason.includes('superior-grant') ||
    reason.includes('remittance')
  )
    return 'transfers';
  // W3 (W3.F): outside bond subscriptions, payments to outside holders and the upper level's receivership advances
  // have no financial-account line in this closed set, so they are booked as transfers (named
  // limitation until a financial account exists).
  if (reason.includes('public-debt')) return 'transfers';
  if (
    reason.includes('medical') ||
    reason.includes('care') ||
    reason.includes('education') ||
    reason.includes('study') ||
    reason.includes('tuition') ||
    reason.includes('upkeep') ||
    reason.includes('housing') ||
    reason.includes('transit') ||
    reason.includes('operating-cost')
  )
    return 'services';
  return 'unclassified';
}

/**
 * The boundary flows of one accounting transaction: every outside entry is one flow; entries on
 * the circulating side only set the sign the fold already derives from the identity.
 */
export function boundaryFlowsOfTransaction(
  transaction: {
    readonly transactionId: string;
    readonly reason: string;
    readonly entries: readonly {
      readonly account: { readonly accountId: string; readonly sector: string };
      readonly amount: number;
    }[];
  },
  context: {
    readonly at?: number;
    readonly commodity?: string;
    readonly category?: BoundaryFlowCategory;
  } = {},
): BoundaryFlow[] {
  // A transaction wholly outside the circulating set (the outside trader moving its own pools, for
  // example) is not a boundary flow: no town money crossed anything.
  if (
    !transaction.entries.some(
      (entry) => Number.isFinite(entry.amount) && isCirculatingMoneySector(entry.account.sector),
    )
  )
    return [];
  const flows: BoundaryFlow[] = [];
  for (const entry of transaction.entries) {
    if (!Number.isFinite(entry.amount) || entry.amount === 0) continue;
    if (isCirculatingMoneySector(entry.account.sector)) continue;
    const category = classifyBoundaryAccount({
      sector: entry.account.sector,
      accountId: entry.account.accountId,
      reason: transaction.reason,
      ...(context.category === undefined ? {} : { category: context.category }),
    });
    const channel = transaction.reason.includes('online-') ? ('online' as const) : undefined;
    flows.push({
      at: context.at ?? 0,
      transactionId: transaction.transactionId,
      reason: transaction.reason,
      direction: entry.amount < 0 ? 'in' : 'out',
      category,
      amount: Math.abs(entry.amount),
      accountId: entry.account.accountId,
      sector: entry.account.sector,
      ...(context.commodity === undefined || (category !== 'goods' && category !== 'services')
        ? {}
        : { commodity: context.commodity }),
      ...(channel === undefined ? {} : { channel }),
    });
  }
  return flows;
}

/** One synthetic flow for a money-supply movement an event records without a transaction. */
export function boundaryFlowOfAmount(input: {
  readonly at: number;
  readonly transactionId: string;
  readonly reason: string;
  readonly category: BoundaryFlowCategory;
  readonly amount: number;
  readonly direction: BoundaryFlowDirection;
  readonly accountId: string;
  readonly sector: string;
  readonly commodity?: string;
}): BoundaryFlow {
  return {
    at: input.at,
    transactionId: input.transactionId,
    reason: input.reason,
    direction: input.direction,
    category: input.category,
    amount: Math.abs(input.amount),
    accountId: input.accountId,
    sector: input.sector,
    ...(input.commodity === undefined ? {} : { commodity: input.commodity }),
  };
}

/** An empty fold; `byCategory` carries every category so a reader can see a zero too. */
export function emptyBoundaryFlowFold(): BoundaryFlowFold {
  return {
    flows: {},
    credits: 0,
    debits: 0,
    // eslint-disable-next-line no-restricted-syntax -- Object.fromEntries cannot type a key-complete record; the map covers every category.
    byCategory: Object.fromEntries(
      BOUNDARY_FLOW_CATEGORIES.map((category) => [
        category,
        { category, credits: 0, debits: 0, net: 0 },
      ]),
    ) as unknown as BoundaryFlowFold['byCategory'],
    monetaryAuthority: { injections: 0, withdrawals: 0, net: 0 },
    unclassified: { count: 0, amount: 0, accounts: [] },
  };
}

const lineKey = (flow: BoundaryFlow): string =>
  `${flow.direction}|${flow.category}|${flow.commodity ?? ''}${flow.channel === undefined ? '' : `|${flow.channel}`}`;

const categoryTotal = (
  fold: BoundaryFlowFold,
  category: BoundaryFlowCategory,
): BoundaryCategoryTotal => fold.byCategory[category];

/** Add one flow to a fold. Pure: the input fold is never mutated. */
export function addBoundaryFlow(fold: BoundaryFlowFold, flow: BoundaryFlow): BoundaryFlowFold {
  if (!Number.isFinite(flow.amount) || flow.amount < 0)
    throw new Error('invalid-boundary-flow-amount');
  if (flow.amount === 0) return fold;
  const key = lineKey(flow);
  const existing = fold.flows[key];
  const line: BoundaryFlowLine = {
    direction: flow.direction,
    category: flow.category,
    amount: (existing?.amount ?? 0) + flow.amount,
    count: (existing?.count ?? 0) + 1,
    ...(flow.commodity === undefined ? {} : { commodity: flow.commodity }),
    ...(flow.channel === undefined ? {} : { channel: flow.channel }),
  };
  const current = categoryTotal(fold, flow.category);
  const credits = current.credits + (flow.direction === 'in' ? flow.amount : 0);
  const debits = current.debits + (flow.direction === 'out' ? flow.amount : 0);
  const byCategory = {
    ...fold.byCategory,
    [flow.category]: { category: flow.category, credits, debits, net: credits - debits },
  };
  const isAuthority = flow.category === 'monetary-authority';
  const injections =
    fold.monetaryAuthority.injections + (isAuthority && flow.direction === 'in' ? flow.amount : 0);
  const withdrawals =
    fold.monetaryAuthority.withdrawals +
    (isAuthority && flow.direction === 'out' ? flow.amount : 0);
  const unclassified =
    flow.category !== 'unclassified'
      ? fold.unclassified
      : {
          count: fold.unclassified.count + 1,
          amount: fold.unclassified.amount + flow.amount,
          accounts: fold.unclassified.accounts.includes(flow.accountId)
            ? fold.unclassified.accounts
            : [...fold.unclassified.accounts, flow.accountId],
        };
  return {
    flows: { ...fold.flows, [key]: line },
    credits: fold.credits + (flow.direction === 'in' ? flow.amount : 0),
    debits: fold.debits + (flow.direction === 'out' ? flow.amount : 0),
    byCategory,
    monetaryAuthority: {
      injections,
      withdrawals,
      net: injections - withdrawals,
    },
    unclassified,
  };
}

/** Add a sequence of flows. */
export function addBoundaryFlows(
  fold: BoundaryFlowFold,
  flows: readonly BoundaryFlow[],
): BoundaryFlowFold {
  return flows.reduce(addBoundaryFlow, fold);
}

/** Keep the flows whose simulation instant falls inside the inclusive window. */
export function boundaryFlowsInWindow(
  flows: readonly BoundaryFlow[],
  window: { readonly from: number; readonly to: number },
): BoundaryFlow[] {
  if (window.to < window.from) throw new Error('invalid-boundary-window');
  return flows.filter((flow) => flow.at >= window.from && flow.at <= window.to);
}

const categoryOrder = new Map(
  BOUNDARY_FLOW_CATEGORIES.map((category, index) => [category, index] as const),
);
const directionOrder = new Map(
  BOUNDARY_FLOW_DIRECTIONS.map((direction, index) => [direction, index]),
);

/**
 * The online and offline fold: the same flows, window and money-supply change give the same report,
 * byte for byte after canonical serialization.
 */
export function balanceOfPaymentsReport(input: {
  readonly flows: readonly BoundaryFlow[];
  readonly source: BalanceOfPaymentsSource;
  readonly evidence: BalanceOfPaymentsEvidence;
  readonly window: { readonly from: number; readonly to: number };
  readonly currency: string;
  readonly moneySupplyChange: number;
}): BalanceOfPaymentsReport {
  const windowed = boundaryFlowsInWindow(input.flows, input.window);
  const fold = addBoundaryFlows(emptyBoundaryFlowFold(), windowed);
  return balanceOfPaymentsReportFromFold({
    ...input,
    fold,
    moneySupplyChange: input.moneySupplyChange,
  });
}

/** Build the report from an already accumulated fold (the online sub-projection). */
export function balanceOfPaymentsReportFromFold(input: {
  readonly fold: BoundaryFlowFold;
  readonly source: BalanceOfPaymentsSource;
  readonly evidence: BalanceOfPaymentsEvidence;
  readonly window: { readonly from: number; readonly to: number };
  readonly currency: string;
  readonly moneySupplyChange: number;
}): BalanceOfPaymentsReport {
  if (input.window.to < input.window.from) throw new Error('invalid-boundary-window');
  const authorityNet = input.fold.monetaryAuthority.net;
  const boundaryNet = input.fold.credits - input.fold.debits - authorityNet;
  const residual = input.moneySupplyChange - boundaryNet - input.fold.monetaryAuthority.net;
  const tolerance = EPSILON * Math.max(1, Math.abs(input.moneySupplyChange));
  const flows = [...Object.values(input.fold.flows)]
    .sort(
      (a, b) =>
        categoryOrder.get(a.category)! - categoryOrder.get(b.category)! ||
        directionOrder.get(a.direction)! - directionOrder.get(b.direction)! ||
        (a.commodity ?? '').localeCompare(b.commodity ?? '') ||
        (a.channel ?? '').localeCompare(b.channel ?? ''),
    )
    .map((line) => ({ ...line }));
  return {
    contract: BALANCE_OF_PAYMENTS_REPORT_VERSION,
    source: { ...input.source },
    evidence: input.evidence,
    window: { from: input.window.from, to: input.window.to },
    currency: input.currency,
    flows,
    totals: {
      credits: input.fold.credits,
      debits: input.fold.debits,
      net: input.fold.credits - input.fold.debits,
      byCategory: BOUNDARY_FLOW_CATEGORIES.map((category) => ({
        ...input.fold.byCategory[category],
      })),
    },
    monetaryAuthority: { ...input.fold.monetaryAuthority },
    unclassified: {
      count: input.fold.unclassified.count,
      amount: input.fold.unclassified.amount,
      accounts: [...input.fold.unclassified.accounts].sort((a, b) => a.localeCompare(b)),
    },
    reconciliation: {
      moneySupplyChange: input.moneySupplyChange,
      boundaryNet,
      monetaryAuthorityNet: input.fold.monetaryAuthority.net,
      residual,
      reconciled: Math.abs(residual) <= tolerance,
    },
  };
}
