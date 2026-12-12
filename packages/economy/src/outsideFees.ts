import { getSpotPrice, type AmmPool } from './amm';
import { ceilCents } from '@aivilization/sim-core';
import type { OutsideTraderPolicy } from './outsideTrader';

/**
 * outside-directional-fee-v1: the outside's spread depends on which way a trade moves the pool.
 *
 * A trade that pushes the price further from the outside's reference pays the static half-spread
 * plus `κ` per unit of log deviation, capped at `maxHalfSpread`. A trade that moves the price back
 * toward the reference pays less — never beyond the band `[A_hi(1−h), A_lo(1+h)]`, and never better
 * than the static spread when the pool is already far outside it. Prices are per unit along the
 * constant-product path, so the charge is the integral of that unit price, not the unit price at the
 * start or the end.
 *
 * Properties (proved by `outsideFees.test.ts`):
 * - P1 the fee is never negative;
 * - P2 a wholly corrective trade is never worse than the static spread;
 * - P3 a wholly aggravating trade starts at the static spread at zero deviation and rises with
 *   deviation up to `maxHalfSpread`;
 * - P4 a corrective buy pays at least `min(s(1+h), L)` per unit and a corrective sell receives at
 *   most `max(s(1−h), U)`;
 * - P5 the band edge never beats the external-trade quote at zero net-export balance, so moving the
 *   pool and crossing to the external sector yields no arbitrage the static spread did not have.
 *
 * The closed forms (see `decideOutsideDirectionalFee`): with `k` the invariant, `x(s)=√(k/s)`,
 * `y(s)=√(ks)`, a trade from `a` to `b` moves `dq = (√k/2)·s^{-3/2}·ds`, so
 * `∫s·dq = √k(√b−√a)`, `∫P·dq = P·√k(1/√a−1/√b)` and, with
 * `Φ(s)=√s·(ln(s/A)−2)`, `∫s·ln(s/A)·dq = √k(Φ(b)−Φ(a))`.
 */
export const OUTSIDE_DIRECTIONAL_FEE_VERSION = 'outside-directional-fee-v1' as const;

export type OutsideDirectionalFeePolicy = {
  readonly version: typeof OUTSIDE_DIRECTIONAL_FEE_VERSION;
  /** Half-spread added per unit of log deviation on the aggravating side, [0, 10]. */
  readonly surchargePerLogDeviation: number;
  /** Cap on the aggravating half-spread; the trader's `halfSpread ≤ maxHalfSpread < 1`. */
  readonly maxHalfSpread: number;
  /** Also enable the price-preserving liquidity top-up (external-market-liquidity-v2). */
  readonly liquidity: 'price-preserving';
  /**
   * The market's real `maxAdjustmentRatioPerCadence`, recorded so replay can check the v2
   * rebalance's λ against `[1/(1+r), 1+r]`. Optional for older towns; absent means the widest
   * valid bound (r = 1) is the only one replay can prove.
   */
  readonly maxLiquidityAdjustmentRatioPerCadence?: number;
};

const FEE_KEYS = [
  'version',
  'surchargePerLogDeviation',
  'maxHalfSpread',
  'liquidity',
  'maxLiquidityAdjustmentRatioPerCadence',
] as const;

/** Throws `invalid-outside-directional-fee`; requires an outside-market-trader-v2 policy. */
export function assertOutsideDirectionalFeePolicy(
  p: OutsideDirectionalFeePolicy,
  trader: OutsideTraderPolicy,
): void {
  const fail = (): never => {
    throw new Error('invalid-outside-directional-fee');
  };
  if (p === null || typeof p !== 'object') fail();
  const keys = Object.keys(p);
  if (keys.some((key) => !(FEE_KEYS as readonly string[]).includes(key))) fail();
  if (
    !['version', 'surchargePerLogDeviation', 'maxHalfSpread', 'liquidity'].every((key) =>
      keys.includes(key),
    )
  )
    fail();
  if (
    p.maxLiquidityAdjustmentRatioPerCadence !== undefined &&
    (!Number.isFinite(p.maxLiquidityAdjustmentRatioPerCadence) ||
      p.maxLiquidityAdjustmentRatioPerCadence <= 0 ||
      p.maxLiquidityAdjustmentRatioPerCadence > 1)
  )
    fail();
  if (p.version !== OUTSIDE_DIRECTIONAL_FEE_VERSION) fail();
  if (trader.version !== 'outside-market-trader-v2') fail();
  if (
    !Number.isFinite(p.surchargePerLogDeviation) ||
    p.surchargePerLogDeviation < 0 ||
    p.surchargePerLogDeviation > 10
  )
    fail();
  if (
    !Number.isFinite(p.maxHalfSpread) ||
    p.maxHalfSpread < trader.halfSpread ||
    p.maxHalfSpread >= 1
  )
    fail();
  if (p.liquidity !== 'price-preserving') fail();
}

