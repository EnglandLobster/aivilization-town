import { describe, expect, test } from 'vitest';
import {
  UTILITY_BILLING_VERSION,
  assertUtilityCarrierTariff,
  createUtilityBillBatch,
  createUtilityBillLine,
  createUtilityOutsidePurchase,
  meteredUsage,
  type UtilityCarrierTariff,
} from './utilityBilling';
import { calculateCirculatingMoneyDelta } from './accounting';

const tariff: UtilityCarrierTariff = {
  carrier: 'power',
  meteredUnitPrice: 3,
  flatMonthlyPrice: 90,
  outsideUnitPrice: 9,
};

describe('utility billing', () => {
  test('a metered and a flat-rate customer pay the same published price', () => {
    const batch = createUtilityBillBatch(
      [tariff],
      [
        {
          connectionId: 'c-meter-house',
          accountId: 'r-house',
          customerKind: 'household',
          carrier: 'power',
          mode: 'metered',
          periodId: 'p1',
          at: 1,
          usage: 10,
        },
        {
          connectionId: 'c-meter-firm',
          accountId: 'e-firm',
          customerKind: 'enterprise',
          carrier: 'power',
          mode: 'metered',
          periodId: 'p1',
          at: 1,
          usage: 10,
        },
        {
          connectionId: 'c-flat-firm',
          accountId: 'e-firm',
          customerKind: 'enterprise',
          carrier: 'power',
          mode: 'flat-rate',
          periodId: 'p1',
          at: 1,
          monthlyPrice: 90,
        },
      ],
    );
    expect(batch.version).toBe(UTILITY_BILLING_VERSION);
    expect(batch.lines[0]?.amount).toBe(30);
    expect(batch.lines[1]?.amount).toBe(30);
    expect(batch.lines[2]?.amount).toBe(90);
    expect(batch.total).toBe(150);
  });

  test('a flat price different from the published one is refused', () => {
    expect(() =>
      createUtilityBillLine(tariff, {
        connectionId: 'c-flat',
        accountId: 'e-firm',
        customerKind: 'enterprise',
        carrier: 'power',
        mode: 'flat-rate',
        periodId: 'p1',
        at: 1,
        monthlyPrice: 80,
      }),
    ).toThrow('flat-rate-price-mismatch');
    expect(() => assertUtilityCarrierTariff({ ...tariff, outsideUnitPrice: 1 })).toThrow(
      'outside-price',
    );
    expect(meteredUsage(10, 13)).toBe(3);
    expect(() => meteredUsage(13, 10)).toThrow('negative-usage');
  });

  test('an outside purchase is a balanced boundary outflow, never a mint', () => {
    const transaction = createUtilityOutsidePurchase({
      transactionId: 'tx-outside',
      periodId: 'p1',
      carrier: 'power',
      quantity: 4,
      unitPrice: 9,
      fromTreasuryId: 'town',
    });
    expect(calculateCirculatingMoneyDelta(transaction)).toBe(-36);
    expect(transaction.entries.map((entry) => entry.amount).sort()).toEqual([-36, 36]);
  });
});
