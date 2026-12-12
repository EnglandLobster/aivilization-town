import { roundCents } from '@aivilization/sim-core';
import { createAmmPool, type AmmPool } from './amm';

export type ExternalMarketLiquidityPolicy = {
  readonly policyVersion: string;
  readonly cadenceMs: number;
  readonly commodityReserveFloor: number;
  readonly commodityReserveCeiling: number;
  readonly currencyReserveFloor: number;
  readonly currencyReserveCeiling: number;
  readonly maxAdjustmentRatioPerCadence: number;
};

export type ExternalMarketLiquidityDecision = {
  readonly poolAfter: AmmPool;
  readonly commodityReserveDelta: number;
  readonly currencyReserveDelta: number;
};

export function rebalanceMarketPoolLiquidity(input: {
  readonly pool: AmmPool;
  readonly policy: ExternalMarketLiquidityPolicy;
}): ExternalMarketLiquidityDecision {
  assertValidExternalMarketLiquidityPolicy(input.policy);
  const commodityReserveAfter = rebalanceReserve(
    input.pool.commodityReserve,
    input.policy.commodityReserveFloor,
    input.policy.commodityReserveCeiling,
    input.policy.maxAdjustmentRatioPerCadence,
  );
  // The currency side is whole cents (money-cents-v1).
  const currencyReserveAfter = roundCents(
    rebalanceReserve(
      input.pool.currencyReserve,
      input.policy.currencyReserveFloor,
      input.policy.currencyReserveCeiling,
      input.policy.maxAdjustmentRatioPerCadence,
    ),
  );
  return {
    poolAfter: createAmmPool({
      ...input.pool,
      commodityReserve: commodityReserveAfter,
      currencyReserve: currencyReserveAfter,
    }),
    commodityReserveDelta: commodityReserveAfter - input.pool.commodityReserve,
    currencyReserveDelta: currencyReserveAfter - input.pool.currencyReserve,
  };
}

/**
 * external-market-liquidity-v2: top up both reserves by the same factor, so the pool's spot price
 * does not move — only its depth. `λ` is clamped symmetrically in log space to
 * `[1/(1+r), 1+r]`; when both floors cannot be met at once the floor requirement wins, and when
 * both ceilings would be crossed the ceiling requirement wins. A pool inside its band is returned
 * unchanged with zero deltas.
 */
export const EXTERNAL_MARKET_LIQUIDITY_V2_VERSION = 'external-market-liquidity-v2' as const;

export function rebalanceMarketPoolLiquidityPricePreserving(input: {
  readonly pool: AmmPool;
  readonly policy: ExternalMarketLiquidityPolicy;
}): ExternalMarketLiquidityDecision {
  assertValidExternalMarketLiquidityPolicy(input.policy);
  const { pool, policy } = input;
  const ratio = policy.maxAdjustmentRatioPerCadence;
  const lo = Math.max(
    policy.commodityReserveFloor / pool.commodityReserve,
    policy.currencyReserveFloor / pool.currencyReserve,
  );
  const hi = Math.min(
    policy.commodityReserveCeiling / pool.commodityReserve,
    policy.currencyReserveCeiling / pool.currencyReserve,
  );
  let target: number;
  if (lo <= 1 && hi >= 1) target = 1;
  else if (lo > hi) target = lo;
  else if (lo > 1) target = lo;
  else target = hi;
  const lambda = Math.min(1 + ratio, Math.max(1 / (1 + ratio), target));
  if (lambda === 1) {
    return { poolAfter: pool, commodityReserveDelta: 0, currencyReserveDelta: 0 };
  }
  // money-cents-v1: the currency side moves whole cents, rounded toward no change so the factor
  // stays inside its bound; the goods side takes the factor the cents give, keeping the spot.
  const currencyReserve =
    lambda > 1
      ? Math.floor(pool.currencyReserve * lambda)
      : Math.ceil(pool.currencyReserve * lambda);
  if (currencyReserve === pool.currencyReserve) {
    return { poolAfter: pool, commodityReserveDelta: 0, currencyReserveDelta: 0 };
  }
  const commodityReserve = pool.commodityReserve * (currencyReserve / pool.currencyReserve);
  return {
    poolAfter: createAmmPool({
      ...pool,
      commodityReserve,
      currencyReserve,
    }),
    commodityReserveDelta: commodityReserve - pool.commodityReserve,
    currencyReserveDelta: currencyReserve - pool.currencyReserve,
  };
}

export function assertValidExternalMarketLiquidityPolicy(
  policy: ExternalMarketLiquidityPolicy,
): void {
  if (policy.policyVersion.trim().length === 0) {
    throw new Error('external market policyVersion must not be empty');
  }
  if (!Number.isInteger(policy.cadenceMs) || policy.cadenceMs < 1) {
    throw new Error('external market cadenceMs must be a positive integer');
  }
  assertPositiveFinite(policy.commodityReserveFloor, 'commodityReserveFloor');
  assertPositiveFinite(policy.commodityReserveCeiling, 'commodityReserveCeiling');
  assertPositiveFinite(policy.currencyReserveFloor, 'currencyReserveFloor');
  assertPositiveFinite(policy.currencyReserveCeiling, 'currencyReserveCeiling');
  if (policy.commodityReserveCeiling < policy.commodityReserveFloor) {
    throw new Error('commodityReserveCeiling must be at least its floor');
  }
  if (policy.currencyReserveCeiling < policy.currencyReserveFloor) {
    throw new Error('currencyReserveCeiling must be at least its floor');
  }
  if (
    !Number.isFinite(policy.maxAdjustmentRatioPerCadence) ||
    policy.maxAdjustmentRatioPerCadence <= 0 ||
    policy.maxAdjustmentRatioPerCadence > 1
  ) {
    throw new Error('maxAdjustmentRatioPerCadence must be in (0, 1]');
  }
}

function rebalanceReserve(
  current: number,
  floor: number,
  ceiling: number,
  maxAdjustmentRatio: number,
): number {
  const target = current < floor ? floor : current > ceiling ? ceiling : current;
  const adjustment = target - current;
  const boundedAdjustment =
    Math.sign(adjustment) * Math.min(Math.abs(adjustment), current * maxAdjustmentRatio);
  return current + boundedAdjustment;
}

function assertPositiveFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be positive finite`);
  }
}
