/**
 * Unified Balance of Payments (BoP) contract, fold, classifier and reconciliation.
 *
 * All boundary flow categories (visitor spending, transfer schedules, outside insurance, financial
 * account flows, and inter-town goods/services/transfers/financial flows with counterparties) live
 * in one module with shared validation helpers and a single fold/reconcile implementation.
 *
 * Invariant (`AGENTS.md` §5): `moneySupply` changes ONLY at the boundary, and `unclassified`
 * must remain zero.
 */

export const BALANCE_OF_PAYMENTS_VERSION = 'balance-of-payments-v5' as const;
export type BalanceOfPaymentsVersion = typeof BALANCE_OF_PAYMENTS_VERSION;

export const BOP_CURRENT_CLASSES = [
  'visitor-spending',
  'transfer-schedule',
  'insurance-premium',
  'insurance-claim',
] as const;
export type BopCurrentClass = (typeof BOP_CURRENT_CLASSES)[number];

export const BOP_FINANCIAL_CATEGORIES = [
  'financial:public-debt',
  'financial:lender-of-last-resort',
  'financial:deposit-insurance',
] as const;
export type BopFinancialCategory = (typeof BOP_FINANCIAL_CATEGORIES)[number];

export const BOP_ACCOUNTS = ['goods', 'services', 'transfers', 'financial'] as const;
export type BopAccount = (typeof BOP_ACCOUNTS)[number];

export type BopCounterparty = 'world' | `town:${string}`;
export type BopDirection = 'inflow' | 'outflow';

/** The outside lender-of-last-resort window's account. */
export const LENDER_OF_LAST_RESORT_ACCOUNT_ID = 'external:lender-of-last-resort' as const;
/** The outside deposit-insurance fund's account. */
export const DEPOSIT_INSURANCE_FUND_ACCOUNT_ID = 'external:deposit-insurance-fund' as const;

const EPSILON = 1e-6;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isPositiveAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

const isNonNegativeAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}

/** Unified boundary flow entry. */
export type BopFlow = {
  readonly account: BopAccount;
  readonly category: string;
  readonly counterparty: BopCounterparty;
  readonly direction: BopDirection;
  readonly amount: number;
  readonly at: number;
  readonly period?: string;
  readonly fromId?: string;
  readonly toId?: string;
  readonly instrumentId?: string;
  readonly sourceEventType?: string;
};

/** Unified running totals per category plus net inflow and unclassified guard. */
export type BopClassTotal = {
  readonly category: string;
  readonly count: number;
  readonly inflow: number;
  readonly outflow: number;
  readonly net: number;
};

export type BopFold = {
  readonly version: BalanceOfPaymentsVersion;
  readonly byCategory: Readonly<Record<string, BopClassTotal>>;
  readonly byCounterparty: Readonly<Record<string, number>>;
  readonly unclassifiedCount: number;
  readonly unclassifiedAmount: number;
  readonly totalInflow: number;
  readonly totalOutflow: number;
  readonly netInflow: number;
};

export function emptyBopFold(): BopFold {
  return {
    version: BALANCE_OF_PAYMENTS_VERSION,
    byCategory: {},
    byCounterparty: {},
    unclassifiedCount: 0,
    unclassifiedAmount: 0,
    totalInflow: 0,
    totalOutflow: 0,
    netInflow: 0,
  };
}

export function assertBopFlow(flow: BopFlow): void {
  if (!isRecord(flow)) throw new Error('invalid-bop-flow:shape');
  if (!(BOP_ACCOUNTS as readonly string[]).includes(flow.account))
    throw new Error(`invalid-bop-flow:account:${String(flow.account)}`);
  if (!isName(flow.category)) throw new Error(`invalid-bop-flow:category:${String(flow.category)}`);
  if (flow.direction !== 'inflow' && flow.direction !== 'outflow')
    throw new Error(`invalid-bop-flow:direction:${String(flow.direction)}`);
  if (!isNonNegativeAmount(flow.amount)) throw new Error('invalid-bop-flow:amount');
  if (!Number.isSafeInteger(flow.at) || flow.at < 0) throw new Error('invalid-bop-flow:at');
  if (flow.counterparty !== 'world' && !flow.counterparty.startsWith('town:'))
    throw new Error(`invalid-bop-flow:counterparty:${String(flow.counterparty)}`);
}

