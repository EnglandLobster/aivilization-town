/**
 * The enterprise double-entry ledger contract (RFC W3 §6, W2a base debt).
 *
 * Reports fold only from committed journal entries; an insolvency's asset and liability inventory
 * is read from the same entries. Every entry balances: the sum of debits equals the sum of credits.
 * Wave 0 freezes the account classes, the entry shape and the balance validator; the fold and the
 * profit-and-loss reading arrive with block Ⅰ.
 */

export const ENTERPRISE_LEDGER_VERSION = 'enterprise-ledger-v1' as const;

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
