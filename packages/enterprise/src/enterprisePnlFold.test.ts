import { describe, expect, test } from 'vitest';
import {
  assertEnterpriseLedgerEntry,
  foldEnterprisePnl,
  type EnterpriseLedgerEntry,
} from './enterprisePnl';

const entry = (patch: Partial<EnterpriseLedgerEntry> = {}): EnterpriseLedgerEntry => ({
  entryId: 'e1',
  enterpriseId: 'ent-1',
  at: 10,
  account: 'revenue',
  amount: 100,
  ...patch,
});

describe('enterprise PnL fold', () => {
  test('folds one enterprise and period into the closed account set, hand-computed', () => {
    const entries: EnterpriseLedgerEntry[] = [
      entry({ entryId: 'sale', account: 'revenue', amount: 500 }),
      entry({ entryId: 'grain', account: 'inputCost', commodity: 'Wheat', amount: 120 }),
      entry({ entryId: 'salt', account: 'inputCost', commodity: 'Salt', amount: 30 }),
      entry({ entryId: 'grain-again', account: 'inputCost', commodity: 'Wheat', amount: 20 }),
      entry({ entryId: 'wages', account: 'wages', amount: 200 }),
      entry({ entryId: 'rent', account: 'rent', amount: 40 }),
      entry({ entryId: 'interest', account: 'interest', amount: 10 }),
      entry({ entryId: 'tax', account: 'tax', amount: 15 }),
      entry({ entryId: 'wear', account: 'toolWear', amount: 5 }),
      entry({ entryId: 'spoil', account: 'spoilage', amount: 8 }),
      entry({ entryId: 'other', enterpriseId: 'ent-2', account: 'revenue', amount: 999 }),
      entry({ entryId: 'old', at: 99, account: 'revenue', amount: 999 }),
    ];
    const statement = foldEnterprisePnl(entries, {
      enterpriseId: 'ent-1',
      from: 0,
      to: 50,
      currency: 'CNY',
    });
    expect(statement).toMatchObject({
      contract: 'enterprise-pnl-v1',
      enterpriseId: 'ent-1',
      from: 0,
      to: 50,
      currency: 'CNY',
      revenue: 500,
      wages: 200,
      rent: 40,
      interest: 10,
      tax: 15,
      toolWear: 5,
      spoilage: 8,
    });
    expect(statement.inputCost).toEqual([
      { commodity: 'Salt', amount: 30 },
      { commodity: 'Wheat', amount: 140 },
    ]);
    expect(statement.net).toBe(500 - (170 + 200 + 40 + 10 + 15 + 5 + 8));
    expect(statement.net).toBe(52);
    expect(statement.convention).toContain('amortised at purchase cost');
  });

  test('an empty period is a zero statement, not an invented number', () => {
    const statement = foldEnterprisePnl([], {
      enterpriseId: 'ent-1',
      from: 0,
      to: 1,
      currency: 'CNY',
    });
    expect(statement.net).toBe(0);
    expect(statement.inputCost).toEqual([]);
  });

  test('entries validate their account and commodity placement', () => {
    expect(() => assertEnterpriseLedgerEntry(entry())).not.toThrow();
    expect(() => assertEnterpriseLedgerEntry(entry({ account: 'gift' as never }))).toThrow(
      'account',
    );
    expect(() => assertEnterpriseLedgerEntry(entry({ amount: -1 }))).toThrow('amount');
    expect(() => assertEnterpriseLedgerEntry(entry({ account: 'inputCost' }))).toThrow(
      'input-commodity',
    );
    expect(() => assertEnterpriseLedgerEntry(entry({ commodity: 'Wheat' }))).toThrow(
      'commodity-on-non-input',
    );
  });

  test('the fold refuses a broken period before reading any entry', () => {
    expect(() =>
      foldEnterprisePnl([], { enterpriseId: 'ent-1', from: 2, to: 1, currency: 'CNY' }),
    ).toThrow('period');
    expect(() =>
      foldEnterprisePnl([], { enterpriseId: '', from: 0, to: 1, currency: 'CNY' }),
    ).toThrow('enterprise');
  });
});
