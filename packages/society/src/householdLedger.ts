/**
 * `household-ledger-v1` (W1 Track B): a household's income and expense statement as a
 * deterministic fold over the entries its members' own committed facts produced.
 *
 * The fold reads nothing but the entries and the period; it never ranks a household, gives advice
 * or invents a transfer. Transfers between members are shown with their counterparty, not netted
 * away. Visibility is decided above this module: only the household itself and the manager or
 * accountant it authorised may read the statement (RFC §4 D8, §8 invariant 9).
 */

export const HOUSEHOLD_LEDGER_VERSION = 'household-ledger-v1' as const;
export type HouseholdLedgerVersion = typeof HOUSEHOLD_LEDGER_VERSION;

/** The accounting convention stated with every statement. */
export const HOUSEHOLD_LEDGER_CONVENTION =
  "the ledger folds only this household's committed entries; transfers between members are shown, not netted away";

/** The closed set of household ledger categories. A new category is a new contract version. */
export const HOUSEHOLD_LEDGER_CATEGORIES = [
  'wages',
  'business-income',
  'remittance',
  'grant',
  'interest',
  'consumption',
  'rent',
  'tax',
  'loan-repayment',
  'transfer',
  'spoilage',
] as const;
export type HouseholdLedgerCategory = (typeof HOUSEHOLD_LEDGER_CATEGORIES)[number];

/** Income categories are exactly these; every other category is an expense. */
export const HOUSEHOLD_LEDGER_INCOME_CATEGORIES = [
  'wages',
  'business-income',
  'remittance',
  'grant',
  'interest',
] as const;
export type HouseholdLedgerIncomeCategory = (typeof HOUSEHOLD_LEDGER_INCOME_CATEGORIES)[number];

/** One ledger line as it appears in a statement. */
export type HouseholdLedgerLine = {
  readonly category: HouseholdLedgerCategory;
  readonly amount: number;
  /** A counterparty household or account, when the line moved between two of them. */
  readonly counterpartyId?: string;
};

/** One household's statement over one period. */
export type HouseholdLedger = {
  readonly contract: HouseholdLedgerVersion;
  readonly convention: typeof HOUSEHOLD_LEDGER_CONVENTION;
  readonly householdId: string;
  readonly from: number;
  readonly to: number;
  readonly currency: string;
  readonly income: readonly HouseholdLedgerLine[];
  readonly expense: readonly HouseholdLedgerLine[];
  readonly net: number;
};

/** One committed entry the ledger folds. Amounts are positive magnitudes. */
export type HouseholdLedgerEntry = {
  readonly entryId: string;
  readonly householdId: string;
  readonly at: number;
  readonly category: HouseholdLedgerCategory;
  readonly amount: number;
  readonly counterpartyId?: string;
};

