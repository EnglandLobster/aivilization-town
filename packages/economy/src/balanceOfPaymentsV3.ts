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

/** Runtime defence keeps a typed array typed: `Array.isArray` alone widens to `any[]`. */
function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}