export function addBopFlow(fold: BopFold, flow: BopFlow): BopFold {
  assertBopFlow(flow);
  const existing = fold.byCategory[flow.category] ?? {
    category: flow.category,
    count: 0,
    inflow: 0,
    outflow: 0,
    net: 0,
  };
  const inflow = existing.inflow + (flow.direction === 'inflow' ? flow.amount : 0);
  const outflow = existing.outflow + (flow.direction === 'outflow' ? flow.amount : 0);
  const signed = flow.direction === 'inflow' ? flow.amount : -flow.amount;
  const totalInflow = fold.totalInflow + (flow.direction === 'inflow' ? flow.amount : 0);
  const totalOutflow = fold.totalOutflow + (flow.direction === 'outflow' ? flow.amount : 0);
  return {
    ...fold,
    byCategory: {
      ...fold.byCategory,
      [flow.category]: {
        category: flow.category,
        count: existing.count + 1,
        inflow,
        outflow,
        net: inflow - outflow,
      },
    },
    byCounterparty: {
      ...fold.byCounterparty,
      [flow.counterparty]: (fold.byCounterparty[flow.counterparty] ?? 0) + signed,
    },
    totalInflow,
    totalOutflow,
    netInflow: totalInflow - totalOutflow,
  };
}

export function foldBopFlows(flows: readonly BopFlow[]): BopFold {
  return flows.reduce(addBopFlow, emptyBopFold());
}

export type BopReconciliation = {
  readonly version: BalanceOfPaymentsVersion;
  readonly fold: BopFold;
  readonly boundaryNetInflow: number;
  readonly moneyChange: number;
  readonly unclassifiedAmount: number;
  readonly unclassifiedCount: number;
  readonly residual: number;
  readonly reconciled: boolean;
};

export function reconcileBop(input: {
  readonly openingMoneySupply: number;
  readonly closingMoneySupply: number;
  readonly flows: readonly BopFlow[];
  readonly boundaryCredits?: number;
  readonly boundaryDebits?: number;
  readonly unclassified?: { readonly count: number; readonly amount: number };
}): BopReconciliation {
  const fold = foldBopFlows(input.flows);
  const boundaryNetInflow =
    input.boundaryCredits !== undefined && input.boundaryDebits !== undefined
      ? input.boundaryCredits - input.boundaryDebits
      : fold.netInflow;
  const moneyChange = input.closingMoneySupply - input.openingMoneySupply;
  const residual = moneyChange - boundaryNetInflow;
  const unclassifiedCount = input.unclassified?.count ?? fold.unclassifiedCount;
  const unclassifiedAmount = input.unclassified?.amount ?? fold.unclassifiedAmount;
  return {
    version: BALANCE_OF_PAYMENTS_VERSION,
    fold,
    boundaryNetInflow,
    moneyChange,
    unclassifiedAmount,
    unclassifiedCount,
    residual,
    reconciled: Math.abs(residual) <= EPSILON && unclassifiedAmount <= EPSILON,
  };
}

const PUBLIC_DEBT_REASONS: readonly string[] = [
  'public-debt-subscription',
  'public-debt-outside-subscription',
  'public-debt-payment',
  'public-debt-receiver-advance',
  'public-debt-receiver-repayment',
];

type ClassifiableTransaction = {
  readonly transactionId: string;
  readonly reason: string;
  readonly entries: readonly {
    readonly account: { readonly accountId: string; readonly sector: string };
    readonly amount: number;
  }[];
};