/** The period and identity a fold runs over. */
export type HouseholdLedgerPeriod = {
  readonly householdId: string;
  readonly from: number;
  readonly to: number;
  readonly currency: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isNonNegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** True when a category belongs on the income side of the statement. */
export function isHouseholdIncomeCategory(
  category: HouseholdLedgerCategory,
): category is HouseholdLedgerIncomeCategory {
  return (HOUSEHOLD_LEDGER_INCOME_CATEGORIES as readonly string[]).includes(category);
}

/** Throws `invalid-household-entry:<detail>`. */
export function assertHouseholdLedgerEntry(entry: HouseholdLedgerEntry): void {
  if (!isRecord(entry)) throw new Error('invalid-household-entry:shape');
  if (!isName(entry.entryId)) throw new Error('invalid-household-entry:id');
  if (!isName(entry.householdId)) throw new Error('invalid-household-entry:household');
  if (!isTime(entry.at)) throw new Error('invalid-household-entry:at');
  if (!(HOUSEHOLD_LEDGER_CATEGORIES as readonly string[]).includes(entry.category))
    throw new Error(`invalid-household-entry:category:${String(entry.category)}`);
  if (!isNonNegative(entry.amount)) throw new Error('invalid-household-entry:amount');
  if (entry.counterpartyId !== undefined && !isName(entry.counterpartyId))
    throw new Error('invalid-household-entry:counterparty');
}

/** Throws `invalid-household-ledger:<detail>`. */
export function assertHouseholdLedger(ledger: HouseholdLedger): void {
  const candidate: unknown = ledger;
  if (!isRecord(candidate)) throw new Error('invalid-household-ledger:shape');
  if (ledger.contract !== HOUSEHOLD_LEDGER_VERSION)
    throw new Error(`invalid-household-ledger:contract:${String(ledger.contract)}`);
  if (ledger.convention !== HOUSEHOLD_LEDGER_CONVENTION)
    throw new Error('invalid-household-ledger:convention');
  if (!isName(ledger.householdId)) throw new Error('invalid-household-ledger:household');
  if (!isTime(ledger.from) || !isTime(ledger.to) || ledger.to < ledger.from)
    throw new Error('invalid-household-ledger:period');
  if (!isName(ledger.currency)) throw new Error('invalid-household-ledger:currency');
  const record = candidate;
  if (!Array.isArray(record.income) || !Array.isArray(record.expense))
    throw new Error('invalid-household-ledger:lines');
  for (const line of ledger.income) assertHouseholdLedgerLine(line);
  for (const line of ledger.expense) assertHouseholdLedgerLine(line);
  if (typeof ledger.net !== 'number' || !Number.isFinite(ledger.net))
    throw new Error('invalid-household-ledger:net');
}

function assertHouseholdLedgerLine(line: HouseholdLedgerLine): void {
  if (!(HOUSEHOLD_LEDGER_CATEGORIES as readonly string[]).includes(line.category))
    throw new Error(`invalid-household-ledger:line-category:${String(line.category)}`);
  if (!isNonNegative(line.amount)) throw new Error('invalid-household-ledger:line-amount');
  if (line.counterpartyId !== undefined && !isName(line.counterpartyId))
    throw new Error('invalid-household-ledger:line-counterparty');
}

/**
 * Fold one household's committed entries inside `[from, to]`. Entries of other households and
 * outside the period are ignored after validation. Lines keep the entry order, so a replay of the
 * same facts renders the same statement.
 */
export function foldHouseholdLedger(
  entries: readonly HouseholdLedgerEntry[],
  period: HouseholdLedgerPeriod,
): HouseholdLedger {
  if (!isName(period.householdId)) throw new Error('invalid-household-ledger:household');
  if (!isTime(period.from) || !isTime(period.to) || period.to < period.from)
    throw new Error('invalid-household-ledger:period');
  if (!isName(period.currency)) throw new Error('invalid-household-ledger:currency');
  const income: HouseholdLedgerLine[] = [];
  const expense: HouseholdLedgerLine[] = [];
  for (const entry of entries) {
    assertHouseholdLedgerEntry(entry);
    if (entry.householdId !== period.householdId) continue;
    if (entry.at < period.from || entry.at > period.to) continue;
    const line: HouseholdLedgerLine = {
      category: entry.category,
      amount: entry.amount,
      ...(entry.counterpartyId === undefined ? {} : { counterpartyId: entry.counterpartyId }),
    };
    if (isHouseholdIncomeCategory(entry.category)) income.push(line);
    else expense.push(line);
  }
  const total = (lines: readonly HouseholdLedgerLine[]) =>
    lines.reduce((sum, line) => sum + line.amount, 0);
  return {
    contract: HOUSEHOLD_LEDGER_VERSION,
    convention: HOUSEHOLD_LEDGER_CONVENTION,
    householdId: period.householdId,
    from: period.from,
    to: period.to,
    currency: period.currency,
    income,
    expense,
    net: total(income) - total(expense),
  };
}
