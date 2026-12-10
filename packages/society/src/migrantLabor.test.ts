import { describe, expect, test } from 'vitest';
import {
  changeCrossDistrictLine,
  decideCrossDistrictRide,
  departuresBetween,
  nextDepartureAt,
  type PublishedCrossDistrictLine,
} from './transit/crossDistrictTransit';
import {
  decideMigrantConsideration,
  migrantAccessFor,
  migrantCandidate,
  migrantCandidateOf,
  type MigrantPotentialCohort,
} from './migrantLabor';
import { decideNaturalization, measureNaturalizationClaim } from './naturalization/index';

const DAY = 86_400_000;
const line: PublishedCrossDistrictLine = {
  version: 'cross-district-transit-v1',
  lineId: 'l1',
  fromAreaId: 'centre',
  toAreaId: 'east',
  headwayMs: 1_800_000,
  seatCapacity: 2,
  farePerSegment: 2,
  rideSeconds: 540,
  publishedAt: 0,
};

describe('cross-district-transit-v1', () => {
  test('departures sit every headway from the publication; a booking takes the next one with a seat', () => {
    expect(nextDepartureAt(line, 0)).toBe(1_800_000);
    expect(nextDepartureAt(line, 1_800_001)).toBe(3_600_000);
    expect(departuresBetween(line, 0, 3_600_000)).toEqual([1_800_000, 3_600_000]);
    const ok = decideCrossDistrictRide({
      line,
      riderAreaId: 'east',
      at: 10,
      seatsTaken: () => 0,
      riderBalance: 5,
    });
    expect(ok).toEqual({
      accepted: true,
      departureAt: 1_800_000,
      fare: 2,
      direction: { fromAreaId: 'east', toAreaId: 'centre' },
    });
    expect(
      decideCrossDistrictRide({
        line,
        riderAreaId: 'west',
        at: 10,
        seatsTaken: () => 0,
        riderBalance: 5,
      }),
    ).toMatchObject({
      reason: 'transit:rider-not-at-line-end',
    });
    expect(
      decideCrossDistrictRide({
        line,
        riderAreaId: 'east',
        at: 10,
        seatsTaken: () => 2,
        riderBalance: 5,
      }),
    ).toMatchObject({
      reason: 'transit:departure-full',
    });
    expect(
      decideCrossDistrictRide({
        line,
        riderAreaId: 'east',
        at: 10,
        seatsTaken: () => 0,
        riderBalance: 1,
      }),
    ).toMatchObject({
      reason: 'transit:fare-unaffordable',
    });
  });

  test('a published change moves the headway grid and the fare; an invalid one is refused', () => {
    const changed = changeCrossDistrictLine(line, { headwayMs: 600_000, farePerSegment: 3 }, 5_000);
    expect(changed).toMatchObject({ headwayMs: 600_000, farePerSegment: 3, publishedAt: 5_000 });
    expect(nextDepartureAt(changed, 5_001)).toBe(605_000);
    expect(() => changeCrossDistrictLine(line, { headwayMs: 0 }, 1)).toThrow('headway');
  });
});

describe('migrant-labor-v1 and naturalization-v1', () => {
  const cohort: MigrantPotentialCohort = {
    version: 'migrant-labor-v1',
    cohortId: 'c',
    seed: 's',
    occupations: ['a', 'b'],
    savingsRange: { minimum: 100, maximum: 200 },
    ageRange: { minimumDays: 6_570, maximumDays: 16_425 },
    dailyConsiderationCap: 2,
  };

  test('candidates are a seeded draw of definition data; considerations are capped per day', () => {
    const first = migrantCandidate(cohort, 0);
    expect(first).toEqual(migrantCandidate(cohort, 0));
    expect(first.visitorId).toBe('c-0001');
    expect(first.savings).toBeGreaterThanOrEqual(100);
    expect(first.savings).toBeLessThanOrEqual(200);
    expect(migrantCandidateOf(cohort, 'c-0001')).toEqual(first);
    expect(migrantCandidateOf(cohort, 'x-0001')).toBeUndefined();
    const decide = (consideredToday: string[], inTown = false, visitorId = 'c-0003') =>
      decideMigrantConsideration({ cohort, visitorId, consideredToday, inTown });
    expect(decide([])).toMatchObject({ accepted: true });
    expect(decide(['c-0001', 'c-0002'])).toMatchObject({
      reason: 'migrant:daily-consideration-cap',
    });
    expect(decide(['c-0003'])).toMatchObject({ reason: 'migrant:already-considered-today' });
    expect(decide([], true)).toMatchObject({ reason: 'migrant:already-in-town' });
    const access = migrantAccessFor(first);
    expect(access.countsInPopulation).toBe(false);
    expect(access.holdsElectorate).toBe(false);
  });

  test('a claim is measured from committed facts; met is registered, unmet is refused by name', () => {
    const conditions = {
      version: 'naturalization-v1' as const,
      minimumResidentDays: 365,
      requiresLawfulHousing: true as const,
      minimumEmployedDays: 180,
      maximumArrearsDays: 30,
    };
    const facts = {
      arrivedAt: 0,
      housing: { since: DAY, paidThrough: 400 * DAY },
      employmentSpans: [{ from: 10 * DAY }],
      factRefs: ['e1'],
    };
    const early = measureNaturalizationClaim({
      claimId: 'k1',
      applicantId: 'v',
      facts,
      at: 100 * DAY,
    });
    expect(early).toMatchObject({
      residentDays: 100,
      employedDays: 90,
      lawfulHousing: true,
      arrearsDays: 0,
    });
    expect(decideNaturalization({ claim: early, conditions, offered: {} })).toEqual({
      accepted: false,
      reason: 'naturalization:conditions-not-met:resident-days,employed-days',
    });
    const late = measureNaturalizationClaim({
      claimId: 'k2',
      applicantId: 'v',
      facts,
      at: 370 * DAY,
    });
    expect(decideNaturalization({ claim: late, conditions, offered: {} })).toMatchObject({
      accepted: true,
    });
    // HL3: a private proof never enters a public qualification.
    expect(
      decideNaturalization({ claim: late, conditions, offered: { attestationId: 'a1' } }),
    ).toEqual({
      accepted: false,
      reason: 'naturalization:private-proof-not-accepted:attestationId',
    });
    const lapsed = measureNaturalizationClaim({
      claimId: 'k3',
      applicantId: 'v',
      facts: { ...facts, housing: { since: DAY, paidThrough: 300 * DAY } },
      at: 370 * DAY,
    });
    expect(decideNaturalization({ claim: lapsed, conditions, offered: {} })).toEqual({
      accepted: false,
      reason: 'naturalization:conditions-not-met:lawful-housing,arrears',
    });
  });
});
