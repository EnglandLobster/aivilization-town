import { getSpotPrice, type AmmPool } from './amm';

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

export type TwapCheckpoint = {
  readonly at: number;
  readonly priceCumulative: number;
  readonly logPriceCumulative: number;
};

export type TwapAccumulator = {
  readonly policyVersion: typeof AMM_TWAP_VERSION;
  readonly originAt: number;
  readonly lastObservedAt: number;
  /** The spot price in force since `lastObservedAt`. */
  readonly lastPrice: number;
  readonly priceCumulativeLast: number;
  readonly logPriceCumulativeLast: number;
  /** Ascending by `at`, at most `policy.capacity`; the first is the origin until it is dropped. */
  readonly checkpoints: readonly TwapCheckpoint[];
};

export type TwapQuote = {
  /** Time-weighted arithmetic mean price over the covered window. */
  readonly arithmeticMean: number;
  /** Time-weighted geometric mean price over the covered window. */
  readonly geometricMean: number;
  readonly fromAt: number;
  readonly toAt: number;
  /** Covered span: shorter than the requested window when history does not reach that far. */
  readonly coveredMs: number;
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

export function createTwapAccumulator(input: {
  readonly policy: TwapPolicy;
  readonly at: number;
  readonly price: number;
}): TwapAccumulator {
  validateTwapPolicy(input.policy);
  assertTime(input.at, 'at');
  assertPrice(input.price);
  return {
    policyVersion: AMM_TWAP_VERSION,
    originAt: input.at,
    lastObservedAt: input.at,
    lastPrice: input.price,
    priceCumulativeLast: 0,
    logPriceCumulativeLast: 0,
    checkpoints: [{ at: input.at, priceCumulative: 0, logPriceCumulative: 0 }],
  };
}

/**
 * Records that the price is `price` from `at` on: the price in force since `lastObservedAt` is
 * accrued over the elapsed time first. Several observations at one instant keep only the last
 * price. Time must not go backwards.
 */
export function observeTwap(
  accumulator: TwapAccumulator,
  input: { readonly policy: TwapPolicy; readonly at: number; readonly price: number },
): TwapAccumulator {
  validateTwapPolicy(input.policy);
  assertPrice(input.price);
  const point = cumulativeAt(accumulator, input.at);
  const last = accumulator.checkpoints[accumulator.checkpoints.length - 1];
  const due =
    last === undefined ||
    (input.at > last.at && input.at - last.at >= input.policy.observationIntervalMs);
  const checkpoints = due
    ? [...accumulator.checkpoints, point].slice(-input.policy.capacity)
    : accumulator.checkpoints;
  return {
    ...accumulator,
    lastObservedAt: input.at,
    lastPrice: input.price,
    priceCumulativeLast: point.priceCumulative,
    logPriceCumulativeLast: point.logPriceCumulative,
    checkpoints,
  };
}

/** `observeTwap` with the pool's spot price: call it after every change to the pool. */
export function observeTwapPool(
  accumulator: TwapAccumulator,
  input: { readonly policy: TwapPolicy; readonly at: number; readonly pool: AmmPool },
): TwapAccumulator {
  return observeTwap(accumulator, {
    policy: input.policy,
    at: input.at,
    price: getSpotPrice(input.pool),
  });
}

/**
 * The TWAP over `[at − windowMs, at]` (default window from the policy), extrapolating the current
 * price from `lastObservedAt` to `at`. When history is shorter than the window the covered span is
 * reported; with no elapsed time at all the current price is returned.
 */
export function queryTwap(
  accumulator: TwapAccumulator,
  input: { readonly policy: TwapPolicy; readonly at: number; readonly windowMs?: number },
): TwapQuote {
  validateTwapPolicy(input.policy);
  const windowMs = input.windowMs ?? input.policy.windowMs;
  if (!Number.isSafeInteger(windowMs) || windowMs < 1) {
    throw new Error('twap windowMs must be a positive integer');
  }
  const end = cumulativeAt(accumulator, input.at);
  const oldest = accumulator.checkpoints[0]?.at ?? accumulator.lastObservedAt;
  const fromAt = Math.max(oldest, input.at - windowMs);
  const coveredMs = input.at - fromAt;
  if (coveredMs <= 0) {
    return {
      arithmeticMean: accumulator.lastPrice,
      geometricMean: accumulator.lastPrice,
      fromAt: input.at,
      toAt: input.at,
      coveredMs: 0,
    };
  }
  const start = interpolatedCumulative(accumulator, fromAt);
  return {
    arithmeticMean: (end.priceCumulative - start.priceCumulative) / coveredMs,
    geometricMean: Math.exp((end.logPriceCumulative - start.logPriceCumulative) / coveredMs),
    fromAt,
    toAt: input.at,
    coveredMs,
  };
}

/** Checks a stored accumulator (e.g. on replay) against the policy and its own invariants. */
export function assertTwapAccumulator(accumulator: TwapAccumulator, policy: TwapPolicy): void {
  validateTwapPolicy(policy);
  const a = accumulator;
  if (a.policyVersion !== AMM_TWAP_VERSION) throw new Error('invalid-twap-accumulator');
  assertTime(a.originAt, 'originAt');
  assertTime(a.lastObservedAt, 'lastObservedAt');
  assertPrice(a.lastPrice);
  if (
    a.lastObservedAt < a.originAt ||
    !Number.isFinite(a.priceCumulativeLast) ||
    !Number.isFinite(a.logPriceCumulativeLast) ||
    a.checkpoints.length < 1 ||
    a.checkpoints.length > policy.capacity
  )
    throw new Error('invalid-twap-accumulator');
  let previous = a.originAt - 1;
  for (const c of a.checkpoints) {
    if (
      !Number.isSafeInteger(c.at) ||
      c.at <= previous ||
      c.at > a.lastObservedAt ||
      !Number.isFinite(c.priceCumulative) ||
      !Number.isFinite(c.logPriceCumulative)
    )
      throw new Error('invalid-twap-accumulator');
    previous = c.at;
  }
}

function cumulativeAt(accumulator: TwapAccumulator, at: number): TwapCheckpoint {
  assertTime(at, 'at');
  const elapsed = at - accumulator.lastObservedAt;
  if (elapsed < 0) throw new Error('twap-time-went-backwards');
  return {
    at,
    priceCumulative: accumulator.priceCumulativeLast + accumulator.lastPrice * elapsed,
    logPriceCumulative:
      accumulator.logPriceCumulativeLast + Math.log(accumulator.lastPrice) * elapsed,
  };
}

/** Cumulative at `at ≥ oldest checkpoint`, interpolated between the surrounding known points. */
function interpolatedCumulative(accumulator: TwapAccumulator, at: number): TwapCheckpoint {
  if (at >= accumulator.lastObservedAt) return cumulativeAt(accumulator, at);
  const points: readonly TwapCheckpoint[] = [
    ...accumulator.checkpoints,
    {
      at: accumulator.lastObservedAt,
      priceCumulative: accumulator.priceCumulativeLast,
      logPriceCumulative: accumulator.logPriceCumulativeLast,
    },
  ];
  // Largest point at or before `at` (binary search over ascending `at`).
  let low = 0;
  let high = points.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (points[mid]!.at <= at) low = mid;
    else high = mid - 1;
  }
  const before = points[low]!;
  const after = points[low + 1];
  if (before.at === at || after === undefined) return { ...before, at };
  const t = (at - before.at) / (after.at - before.at);
  return {
    at,
    priceCumulative: before.priceCumulative + t * (after.priceCumulative - before.priceCumulative),
    logPriceCumulative:
      before.logPriceCumulative + t * (after.logPriceCumulative - before.logPriceCumulative),
  };
}

function assertTime(value: number, name: string): void {
  if (!Number.isSafeInteger(value)) throw new Error(`twap ${name} must be an integer time`);
}

function assertPrice(value: number): void {
  if (!Number.isFinite(value) || value <= 0) throw new Error('twap price must be positive finite');
}
