import { describe, expect, test } from 'vitest';
import { buyFromPool, createAmmPool, getInvariant, getSpotPrice, sellToPool } from './index';

describe('constant product AMM', () => {
  test('quotes spot price as currency reserve divided by commodity reserve', () => {
    const pool = createAmmPool({
      commodity: 'Apple',
      commodityReserve: 100,
      currencyReserve: 100_000,
    });

    expect(getSpotPrice(pool)).toBe(1_000);
    expect(getInvariant(pool)).toBe(10_000_000);
  });

  test('money-cents-v1: trades move whole cents against the trader and never lower the invariant', () => {
    // 1,000.00 yuan against 100 apples: spot 10.00 yuan an apple.
    const pool = createAmmPool({
      commodity: 'Apple',
      commodityReserve: 100,
      currencyReserve: 100_000,
    });

    const buy = buyFromPool(pool, 10);
    expect(buy.poolAfter.commodityReserve).toBe(90);
    // Exactly 11,111.11… cents: the buyer pays the next whole cent up.
    expect(buy.currencyDelta).toBe(11_112);
    expect(buy.moneySupplyDelta).toBe(-11_112);
    expect(buy.invariantAfter).toBeGreaterThanOrEqual(buy.invariantBefore);
    expect(buy.spotPriceAfter).toBeGreaterThan(buy.spotPriceBefore);

    const sell = sellToPool(pool, 10);
    expect(sell.poolAfter.commodityReserve).toBe(110);
    // Exactly 9,090.90… cents: the seller gets the whole cent down.
    expect(sell.currencyDelta).toBe(-9_090);
    expect(sell.moneySupplyDelta).toBe(9_090);
    expect(sell.invariantAfter).toBeGreaterThanOrEqual(sell.invariantBefore);

    // A round trip of awkward sizes never takes a cent out of the pool.
    let p = pool;
    let paid = 0;
    for (const q of [0.3, 7.77, 1 / 3, 12.5, 0.01]) {
      const b = buyFromPool(p, q);
      const s = sellToPool(b.poolAfter, q);
      paid += b.currencyDelta + s.currencyDelta;
      expect(Number.isSafeInteger(s.poolAfter.currencyReserve)).toBe(true);
      p = s.poolAfter;
    }
    expect(paid).toBeGreaterThanOrEqual(0);
    expect(p.currencyReserve).toBeGreaterThanOrEqual(pool.currencyReserve);
    // A sale worth less than a cent is no trade.
    expect(() => sellToPool(pool, 1e-6)).toThrow('too small');
  });

  test('rejects invalid trades and exhausted reserves', () => {
    const pool = createAmmPool({
      commodity: 'Apple',
      commodityReserve: 100,
      currencyReserve: 1000,
    });

    expect(() => buyFromPool(pool, 0)).toThrow('commodityAmount must be positive');
    expect(() => sellToPool(pool, -1)).toThrow('commodityAmount must be positive');
    expect(() => buyFromPool(pool, 100)).toThrow('cannot buy entire pool reserve');
  });
});
