import { describe, expect, test } from 'vitest';
import { createSeededRandom } from '@aivilization/sim-core';
import {
  buyFromPool,
  buyWithCurrency,
  createAmmPool,
  executeAmmBuy,
  executeAmmSell,
  getInvariant,
  sellToPool,
  type AmmExecutionResult,
  type AmmPool,
  type AmmTradeResult,
} from './amm';

const apple = createAmmPool({ commodity: 'Apple', commodityReserve: 100, currencyReserve: 1_000 });

function filled(result: AmmExecutionResult): AmmTradeResult {
  if (result.status !== 'filled') throw new Error(`expected a fill, got ${result.reason}`);
  return result.trade;
}

/** Awkward reserves and sizes where float error is likely to show. */
function randomCases(count: number): { pool: AmmPool; amount: number; budget: number }[] {
  const rng = createSeededRandom('amm-execution-rounding');
  return Array.from({ length: count }, () => {
    const commodityReserve = 0.1 + rng.nextFloat() * 10_000;
    const currencyReserve = 0.1 + rng.nextFloat() * 1_000_000;
    return {
      pool: createAmmPool({ commodity: 'Odd', commodityReserve, currencyReserve }),
      amount: commodityReserve * (1e-9 + rng.nextFloat() * 0.9),
      budget: currencyReserve * (1e-9 + rng.nextFloat() * 5),
    };
  });
}

describe('amm-execution-v1', () => {
  test("'exact' rounding is the v0 math bit for bit", () => {
    expect(filled(executeAmmBuy(apple, 10, { rounding: 'exact' }))).toEqual(buyFromPool(apple, 10));
    expect(filled(executeAmmSell(apple, 10, { rounding: 'exact' }))).toEqual(sellToPool(apple, 10));
  });

  test('pool-favoring rounding never lets the invariant fall, on thousands of awkward trades', () => {
    for (const { pool, amount, budget } of randomCases(3_000)) {
      const k = getInvariant(pool);
      for (const trade of [
        filled(executeAmmBuy(pool, amount)),
        filled(executeAmmSell(pool, amount)),
        filled(buyWithCurrency(pool, budget)),
      ]) {
        expect(trade.invariantAfter).toBeGreaterThanOrEqual(trade.invariantBefore);
        expect(trade.invariantBefore).toBe(k);
        expect(getInvariant(trade.poolAfter)).toBe(trade.invariantAfter);
        // The recorded deltas are exactly the reserve changes.
        expect(trade.poolAfter.commodityReserve - pool.commodityReserve).toBe(trade.commodityDelta);
        expect(trade.poolAfter.currencyReserve - pool.currencyReserve).toBe(trade.currencyDelta);
      }
      // Never cheaper than the exact formula, never pays out more.
      expect(filled(executeAmmBuy(pool, amount)).currencyDelta).toBeGreaterThanOrEqual(
        buyFromPool(pool, amount).currencyDelta,
      );
      expect(-filled(executeAmmSell(pool, amount)).currencyDelta).toBeLessThanOrEqual(
        -sellToPool(pool, amount).currencyDelta,
      );
    }
  });

  test('a buy-then-sell round trip never returns more currency than it spent', () => {
    for (const { pool, amount } of randomCases(1_000)) {
      const buy = filled(executeAmmBuy(pool, amount));
      const sell = filled(executeAmmSell(buy.poolAfter, amount));
      expect(-sell.currencyDelta).toBeLessThanOrEqual(buy.currencyDelta);
      expect(getInvariant(sell.poolAfter)).toBeGreaterThanOrEqual(getInvariant(pool));
    }
  });

  test('a buy above maxCurrencyIn is refused with the fresh quote', () => {
    const result = executeAmmBuy(apple, 10, { maxCurrencyIn: 100 });
    expect(result.status).toBe('refused');
    if (result.status !== 'refused') return;
    expect(result.reason).toBe('max-currency-in-exceeded');
    expect(result.limit).toBe(100);
    expect(result.quote.currencyDelta).toBeCloseTo(111.111111, 5);
    expect(result.quote.poolBefore).toBe(apple);
    expect(result.message).toContain('above the limit 100');
    expect(filled(executeAmmBuy(apple, 10, { maxCurrencyIn: 112 })).currencyDelta).toBeCloseTo(
      111.111111,
      5,
    );
  });

  test('a sell below minCurrencyOut is refused with the fresh quote', () => {
    const result = executeAmmSell(apple, 10, { minCurrencyOut: 95 });
    expect(result).toMatchObject({
      status: 'refused',
      reason: 'min-currency-out-not-met',
      limit: 95,
    });
    expect(filled(executeAmmSell(apple, 10, { minCurrencyOut: 90 })).currencyDelta).toBeCloseTo(
      -90.909090909,
      6,
    );
  });

  test('buyWithCurrency spends exactly the budget and delivers the constant-product amount', () => {
    const trade = filled(buyWithCurrency(apple, 250));
    expect(trade.currencyDelta).toBe(250);
    expect(trade.moneySupplyDelta).toBe(-250);
    // 100 − 100000 / 1250 = 20 units, rounded against the buyer.
    expect(-trade.commodityDelta).toBeCloseTo(20, 9);
    expect(-trade.commodityDelta).toBeLessThanOrEqual(20);
    // Buying that many units with buyFromPool costs the same budget.
    expect(buyFromPool(apple, -trade.commodityDelta).currencyDelta).toBeCloseTo(250, 9);
    expect(buyWithCurrency(apple, 250, { minCommodityOut: 21 })).toMatchObject({
      status: 'refused',
      reason: 'min-commodity-out-not-met',
    });
    expect(() => buyWithCurrency(apple, 0)).toThrow('currencyBudget must be positive');
    expect(() => executeAmmBuy(apple, 1, { maxCurrencyIn: -1 })).toThrow('maxCurrencyIn');
  });

  test('the region of the pool is carried through', () => {
    const regional = createAmmPool({ ...apple, regionId: 'north' });
    expect(filled(buyWithCurrency(regional, 10)).poolAfter.regionId).toBe('north');
    expect(filled(executeAmmSell(regional, 1)).poolAfter.regionId).toBe('north');
  });
});

describe('dust trades the rounding would leave moving nothing', () => {
  test('a sell or buy that rounds to a zero payment is no trade, never a zero-amount fill', () => {
    for (const quantity of [1e-15, 1e-14, 1e-13, 1e-12]) {
      for (const run of [executeAmmSell, executeAmmBuy]) {
        let result: AmmExecutionResult | undefined;
        try {
          result = run(apple, quantity);
        } catch (error) {
          expect((error as Error).message).toMatch(/too small/);
        }
        if (result?.status === 'filled') {
          // Whatever fills moves real value in both directions.
          expect(Math.abs(result.trade.currencyDelta)).toBeGreaterThan(0);
          expect(Math.abs(result.trade.commodityDelta)).toBeGreaterThan(0);
        }
      }
    }
    expect(() => executeAmmSell(apple, 1e-15)).toThrow('sell is too small to pay out');
  });
});
