/**
 * amm-twap-v1: a deterministic time-weighted average price observer for one AMM pool.
 *
 * The accumulator integrates the pool's spot price over simulation time, Uniswap-v2 style:
 * `priceCumulativeLast` is `∫ price dt` from `originAt` to `lastObservedAt`, and
 * `logPriceCumulativeLast` is `∫ ln(price) dt` (its window mean is the geometric TWAP, which an
 * extreme one-sided spike moves far less than the arithmetic one). The price in force between two
 * observations is the one recorded at the earlier, so a price set and reverted at the same instant
 * carries no weight; to move the TWAP a trader has to leave the pool mispriced for time, exposed to
 * everyone else.
 *
 * Checkpoints are kept in a bounded ring: one at most every `observationIntervalMs`, at most
 * `capacity` of them, oldest dropped. A window query interpolates the cumulative linearly between
 * the two checkpoints around its start (exact when every observation is a checkpoint), so the state
 * is O(capacity) and plain JSON, and it changes only when the pool changes: the settlement layer
 * updates it inside the events that already move the pool (no events of its own).
 *
 * All functions are pure and deterministic; time is integer simulation milliseconds.
 */
export const AMM_TWAP_VERSION = 'amm-twap-v1';

export type TwapPolicy = {
  readonly policyVersion: typeof AMM_TWAP_VERSION;
  /** Minimum spacing between ring checkpoints (0 records every observation that moves time). */
  readonly observationIntervalMs: number;
  /** Ring size: the most checkpoints kept. Covered history ≈ capacity × observationIntervalMs. */
  readonly capacity: number;
  /** Default window of `queryTwap` when the caller gives none. */
  readonly windowMs: number;
};

export function validateTwapPolicy(policy: TwapPolicy): void {
  if (policy.policyVersion !== AMM_TWAP_VERSION) {
    throw new Error('twap policyVersion must be amm-twap-v1');
  }
  if (!Number.isSafeInteger(policy.observationIntervalMs) || policy.observationIntervalMs < 0) {
    throw new Error('twap observationIntervalMs must be a non-negative integer');
  }
  if (!Number.isSafeInteger(policy.capacity) || policy.capacity < 2 || policy.capacity > 10_000) {
    throw new Error('twap capacity must be an integer in [2, 10000]');
  }
  if (!Number.isSafeInteger(policy.windowMs) || policy.windowMs < 1) {
    throw new Error('twap windowMs must be a positive integer');
  }
}
