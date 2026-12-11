/**
 * `balance-of-payments-v4`: the financial account (W4 Wave 0, RFC W4 §5 and §7).
 *
 * v2 and v3 stay untouched. v4 adds the three financial-account classes W4 needs, kept apart from
 * every current transfer: the W3 outside public debt (recorded as a transfer before v4; v6 reads
 * those flows back as financial on the read side), the outside lender-of-last-resort window and the
 * outside deposit-insurance fund. A window draw and an insurance payout are boundary inflows, never
 * minting (BC1). Types and structural validation only.
 */

export const BALANCE_OF_PAYMENTS_V4_VERSION = 'balance-of-payments-v4' as const;
export type BalanceOfPaymentsV4Version = typeof BALANCE_OF_PAYMENTS_V4_VERSION;

/** The financial-account classes this contract adds (RFC W4 §5 money-flow subjects). */
export const BOP_V4_FINANCIAL_CATEGORIES = [
  'financial:public-debt',
  'financial:lender-of-last-resort',
  'financial:deposit-insurance',
] as const;
export type BopV4FinancialCategory = (typeof BOP_V4_FINANCIAL_CATEGORIES)[number];

/** One financial-account flow, in integer cents (RFC W4 D2). */
export type BopV4Flow = {
  readonly version: typeof BALANCE_OF_PAYMENTS_V4_VERSION;
  readonly category: BopV4FinancialCategory;
  readonly direction: 'inflow' | 'outflow';
  readonly amountCents: number;
  readonly fromId: string;
  readonly toId: string;
  /** The instrument the flow settles: a bond, a window draw or an insurance account. */
  readonly instrumentId: string;
  readonly at: number;
};

export type BalanceOfPaymentsV4Terms = {
  readonly version: typeof BALANCE_OF_PAYMENTS_V4_VERSION;
  readonly categories: readonly BopV4FinancialCategory[];
};

const isList = (value: unknown): boolean => Array.isArray(value);
const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !isList(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

/** Throws `invalid-bop-v4-flow:<detail>`. */
export function assertBopV4Flow(flow: BopV4Flow): void {
  if (!isRecord(flow)) throw new Error('invalid-bop-v4-flow:shape');
  if (flow.version !== BALANCE_OF_PAYMENTS_V4_VERSION)
    throw new Error('invalid-bop-v4-flow:version');
  if (!(BOP_V4_FINANCIAL_CATEGORIES as readonly string[]).includes(flow.category))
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

/** Throws `invalid-bop-v4-terms:<detail>`. */
export function assertBalanceOfPaymentsV4Terms(terms: BalanceOfPaymentsV4Terms): void {
  if (!isRecord(terms)) throw new Error('invalid-bop-v4-terms:shape');
  if (terms.version !== BALANCE_OF_PAYMENTS_V4_VERSION)
    throw new Error('invalid-bop-v4-terms:version');
  if (
    !isList(terms.categories) ||
    new Set(terms.categories).size !== terms.categories.length ||
    !terms.categories.every((category) =>
      (BOP_V4_FINANCIAL_CATEGORIES as readonly string[]).includes(category),
    )
  )
    throw new Error('invalid-bop-v4-terms:categories');
}
