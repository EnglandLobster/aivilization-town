import { assertCents } from '@aivilization/sim-core';

export type AmmPool = {
  readonly commodity: string;
  readonly commodityReserve: number;
  /** Whole cents (`money-cents-v1`). */
  readonly currencyReserve: number;
  /**
   * Optional regional market this pool belongs to. When the regional-markets
   * switch is enabled, each region keeps an independent AMM pool per commodity
   * so prices can diverge across the town; when disabled (the default) this is
   * undefined and the pool is the single global market pool. The AMM math is
   * agnostic to this field — it is an addressing concern, not a pricing one.
   */
  readonly regionId?: string;
};

export function createAmmPool(input: AmmPool): AmmPool {
  if (input.commodity.length === 0) {
    throw new Error('commodity must not be empty');
  }
  assertPositiveFinite(input.commodityReserve, 'commodityReserve');
  assertPositiveFinite(input.currencyReserve, 'currencyReserve');
  assertCents(input.currencyReserve, 'currencyReserve');
  return { ...input };
}

export function getSpotPrice(pool: AmmPool): number {
  return pool.currencyReserve / pool.commodityReserve;
}

/**
 * amm-execution-v1: guarded execution on top of the constant-product math above.
 *
 * - Slippage limits: a buy may carry `maxCurrencyIn`, a sell `minCurrencyOut`, a budget buy
 *   `minCommodityOut`. A trade beyond its limit is refused (not thrown) with the fresh quote, so the
 *   caller can show the trader what the pool would have done.
 * - The goods side is nudged by whole ulps in the pool's favor too: the side the trader fixes
 *   (goods in or out) never records more than the pool actually holds.
 */
export const AMM_EXECUTION_VERSION = 'amm-execution-v1';

function assertPositiveFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be positive`);
  }
}
