/**
 * The enterprise double-entry ledger contract (RFC W3 §6, W2a base debt).
 *
 * Reports fold only from committed journal entries; an insolvency's asset and liability inventory
 * is read from the same entries. Every entry balances: the sum of debits equals the sum of credits.
 * Wave 0 freezes the account classes, the entry shape and the balance validator; the fold and the
 * profit-and-loss reading arrive with block Ⅰ.
 */

export const ENTERPRISE_LEDGER_VERSION = 'enterprise-ledger-v1' as const;
export type EnterpriseLedgerVersion = typeof ENTERPRISE_LEDGER_VERSION;

/** The five account classes a chart may use. */
export const LEDGER_ACCOUNT_CLASSES = [
  'asset',
  'liability',
  'equity',
  'revenue',
  'expense',
] as const;
export type LedgerAccountClass = (typeof LEDGER_ACCOUNT_CLASSES)[number];

export type LedgerLine = {
  readonly accountId: string;
  readonly side: 'debit' | 'credit';
  readonly amount: number;
};

/** One committed journal entry; `factRefs` names the committed facts it records. */
export type JournalEntry = {
  readonly version: typeof ENTERPRISE_LEDGER_VERSION;
  readonly entryId: string;
  readonly enterpriseId: string;
  readonly at: number;
  readonly lines: readonly LedgerLine[];
  readonly factRefs: readonly string[];
};

/** The chart of accounts an enterprise runs on. */
export type LedgerChart = {
  readonly version: typeof ENTERPRISE_LEDGER_VERSION;
  readonly accounts: readonly {
    readonly accountId: string;
    readonly name: string;
    readonly class: LedgerAccountClass;
  }[];
};

/** The reading a report folds from entries; never stored as a second truth. */
export type LedgerBalanceSheet = {
  readonly enterpriseId: string;
  readonly at: number;
  readonly assets: number;
  readonly liabilities: number;
  readonly equity: number;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isArrayOf = <T>(value: unknown): value is readonly T[] => Array.isArray(value);

/** Throws `invalid-journal-entry:<detail>`; debits and credits must match exactly. */
export function assertJournalEntry(entry: JournalEntry, chart?: LedgerChart): void {
  if (!isRecord(entry)) throw new Error('invalid-journal-entry:shape');
  if (entry.version !== ENTERPRISE_LEDGER_VERSION) throw new Error('invalid-journal-entry:version');
  if (!isName(entry.entryId) || !isName(entry.enterpriseId))
    throw new Error('invalid-journal-entry:identity');
  if (!isTime(entry.at)) throw new Error('invalid-journal-entry:at');
  if (!isArrayOf<LedgerLine>(entry.lines) || entry.lines.length < 2)
    throw new Error('invalid-journal-entry:lines');
  if (
    !isArrayOf<string>(entry.factRefs) ||
    entry.factRefs.length === 0 ||
    !entry.factRefs.every(isName)
  )
    throw new Error('invalid-journal-entry:fact-refs');
  let debits = 0;
  let credits = 0;
  const known = chart === undefined ? undefined : new Set(chart.accounts.map((a) => a.accountId));
  for (const line of entry.lines) {
    if (!isRecord(line) || !isName(line.accountId))
      throw new Error('invalid-journal-entry:account');
    if (line.side !== 'debit' && line.side !== 'credit')
      throw new Error('invalid-journal-entry:side');
    if (!isAmount(line.amount)) throw new Error('invalid-journal-entry:amount');
    if (known !== undefined && !known.has(line.accountId))
      throw new Error(`invalid-journal-entry:unknown-account:${line.accountId}`);
    if (line.side === 'debit') debits += line.amount;
    else credits += line.amount;
  }
  if (Math.abs(debits - credits) > 1e-9) throw new Error('invalid-journal-entry:unbalanced');
}

/** Throws `invalid-ledger-chart:<detail>`. */
export function assertLedgerChart(chart: LedgerChart): void {
  if (!isRecord(chart)) throw new Error('invalid-ledger-chart:shape');
  if (chart.version !== ENTERPRISE_LEDGER_VERSION) throw new Error('invalid-ledger-chart:version');
  if (!isArrayOf<LedgerChart['accounts'][number]>(chart.accounts) || chart.accounts.length === 0)
    throw new Error('invalid-ledger-chart:accounts');
  const seen = new Set<string>();
  for (const account of chart.accounts) {
    if (!isName(account.accountId) || !isName(account.name))
      throw new Error('invalid-ledger-chart:account');
    if (seen.has(account.accountId)) throw new Error('invalid-ledger-chart:duplicate-account');
    seen.add(account.accountId);
    if (!(LEDGER_ACCOUNT_CLASSES as readonly string[]).includes(account.class))
      throw new Error('invalid-ledger-chart:class');
  }
}
