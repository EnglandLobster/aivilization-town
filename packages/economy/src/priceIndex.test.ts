import { describe, expect, test } from 'vitest';
import {
  COMMODITY_TIERS,
  PRICE_INDEX_WINSORIZED_VERSION,
  calculatePriceIndices,
  calculateWinsorizedPriceIndices,
  validatePriceIndexWinsorPolicy,
  type CommodityConfig,
  type CommodityPriceSnapshot,
  type PriceIndexWinsorPolicy,
} from './index';

// A 24-good basket, half food and half non-food.
const goods: CommodityConfig[] = Array.from({ length: 24 }, (_, i) => ({
  name: `good-${i}`,
  tier: COMMODITY_TIERS[0],
  minResidentialTier: null,
  role: 'basket',
  source: 'price index unit test fixture',
  priceCategory: i < 12 ? 'food' : 'non-food',
}));
const flat: CommodityPriceSnapshot[] = goods.map((g) => ({
  commodity: g.name,
  baselinePrice: 10,
  currentPrice: 10,
}));
/** One food pool pumped 10,000×. */
const pumped = flat.map((s, i) => (i === 0 ? { ...s, currentPrice: 100_000 } : s));
const winsor: PriceIndexWinsorPolicy = {
  policyVersion: PRICE_INDEX_WINSORIZED_VERSION,
  minRatio: 0.5,
  maxRatio: 2,
};

describe('price index', () => {
  test('unbounded: one pool pumped 10,000× lifts the overall index by 57.72%', () => {
    const index = calculatePriceIndices(pumped, goods);
    expect(index.overall - 1).toBeCloseTo(0.5 * (10_000 ** (1 / 12) - 1), 12);
    expect(index.overall - 1).toBeCloseTo(0.5772, 4);
  });

  test('winsorized: the same pump moves the index by at most maxRatio^(1/n) of its category', () => {
    const index = calculateWinsorizedPriceIndices(pumped, goods, winsor);
    expect(index.overall).toBeCloseTo(0.5 * 2 ** (1 / 12) + 0.5, 12);
    expect(index.overall - 1).toBeLessThan(0.03);
    expect(index.ratios['good-0']).toBe(10_000); // raw ratio kept for observation
    expect(index.winsorizedRatios['good-0']).toBe(2);
    expect(index.clampedCommodities).toEqual(['good-0']);
    // A crash is bounded the same way.
    const crashed = flat.map((s, i) => (i === 13 ? { ...s, currentPrice: 0.001 } : s));
    expect(calculateWinsorizedPriceIndices(crashed, goods, winsor).overall).toBeCloseTo(
      0.5 + 0.5 * 0.5 ** (1 / 12),
      12,
    );
  });

  test('within the bounds the winsorized index equals the v0 index', () => {
    const moderate = flat.map((s, i) => ({ ...s, currentPrice: 10 * (1 + (i % 5) * 0.1) }));
    const base = calculatePriceIndices(moderate, goods);
    const bounded = calculateWinsorizedPriceIndices(moderate, goods, winsor);
    expect(bounded).toEqual({
      ...base,
      winsorPolicyVersion: PRICE_INDEX_WINSORIZED_VERSION,
      winsorizedRatios: base.ratios,
      clampedCommodities: [],
    });
    // The v0 result carries no winsor fields.
    expect(Object.keys(base).sort()).toEqual(
      ['food', 'foodCount', 'nonFood', 'nonFoodCount', 'overall', 'ratios'].sort(),
    );
  });

  test('the winsor policy validates its bounds', () => {
    expect(() => validatePriceIndexWinsorPolicy(winsor)).not.toThrow();
    expect(() => validatePriceIndexWinsorPolicy({ ...winsor, minRatio: 0 })).toThrow('minRatio');
    expect(() => validatePriceIndexWinsorPolicy({ ...winsor, minRatio: 1.5 })).toThrow('minRatio');
    expect(() => validatePriceIndexWinsorPolicy({ ...winsor, maxRatio: 0.9 })).toThrow('maxRatio');
  });
});
