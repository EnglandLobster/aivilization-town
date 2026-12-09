/**
 * `enterprise-pnl-v1` contract (W1.1): the closed account set of an enterprise profit-and-loss
 * statement. The statement is a deterministic fold over the enterprise's committed entries; this
 * file fixes only its shape and the accounting convention, never a judgement or a recommendation
 * (RFC §4 D8).
 *
 * The first line of a rendered statement names the convention held here: wear is amortised at
 * purchase cost, spoilage is a loss, and taxes are the amounts actually recorded as paid.
 */

export const ENTERPRISE_PNL_VERSION = 'enterprise-pnl-v1' as const;
export type EnterprisePnlVersion = typeof ENTERPRISE_PNL_VERSION;

/** The closed set of PnL lines. A new line is a new contract version. */
export const ENTERPRISE_PNL_ACCOUNTS = [
  'revenue',
  'inputCost',
  'wages',
  'rent',
  'interest',
  'tax',
  'toolWear',
  'spoilage',
] as const;
export type EnterprisePnlAccount = (typeof ENTERPRISE_PNL_ACCOUNTS)[number];

/** The accounting convention stated with every statement. */
export const ENTERPRISE_PNL_CONVENTION =
  'tool wear is amortised at purchase cost; spoilage is a loss; tax is the amount recorded as paid';

