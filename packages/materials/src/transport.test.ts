import { describe, expect, test } from 'vitest';
import { planTransportTrip } from './transport';

describe('transport process (private-carriage-v1)', () => {
  test('duration follows distance and speed; fuel is burned from stock or the trip is refused', () => {
    expect(
      planTransportTrip({
        distanceM: 1_800,
        maximumDistanceM: 50_000,
        speedKmh: 30,
        fuelPerKm: 0.12,
        fuelStock: 1,
      }),
    ).toEqual({ accepted: true, distanceKm: 1.8, durationMs: 216_000, fuelUsed: 0.216 });
    expect(
      planTransportTrip({
        distanceM: 1_800,
        maximumDistanceM: 50_000,
        speedKmh: 30,
        fuelPerKm: 0.12,
        fuelStock: 0.1,
      }),
    ).toEqual({ accepted: false, reason: 'transport:fuel-short' });
    expect(
      planTransportTrip({
        distanceM: 60_000,
        maximumDistanceM: 50_000,
        speedKmh: 30,
        fuelPerKm: 0.12,
        fuelStock: 9,
      }),
    ).toEqual({ accepted: false, reason: 'transport:beyond-maximum-distance' });
  });
});
