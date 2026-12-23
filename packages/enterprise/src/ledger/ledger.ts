/**
 * The enterprise double-entry ledger (RFC W3 §6 base debt `report-entry-ledger-not-committed`).
 *
 * Every entry balances and names the committed facts it records. Reports are folds of entries and
 * nothing else: the balance sheet (assets = liabilities + equity, with the period's profit inside
 * equity), the income statement over a window, and the insolvency inventory (the assets and the
 * per-creditor liabilities an administrator starts from). A sub-account names a counterparty after
 * a slash (`loans-payable/lender-1`); its class is the class of the chart account before the slash.
 */
import { ENTERPRISE_LEDGER_VERSION, type JournalEntry } from './contracts';
