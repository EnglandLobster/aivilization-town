/**
 * `cross-district-transit-v1`: inter-district lines on top of `town-transit-v1`
 * (RFC W3 §4 D12).
 *
 * Each line runs between two district gateways with its own headway, seats and segment fares
 * (public parameters). Operating cost still comes from the infrastructure budget. Door-to-door
 * travel already supports multiple legs; commuting is just a body intent in a schedule.
 *
 * Wave 0 freezes the line shape and structural validators only.
 */

export const CROSS_DISTRICT_TRANSIT_VERSION = 'cross-district-transit-v1' as const;
export type CrossDistrictTransitVersion = typeof CROSS_DISTRICT_TRANSIT_VERSION;

export type CrossDistrictLine = {
  readonly version: typeof CROSS_DISTRICT_TRANSIT_VERSION;
  readonly lineId: string;
  readonly fromAreaId: string;
  readonly toAreaId: string;
  readonly headwayMs: number;
  readonly seatCapacity: number;
  readonly farePerSegment: number;
};

export type CrossDistrictTransitTerms = {
  readonly version: typeof CROSS_DISTRICT_TRANSIT_VERSION;
  readonly lines: readonly CrossDistrictLine[];
  readonly operatingBudget: number;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isArrayOf = <T>(value: unknown): value is readonly T[] => Array.isArray(value);

/** Throws `invalid-cross-district-transit:<detail>`. */
export function assertCrossDistrictTransitTerms(terms: CrossDistrictTransitTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-cross-district-transit:shape');
  if (terms.version !== CROSS_DISTRICT_TRANSIT_VERSION)
    throw new Error('invalid-cross-district-transit:version');
  if (!isAmount(terms.operatingBudget)) throw new Error('invalid-cross-district-transit:budget');
  if (!isArrayOf<CrossDistrictLine>(terms.lines) || terms.lines.length === 0)
    throw new Error('invalid-cross-district-transit:lines');
  const seen = new Set<string>();
  for (const line of terms.lines) {
    if (line.version !== CROSS_DISTRICT_TRANSIT_VERSION)
      throw new Error('invalid-cross-district-transit:line-version');
    if (!isName(line.lineId) || !isName(line.fromAreaId) || !isName(line.toAreaId))
      throw new Error('invalid-cross-district-transit:line-identity');
    if (seen.has(line.lineId)) throw new Error('invalid-cross-district-transit:duplicate-line');
    seen.add(line.lineId);
    if (line.fromAreaId === line.toAreaId) throw new Error('invalid-cross-district-transit:self');
    if (!Number.isSafeInteger(line.headwayMs) || line.headwayMs <= 0)
      throw new Error('invalid-cross-district-transit:headway');
    if (!Number.isSafeInteger(line.seatCapacity) || line.seatCapacity <= 0)
      throw new Error('invalid-cross-district-transit:seats');
    if (!isAmount(line.farePerSegment)) throw new Error('invalid-cross-district-transit:fare');
  }
}
