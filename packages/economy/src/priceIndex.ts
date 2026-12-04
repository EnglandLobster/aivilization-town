import type { CommodityConfig, CommodityPriceCategory } from './goods';

export type CommodityPriceSnapshot = {
  readonly commodity: string;
  readonly baselinePrice: number;
  readonly currentPrice: number;
};

export type PriceIndex = {
  readonly food: number;
  readonly nonFood: number;
  readonly overall: number;
  readonly foodCount: number;
  readonly nonFoodCount: number;
  readonly ratios: Readonly<Record<string, number>>;
};

/**
 * price-index-winsorized-v1: each commodity's price ratio is clamped to `[minRatio, maxRatio]`
 * before it enters the geometric means, so one pool pushed to an extreme moves the index by at
 * most `maxRatio^(1/n)` of its category instead of without bound. Off unless a policy is passed
 * (v0 calls are unchanged); `ratios` keeps the raw ratios and `winsorizedRatios` the clamped ones
 * that were actually used.
 */
export const PRICE_INDEX_WINSORIZED_VERSION = 'price-index-winsorized-v1';

export type PriceIndexWinsorPolicy = {
  readonly policyVersion: typeof PRICE_INDEX_WINSORIZED_VERSION;
  /** Lowest ratio a commodity contributes (0 < minRatio ≤ 1). */
  readonly minRatio: number;
  /** Highest ratio a commodity contributes (maxRatio ≥ 1). */
  readonly maxRatio: number;
};

export type WinsorizedPriceIndex = PriceIndex & {
  readonly winsorPolicyVersion: typeof PRICE_INDEX_WINSORIZED_VERSION;
  /** The ratios that entered the means, after clamping. */
  readonly winsorizedRatios: Readonly<Record<string, number>>;
  /** Commodities whose ratio was clamped, sorted. */
  readonly clampedCommodities: readonly string[];
};

export function validatePriceIndexWinsorPolicy(policy: PriceIndexWinsorPolicy): void {
  if (policy.policyVersion !== PRICE_INDEX_WINSORIZED_VERSION) {
    throw new Error('price index winsor policyVersion must be price-index-winsorized-v1');
  }
  if (!Number.isFinite(policy.minRatio) || policy.minRatio <= 0 || policy.minRatio > 1) {
    throw new Error('price index minRatio must be in (0, 1]');
  }
  if (!Number.isFinite(policy.maxRatio) || policy.maxRatio < 1) {
    throw new Error('price index maxRatio must be finite and at least 1');
  }
}

export function calculateWinsorizedPriceIndices(
  snapshots: readonly CommodityPriceSnapshot[],
  goods: readonly CommodityConfig[],
  policy: PriceIndexWinsorPolicy,
): WinsorizedPriceIndex {
  validatePriceIndexWinsorPolicy(policy);
  const winsorizedRatios: Record<string, number> = {};
  const clamped: string[] = [];
  const index = computePriceIndices(snapshots, goods, (snapshot, ratio) => {
    const bounded = Math.min(policy.maxRatio, Math.max(policy.minRatio, ratio));
    winsorizedRatios[snapshot.commodity] = bounded;
    if (bounded !== ratio) clamped.push(snapshot.commodity);
    return bounded;
  });
  return {
    ...index,
    winsorPolicyVersion: PRICE_INDEX_WINSORIZED_VERSION,
    winsorizedRatios,
    clampedCommodities: [...new Set(clamped)].sort(),
  };
}

export function calculatePriceChangeRatio(snapshot: CommodityPriceSnapshot): number {
  assertPositiveFinite(snapshot.baselinePrice, 'baselinePrice');
  assertPositiveFinite(snapshot.currentPrice, 'currentPrice');
  return snapshot.currentPrice / snapshot.baselinePrice;
}

export function calculatePriceIndices(
  snapshots: readonly CommodityPriceSnapshot[],
  goods: readonly CommodityConfig[],
): PriceIndex {
  return computePriceIndices(snapshots, goods, undefined);
}

function computePriceIndices(
  snapshots: readonly CommodityPriceSnapshot[],
  goods: readonly CommodityConfig[],
  /** The ratio that enters the means (the winsorized index clamps it). */
  boundRatio: ((snapshot: CommodityPriceSnapshot, ratio: number) => number) | undefined,
): PriceIndex {
  const foodRatios: number[] = [];
  const nonFoodRatios: number[] = [];
  const ratios: Record<string, number> = {};

  for (const snapshot of snapshots) {
    const ratio = calculatePriceChangeRatio(snapshot);
    ratios[snapshot.commodity] = ratio;
    const used = boundRatio === undefined ? ratio : boundRatio(snapshot, ratio);

    const commodity = goods.find((candidate) => candidate.name === snapshot.commodity);
    const category = commodity === undefined ? 'non-food' : classifyCommodity(commodity);
    if (category === 'food') {
      foodRatios.push(used);
    } else {
      nonFoodRatios.push(used);
    }
  }

  const food = geometricMeanOrOne(foodRatios);
  const nonFood = geometricMeanOrOne(nonFoodRatios);
  const totalCount = foodRatios.length + nonFoodRatios.length;
  const overall =
    totalCount === 0
      ? 1
      : (foodRatios.length / totalCount) * food + (nonFoodRatios.length / totalCount) * nonFood;

  return {
    food,
    nonFood,
    overall,
    foodCount: foodRatios.length,
    nonFoodCount: nonFoodRatios.length,
    ratios,
  };
}

export function classifyCommodity(commodity: CommodityConfig): CommodityPriceCategory {
  return commodity.priceCategory ?? 'non-food';
}

function geometricMeanOrOne(values: readonly number[]): number {
  if (values.length === 0) {
    return 1;
  }
  return values.reduce((product, value) => product * value, 1) ** (1 / values.length);
}

function assertPositiveFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be positive`);
  }
}
