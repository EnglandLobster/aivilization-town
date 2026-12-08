/**
 * Foot-traffic heat for the living map.
 *
 * The contract records per-place `{ at, arrivals, present }` samples. The heat shown on the map is
 * a rolling window of recorded arrivals, normalized against the busiest **public** place in the
 * same window. A residence is deliberately excluded from the normalization and drawn without a
 * halo: where people sleep is not a crowd, and letting a home's arrivals set the scale would make
 * every public place look quiet.
 */
import type { SocietyPlace } from '../model';

export type TrafficSample = {
  readonly at: number;
  readonly arrivals: number;
  readonly present: number;
};

export type PlaceTraffic = {
  readonly locationId: string;
  readonly arrivals: number;
  readonly present: number;
  /** 0-1, relative to the busiest non-residential place in the window. */
  readonly heat: number;
  /** 0-4, used for class names so no inline style is needed under the strict CSP. */
  readonly level: 0 | 1 | 2 | 3 | 4;
  readonly residential: boolean;
};

/** Default rolling window: one simulated hour, the same cadence as a replay keyframe. */
export const TRAFFIC_WINDOW_MS = 3_600_000;
const HEAT_LEVELS = 4;

/** The last sample at or before `at` (the first sample when the cursor precedes them all). */
export function sampleAt(points: readonly TrafficSample[], at: number): TrafficSample {
  let found: TrafficSample | undefined;
  for (const point of points) {
    if (point.at <= at) found = point;
    else break;
  }
  return found ?? points[0] ?? { at, arrivals: 0, present: 0 };
}

/** Sum of recorded arrivals inside `(at - windowMs, at]`. */
export function windowArrivals(
  points: readonly TrafficSample[],
  at: number,
  windowMs = TRAFFIC_WINDOW_MS,
): number {
  const from = at - windowMs;
  let total = 0;
  for (const point of points) {
    if (point.at > from && point.at <= at) total += Math.max(0, point.arrivals);
  }
  return total;
}

export function heatLevel(heat: number): 0 | 1 | 2 | 3 | 4 {
  if (!Number.isFinite(heat) || heat <= 0) return 0;
  return Math.min(HEAT_LEVELS, Math.max(1, Math.ceil(heat * HEAT_LEVELS))) as 1 | 2 | 3 | 4;
}

/**
 * Foot traffic for every place at `at`. `present` is the last committed sample (a fact);
 * `arrivals` is the rolling window (also recorded arrivals, summed). `heat` only scales the halo.
 */
export function footTraffic(
  places: readonly SocietyPlace[],
  at: number,
  windowMs = TRAFFIC_WINDOW_MS,
): Map<string, PlaceTraffic> {
  const arrivals = new Map<string, number>();
  let busiest = 0;
  for (const place of places) {
    const value = windowArrivals(place.traffic, at, windowMs);
    arrivals.set(place.locationId, value);
    if (!place.residential) busiest = Math.max(busiest, value);
  }
  const result = new Map<string, PlaceTraffic>();
  for (const place of places) {
    const value = arrivals.get(place.locationId) ?? 0;
    const heat = place.residential ? 0 : busiest > 0 ? value / busiest : 0;
    result.set(place.locationId, {
      locationId: place.locationId,
      arrivals: value,
      present: sampleAt(place.traffic, at).present,
      heat,
      level: heatLevel(heat),
      residential: place.residential,
    });
  }
  return result;
}

/** The busiest public place in the window, or null when nothing moved. */
export function busiestPlace(traffic: Map<string, PlaceTraffic>): PlaceTraffic | null {
  let best: PlaceTraffic | null = null;
  for (const entry of traffic.values()) {
    if (entry.residential) continue;
    if (!best || entry.arrivals > best.arrivals) best = entry;
  }
  return best && best.arrivals > 0 ? best : null;
}
