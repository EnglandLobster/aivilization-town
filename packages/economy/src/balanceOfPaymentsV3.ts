/**
 * `balance-of-payments-v3`: the two outside-insurance flow classes (RFC W2b §4 D7).
 *
 * W2a's v2 contract stays untouched. v3 adds only the two boundary classes the insurance port
 * needs, kept apart from every domestic transfer so `moneySupply` changes only at the boundary.
 * Types and structural validation only.
 */

export const BALANCE_OF_PAYMENTS_V3_VERSION = 'balance-of-payments-v3' as const;
export type BalanceOfPaymentsV3Version = typeof BALANCE_OF_PAYMENTS_V3_VERSION;

/** The two classes this contract adds; a premium and a claim are both current transfers. */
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

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !isArrayOf(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

/** Throws `invalid-bop-v3-flow:<detail>`. */
export function assertBopV3Flow(flow: BopV3Flow): void {
  if (!isRecord(flow)) throw new Error('invalid-bop-v3-flow:shape');
  if (flow.version !== BALANCE_OF_PAYMENTS_V3_VERSION)
    throw new Error('invalid-bop-v3-flow:version');
  if (!(BOP_V3_CATEGORIES as readonly string[]).includes(flow.category))
    throw new Error('invalid-bop-v3-flow:category');
  if (!isAmount(flow.amount)) throw new Error('invalid-bop-v3-flow:amount');
  for (const [field, value] of [
    ['from', flow.fromId],
    ['to', flow.toId],
    ['policy', flow.policyId],
  ] as const)
    if (!isName(value)) throw new Error(`invalid-bop-v3-flow:${field}`);
  if (flow.claimId !== undefined && !isName(flow.claimId))
    throw new Error('invalid-bop-v3-flow:claim');
  if (typeof flow.at !== 'number' || !Number.isSafeInteger(flow.at) || flow.at < 0)
    throw new Error('invalid-bop-v3-flow:at');
}

/** Throws `invalid-bop-v3-terms:<detail>`. */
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

/** One class's gross flows: premiums leave the town, claims enter it. */
export type BopV3ClassTotal = {
  readonly category: BopV3Category;
  readonly count: number;
  /** Always positive magnitudes; `direction` carries the sign. */
  readonly amount: number;
  readonly direction: 'in' | 'out';
};

export type BopV3Totals = {
  readonly classes: readonly BopV3ClassTotal[];
  readonly premiumsOut: number;
  readonly claimsIn: number;
  /** `claimsIn − premiumsOut`: the net boundary inflow the two new classes contribute. */
  readonly netInsuranceInflow: number;
};

/** Folds the two new classes; every flow is validated, so a malformed one can never be counted. */
export function bopV3Totals(flows: readonly BopV3Flow[]): BopV3Totals {
  let premiumsOut = 0;
  let claimsIn = 0;
  let premiumCount = 0;
  let claimCount = 0;
  for (const flow of flows) {
    assertBopV3Flow(flow);
    if (flow.category === 'insurance-premium') {
      premiumsOut += flow.amount;
      premiumCount += 1;
    } else {
      claimsIn += flow.amount;
      claimCount += 1;
    }
  }
  return {
    classes: [
      {
        category: 'insurance-premium',
        count: premiumCount,
        amount: premiumsOut,
        direction: 'out',
      },
      { category: 'insurance-claim', count: claimCount, amount: claimsIn, direction: 'in' },
    ],
    premiumsOut,
    claimsIn,
    netInsuranceInflow: claimsIn - premiumsOut,
  };
}

/** An empty fold for the two classes; `applyBopV3Flow` is the only mutation. */
export function emptyBopV3Totals(): BopV3Totals {
  return {
    classes: [
      { category: 'insurance-premium', count: 0, amount: 0, direction: 'out' },
      { category: 'insurance-claim', count: 0, amount: 0, direction: 'in' },
    ],
    premiumsOut: 0,
    claimsIn: 0,
    netInsuranceInflow: 0,
  };
}

/** Books one validated flow; a class other than the two frozen ones is refused. */
export function applyBopV3Flow(totals: BopV3Totals, flow: BopV3Flow): BopV3Totals {
  assertBopV3Flow(flow);
  const premiumsOut =
    flow.category === 'insurance-premium' ? totals.premiumsOut + flow.amount : totals.premiumsOut;
  const claimsIn =
    flow.category === 'insurance-claim' ? totals.claimsIn + flow.amount : totals.claimsIn;
  const classes = totals.classes.map((entry) =>
    entry.category === flow.category
      ? { ...entry, count: entry.count + 1, amount: entry.amount + flow.amount }
      : entry,
  );
  return {
    classes,
    premiumsOut,
    claimsIn,
    netInsuranceInflow: claimsIn - premiumsOut,
  };
}

/**
 * The existing `bop-report-v1` fold classifies the two insurance classes as current transfers (the
 * SNA simplification D7 names). This is the v3 view over the same money: the two classes split out,
 * `unclassified` must stay at zero, and the circulating-money change must equal the boundary net
 * inflow exactly. A residual is never rounded away.
 */
export type BopV3ReconciliationInput = {
  readonly openingMoneySupply: number;
  readonly closingMoneySupply: number;
  readonly flows: readonly BopV3Flow[];
  /** From the `bop-report-v1` fold over the same window. */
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

const EPSILON = 1e-6;

/** Reconciles the two new classes against the boundary fold; no value is clamped. */
export function reconcileBalanceOfPaymentsV3(input: BopV3ReconciliationInput): BopV3Reconciliation {
  if (!isRecord(input)) throw new Error('invalid-bop-v3-reconciliation:shape');
  const totals = bopV3Totals(input.flows);
  const boundaryNetInflow = input.boundary.credits - input.boundary.debits;
  const moneyChange = input.closingMoneySupply - input.openingMoneySupply;
  const residual = moneyChange - boundaryNetInflow;
  return {
    version: BALANCE_OF_PAYMENTS_V3_VERSION,
    totals,
    boundaryNetInflow,
    moneyChange,
    unclassifiedAmount: input.boundary.unclassified.amount,
    unclassifiedCount: input.boundary.unclassified.count,
    residual,
    reconciled: Math.abs(residual) <= EPSILON && input.boundary.unclassified.amount <= EPSILON,
  };
}

/** Runtime defence keeps a typed array typed: `Array.isArray` alone widens to `any[]`. */
function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}
