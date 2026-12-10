/**
 * The enterprise double-entry ledger (RFC W3 §6 base debt `report-entry-ledger-not-committed`).
 *
 * Every entry balances and names the committed facts it records. Reports are folds of entries and
 * nothing else: the balance sheet (assets = liabilities + equity, with the period's profit inside
 * equity), the income statement over a window, and the insolvency inventory (the assets and the
 * per-creditor liabilities an administrator starts from). A sub-account names a counterparty after
 * a slash (`loans-payable/lender-1`); its class is the class of the chart account before the slash.
 */
import {
  ENTERPRISE_LEDGER_VERSION,
  assertJournalEntry,
  type JournalEntry,
  type LedgerAccountClass,
  type LedgerBalanceSheet,
  type LedgerChart,
} from './contracts';

/** The chart every enterprise ledger runs on in v1. */
export const DEFAULT_ENTERPRISE_CHART: LedgerChart = {
  version: ENTERPRISE_LEDGER_VERSION,
  accounts: [
    { accountId: 'cash', name: 'Cash', class: 'asset' },
    { accountId: 'custody-held', name: 'Cash held in court custody', class: 'asset' },
    { accountId: 'inventory', name: 'Inventory', class: 'asset' },
    { accountId: 'receivables', name: 'Receivables', class: 'asset' },
    { accountId: 'equipment', name: 'Equipment', class: 'asset' },
    { accountId: 'payables', name: 'Trade payables', class: 'liability' },
    { accountId: 'wages-payable', name: 'Wages payable', class: 'liability' },
    { accountId: 'loans-payable', name: 'Loans payable', class: 'liability' },
    { accountId: 'tax-payable', name: 'Tax payable', class: 'liability' },
    { accountId: 'owner-loans', name: 'Owner loans', class: 'liability' },
    { accountId: 'equity', name: 'Owner equity', class: 'equity' },
    { accountId: 'sales', name: 'Sales', class: 'revenue' },
    { accountId: 'other-income', name: 'Other income', class: 'revenue' },
    { accountId: 'cost-of-goods', name: 'Cost of goods', class: 'expense' },
    { accountId: 'wages-expense', name: 'Wages', class: 'expense' },
    { accountId: 'rent-expense', name: 'Rent', class: 'expense' },
    { accountId: 'interest-expense', name: 'Interest', class: 'expense' },
    { accountId: 'other-expense', name: 'Other expense', class: 'expense' },
  ],
};

export type EnterpriseLedger = {
  readonly enterpriseId: string;
  readonly entries: readonly JournalEntry[];
};

export type LedgerDecision<T> =
  | { readonly accepted: true; readonly value: T }
  | { readonly accepted: false; readonly reason: string };

/** The chart account a (sub-)account belongs to. */
export function chartAccountOf(accountId: string): string {
  const slash = accountId.indexOf('/');
  return slash < 0 ? accountId : accountId.slice(0, slash);
}

/** The counterparty a sub-account names, if any. */
export function counterpartyOf(accountId: string): string | undefined {
  const slash = accountId.indexOf('/');
  return slash < 0 ? undefined : accountId.slice(slash + 1) || undefined;
}

function classOf(chart: LedgerChart, accountId: string): LedgerAccountClass | undefined {
  return chart.accounts.find((account) => account.accountId === chartAccountOf(accountId))?.class;
}

/** Post one entry: it balances, names facts, uses chart accounts and is not a duplicate. */
export function decideJournalPosting(
  ledger: EnterpriseLedger,
  entry: JournalEntry,
  chart: LedgerChart = DEFAULT_ENTERPRISE_CHART,
): LedgerDecision<JournalEntry> {
  try {
    assertJournalEntry(entry);
  } catch (error) {
    return {
      accepted: false,
      reason:
        error instanceof Error ? error.message.replace(/^invalid-journal-entry:/, '') : 'entry',
    };
  }
  if (entry.enterpriseId !== ledger.enterpriseId) return { accepted: false, reason: 'enterprise' };
  for (const line of entry.lines)
    if (classOf(chart, line.accountId) === undefined)
      return { accepted: false, reason: `unknown-account:${line.accountId}` };
  if (ledger.entries.some((existing) => existing.entryId === entry.entryId))
    return { accepted: false, reason: 'duplicate-entry' };
  const last = ledger.entries.at(-1);
  if (last !== undefined && entry.at < last.at) return { accepted: false, reason: 'out-of-order' };
  return { accepted: true, value: entry };
}

