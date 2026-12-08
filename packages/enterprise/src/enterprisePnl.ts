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