/** One enterprise's statement over one period. Amounts are positive magnitudes per line. */
export type EnterprisePnl = {
  readonly contract: EnterprisePnlVersion;
  readonly convention: typeof ENTERPRISE_PNL_CONVENTION;
  readonly enterpriseId: string;
  readonly from: number;
  readonly to: number;
  readonly currency: string;
  readonly revenue: number;
  /** Cost per input good; a good appears at most once. */
  readonly inputCost: readonly { readonly commodity: string; readonly amount: number }[];
  readonly wages: number;
  readonly rent: number;
  readonly interest: number;
  readonly tax: number;
  readonly toolWear: number;
  readonly spoilage: number;
  /** Revenue minus every cost line, as recorded. */
  readonly net: number;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isArrayOf = <T>(value: unknown): value is readonly T[] => Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const isNonNegative = (value: unknown): value is number => isAmount(value) && value >= 0;

/** Throws `invalid-enterprise-pnl:<detail>`. */
export function assertEnterprisePnl(statement: EnterprisePnl): void {
  if (!isRecord(statement)) throw new Error('invalid-enterprise-pnl:shape');
  if (statement.contract !== ENTERPRISE_PNL_VERSION)
    throw new Error(`invalid-enterprise-pnl:contract:${String(statement.contract)}`);
  if (statement.convention !== ENTERPRISE_PNL_CONVENTION)
    throw new Error('invalid-enterprise-pnl:convention');
  if (!isName(statement.enterpriseId)) throw new Error('invalid-enterprise-pnl:enterprise');
  if (!isTime(statement.from) || !isTime(statement.to) || statement.to < statement.from)
    throw new Error('invalid-enterprise-pnl:period');
  if (!isName(statement.currency)) throw new Error('invalid-enterprise-pnl:currency');
  for (const account of ENTERPRISE_PNL_ACCOUNTS)
    if (account !== 'inputCost' && !isNonNegative(statement[account]))
      throw new Error(`invalid-enterprise-pnl:${account}`);
  if (!isArrayOf<{ readonly commodity: string; readonly amount: number }>(statement.inputCost))
    throw new Error('invalid-enterprise-pnl:input-cost');
  const commodities = new Set<string>();
  for (const entry of statement.inputCost) {
    if (!isName(entry.commodity) || !isNonNegative(entry.amount))
      throw new Error('invalid-enterprise-pnl:input-line');
    if (commodities.has(entry.commodity))
      throw new Error(`invalid-enterprise-pnl:duplicate-input:${entry.commodity}`);
    commodities.add(entry.commodity);
  }
  if (!isAmount(statement.net)) throw new Error('invalid-enterprise-pnl:net');
}

/** One committed enterprise entry the statement folds. Amounts are positive magnitudes. */
export type EnterpriseLedgerEntry = {
  readonly entryId: string;
  readonly enterpriseId: string;
  readonly at: number;
  readonly account: EnterprisePnlAccount;
  readonly amount: number;
  /** Present exactly for `inputCost`; a cost line names the good it bought. */
  readonly commodity?: string;
};

/** The period and identity a fold runs over. */
export type EnterprisePnlPeriod = {
  readonly enterpriseId: string;
  readonly from: number;
  readonly to: number;
  readonly currency: string;
};

const isLedgerEntryRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** Throws `invalid-enterprise-entry:<detail>`. */
export function assertEnterpriseLedgerEntry(entry: EnterpriseLedgerEntry): void {
  if (!isLedgerEntryRecord(entry)) throw new Error('invalid-enterprise-entry:shape');
  if (!isName(entry.entryId)) throw new Error('invalid-enterprise-entry:id');
  if (!isName(entry.enterpriseId)) throw new Error('invalid-enterprise-entry:enterprise');
  if (!isTime(entry.at)) throw new Error('invalid-enterprise-entry:at');
  if (!(ENTERPRISE_PNL_ACCOUNTS as readonly string[]).includes(entry.account))
    throw new Error(`invalid-enterprise-entry:account:${String(entry.account)}`);
  if (!isNonNegative(entry.amount)) throw new Error('invalid-enterprise-entry:amount');
  if (entry.account === 'inputCost') {
    if (!isName(entry.commodity)) throw new Error('invalid-enterprise-entry:input-commodity');
  } else if (entry.commodity !== undefined) {
    throw new Error('invalid-enterprise-entry:commodity-on-non-input');
  }
}

/**
 * The deterministic fold over one enterprise's committed entries inside `[from, to]`. It reads
 * nothing but the entries and the period: no clock, no advice, no second ledger. Input costs are
 * grouped per good (a good appears at most once); every other account is summed.
 */
export function foldEnterprisePnl(
  entries: readonly EnterpriseLedgerEntry[],
  period: EnterprisePnlPeriod,
): EnterprisePnl {
  if (!isName(period.enterpriseId)) throw new Error('invalid-enterprise-pnl:enterprise');
  if (!isTime(period.from) || !isTime(period.to) || period.to < period.from)
    throw new Error('invalid-enterprise-pnl:period');
  if (!isName(period.currency)) throw new Error('invalid-enterprise-pnl:currency');
  const totals: Record<Exclude<EnterprisePnlAccount, 'inputCost'>, number> = {
    revenue: 0,
    wages: 0,
    rent: 0,
    interest: 0,
    tax: 0,
    toolWear: 0,
    spoilage: 0,
  };
  const inputCost = new Map<string, number>();
  for (const entry of entries) {
    assertEnterpriseLedgerEntry(entry);
    if (entry.enterpriseId !== period.enterpriseId) continue;
    if (entry.at < period.from || entry.at > period.to) continue;
    if (entry.account === 'inputCost') {
      const commodity = entry.commodity!;
      inputCost.set(commodity, (inputCost.get(commodity) ?? 0) + entry.amount);
    } else {
      totals[entry.account] += entry.amount;
    }
  }
  const inputLines = [...inputCost.entries()]
    .sort(([a], [b]) => a.localeCompare(b, 'en'))
    .map(([commodity, amount]) => ({ commodity, amount }));
  const cost =
    inputLines.reduce((sum, line) => sum + line.amount, 0) +
    totals.wages +
    totals.rent +
    totals.interest +
    totals.tax +
    totals.toolWear +
    totals.spoilage;
  return {
    contract: ENTERPRISE_PNL_VERSION,
    convention: ENTERPRISE_PNL_CONVENTION,
    enterpriseId: period.enterpriseId,
    from: period.from,
    to: period.to,
    currency: period.currency,
    revenue: totals.revenue,
    inputCost: inputLines,
    wages: totals.wages,
    rent: totals.rent,
    interest: totals.interest,
    tax: totals.tax,
    toolWear: totals.toolWear,
    spoilage: totals.spoilage,
    net: totals.revenue - cost,
  };
}

/** The sum of every cost line plus input cost; a negative `net` means the period lost money. */
export function enterprisePnlCostTotal(statement: EnterprisePnl): number {
  return (
    statement.inputCost.reduce((sum, entry) => sum + entry.amount, 0) +
    statement.wages +
    statement.rent +
    statement.interest +
    statement.tax +
    statement.toolWear +
    statement.spoilage
  );
}