/** Pure applier. */
export function applyJournalEntry(ledger: EnterpriseLedger, entry: JournalEntry): EnterpriseLedger {
  return { ...ledger, entries: [...ledger.entries, entry] };
}

/** Signed balance per account (debit positive), over entries up to `at` inclusive. */
export function foldLedgerBalances(
  entries: readonly JournalEntry[],
  at = Number.POSITIVE_INFINITY,
  from = Number.NEGATIVE_INFINITY,
): Readonly<Record<string, number>> {
  const balances: Record<string, number> = {};
  for (const entry of entries) {
    if (entry.at > at || entry.at < from) continue;
    for (const line of entry.lines)
      balances[line.accountId] =
        (balances[line.accountId] ?? 0) + (line.side === 'debit' ? line.amount : -line.amount);
  }
  return balances;
}

function sumByClass(
  chart: LedgerChart,
  balances: Readonly<Record<string, number>>,
  accountClass: LedgerAccountClass,
): number {
  let sum = 0;
  for (const [accountId, balance] of Object.entries(balances))
    if (classOf(chart, accountId) === accountClass) sum += balance;
  return sum;
}

/**
 * The balance sheet folded from entries: assets are debit-normal; liabilities and equity are
 * credit-normal; profit to date (revenue − expense) sits inside equity, so the sheet always
 * balances when every entry did.
 */
export function foldBalanceSheet(
  ledger: EnterpriseLedger,
  at: number,
  chart: LedgerChart = DEFAULT_ENTERPRISE_CHART,
): LedgerBalanceSheet {
  const balances = foldLedgerBalances(ledger.entries, at);
  const assets = sumByClass(chart, balances, 'asset');
  const liabilities = -sumByClass(chart, balances, 'liability');
  const profit = -sumByClass(chart, balances, 'revenue') - sumByClass(chart, balances, 'expense');
  const equity = -sumByClass(chart, balances, 'equity') + profit;
  return { enterpriseId: ledger.enterpriseId, at, assets, liabilities, equity };
}

/** Revenue, expense and profit of the entries inside [from, to]. */
export function foldIncomeStatement(
  ledger: EnterpriseLedger,
  from: number,
  to: number,
  chart: LedgerChart = DEFAULT_ENTERPRISE_CHART,
): { readonly revenue: number; readonly expense: number; readonly profit: number } {
  const balances = foldLedgerBalances(ledger.entries, to, from);
  const revenue = -sumByClass(chart, balances, 'revenue');
  const expense = sumByClass(chart, balances, 'expense');
  return { revenue, expense, profit: revenue - expense };
}

export type InsolvencyInventory = {
  readonly assets: readonly { readonly accountId: string; readonly amount: number }[];
  readonly liabilities: readonly {
    readonly accountId: string;
    readonly counterpartyId?: string;
    readonly amount: number;
  }[];
  readonly totalAssets: number;
  readonly totalLiabilities: number;
};

/** The administrator's starting inventory: assets and per-creditor liabilities, from entries only. */
export function insolvencyInventoryFromLedger(
  ledger: EnterpriseLedger,
  at: number,
  chart: LedgerChart = DEFAULT_ENTERPRISE_CHART,
): InsolvencyInventory {
  const balances = foldLedgerBalances(ledger.entries, at);
  const ids = Object.keys(balances).sort();
  const assets = ids
    .filter((id) => classOf(chart, id) === 'asset' && Math.abs(balances[id]!) > 1e-9)
    .map((accountId) => ({ accountId, amount: balances[accountId]! }));
  const liabilities = ids
    .filter((id) => classOf(chart, id) === 'liability' && Math.abs(balances[id]!) > 1e-9)
    .map((accountId) => {
      const counterpartyId = counterpartyOf(accountId);
      return {
        accountId,
        ...(counterpartyId === undefined ? {} : { counterpartyId }),
        amount: -balances[accountId]!,
      };
    });
  return {
    assets,
    liabilities,
    totalAssets: assets.reduce((sum, line) => sum + line.amount, 0),
    totalLiabilities: liabilities.reduce((sum, line) => sum + line.amount, 0),
  };
}
