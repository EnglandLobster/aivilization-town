/**
 * `hazard-physics-v1` law evaluation (Track R1, RFC W2b §4 D5).
 *
 * The rate is a bounded, piecewise-linear and monotone function of committed state:
 *
 *   rate = clamp(base + conditionWeight × (1 − condition)
 *                     + exposureWeight × exposure
 *                     − protectionWeight × protection, min, max)
 *
 * Every term is integer parts per million, so a replay reproduces the same integer from the same
 * committed floats. A higher condition or protection never raises the rate; a denser neighbourhood
 * or longer overtime never lowers it. Severity is a finite band drawn from the definition's weights,
 * never a continuous score. Nothing here reads a clock, a random source or the environment: the
 * draw and its second severity draw are arguments `world` derives from `sim-core`.
 */
import {
  HAZARD_SEVERITY_BANDS,
  HAZARD_PHYSICS_VERSION,
  type HazardKind,
  type HazardRateSpec,
  type HazardSeverityBand,
} from '../hazard';

export const HAZARD_DRAW_SCALE = 1_000_000;

/** The committed state a rate reads; each field is normalised to `[0, 1]` by the caller's law. */
export type HazardLawInput = {
  /** Built condition (fire) or equipment state (work injury); `[0, 1]`. */
  readonly condition: number;
  /** Neighbouring density (fire) or overtime fraction (work injury); `[0, 1]`. */
  readonly exposure: number;
  /** Protection investment (fire) or skill factor (work injury); `[0, 1]`. */
  readonly protection: number;
};

export type HazardDrawInput = {
  /** The physical hit draw in `[0, 1_000_000)`. */
  readonly hitPpm: number;
  /** The severity draw in `[0, 1_000_000)`; separate so a hit's band is not correlated. */
  readonly severityPpm: number;
};

const isUnit = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;

const isDraw = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isSafeInteger(value) &&
  value >= 0 &&
  value < HAZARD_DRAW_SCALE;

function assertInput(input: HazardLawInput): void {
  if (!isUnit(input.condition) || !isUnit(input.exposure) || !isUnit(input.protection))
    throw new Error('invalid-hazard-law:input');
}

/** `Math.round` on a ppm product keeps one unit of state worth at most one ppm of rate. */
function weighted(weightPpm: number, fractionPpm: number): number {
  return Math.round((weightPpm * fractionPpm) / HAZARD_DRAW_SCALE);
}

/**
 * The bounded rate for one entity at one instant. Monotone non-increasing in `condition` and
 * `protection`, non-decreasing in `exposure`, and always inside `[minRatePpm, maxRatePpm]`.
 */
export function hazardRatePpm(spec: HazardRateSpec, input: HazardLawInput): number {
  assertInput(input);
  const conditionPpm = Math.round(input.condition * HAZARD_DRAW_SCALE);
  const exposurePpm = Math.round(input.exposure * HAZARD_DRAW_SCALE);
  const protectionPpm = Math.round(input.protection * HAZARD_DRAW_SCALE);
  const delta =
    weighted(spec.conditionWeightPpm, HAZARD_DRAW_SCALE - conditionPpm) +
    weighted(spec.exposureWeightPpm, exposurePpm) -
    weighted(spec.protectionWeightPpm, protectionPpm);
  const rate = spec.baseRatePpm + delta;
  return Math.min(spec.maxRatePpm, Math.max(spec.minRatePpm, rate));
}

/** The band a severity draw selects; total weights are validated to one million. */
export function severityBandFromDraw(
  spec: HazardRateSpec,
  severityPpm: number,
): HazardSeverityBand {
  if (!isDraw(severityPpm)) throw new Error('invalid-hazard-law:severity-draw');
  let cumulative = 0;
  for (const share of spec.severity) {
    cumulative += share.weightPpm;
    if (severityPpm < cumulative) return share.band;
  }
  // Numerical exhaustion of the declared weights; the validator guarantees a total of 1,000,000.
  return HAZARD_SEVERITY_BANDS[HAZARD_SEVERITY_BANDS.length - 1]!;
}

/** True when the physical draw falls below the rate; the only way a loss may start. */
export function hazardHit(ratePpm: number, hitPpm: number): boolean {
  if (!isDraw(hitPpm)) throw new Error('invalid-hazard-law:hit-draw');
  if (!Number.isSafeInteger(ratePpm) || ratePpm < 0 || ratePpm > HAZARD_DRAW_SCALE)
    throw new Error('invalid-hazard-law:rate');
  return hitPpm < ratePpm;
}

/** A convenience wrapper: the rate for one `kind` from a two-law definition. */
export function hazardRateFor(
  spec: HazardRateSpec,
  kind: HazardKind,
  input: HazardLawInput,
): number {
  if (spec.kind !== kind) throw new Error(`invalid-hazard-law:kind:${spec.kind}/${kind}`);
  if (spec.version !== HAZARD_PHYSICS_VERSION) throw new Error('invalid-hazard-law:version');
  return hazardRatePpm(spec, input);
}