/** The financial category of one outside entry, or undefined when it is current account. */
export function bopFinancialCategoryOf(
  reason: string,
  outsideAccountId: string,
): BopFinancialCategory | undefined {
  if (outsideAccountId === LENDER_OF_LAST_RESORT_ACCOUNT_ID)
    return 'financial:lender-of-last-resort';
  if (outsideAccountId === DEPOSIT_INSURANCE_FUND_ACCOUNT_ID) return 'financial:deposit-insurance';
  if (PUBLIC_DEBT_REASONS.includes(reason) && outsideAccountId.includes('outside:'))
    return 'financial:public-debt';
  return undefined;
}

const BOP_TRADE_MONEY_TYPES: ReadonlySet<string> = new Set([
  'InterTownContractAccepted',
  'InterTownEscrowRefunded',
  'InterTownSettlementReceived',
  'InterTownShipmentDispatched',
]);

const amountCentsOf = (payload: Readonly<Record<string, unknown>>, field: string): number => {
  const value = payload[field];
  if (!Number.isSafeInteger(value) || (value as number) < 0) throw new Error(`bop:amount:${field}`);
  return value as number;
};

const townCounterpartyOf = (value: unknown): `town:${string}` => {
  if (typeof value !== 'string' || value.length === 0) throw new Error('bop:counterparty');
  return `town:${value}`;
};

export type BopFact = {
  readonly type: string;
  readonly payload: Readonly<Record<string, unknown>>;
};

export function bopNetByCounterparty(
  flows: readonly {
    readonly counterparty: BopCounterparty;
    readonly direction: BopDirection;
    readonly amountCents: number;
  }[],
): Readonly<Record<BopCounterparty, number>> {
  const net: Record<string, number> = {};
  for (const flow of flows)
    net[flow.counterparty] =
      (net[flow.counterparty] ?? 0) +
      (flow.direction === 'inflow' ? flow.amountCents : -flow.amountCents);
  return net as Record<BopCounterparty, number>;
}

// -----------------------------------------------------------------------------
// Compile-bridge aliases for Track D2 (remove once world/worker drop V2..V5)
// -----------------------------------------------------------------------------
export const BOP_V2_VERSION = 'balance-of-payments-v2' as const;
export type BopV2Version = typeof BOP_V2_VERSION;
export const BOP_V2_NEW_CLASSES = ['visitor-spending', 'transfer-schedule'] as const;
export type BopV2NewClass = (typeof BOP_V2_NEW_CLASSES)[number];
export type BopV2Line = {
  readonly class: BopV2NewClass;
  readonly direction: 'in' | 'out';
  readonly amount: number;
  readonly counterpartyId?: string;
  readonly period: string;
};
export type BopV2NewClassTotals = {
  readonly version: BopV2Version;
  readonly visitorSpending: number;
  readonly transferSchedule: number;
  readonly unclassified: number;
};
export type BopV2ClassTotals = {
  readonly class: BopV2NewClass | 'unclassified';
  readonly credits: number;
  readonly debits: number;
  readonly net: number;
};
export type BopV2Fold = {
  readonly version: BopV2Version;
  readonly visitorSpending: BopV2ClassTotals;
  readonly transferSchedule: BopV2ClassTotals;
  readonly unclassified: BopV2ClassTotals;
  readonly lines: Readonly<Record<string, BopV2Line>>;
};
export function isBopV2NewClass(value: unknown): value is BopV2NewClass {
  return (BOP_V2_NEW_CLASSES as readonly unknown[]).includes(value);
}
export function assertBopV2Line(line: BopV2Line): void {
  if (!isRecord(line)) throw new Error('invalid-bop-v2-line:shape');
  if (!isBopV2NewClass(line.class))
    throw new Error(`invalid-bop-v2-line:class:${String(line.class)}`);
  if (line.direction !== 'in' && line.direction !== 'out')
    throw new Error(`invalid-bop-v2-line:direction:${String(line.direction)}`);
  if (!isNonNegativeAmount(line.amount)) throw new Error('invalid-bop-v2-line:amount');
  if (!isName(line.period)) throw new Error('invalid-bop-v2-line:period');
  if (line.counterpartyId !== undefined && !isName(line.counterpartyId))
    throw new Error('invalid-bop-v2-line:counterparty');
}
export function emptyBopV2Fold(): BopV2Fold {
  return {
    version: BOP_V2_VERSION,
    visitorSpending: { class: 'visitor-spending', credits: 0, debits: 0, net: 0 },
    transferSchedule: { class: 'transfer-schedule', credits: 0, debits: 0, net: 0 },
    unclassified: { class: 'unclassified', credits: 0, debits: 0, net: 0 },
    lines: {},
  };
}
export function addBopV2Line(fold: BopV2Fold, line: BopV2Line): BopV2Fold {
  assertBopV2Line(line);
  if (fold.version !== BOP_V2_VERSION) throw new Error('invalid-bop-v2-fold:version');
  const key = `${line.class}|${line.direction}|${line.period}|${line.counterpartyId ?? ''}`;
  const existing = fold.lines[key];
  const prev = line.class === 'visitor-spending' ? fold.visitorSpending : fold.transferSchedule;
  const credits = prev.credits + (line.direction === 'in' ? line.amount : 0);
  const debits = prev.debits + (line.direction === 'out' ? line.amount : 0);
  const updated = { class: prev.class, credits, debits, net: credits - debits };
  return {
    ...fold,
    ...(line.class === 'visitor-spending'
      ? { visitorSpending: updated }
      : { transferSchedule: updated }),
    lines: { ...fold.lines, [key]: { ...line, amount: (existing?.amount ?? 0) + line.amount } },
  };
}
export const addBopV2Lines = (fold: BopV2Fold, lines: readonly BopV2Line[]): BopV2Fold =>
  lines.reduce(addBopV2Line, fold);
