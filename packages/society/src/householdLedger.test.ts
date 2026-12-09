import { describe, expect, test } from 'vitest';
import {
  assertHouseholdLedger,
  assertHouseholdLedgerEntry,
  foldHouseholdLedger,
  HOUSEHOLD_LEDGER_CONVENTION,
  isHouseholdIncomeCategory,
  type HouseholdLedgerEntry,
} from './householdLedger';

const entry = (patch: Partial<HouseholdLedgerEntry> = {}): HouseholdLedgerEntry => ({
  entryId: 'e1',
  householdId: 'h1',
  at: 10,
  category: 'wages',
  amount: 100,
  ...patch,
});

describe('household ledger fold', () => {
  test('folds only this household and this period, hand-computed', () => {
    const entries: HouseholdLedgerEntry[] = [
      entry({ entryId: 'wage', category: 'wages', amount: 120 }),
      entry({ entryId: 'shop', category: 'business-income', amount: 30 }),
      entry({ entryId: 'eat', category: 'consumption', amount: 20 }),
      entry({ entryId: 'rent', category: 'rent', amount: 15 }),
      entry({ entryId: 'tax', category: 'tax', amount: 5 }),
      entry({ entryId: 'gift', category: 'transfer', amount: 25, counterpartyId: 'h2' }),
      entry({ entryId: 'other-house', householdId: 'h2', category: 'wages', amount: 999 }),
      entry({ entryId: 'outside', at: 99, category: 'wages', amount: 999 }),
    ];
    const ledger = foldHouseholdLedger(entries, {
      householdId: 'h1',
      from: 0,
      to: 50,
      currency: 'CNY',
    });
    expect(ledger).toMatchObject({
      contract: 'household-ledger-v1',
      convention: HOUSEHOLD_LEDGER_CONVENTION,
      householdId: 'h1',
      from: 0,
      to: 50,
      currency: 'CNY',
    });
    expect(ledger.income.map((line) => line.category)).toEqual(['wages', 'business-income']);
    expect(ledger.expense.map((line) => line.category)).toEqual([
      'consumption',
      'rent',
      'tax',
      'transfer',
    ]);
    expect(ledger.income.reduce((sum, line) => sum + line.amount, 0)).toBe(150);
    expect(ledger.expense.reduce((sum, line) => sum + line.amount, 0)).toBe(65);
    expect(ledger.net).toBe(85);
    expect(ledger.expense.at(-1)?.counterpartyId).toBe('h2');
    expect(() => assertHouseholdLedger(ledger)).not.toThrow();
  });

  test('income categories are a closed set and every other category is an expense', () => {
    expect(isHouseholdIncomeCategory('wages')).toBe(true);
    expect(isHouseholdIncomeCategory('remittance')).toBe(true);
    expect(isHouseholdIncomeCategory('consumption')).toBe(false);
    expect(isHouseholdIncomeCategory('spoilage')).toBe(false);
  });

  test('entries validate their amount, category and counterparty', () => {
    expect(() => assertHouseholdLedgerEntry(entry())).not.toThrow();
    expect(() => assertHouseholdLedgerEntry(entry({ amount: -1 }))).toThrow('amount');
    expect(() => assertHouseholdLedgerEntry(entry({ category: 'gift' as never }))).toThrow(
      'category',
    );
    expect(() => assertHouseholdLedgerEntry(entry({ counterpartyId: '' }))).toThrow('counterparty');
    expect(() =>
      foldHouseholdLedger([], { householdId: '', from: 0, to: 1, currency: 'CNY' }),
    ).toThrow('household');
    expect(() =>
      foldHouseholdLedger([], { householdId: 'h1', from: 2, to: 1, currency: 'CNY' }),
    ).toThrow('period');
  });

  test('a ledger with an unknown line category is refused', () => {
    expect(() =>
      assertHouseholdLedger({
        contract: 'household-ledger-v1',
        convention: HOUSEHOLD_LEDGER_CONVENTION,
        householdId: 'h1',
        from: 0,
        to: 1,
        currency: 'CNY',
        income: [{ category: 'gift' as never, amount: 1 }],
        expense: [],
        net: 1,
      }),
    ).toThrow('line-category');
  });
});
