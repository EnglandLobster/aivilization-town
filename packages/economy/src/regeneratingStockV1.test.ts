import { describe, expect, test } from 'vitest';
import {
  dailyRegeneration,
  effortYield,
  harvestNaturalStock,
  settleRegeneratingStock,
  settleRegeneratingStockSegments,
  type RegeneratingStockLaw,
} from './regeneratingStockV1';

const law: RegeneratingStockLaw = {
  version: 'regenerating-stock-v1',
  lawId: 'pond-standard',
  carryingCapacity: 100,
  criticalStock: 20,
  segments: [
    { fromStock: 20, dailyRecovery: 8 },
    { fromStock: 60, dailyRecovery: 4 },
    { fromStock: 85, dailyRecovery: 2 },
  ],
  maxDailyEffortYield: 3,
};

describe('regenerating-stock-v1 law', () => {
  test('below the critical stock daily recovery is exactly zero (a real collapse)', () => {
    expect(dailyRegeneration(law, 19)).toBe(0);
    expect(dailyRegeneration(law, 20)).toBe(8);
    expect(dailyRegeneration(law, 100)).toBe(0);
  });

  test('one settlement and segmented settlement agree exactly', () => {
    const one = settleRegeneratingStock({
      law,
      openingStock: 70,
      days: 10,
      harvestByDay: [2, 0, 1, 0, 3, 0, 0, 2, 0, 1],
    });
    const segments = settleRegeneratingStockSegments({
      law,
      openingStock: 70,
      segments: [
        { days: 3, harvestByDay: [2, 0, 1] },
        { days: 4, harvestByDay: [0, 3, 0, 0] },
        { days: 3, harvestByDay: [2, 0, 1] },
      ],
    });
    expect(segments).toEqual(one);
  });

  test('open full-load harvest collapses, quota harvest sustains, a closed season recovers', () => {
    const open = settleRegeneratingStock({
      law,
      openingStock: 90,
      days: 60,
      harvestByDay: Array.from({ length: 60 }, () => 12),
    });
    expect(open.stock).toBeLessThan(law.criticalStock);
    expect(open.harvested).toBeGreaterThan(90);

    const quota = settleRegeneratingStock({
      law,
      openingStock: 90,
      days: 60,
      harvestByDay: Array.from({ length: 60 }, () => 3),
    });
    expect(quota.stock).toBeGreaterThanOrEqual(law.criticalStock);
    expect(quota.harvested).toBe(180);

    const resting = settleRegeneratingStock({ law, openingStock: 25, days: 30 });
    expect(resting.stock).toBeGreaterThan(25);
    expect(resting.stock).toBeLessThanOrEqual(law.carryingCapacity);
  });

  test('unit effort yield falls with the stock and never harvests more than exists', () => {
    expect(effortYield(law, 80, 1)).toBeGreaterThan(effortYield(law, 30, 1));
    expect(harvestNaturalStock({ law, stock: 2, effort: 10 }).harvested).toBeLessThanOrEqual(2);
    expect(harvestNaturalStock({ law, stock: 2, effort: 10 }).harvested).toBeGreaterThan(0);
    expect(harvestNaturalStock({ law, stock: 0, effort: 10 }).harvested).toBe(0);
  });
});