export const bopV2Totals = (fold: BopV2Fold): BopV2NewClassTotals => ({
  version: fold.version,
  visitorSpending: fold.visitorSpending.credits,
  transferSchedule: fold.transferSchedule.credits,
  unclassified: fold.unclassified.credits + fold.unclassified.debits,
});
export const bopV2NetInflow = (fold: BopV2Fold): number =>
  fold.visitorSpending.net + fold.transferSchedule.net;
export function assertBopV2UnclassifiedZero(totals: BopV2NewClassTotals): void {
  if (!isRecord(totals)) throw new Error('invalid-bop-v2-totals:shape');
  if (totals.version !== BOP_V2_VERSION)
    throw new Error(`invalid-bop-v2-totals:version:${String(totals.version)}`);
  for (const key of ['visitorSpending', 'transferSchedule', 'unclassified'] as const)
    if (!isNonNegativeAmount(totals[key])) throw new Error(`invalid-bop-v2-totals:${key}`);
  if (totals.unclassified !== 0) throw new Error('invalid-bop-v2-totals:unclassified');
}
export function assertBopV2Identity(input: {
  readonly fold: BopV2Fold;
  readonly moneySupplyChange: number;
  readonly otherBoundaryNetInflow?: number;
}): void {
  assertBopV2UnclassifiedZero(bopV2Totals(input.fold));
  const expected = bopV2NetInflow(input.fold) + (input.otherBoundaryNetInflow ?? 0);
  const tolerance = 1e-9 * Math.max(1, Math.abs(input.moneySupplyChange));
  if (Math.abs(input.moneySupplyChange - expected) > tolerance)
    throw new Error(`invalid-bop-v2-identity:${input.moneySupplyChange}:${expected}`);
}

