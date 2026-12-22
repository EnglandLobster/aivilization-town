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

import { refusal } from '@aivilization/sim-core';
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
  /** In-vehicle time between the two gateways (definition data; absent: not yet timetabled). */
  readonly rideSeconds?: number;
  /**
   * `town-bus-queue-v1` capability on this line: a rider whose nearest departure is full waits
   * for the next departure with a free seat instead of being refused. Absent: old behaviour.
   */
  readonly waitForNextSeat?: boolean;
};

export type CrossDistrictTransitTerms = {
  readonly version: typeof CROSS_DISTRICT_TRANSIT_VERSION;
  readonly lines: readonly CrossDistrictLine[];
  readonly operatingBudget: number;
  /**
   * The public body whose staff may publish a line's headway and fare (an opening public employer
   * id; absent: no one can change the published parameters).
   */
  readonly governingEmployerId?: string;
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
  if (terms.governingEmployerId !== undefined && !isName(terms.governingEmployerId))
    throw new Error('invalid-cross-district-transit:governing-employer');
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
    if (
      line.rideSeconds !== undefined &&
      (!Number.isSafeInteger(line.rideSeconds) || line.rideSeconds <= 0)
    )
      throw new Error('invalid-cross-district-transit:ride-seconds');
    if (line.waitForNextSeat !== undefined && typeof line.waitForNextSeat !== 'boolean')
      throw new Error('invalid-cross-district-transit:wait-for-next-seat');
  }
}

/** A line as published: its parameters and the instant the current headway was published. */
export type PublishedCrossDistrictLine = CrossDistrictLine & { readonly publishedAt: number };

/**
 * The first departure strictly after `at`: departures sit every headway from the publication. A
 * bus leaving at the very instant of the booking has already left (W4.F: a ride booked exactly on
 * a boundary used to get `departureAt === at`, which the `(from, to]` departure cadence never
 * reaches, so the ride stayed booked forever).
 */
export function nextDepartureAt(line: PublishedCrossDistrictLine, at: number): number {
  if (at <= line.publishedAt) return line.publishedAt + line.headwayMs;
  const elapsed = at - line.publishedAt;
  const k = Math.floor(elapsed / line.headwayMs) + 1;
  return line.publishedAt + k * line.headwayMs;
}

/** Every departure boundary in `(from, to]`, in order. */
export function departuresBetween(
  line: PublishedCrossDistrictLine,
  from: number,
  to: number,
): readonly number[] {
  const out: number[] = [];
  for (let at = nextDepartureAt(line, from + 1); at <= to; at += line.headwayMs) out.push(at);
  return out;
}

/** The end of a line the rider boards at and the end they ride to. */
export type RideDirection = { readonly fromAreaId: string; readonly toAreaId: string };

export type CrossDistrictRideDecision =
  | {
      readonly accepted: true;
      readonly departureAt: number;
      readonly fare: number;
      readonly direction: RideDirection;
    }
  | { readonly accepted: false; readonly reason: string };

/**
 * One booking: the rider stands in one of the line's two districts and rides to the other, on the
 * next departure that still has a seat. The fare is one segment at the published fare; the code
 * neither chooses the line nor the time for the rider.
 */
export function decideCrossDistrictRide(input: {
  readonly line: PublishedCrossDistrictLine;
  readonly riderAreaId: string | undefined;
  readonly at: number;
  readonly seatsTaken: (departureAt: number) => number;
  readonly riderBalance: number;
}): CrossDistrictRideDecision {
  const line = input.line;
  if (input.riderAreaId !== line.fromAreaId && input.riderAreaId !== line.toAreaId)
    return { accepted: false, reason: refusal('transit:rider-not-at-line-end') };
  const direction =
    input.riderAreaId === line.fromAreaId
      ? { fromAreaId: line.fromAreaId, toAreaId: line.toAreaId }
      : { fromAreaId: line.toAreaId, toAreaId: line.fromAreaId };
  let departureAt = nextDepartureAt(line, input.at);
  if (line.waitForNextSeat === true) {
    // First come, first served: a full departure leaves without this rider, who takes the next
    // departure that still has a seat (bounded look-ahead keeps a never-emptying line finite).
    let attempts = 0;
    while (input.seatsTaken(departureAt) >= line.seatCapacity && attempts < 16) {
      departureAt += line.headwayMs;
      attempts += 1;
    }
  }
  if (input.seatsTaken(departureAt) >= line.seatCapacity)
    return { accepted: false, reason: refusal('transit:departure-full') };
  if (input.riderBalance + 1e-9 < line.farePerSegment)
    return { accepted: false, reason: refusal('transit:fare-unaffordable') };
  return { accepted: true, departureAt, fare: line.farePerSegment, direction };
}

/** A published parameter change: the headway and fare are public parameters of the line. */
export function changeCrossDistrictLine(
  line: PublishedCrossDistrictLine,
  change: { readonly headwayMs?: number; readonly farePerSegment?: number },
  at: number,
): PublishedCrossDistrictLine {
  const next: PublishedCrossDistrictLine = {
    ...line,
    ...(change.headwayMs === undefined ? {} : { headwayMs: change.headwayMs }),
    ...(change.farePerSegment === undefined ? {} : { farePerSegment: change.farePerSegment }),
    publishedAt: at,
  };
  const { publishedAt, ...plain } = next;
  void publishedAt;
  assertCrossDistrictTransitTerms({
    version: CROSS_DISTRICT_TRANSIT_VERSION,
    lines: [plain],
    operatingBudget: 0,
  });
  return next;
}
