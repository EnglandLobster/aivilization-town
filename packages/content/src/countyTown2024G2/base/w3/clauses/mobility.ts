/**
 * Block Ⅲ mobility, moving-in and subscription clauses for `county-town-2024-v3` (RFC W3 §4
 * D12–D14).
 *
 * Two cross-district bus lines from the old centre's market stop, timetabled with real in-vehicle
 * times; their headway and fare are public parameters the town government's staff publish. The
 * opening fleet is the logistics firms' trucks. Whoever moves here arrives at the county gate.
 */
import { deepFreeze } from '../../../../deepFreeze';
import { GIVEN_NAMES, SURNAMES } from '../../opening';
import type { W3Terms } from '@aivilization/world';

const DAY = 86_400_000;

export const COUNTY_TRANSIT = deepFreeze({
  version: 'cross-district-transit-v1',
  operatingBudget: 2_000_000,
  governingEmployerId: 'public-office',
  lines: [
    {
      version: 'cross-district-transit-v1',
      lineId: 'line-centre-east',
      fromAreaId: 'area-old-town-center',
      toAreaId: 'area-east-industrial-logistics',
      headwayMs: 30 * 60_000,
      seatCapacity: 24,
      farePerSegment: 200,
      rideSeconds: 9 * 60,
    },
    {
      version: 'cross-district-transit-v1',
      lineId: 'line-centre-west',
      fromAreaId: 'area-old-town-center',
      toAreaId: 'area-west-residential',
      headwayMs: 20 * 60_000,
      seatCapacity: 18,
      farePerSegment: 100,
      rideSeconds: 6 * 60,
    },
  ],
} satisfies NonNullable<W3Terms['transit']>);

export const COUNTY_CARRIAGE = deepFreeze({
  version: 'private-carriage-v1',
  maximumCapacityKg: 5_000,
  maximumTripDistanceM: 50_000,
  fleet: {
    industryTag: 'logistics',
    vehiclesPerEnterprise: 2,
    capacityKg: 3_000,
    speedKmh: 30,
    fuelCommodity: '柴油',
    fuelPerKm: 0.12,
  },
} satisfies NonNullable<W3Terms['carriage']>);

export const COUNTY_OUTSIDE_CANDIDATES = deepFreeze({
  version: 'outside-candidates-v1',
  idPrefix: 'county-newcomer',
  seed: 'county-2024-outside-candidates-1',
  surnames: SURNAMES,
  givenNames: GIVEN_NAMES,
  occupations: [
    { name: '厨师', trade: 'catering' },
    { name: '泥瓦匠', trade: 'construction' },
    { name: '搬运工', trade: 'logistics' },
  ],
  savingsRange: { minimum: 10_000, maximum: 200_000 },
  ageRange: { minimumDays: 18 * 365, maximumDays: 45 * 365 },
  educationRange: { minimum: 130, maximum: 380 },
  perDay: 2,
  askedFromHour: 8,
  arrivalPlaceId: 'county-gate',
} satisfies NonNullable<W3Terms['outsideCandidates']>);

export const COUNTY_VOTING_QUALIFICATION = deepFreeze({
  version: 'voting-qualification-v1',
  minimumResidentDays: 365,
  minimumEmployedDays: 180,
  requiresHome: true,
  maximumArrearsDays: 30,
} satisfies NonNullable<W3Terms['votingQualification']>);

export const COUNTY_SUBSCRIPTIONS = deepFreeze({
  version: 'subscriptions-v1',
  maximumPeriodMs: 365 * DAY,
  minimumPeriodMs: DAY,
} satisfies NonNullable<W3Terms['subscriptions']>);
