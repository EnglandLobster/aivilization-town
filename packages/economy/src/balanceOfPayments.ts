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

const isNonNegativeAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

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