export const BALANCE_OF_PAYMENTS_V3_VERSION = 'balance-of-payments-v3' as const;
export type BalanceOfPaymentsV3Version = typeof BALANCE_OF_PAYMENTS_V3_VERSION;
export const BOP_V3_CATEGORIES = ['insurance-premium', 'insurance-claim'] as const;
export type BopV3Category = (typeof BOP_V3_CATEGORIES)[number];
export type BopV3Flow = {
  readonly version: typeof BALANCE_OF_PAYMENTS_V3_VERSION;
  readonly category: BopV3Category;
  readonly amount: number;
  readonly fromId: string;
  readonly toId: string;
  readonly policyId: string;
  readonly claimId?: string;
  readonly at: number;
};
export type BalanceOfPaymentsV3Terms = {
  readonly version: typeof BALANCE_OF_PAYMENTS_V3_VERSION;
  readonly categories: readonly BopV3Category[];
};
export type BopV3ClassTotal = {
  readonly category: BopV3Category;
  readonly count: number;
  readonly amount: number;
  readonly direction: 'in' | 'out';
};
export type BopV3Totals = {
  readonly classes: readonly BopV3ClassTotal[];
  readonly premiumsOut: number;
  readonly claimsIn: number;
  readonly netInsuranceInflow: number;
};
export type BopV3ReconciliationInput = {
  readonly openingMoneySupply: number;
  readonly closingMoneySupply: number;
  readonly flows: readonly BopV3Flow[];
  readonly boundary: {
    readonly credits: number;
    readonly debits: number;
    readonly unclassified: { readonly count: number; readonly amount: number };
  };
};
export type BopV3Reconciliation = {
  readonly version: typeof BALANCE_OF_PAYMENTS_V3_VERSION;
  readonly totals: BopV3Totals;
  readonly boundaryNetInflow: number;
  readonly moneyChange: number;
  readonly unclassifiedAmount: number;
  readonly unclassifiedCount: number;
  readonly residual: number;
  readonly reconciled: boolean;
};
export function assertBopV3Flow(flow: BopV3Flow): void {
  if (!isRecord(flow)) throw new Error('invalid-bop-v3-flow:shape');
  if (flow.version !== BALANCE_OF_PAYMENTS_V3_VERSION)
    throw new Error('invalid-bop-v3-flow:version');
  if (!(BOP_V3_CATEGORIES as readonly string[]).includes(flow.category))
    throw new Error('invalid-bop-v3-flow:category');
  if (!isPositiveAmount(flow.amount)) throw new Error('invalid-bop-v3-flow:amount');
  for (const [field, value] of [
    ['from', flow.fromId],
    ['to', flow.toId],
    ['policy', flow.policyId],
  ] as const)
    if (!isName(value)) throw new Error(`invalid-bop-v3-flow:${field}`);
  if (flow.claimId !== undefined && !isName(flow.claimId))
    throw new Error('invalid-bop-v3-flow:claim');
  if (!Number.isSafeInteger(flow.at) || flow.at < 0) throw new Error('invalid-bop-v3-flow:at');
}
export function assertBalanceOfPaymentsV3Terms(terms: BalanceOfPaymentsV3Terms): void {
  if (!isRecord(terms)) throw new Error('invalid-bop-v3-terms:shape');
  if (terms.version !== BALANCE_OF_PAYMENTS_V3_VERSION)
    throw new Error('invalid-bop-v3-terms:version');
  if (!isArrayOf(terms.categories) || terms.categories.length === 0)
    throw new Error('invalid-bop-v3-terms:categories');
  for (const category of terms.categories)
    if (!(BOP_V3_CATEGORIES as readonly string[]).includes(category))
      throw new Error(`invalid-bop-v3-terms:category:${String(category)}`);
}
export const emptyBopV3Totals = (): BopV3Totals => ({
  classes: [
    { category: 'insurance-premium', count: 0, amount: 0, direction: 'out' },
    { category: 'insurance-claim', count: 0, amount: 0, direction: 'in' },
  ],
  premiumsOut: 0,
  claimsIn: 0,
  netInsuranceInflow: 0,
});
export function applyBopV3Flow(totals: BopV3Totals, flow: BopV3Flow): BopV3Totals {
  assertBopV3Flow(flow);
  const premiumsOut =
    flow.category === 'insurance-premium' ? totals.premiumsOut + flow.amount : totals.premiumsOut;
  const claimsIn =
    flow.category === 'insurance-claim' ? totals.claimsIn + flow.amount : totals.claimsIn;
  return {
    classes: totals.classes.map((entry) =>
      entry.category === flow.category
        ? { ...entry, count: entry.count + 1, amount: entry.amount + flow.amount }
        : entry,
    ),
    premiumsOut,
    claimsIn,
    netInsuranceInflow: claimsIn - premiumsOut,
  };
}
export const bopV3Totals = (flows: readonly BopV3Flow[]): BopV3Totals =>
  flows.reduce(applyBopV3Flow, emptyBopV3Totals());