export type OutsideFeeBand = {
  readonly anchor: number;
  readonly low: number;
  readonly high: number;
};

/**
 * The band the corrective side may quote inside: `L = max(A, A_base)·(1−h)` and
 * `U = min(A, A_base)·(1+h)`. The v2 trader's shock bound guarantees `L < U`.
 */
export function outsideFeeBand(input: {
  readonly halfSpread: number;
  readonly anchor: number;
  readonly anchorBase: number;
}): OutsideFeeBand {
  const h = input.halfSpread;
  if (!Number.isFinite(h) || h < 0 || h >= 1) throw new Error('invalid-outside-directional-fee');
  if (
    !Number.isFinite(input.anchor) ||
    input.anchor <= 0 ||
    !Number.isFinite(input.anchorBase) ||
    input.anchorBase <= 0
  )
    throw new Error('invalid-outside-directional-fee');
  const highSide = Math.max(input.anchor, input.anchorBase);
  const lowSide = Math.min(input.anchor, input.anchorBase);
  const low = highSide * (1 - h);
  const high = lowSide * (1 + h);
  if (!(low < high) || !Number.isFinite(low) || !Number.isFinite(high))
    throw new Error('invalid-outside-directional-fee');
  return { anchor: input.anchor, low, high };
}

export type OutsideDirectionalFeeQuote = {
  readonly side: 'buy' | 'sell';
  readonly spotBefore: number;
  readonly spotAfter: number;
  readonly band: OutsideFeeBand;
  /** The plain path's pool amount on the constant-product path. */
  readonly plainAmount: number;
  /** What the resident pays (buy) or receives (sell) under the per-unit prices. */
  readonly dynamicAmount: number;
  readonly correctiveFee: number;
  readonly awayFee: number;
  /** Whole cents, rounded against the trader (up), never negative. */
  readonly fee: number;
};

/**
 * The spread on one trade from `poolBefore` to `poolAfter`. `poolAfter` is only read for its spot;
 * `k` comes from `poolBefore`, which is what the piecewise integral needs.
 */
export function decideOutsideDirectionalFee(input: {
  readonly trader: OutsideTraderPolicy;
  readonly fee: OutsideDirectionalFeePolicy;
  readonly side: 'buy' | 'sell';
  readonly poolBefore: AmmPool;
  readonly poolAfter: AmmPool;
  readonly anchor: number;
  readonly anchorBase: number;
}): OutsideDirectionalFeeQuote {
  const h = input.trader.halfSpread;
  const kappa = input.fee.surchargePerLogDeviation;
  const hMax = input.fee.maxHalfSpread;
  const band = outsideFeeBand({
    halfSpread: h,
    anchor: input.anchor,
    anchorBase: input.anchorBase,
  });
  const A = input.anchor;
  const s0 = getSpotPrice(input.poolBefore);
  const s1 = getSpotPrice(input.poolAfter);
  if (input.side === 'buy' ? !(s1 >= s0) : !(s1 <= s0))
    throw new Error('outside-fee-path-direction');
  const rootK = Math.sqrt(input.poolBefore.commodityReserve * input.poolBefore.currencyReserve);
  const rootS0 = Math.sqrt(s0);
  const rootS1 = Math.sqrt(s1);
  const plainAmount = rootK * Math.abs(rootS1 - rootS0);
  if (s0 === s1)
    return {
      side: input.side,
      spotBefore: s0,
      spotAfter: s1,
      band,
      plainAmount: 0,
      dynamicAmount: 0,
      correctiveFee: 0,
      awayFee: 0,
      fee: 0,
    };

  const [a, b] = input.side === 'buy' ? [s0, s1] : [s1, s0];
  const correctiveLimit = input.side === 'buy' ? band.low / (1 + h) : band.high / (1 - h);
  const capSpot =
    kappa === 0
      ? undefined
      : input.side === 'buy'
        ? A * Math.exp((hMax - h) / kappa)
        : A * Math.exp(-(hMax - h) / kappa);
  const points = new Set<number>([a, b]);
  const add = (value: number) => {
    if (Number.isFinite(value) && value > a && value < b) points.add(value);
  };
  add(A);
  add(correctiveLimit);
  add(input.side === 'buy' ? band.low : band.high);
  if (capSpot !== undefined) add(capSpot);
  const bounds = [...points].sort((left, right) => left - right);

  let dynamicAmount = 0;
  let correctiveFee = 0;
  let awayFee = 0;
  for (let i = 0; i + 1 < bounds.length; i++) {
    const lo = bounds[i]!;
    const hi = bounds[i + 1]!;
    if (!(lo < hi)) continue;
    const mid = (lo + hi) / 2;
    const segmentPlain = rootK * (Math.sqrt(hi) - Math.sqrt(lo));
    const segmentAmount =
      input.side === 'buy'
        ? buySegment(lo, hi, mid, { A, h, hMax, kappa, band, rootK })
        : sellSegment(lo, hi, mid, { A, h, hMax, kappa, band, rootK });
    dynamicAmount += segmentAmount;
    const difference =
      input.side === 'buy' ? segmentAmount - segmentPlain : segmentPlain - segmentAmount;
    if (difference < -1e-9 * segmentPlain) throw new Error('outside-fee-invariant');
    const corrective = input.side === 'buy' ? mid < A : mid > A;
    if (corrective) correctiveFee += difference;
    else awayFee += difference;
  }
  const difference =
    input.side === 'buy' ? dynamicAmount - plainAmount : plainAmount - dynamicAmount;
  if (difference < -1e-9 * plainAmount) throw new Error('outside-fee-invariant');
  const fee = Math.max(0, ceilCents(difference));
  return {
    side: input.side,
    spotBefore: s0,
    spotAfter: s1,
    band,
    plainAmount,
    dynamicAmount,
    correctiveFee,
    awayFee,
    fee,
  };
}

