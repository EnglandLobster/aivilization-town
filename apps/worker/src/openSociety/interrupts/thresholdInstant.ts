/**
 * Stage 1 body-threshold prediction. A physiological axis only falls while time passes (sleep
 * recovery raises energy, but an axis that is already below its line cannot "cross down" again),
 * so the first instant it falls below the line can be found by halving one interval, exactly as
 * `deathInstant.ts` finds the first death in a step. The probe is pure and supplied by the
 * caller; the answer is an integer millisecond in `(from, until]`.
 *
 * A step of the clock is only as precise as the wake grid, so callers align the answer up to the
 * grid quantum: stepping the town by that quantum then finds the same first instant.
 */
export type PhysiologyValues = {
  readonly satiety: number;
  readonly energy: number;
  readonly health: number;
};
export type BodyThresholds = PhysiologyValues;
export const THRESHOLD_AXES = ['satiety', 'energy', 'health'] as const;
export type ThresholdAxis = (typeof THRESHOLD_AXES)[number];

/** The first instant any watched axis is below its line; `undefined` when none will be. */
export function firstThresholdInstant(input: {
  /** An instant at which every watched axis is at or above its line. */
  readonly from: number;
  readonly until: number;
  readonly thresholds: BodyThresholds;
  readonly probe: (at: number) => PhysiologyValues;
}): number | undefined {
  if (!(input.until > input.from)) return;
  const start = input.probe(input.from);
  const end = input.probe(input.until);
  let first: number | undefined;
  for (const axis of THRESHOLD_AXES) {
    const line = input.thresholds[axis];
    if (start[axis] < line || end[axis] >= line) continue;
    let lo = input.from;
    let hi = input.until;
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (input.probe(mid)[axis] < line) hi = mid;
      else lo = mid;
    }
    if (first === undefined || hi < first) first = hi;
  }
  return first;
}

/** The first instant in `(from, until]` at which a single axis is below `line`. */
export function firstAxisCrossing(input: {
  readonly from: number;
  readonly until: number;
  readonly line: number;
  readonly probe: (at: number) => number;
}): number | undefined {
  if (!(input.until > input.from)) return;
  if (input.probe(input.from) < input.line || input.probe(input.until) >= input.line) return;
  let lo = input.from;
  let hi = input.until;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (input.probe(mid) < input.line) hi = mid;
    else lo = mid;
  }
  return hi;
}
