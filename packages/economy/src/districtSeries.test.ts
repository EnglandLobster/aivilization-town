import { describe, expect, test } from 'vitest';
import {
  assertDistrictRentFact,
  planDistrictSeriesPublication,
  rentPerSquareMetre,
} from './districtSeries';

describe('functional-districts-v1 district series', () => {
  const samples = {
    rentPerM2: { a: [40, 36.67, 35], b: [12.5, 10] },
    turnover: { a: [100, 200.5, 50], b: [10] },
    commuteTrips: { a: 4, b: 1 },
    nonresidentLabor: { a: 3 },
  };

  test('publishes one frame per district and series; small cells are suppressed with no value', () => {
    const publication = planDistrictSeriesPublication({
      publicationId: 'district-series:2024-01',
      period: '2024-01',
      districtIds: ['a', 'b'],
      suppressionThresholdK: 3,
      samples,
    });
    expect(publication.frames).toHaveLength(8);
    const cell = (districtId: string, seriesId: string) =>
      publication.frames.find(
        (frame) => frame.districtId === districtId && frame.seriesId === seriesId,
      )!;
    expect(cell('a', 'district-rent-median')).toMatchObject({
      value: 36.67,
      suppressed: false,
      sampleSize: 3,
    });
    expect(cell('a', 'district-turnover')).toMatchObject({ value: 350.5, suppressed: false });
    expect(cell('a', 'commute-trips')).toMatchObject({ value: 4, suppressed: false });
    expect(cell('a', 'nonresident-labor')).toMatchObject({ value: 3, suppressed: false });
    // Below k: published as suppressed with value 0, never the raw small cell.
    for (const seriesId of [
      'district-rent-median',
      'district-turnover',
      'commute-trips',
      'nonresident-labor',
    ])
      expect(cell('b', seriesId)).toMatchObject({ value: 0, suppressed: true });
  });

  test('the median of an even sample is the mean of the middle pair; rents are per square metre', () => {
    const publication = planDistrictSeriesPublication({
      publicationId: 'p',
      period: '2024-02',
      districtIds: ['a'],
      suppressionThresholdK: 1,
      samples: {
        rentPerM2: { a: [10, 30, 20, 40] },
        turnover: {},
        commuteTrips: {},
        nonresidentLabor: {},
      },
    });
    expect(publication.frames[0]).toMatchObject({ seriesId: 'district-rent-median', value: 25 });
    const fact = {
      factId: 'f',
      districtId: 'a',
      placeId: 'p',
      monthlyRent: 3_600,
      floorAreaM2: 90,
      at: 0,
      source: 'opening-slice' as const,
    };
    expect(rentPerSquareMetre(fact)).toBe(40);
    expect(() => assertDistrictRentFact({ ...fact, floorAreaM2: 0 })).toThrow(
      'invalid-district-rent-fact:area',
    );
    expect(() => assertDistrictRentFact({ ...fact, source: 'score' as never })).toThrow('source');
  });
});
