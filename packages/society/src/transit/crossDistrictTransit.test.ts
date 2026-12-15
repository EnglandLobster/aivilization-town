import { describe, expect, test } from 'vitest';
import {
  CROSS_DISTRICT_TRANSIT_VERSION,
  decideCrossDistrictRide,
  type PublishedCrossDistrictLine,
} from './crossDistrictTransit';

const line = (overrides: Partial<PublishedCrossDistrictLine> = {}): PublishedCrossDistrictLine => ({
  version: CROSS_DISTRICT_TRANSIT_VERSION,
  lineId: 'line-test',
  fromAreaId: 'area-a',
  toAreaId: 'area-b',
  headwayMs: 10 * 60_000,
  seatCapacity: 2,
  farePerSegment: 100,
  rideSeconds: 240,
  publishedAt: 0,
  ...overrides,
});

describe('cross-district transit queueing (town-bus-queue capability)', () => {
  test('a full next departure lets a rider wait for the next one with a free seat', () => {
    const fullAt = new Set([600_000]);
    const seatsTaken = (departureAt: number) => (fullAt.has(departureAt) ? 2 : 0);
    const legacy = decideCrossDistrictRide({
      line: line(),
      riderAreaId: 'area-a',
      at: 1,
      seatsTaken,
      riderBalance: 1_000,
    });
    expect(legacy).toEqual({ accepted: false, reason: 'transit:departure-full' });
    const queued = decideCrossDistrictRide({
      line: line({ waitForNextSeat: true }),
      riderAreaId: 'area-a',
      at: 1,
      seatsTaken,
      riderBalance: 1_000,
    });
    expect(queued).toMatchObject({
      accepted: true,
      departureAt: 1_200_000,
      fare: 100,
    });
  });

  test('a line with every looked-ahead departure full still refuses honestly', () => {
    const refused = decideCrossDistrictRide({
      line: line({ waitForNextSeat: true }),
      riderAreaId: 'area-a',
      at: 1,
      seatsTaken: () => 2,
      riderBalance: 1_000,
    });
    expect(refused).toEqual({ accepted: false, reason: 'transit:departure-full' });
  });
});
