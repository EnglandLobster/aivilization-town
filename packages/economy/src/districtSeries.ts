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

/**
 * One committed rent fact a district series reads: an opening-slice lease or a later committed
 * rent. A rent is money per month for a floor area; the series reads the rent per square metre so
 * a large and a small unit compare. There is no land-price score anywhere on the write side.
 */
export type DistrictRentFact = {
  readonly factId: string;
  readonly districtId: string;
  readonly placeId: string;
  readonly monthlyRent: number;
  readonly floorAreaM2: number;
  readonly at: number;
  readonly source: 'opening-slice' | 'committed';
};

/** Throws `invalid-district-rent-fact:<detail>`. */
export function assertDistrictRentFact(fact: DistrictRentFact): void {
  if (!isRecord(fact)) throw new Error('invalid-district-rent-fact:shape');
  if (!isName(fact.factId) || !isName(fact.districtId) || !isName(fact.placeId))
    throw new Error('invalid-district-rent-fact:identity');
  if (!isAmount(fact.monthlyRent) || fact.monthlyRent <= 0)
    throw new Error('invalid-district-rent-fact:rent');
  if (!isAmount(fact.floorAreaM2) || fact.floorAreaM2 <= 0)
    throw new Error('invalid-district-rent-fact:area');
  if (!isCount(fact.at)) throw new Error('invalid-district-rent-fact:at');
  if (fact.source !== 'opening-slice' && fact.source !== 'committed')
    throw new Error('invalid-district-rent-fact:source');
}

/** The committed samples of one period, per district. */
export type DistrictSeriesSamples = {
  /** Rent per square metre per month of every rent fact in force in the period. */
  readonly rentPerM2: Readonly<Record<string, readonly number[]>>;
  /** The amounts of the period's committed receipts by actors located in the district. */
  readonly turnover: Readonly<Record<string, readonly number[]>>;
  /** Cross-district trips that started in the district. */
  readonly commuteTrips: Readonly<Record<string, number>>;
  /** Non-residents employed by an employer located in the district. */
  readonly nonresidentLabor: Readonly<Record<string, number>>;
};

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length === 0) return 0;
  return sorted.length % 2 === 1
    ? sorted[middle]!
    : Math.round(((sorted[middle - 1]! + sorted[middle]!) / 2) * 100) / 100;
};

const roundMoney = (value: number): number => Math.round(value * 100) / 100;

/**
 * Builds one period's publication from committed samples: rent median per square metre, total
 * turnover, commute trips and the non-resident labour force, one frame per district and series. A
 * cell below k is suppressed and carries no value (0), exactly as the town-wide method does.
 */
export function planDistrictSeriesPublication(input: {
  readonly publicationId: string;
  readonly period: string;
  readonly districtIds: readonly string[];
  readonly suppressionThresholdK: number;
  readonly samples: DistrictSeriesSamples;
}): DistrictSeriesPublication {
  const k = input.suppressionThresholdK;
  const frames: DistrictSeriesFrame[] = [];
  const frame = (
    seriesId: DistrictSeriesId,
    districtId: string,
    value: number,
    sampleSize: number,
  ): DistrictSeriesFrame => ({
    version: DISTRICT_SERIES_VERSION,
    seriesId,
    districtId,
    period: input.period,
    value: sampleSize < k ? 0 : value,
    suppressed: sampleSize < k,
    sampleSize,
  });
  for (const districtId of input.districtIds) {
    const rents = input.samples.rentPerM2[districtId] ?? [];
    frames.push(frame('district-rent-median', districtId, median(rents), rents.length));
    const receipts = input.samples.turnover[districtId] ?? [];
    frames.push(
      frame(
        'district-turnover',
        districtId,
        roundMoney(receipts.reduce((sum, amount) => sum + amount, 0)),
        receipts.length,
      ),
    );
    const trips = input.samples.commuteTrips[districtId] ?? 0;
    frames.push(frame('commute-trips', districtId, trips, trips));
    const labor = input.samples.nonresidentLabor[districtId] ?? 0;
    frames.push(frame('nonresident-labor', districtId, labor, labor));
  }
  const publication: DistrictSeriesPublication = {
    version: DISTRICT_SERIES_VERSION,
    publicationId: input.publicationId,
    period: input.period,
    frames,
    suppressionThresholdK: k,
  };
  assertDistrictSeriesPublication(publication);
  return publication;
}

/** The rent per square metre of one fact, rounded to cents. */
export function rentPerSquareMetre(fact: DistrictRentFact): number {
  return roundMoney(fact.monthlyRent / fact.floorAreaM2);
}
