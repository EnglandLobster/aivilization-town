/**
 * The transport process of `private-carriage-v1` (RFC W3 §4 D12).
 *
 * A trip is a process: its real duration follows the segment distance and the vehicle's speed, and
 * it burns the vehicle's fuel input per kilometre. The fuel is consumed from the carrier's own stock
 * (it is not created) and the goods on board are neither consumed nor created: they only change
 * holder at delivery. Pure arithmetic; the caller passes every committed number.
 */

export const TRANSPORT_PROCESS_VERSION = 'transport-process-v1' as const;

export type TransportTripPlan =
  | {
      readonly accepted: true;
      readonly distanceKm: number;
      readonly durationMs: number;
      readonly fuelUsed: number;
    }
  | { readonly accepted: false; readonly reason: string };

const isPositive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

/** Plans one trip; a carrier without the fuel it needs cannot drive it. */
export function planTransportTrip(input: {
  readonly distanceM: number;
  readonly maximumDistanceM: number;
  readonly speedKmh: number;
  readonly fuelPerKm: number;
  readonly fuelStock: number;
}): TransportTripPlan {
  if (!isPositive(input.distanceM)) return { accepted: false, reason: 'transport:distance' };
  if (input.distanceM > input.maximumDistanceM)
    return { accepted: false, reason: 'transport:beyond-maximum-distance' };
  if (!isPositive(input.speedKmh)) return { accepted: false, reason: 'transport:speed' };
  const distanceKm = input.distanceM / 1000;
  const fuelUsed = Math.round(distanceKm * input.fuelPerKm * 1000) / 1000;
  if (input.fuelStock + 1e-9 < fuelUsed) return { accepted: false, reason: 'transport:fuel-short' };
  const durationMs = Math.ceil((input.distanceM * 3_600) / input.speedKmh);
  return { accepted: true, distanceKm, durationMs, fuelUsed };
}
