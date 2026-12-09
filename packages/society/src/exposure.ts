/**
 * `environment-field-v1` exposure dose-response (Track U, RFC §4 D12).
 *
 * Exposure is the time a body activity stage spends at a place times that place's reading. The
 * reading is an objective public fact; this function only turns it into a bounded, monotonic health
 * and sleep effect. It never computes a "liveability score" and never reads a neighbour's field.
 *
 * Pure: no clock, randomness or I/O. The caller passes the committed reading and dwell.
 */
export const ENVIRONMENT_EXPOSURE_VERSION = 'exposure-dose-response-v1' as const;

const DAY_MS = 86_400_000;
/** The most health a full-day maximum dose may remove, in health points. */
export const MAX_EXPOSURE_HEALTH_DELTA = 20;
/** The most a full-day maximum dose may lower sleep quality. */
export const MAX_EXPOSURE_SLEEP_DELTA = 0.5;

export type ExposureDoseResponse = {
  readonly fieldKind: string;
  readonly threshold: number;
  /** The effect at or above the ceiling; `[0, 1]`. */
  readonly maxEffect: number;
};

export type ExposureInput = {
  readonly reading: number;
  readonly ceiling: number;
  readonly dwellMs: number;
  readonly response: ExposureDoseResponse;
};

export type ExposureOutcome = {
  readonly version: typeof ENVIRONMENT_EXPOSURE_VERSION;
  /** `[0, 1]`: the bounded strength of the response. */
  readonly effect: number;
  readonly healthDelta: number;
  readonly sleepQualityDelta: number;
};

const isNonNegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

/**
 * A bounded monotone dose: below the threshold there is no effect; from threshold to ceiling the
 * effect rises linearly and saturates at `maxEffect`. Exposure time scales the damage linearly up
 * to one day and never beyond it.
 */
export function exposureDose(input: ExposureInput): ExposureOutcome {
  if (!isNonNegative(input.reading) || !isNonNegative(input.ceiling) || input.ceiling <= 0)
    throw new Error('invalid-exposure:reading');
  if (!isNonNegative(input.dwellMs) || !Number.isSafeInteger(input.dwellMs))
    throw new Error('invalid-exposure:dwell');
  if (
    !isNonNegative(input.response.threshold) ||
    !isNonNegative(input.response.maxEffect) ||
    input.response.maxEffect > 1
  )
    throw new Error('invalid-exposure:response');
  if (input.reading <= input.response.threshold)
    return {
      version: ENVIRONMENT_EXPOSURE_VERSION,
      effect: 0,
      healthDelta: 0,
      sleepQualityDelta: 0,
    };
  const span = Math.max(input.ceiling - input.response.threshold, 1e-9);
  const fraction = Math.min(1, Math.max(0, (input.reading - input.response.threshold) / span));
  const effect = input.response.maxEffect * fraction;
  const duration = Math.min(1, input.dwellMs / DAY_MS);
  return {
    version: ENVIRONMENT_EXPOSURE_VERSION,
    effect,
    healthDelta: effect * duration * MAX_EXPOSURE_HEALTH_DELTA,
    sleepQualityDelta: effect * duration * MAX_EXPOSURE_SLEEP_DELTA,
  };
}
