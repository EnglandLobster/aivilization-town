import { describe, expect, test } from 'vitest';
import {
  applyJournalEntry,
  decideJournalPosting,
  foldBalanceSheet,
  foldIncomeStatement,
  insolvencyInventoryFromLedger,
  type EnterpriseLedger,
} from './ledger';
import type { JournalEntry } from './contracts';

const entry = (entryId: string, at: number, lines: JournalEntry['lines']): JournalEntry => ({
  version: 'enterprise-ledger-v1',
  entryId,
  enterpriseId: 'firm',
  at,
  lines,
  factRefs: [`fact:${entryId}`],
});

describe('enterprise double-entry ledger', () => {
  test('only balanced entries on chart accounts post, in time order, once', () => {
    const empty: EnterpriseLedger = { enterpriseId: 'firm', entries: [] };
    const opening = entry('e1', 10, [
      { accountId: 'cash', side: 'debit', amount: 1_000 },
      { accountId: 'equity', side: 'credit', amount: 1_000 },
    ]);
    expect(
      decideJournalPosting(empty, {
        ...opening,
        lines: [opening.lines[0]!, { ...opening.lines[1]!, amount: 900 }],
      }),
    ).toEqual({ accepted: false, reason: 'unbalanced' });
    expect(
      decideJournalPosting(empty, {
        ...opening,
        lines: [opening.lines[0]!, { accountId: 'mystery', side: 'credit', amount: 1_000 }],
      }),
    ).toEqual({ accepted: false, reason: 'unknown-account:mystery' });
    const ledger = applyJournalEntry(empty, opening);
    expect(decideJournalPosting(ledger, opening)).toEqual({
      accepted: false,
      reason: 'duplicate-entry',
    });
    expect(decideJournalPosting(ledger, entry('e0', 5, opening.lines))).toEqual({
      accepted: false,
      reason: 'out-of-order',
    });
  });

  test('statements fold from entries only and the balance sheet always balances', () => {
    let ledger: EnterpriseLedger = { enterpriseId: 'firm', entries: [] };
    for (const posted of [
      entry('e1', 10, [
        { accountId: 'cash', side: 'debit', amount: 1_000 },
        { accountId: 'loans-payable/bank-1', side: 'credit', amount: 600 },
        { accountId: 'equity', side: 'credit', amount: 400 },
      ]),
      entry('e2', 20, [
        { accountId: 'cash', side: 'debit', amount: 300 },
        { accountId: 'sales', side: 'credit', amount: 300 },
      ]),
      entry('e3', 30, [
        { accountId: 'wages-expense', side: 'debit', amount: 120 },
        { accountId: 'wages-payable/worker-1', side: 'credit', amount: 120 },
      ]),
    ])
      ledger = applyJournalEntry(ledger, posted);
    const sheet = foldBalanceSheet(ledger, 40);
    expect(sheet).toEqual({
      enterpriseId: 'firm',
      at: 40,
      assets: 1_300,
      liabilities: 720,
      equity: 580,
    });
    expect(sheet.assets).toBe(sheet.liabilities + sheet.equity);
    expect(foldIncomeStatement(ledger, 15, 40)).toEqual({
      revenue: 300,
      expense: 120,
      profit: 180,
    });
    const inventory = insolvencyInventoryFromLedger(ledger, 40);
    expect(inventory.liabilities).toEqual([
      { accountId: 'loans-payable/bank-1', counterpartyId: 'bank-1', amount: 600 },
      { accountId: 'wages-payable/worker-1', counterpartyId: 'worker-1', amount: 120 },
    ]);
    expect(inventory.totalAssets).toBe(1_300);
  });
});