export function reconcileBalanceOfPaymentsV3(input: BopV3ReconciliationInput): BopV3Reconciliation {
  if (!isRecord(input)) throw new Error('invalid-bop-v3-reconciliation:shape');
  const totals = bopV3Totals(input.flows);
  const reconciled = reconcileBop({
    openingMoneySupply: input.openingMoneySupply,
    closingMoneySupply: input.closingMoneySupply,
    flows: [],
    boundaryCredits: input.boundary.credits,
    boundaryDebits: input.boundary.debits,
    unclassified: input.boundary.unclassified,
  });
  return {
    version: BALANCE_OF_PAYMENTS_V3_VERSION,
    totals,
    boundaryNetInflow: reconciled.boundaryNetInflow,
    moneyChange: reconciled.moneyChange,
    unclassifiedAmount: reconciled.unclassifiedAmount,
    unclassifiedCount: reconciled.unclassifiedCount,
    residual: reconciled.residual,
    reconciled: reconciled.reconciled,
  };
}

export const BALANCE_OF_PAYMENTS_V4_VERSION = 'balance-of-payments-v4' as const;
export type BalanceOfPaymentsV4Version = typeof BALANCE_OF_PAYMENTS_V4_VERSION;
export const BOP_V4_FINANCIAL_CATEGORIES = BOP_FINANCIAL_CATEGORIES;
export type BopV4FinancialCategory = BopFinancialCategory;
export type BopV4Flow = {
  readonly version: typeof BALANCE_OF_PAYMENTS_V4_VERSION;
  readonly category: BopV4FinancialCategory;
  readonly direction: BopDirection;
  readonly amountCents: number;
  readonly fromId: string;
  readonly toId: string;
  readonly instrumentId: string;
  readonly at: number;
};
export type BalanceOfPaymentsV4Terms = {
  readonly version: typeof BALANCE_OF_PAYMENTS_V4_VERSION;
  readonly categories: readonly BopV4FinancialCategory[];
};
export function assertBopV4Flow(flow: BopV4Flow): void {
  if (!isRecord(flow)) throw new Error('invalid-bop-v4-flow:shape');
  if (flow.version !== BALANCE_OF_PAYMENTS_V4_VERSION)
    throw new Error('invalid-bop-v4-flow:version');
  if (!(BOP_FINANCIAL_CATEGORIES as readonly string[]).includes(flow.category))
    throw new Error('invalid-bop-v4-flow:category');
  if (flow.direction !== 'inflow' && flow.direction !== 'outflow')
    throw new Error('invalid-bop-v4-flow:direction');
  if (!Number.isSafeInteger(flow.amountCents) || flow.amountCents <= 0)
    throw new Error('invalid-bop-v4-flow:cents');
  for (const [field, value] of [
    ['from', flow.fromId],
    ['to', flow.toId],
    ['instrument', flow.instrumentId],
  ] as const)
    if (!isName(value)) throw new Error(`invalid-bop-v4-flow:${field}`);
  if (!Number.isSafeInteger(flow.at) || flow.at < 0) throw new Error('invalid-bop-v4-flow:at');
}
export function assertBalanceOfPaymentsV4Terms(terms: BalanceOfPaymentsV4Terms): void {
  if (!isRecord(terms)) throw new Error('invalid-bop-v4-terms:shape');
  if (terms.version !== BALANCE_OF_PAYMENTS_V4_VERSION)
    throw new Error('invalid-bop-v4-terms:version');
  if (
    !isArrayOf(terms.categories) ||
    new Set(terms.categories).size !== terms.categories.length ||
    !terms.categories.every((category) =>
      (BOP_FINANCIAL_CATEGORIES as readonly string[]).includes(category),
    )
  )
    throw new Error('invalid-bop-v4-terms:categories');
}
export const bopV4CategoryOf = bopFinancialCategoryOf;
export function bopV4FlowsOf(
  transaction: ClassifiableTransaction,
  at: number,
): readonly BopV4Flow[] {
  const flows: BopV4Flow[] = [];
  const domestic = transaction.entries.find(
    (entry) => entry.account.sector !== 'external' && entry.account.sector !== 'market',
  );
  for (const entry of transaction.entries) {
    if (entry.account.sector !== 'external') continue;
    const category = bopFinancialCategoryOf(transaction.reason, entry.account.accountId);
    if (category === undefined) continue;
    const amountCents = Math.abs(entry.amount);
    if (amountCents === 0) continue;
    const inflow = entry.amount < 0;
    const counterpart = domestic?.account.accountId ?? 'domestic';
    const flow: BopV4Flow = {
      version: BALANCE_OF_PAYMENTS_V4_VERSION,
      category,
      direction: inflow ? 'inflow' : 'outflow',
      amountCents,
      fromId: inflow ? entry.account.accountId : counterpart,
      toId: inflow ? counterpart : entry.account.accountId,
      instrumentId: transaction.transactionId,
      at,
    };
    assertBopV4Flow(flow);
    flows.push(flow);
  }
  return flows;
}
export function bopV4FinancialNet(
  flows: readonly BopV4Flow[],
): Readonly<Record<BopV4FinancialCategory, number>> {
  const net: Record<BopV4FinancialCategory, number> = {
    'financial:public-debt': 0,
    'financial:lender-of-last-resort': 0,
    'financial:deposit-insurance': 0,
  };
  for (const flow of flows)
    net[flow.category] += flow.direction === 'inflow' ? flow.amountCents : -flow.amountCents;
  return net;
}

