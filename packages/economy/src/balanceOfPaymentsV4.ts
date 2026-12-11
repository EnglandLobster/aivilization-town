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

// ---------------------------------------------------------------------------------------------
// W4 block Ⅰ: the v4 classifier. It reads one committed transaction and returns its financial-
// account flows; everything else stays with the v2/v3 classification (current account). The W3
// outside public debt (`outside:port` subscriptions, payments to outside holders, the upper level's
// receivership advance and repayment) was booked as a transfer before v4; v4 reads it as
// `financial:public-debt` (the write side never changes). The two W4 outside counterparts are named
// accounts, so the classification is data, not a heuristic.
// ---------------------------------------------------------------------------------------------

/** The outside lender-of-last-resort window's account (`bank-liquidity-v1`). */
export const LENDER_OF_LAST_RESORT_ACCOUNT_ID = 'external:lender-of-last-resort' as const;
/** The outside deposit-insurance fund's account (`deposit-insurance-v1`). */
export const DEPOSIT_INSURANCE_FUND_ACCOUNT_ID = 'external:deposit-insurance-fund' as const;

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
export function bopV4CategoryOf(
  reason: string,
  outsideAccountId: string,
): BopV4FinancialCategory | undefined {
  if (outsideAccountId === LENDER_OF_LAST_RESORT_ACCOUNT_ID)
    return 'financial:lender-of-last-resort';
  if (outsideAccountId === DEPOSIT_INSURANCE_FUND_ACCOUNT_ID) return 'financial:deposit-insurance';
  if (PUBLIC_DEBT_REASONS.includes(reason) && outsideAccountId.includes('outside:'))
    return 'financial:public-debt';
  return undefined;
}

/**
 * The v4 financial flows of one transaction, in integer cents (yuan × 100, rounded to the cent).
 * Each outside entry becomes one flow: credited outside is an outflow, debited outside an inflow.
 */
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
    const category = bopV4CategoryOf(transaction.reason, entry.account.accountId);
    if (category === undefined) continue;
    const amountCents = Math.round(Math.abs(entry.amount) * 100);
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

/** Net financial-account inflow by category over a list of flows (inflow positive). */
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