const phi = (s: number, A: number) => Math.sqrt(s) * (Math.log(s / A) - 2);

function buySegment(
  lo: number,
  hi: number,
  mid: number,
  c: {
    readonly A: number;
    readonly h: number;
    readonly hMax: number;
    readonly kappa: number;
    readonly band: OutsideFeeBand;
    readonly rootK: number;
  },
): number {
  const rise = Math.sqrt(hi) - Math.sqrt(lo);
  if (mid < c.A) {
    if (mid < c.band.low / (1 + c.h)) return (1 + c.h) * c.rootK * rise;
    if (mid < c.band.low) return c.band.low * c.rootK * (1 / Math.sqrt(lo) - 1 / Math.sqrt(hi));
    return c.rootK * rise;
  }
  const capSpot = c.kappa === 0 ? undefined : c.A * Math.exp((c.hMax - c.h) / c.kappa);
  if (capSpot !== undefined && mid >= capSpot) return (1 + c.hMax) * c.rootK * rise;
  return c.rootK * ((1 + c.h) * rise + c.kappa * (phi(hi, c.A) - phi(lo, c.A)));
}

function sellSegment(
  lo: number,
  hi: number,
  mid: number,
  c: {
    readonly A: number;
    readonly h: number;
    readonly hMax: number;
    readonly kappa: number;
    readonly band: OutsideFeeBand;
    readonly rootK: number;
  },
): number {
  const rise = Math.sqrt(hi) - Math.sqrt(lo);
  if (mid > c.A) {
    if (mid > c.band.high / (1 - c.h)) return (1 - c.h) * c.rootK * rise;
    if (mid > c.band.high) return c.band.high * c.rootK * (1 / Math.sqrt(lo) - 1 / Math.sqrt(hi));
    return c.rootK * rise;
  }
  const capSpot = c.kappa === 0 ? undefined : c.A * Math.exp(-(c.hMax - c.h) / c.kappa);
  if (capSpot !== undefined && mid <= capSpot) return (1 - c.hMax) * c.rootK * rise;
  return c.rootK * ((1 - c.h) * rise + c.kappa * (phi(hi, c.A) - phi(lo, c.A)));
}

/**
 * The per-unit bid and ask at the current spot for a marginal trade. Used by the observation view;
 * the general quote integrates these over the path.
 */
export function outsideDirectionalMarginalQuote(input: {
  readonly trader: OutsideTraderPolicy;
  readonly fee: OutsideDirectionalFeePolicy;
  readonly spot: number;
  readonly anchor: number;
  readonly anchorBase: number;
}): { readonly bid: number; readonly ask: number; readonly band: OutsideFeeBand } {
  const h = input.trader.halfSpread;
  const kappa = input.fee.surchargePerLogDeviation;
  const hMax = input.fee.maxHalfSpread;
  const band = outsideFeeBand({
    halfSpread: h,
    anchor: input.anchor,
    anchorBase: input.anchorBase,
  });
  const spot = input.spot;
  const ask =
    spot < input.anchor
      ? Math.min(spot * (1 + h), Math.max(spot, band.low))
      : spot * (1 + Math.min(hMax, h + kappa * Math.log(spot / input.anchor)));
  const bid =
    spot > input.anchor
      ? Math.max(spot * (1 - h), Math.min(spot, band.high))
      : spot * (1 - Math.min(hMax, h + kappa * Math.log(input.anchor / spot)));
  return { bid, ask, band };
}
