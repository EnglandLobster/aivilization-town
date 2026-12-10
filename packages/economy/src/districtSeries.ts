/**
 * `functional-districts-v1` statistics series (RFC W3 §4 D11, §6).
 *
 * The three-district opening publishes district series beside the town-wide ones: the district's
 * median committed rent, its committed turnover, commute trips and the non-resident labour force.
 * Small cells are suppressed by the same k rule as every other publication; the statistics side
 * never imports the observation side, and the write side has no land-price score: the gradient
 * exists only in committed rents and sales.
 *
 * Wave 0 freezes the closed series ids, the frame and structural validators only.
 */

export const DISTRICT_SERIES_VERSION = 'functional-districts-v1' as const;
export type DistrictSeriesVersion = typeof DISTRICT_SERIES_VERSION;

/** The district series a publication may carry. */
export const DISTRICT_SERIES_IDS = [
  'district-rent-median',
  'district-turnover',
  'commute-trips',
  'nonresident-labor',
] as const;
export type DistrictSeriesId = (typeof DISTRICT_SERIES_IDS)[number];

/** One district cell of one period; suppression is a fact on the frame. */
export type DistrictSeriesFrame = {
  readonly version: typeof DISTRICT_SERIES_VERSION;
  readonly seriesId: DistrictSeriesId;
  readonly districtId: string;
  readonly period: string;
  readonly value: number;
  readonly suppressed: boolean;
  readonly sampleSize: number;
};

/** The published block of district frames for one period. */
export type DistrictSeriesPublication = {
  readonly version: typeof DISTRICT_SERIES_VERSION;
  readonly publicationId: string;
  readonly period: string;
  readonly frames: readonly DistrictSeriesFrame[];
  readonly suppressionThresholdK: number;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isArrayOf = <T>(value: unknown): value is readonly T[] => Array.isArray(value);

/** Throws `invalid-district-series-publication:<detail>`. */
export function assertDistrictSeriesPublication(publication: DistrictSeriesPublication): void {
  if (!isRecord(publication)) throw new Error('invalid-district-series:shape');
  if (publication.version !== DISTRICT_SERIES_VERSION)
    throw new Error('invalid-district-series:version');
  if (!isName(publication.publicationId) || !isName(publication.period))
    throw new Error('invalid-district-series:identity');
  if (
    !Number.isSafeInteger(publication.suppressionThresholdK) ||
    publication.suppressionThresholdK < 1
  )
    throw new Error('invalid-district-series:threshold');
  if (!isArrayOf<DistrictSeriesFrame>(publication.frames) || publication.frames.length === 0)
    throw new Error('invalid-district-series:frames');
  for (const frame of publication.frames) {
    if (!isRecord(frame)) throw new Error('invalid-district-series:frame');
    if (
      typeof frame.seriesId !== 'string' ||
      !(DISTRICT_SERIES_IDS as readonly string[]).includes(frame.seriesId)
    )
      throw new Error('invalid-district-series:series-id');
    if (!isName(frame.districtId) || !isName(frame.period))
      throw new Error('invalid-district-series:frame-identity');
    if (!isAmount(frame.value)) throw new Error('invalid-district-series:value');
    if (!isCount(frame.sampleSize)) throw new Error('invalid-district-series:sample');
    if (typeof frame.suppressed !== 'boolean')
      throw new Error('invalid-district-series:suppressed');
    // A cell below k is always suppressed; publishing it raw would be a disclosure error.
    if (frame.sampleSize < publication.suppressionThresholdK && !frame.suppressed)
      throw new Error('invalid-district-series:small-cell-not-suppressed');
  }
}
