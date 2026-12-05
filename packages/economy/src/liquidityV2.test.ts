import { describe, expect, test } from 'vitest';
import {
  createAmmPool,
  EXTERNAL_MARKET_LIQUIDITY_V2_VERSION,
  getSpotPrice,
  rebalanceMarketPoolLiquidity,
  rebalanceMarketPoolLiquidityPricePreserving,
  type ExternalMarketLiquidityPolicy,
} from './index';

const base: ExternalMarketLiquidityPolicy = {
  policyVersion: EXTERNAL_MARKET_LIQUIDITY_V2_VERSION,
  cadenceMs: 3_600_000,
  commodityReserveFloor: 10,
  commodityReserveCeiling: 1_000,
  currencyReserveFloor: 100,
  currencyReserveCeiling: 10_000,
  maxAdjustmentRatioPerCadence: 0.5,
};

const pool = (commodityReserve: number, currencyReserve: number) =>
  createAmmPool({ commodity: 'Apple', commodityReserve, currencyReserve });

const relative = (left: number, right: number) => Math.abs(left - right) / right;

describe('external-market-liquidity-v2', () => {
  test('B-T12 inside the band the pool does not move', () => {
    const before = pool(100, 1_000);
    const decision = rebalanceMarketPoolLiquidityPricePreserving({ pool: before, policy: base });
    expect(decision.poolAfter).toBe(before);
    expect(decision.commodityReserveDelta).toBe(0);
    expect(decision.currencyReserveDelta).toBe(0);
  });

  test('B-T12 both reserves scale by the same factor, so the spot is unchanged', () => {
    for (const [commodityReserve, currencyReserve] of [
      [5, 1_000],
      [100, 50],
      [5, 50],
      [100, 1_000],
    ] as const) {
      const before = pool(commodityReserve, currencyReserve);
      const decision = rebalanceMarketPoolLiquidityPricePreserving({ pool: before, policy: base });
      const spotBefore = getSpotPrice(before);
      const spotAfter = getSpotPrice(decision.poolAfter);
      expect(relative(spotAfter, spotBefore)).toBeLessThan(1e-12);
      const lambdaC = decision.poolAfter.commodityReserve / before.commodityReserve;
      const lambdaY = decision.poolAfter.currencyReserve / before.currencyReserve;
      expect(relative(lambdaC, lambdaY)).toBeLessThan(1e-12);
      for (const lambda of [lambdaC, lambdaY]) {
        expect(lambda).toBeGreaterThanOrEqual(1 / (1 + base.maxAdjustmentRatioPerCadence) - 1e-12);
        expect(lambda).toBeLessThanOrEqual(1 + base.maxAdjustmentRatioPerCadence + 1e-12);
      }
    }
  });

  test('B-T12 a floor cannot be crossed faster than the symmetric bound', () => {
    // The commodity needs ×2 (floor 10/5) and the currency ×2 (200/100), both capped at ×1.5.
    const policy: ExternalMarketLiquidityPolicy = {
      ...base,
      commodityReserveFloor: 10,
      currencyReserveFloor: 200,
    };
    const before = pool(5, 100);
    const decision = rebalanceMarketPoolLiquidityPricePreserving({ pool: before, policy });
    expect(decision.poolAfter.commodityReserve).toBeCloseTo(7.5, 12);
    expect(decision.poolAfter.currencyReserve).toBeCloseTo(150, 12);
    expect(relative(getSpotPrice(decision.poolAfter), getSpotPrice(before))).toBeLessThan(1e-12);
  });

  test('B-T12 a floor/ceiling conflict is resolved in favour of the floor', () => {
    // The commodity floor needs ×2; the currency ceiling allows only ×0.5. Floor first, then λ.
    const policy: ExternalMarketLiquidityPolicy = {
      ...base,
      commodityReserveFloor: 200,
      currencyReserveCeiling: 500,
    };
    const before = pool(100, 1_000);
    const decision = rebalanceMarketPoolLiquidityPricePreserving({ pool: before, policy });
    expect(decision.commodityReserveDelta).toBeGreaterThan(0);
    expect(decision.currencyReserveDelta).toBeGreaterThan(0);
    const lambda = decision.poolAfter.commodityReserve / before.commodityReserve;
    expect(lambda).toBeCloseTo(1.5, 12);
    expect(relative(getSpotPrice(decision.poolAfter), getSpotPrice(before))).toBeLessThan(1e-12);
  });

  test('B-T12 the v1 rebalance keeps its exact independent-reserve output', () => {
    const before = pool(10, 100);
    const policy: ExternalMarketLiquidityPolicy = {
      ...base,
      policyVersion: 'external-market-liquidity-v1',
      commodityReserveFloor: 20,
      currencyReserveFloor: 10,
      currencyReserveCeiling: 90,
    };
    const decision = rebalanceMarketPoolLiquidity({ pool: before, policy });
    expect(decision.poolAfter).toEqual({
      commodity: 'Apple',
      commodityReserve: 15,
      currencyReserve: 90,
    });
    expect(decision.commodityReserveDelta).toBe(5);
    expect(decision.currencyReserveDelta).toBe(-10);
    // v1 changes the spot; that is exactly the step v2 removes.
    expect(getSpotPrice(decision.poolAfter)).not.toBe(getSpotPrice(before));
  });
});