export const BALANCE_OF_PAYMENTS_V5_VERSION = BALANCE_OF_PAYMENTS_VERSION;
export type BopV5Counterparty = BopCounterparty;
export const BOP_V5_ACCOUNTS = BOP_ACCOUNTS;
export type BopV5Account = BopAccount;
export type BopV5Fact = BopFact;
export type BopV5Flow = {
  readonly version: typeof BALANCE_OF_PAYMENTS_VERSION;
  readonly account: BopAccount;
  readonly counterparty: BopCounterparty;
  readonly direction: BopDirection;
  readonly amountCents: number;
  readonly at: number;
  readonly sourceEventType: string;
};
export function interTownTradeBopV5Flows(fact: BopV5Fact, at: number): BopV5Flow[] {
  if (!BOP_TRADE_MONEY_TYPES.has(fact.type)) return [];
  const p = fact.payload;
  const flow = (
    account: BopAccount,
    counterparty: BopCounterparty,
    direction: BopDirection,
    amountCents: number,
  ): BopV5Flow => ({
    version: BALANCE_OF_PAYMENTS_VERSION,
    account,
    counterparty,
    direction,
    amountCents,
    at,
    sourceEventType: fact.type,
  });
  switch (fact.type) {
    case 'InterTownContractAccepted': {
      if (p['side'] !== 'buyer') return [];
      const contract = p['contract'] as Readonly<Record<string, unknown>>;
      return [
        flow(
          'goods',
          townCounterpartyOf(contract['sellerTown']),
          'outflow',
          amountCentsOf(contract, 'escrowCents'),
        ),
      ];
    }
    case 'InterTownEscrowRefunded':
      return [
        flow(
          'goods',
          townCounterpartyOf(p['counterpartyTown']),
          'inflow',
          amountCentsOf(p, 'amountCents'),
        ),
      ];
    case 'InterTownSettlementReceived':
      return [
        flow(
          'goods',
          townCounterpartyOf(p['counterpartyTown']),
          'inflow',
          amountCentsOf(p, 'amountCents'),
        ),
      ];
    case 'InterTownShipmentDispatched':
      return [flow('services', 'world', 'outflow', amountCentsOf(p, 'freightCents'))];
    default:
      throw new Error(`bop:unclassified:${fact.type}`);
  }
}
export const bopV5NetByCounterparty = bopNetByCounterparty;
