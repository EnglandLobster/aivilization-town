import { describe, expect, test } from 'vitest';
import {
  assertStandingOrderExecutionFact,
  assertStandingOrderStopFact,
  assertStandingOrderTerms,
  isAgreementStopReason,
  standingOrderAllows,
  type StandingOrderTerms,
} from './index';

const terms: StandingOrderTerms = {
  version: 'standing-orders-v1',
  orderId: 'order-1',
  buyerId: 'r1',
  sellerId: 'shop-1',
  commodity: 'flour',
  triggerStockBelow: 2,
  targetQuantity: 5,
  maxUnitPrice: 10,
  dailyBudget: 30,
  totalBudget: 100,
  expiresAt: 10_000,
  due: { version: 'due-schedule-v1', cadence: 'daily', firstDueAt: 1_000, graceMs: 0 },
};

describe('standing-orders-v1 contract', () => {
  test('accepts written terms and enforces price and budgets', () => {
    expect(() => assertStandingOrderTerms(terms)).not.toThrow();
    expect(standingOrderAllows(terms, 3, 10, 0, 0)).toBe(true);
    expect(standingOrderAllows(terms, 4, 10, 0, 0)).toBe(false);
    expect(standingOrderAllows(terms, 1, 11, 0, 0)).toBe(false);
    expect(standingOrderAllows(terms, 1, 10, 25, 0)).toBe(false);
    expect(standingOrderAllows(terms, 1, 10, 0, 95)).toBe(false);
    expect(standingOrderAllows(terms, 0, 10, 0, 0)).toBe(false);
  });

  test('refuses a self-order, a bad budget and a missing seller', () => {
    expect(() => assertStandingOrderTerms({ ...terms, sellerId: 'r1' })).toThrow(
      'invalid-standing-order:self',
    );
    expect(() => assertStandingOrderTerms({ ...terms, dailyBudget: 200 })).toThrow(
      'invalid-standing-order:daily-exceeds-total',
    );
    expect(() => assertStandingOrderTerms({ ...terms, sellerId: '' })).toThrow(
      'invalid-standing-order:seller',
    );
    expect(() => assertStandingOrderTerms({ ...terms, targetQuantity: 0 })).toThrow(
      'invalid-standing-order:target',
    );
    expect(() => assertStandingOrderTerms({ ...terms, triggerStockBelow: -1 })).toThrow(
      'invalid-standing-order:trigger',
    );
    expect(() => assertStandingOrderTerms({ ...terms, expiresAt: -1 })).toThrow(
      'invalid-standing-order:expiry',
    );
    expect(() =>
      assertStandingOrderTerms({ ...terms, due: { ...terms.due, graceMs: -1 } }),
    ).toThrow('invalid-standing-order:invalid-due-schedule:grace');
    expect(() => assertStandingOrderTerms({ ...terms, due: 'x' as never })).toThrow(
      'invalid-standing-order:',
    );
    expect(() => assertStandingOrderTerms({ ...terms, version: 'x' as never })).toThrow(
      'invalid-standing-order:version',
    );
    expect(() => assertStandingOrderTerms(null as never)).toThrow('invalid-standing-order:shape');
  });

  test('execution and stop facts carry the closed reason set', () => {
    expect(() =>
      assertStandingOrderExecutionFact({
        version: 'standing-orders-v1',
        orderId: 'order-1',
        at: 10,
        quantity: 2,
        unitPrice: 5,
        total: 10,
      }),
    ).not.toThrow();
    expect(() =>
      assertStandingOrderStopFact({
        version: 'standing-orders-v1',
        orderId: 'order-1',
        at: 10,
        reason: 'out-of-stock',
      }),
    ).not.toThrow();
    expect(isAgreementStopReason('seller-closed')).toBe(true);
    expect(() =>
      assertStandingOrderStopFact({
        version: 'standing-orders-v1',
        orderId: 'order-1',
        at: 10,
        reason: 'weather' as never,
      }),
    ).toThrow('invalid-standing-order-stop:reason');
    expect(() =>
      assertStandingOrderStopFact({
        version: 'standing-orders-v1',
        orderId: '',
        at: 10,
        reason: 'expired',
      }),
    ).toThrow('invalid-standing-order-stop:order');
    expect(() =>
      assertStandingOrderExecutionFact({
        version: 'standing-orders-v1',
        orderId: 'order-1',
        at: 10,
        quantity: 0,
        unitPrice: 5,
        total: 10,
      }),
    ).toThrow('invalid-standing-order-execution:quantity');
    expect(() =>
      assertStandingOrderExecutionFact({
        version: 'x' as never,
        orderId: 'order-1',
        at: 10,
        quantity: 1,
        unitPrice: 5,
        total: 5,
      }),
    ).toThrow('invalid-standing-order-execution:version');
    expect(() =>
      assertStandingOrderStopFact({
        version: 'standing-orders-v1',
        orderId: 'order-1',
        at: 10,
        reason: 'expired',
        detail: 1 as never,
      }),
    ).toThrow('invalid-standing-order-stop:detail');
    expect(() => assertStandingOrderStopFact(null as never)).toThrow(
      'invalid-standing-order-stop:shape',
    );
    expect(() => assertStandingOrderExecutionFact(null as never)).toThrow(
      'invalid-standing-order-execution:shape',
    );
  });
});
