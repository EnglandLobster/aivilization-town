/**
 * Block Ⅲ mobility, migrant and subscription clauses for `county-town-2024-v3` (RFC W3 §4
 * D12–D14).
 *
 * Two cross-district bus lines from the old centre's market stop, timetabled with real in-vehicle
 * times; their headway and fare are public parameters the town government's staff publish. The
 * opening fleet is the logistics firms' trucks. Migrants arrive at the county gate; naturalization
 * reads only objective, committed facts.
 */
import { deepFreeze } from '../../../../deepFreeze';
import type { W3Terms } from '@aivilization/world';

const DAY = 86_400_000;

export const COUNTY_V3_TRANSIT = deepFreeze({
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

export const COUNTY_V3_CARRIAGE = deepFreeze({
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

export const COUNTY_V3_MIGRANT_LABOR = deepFreeze({
  version: 'migrant-labor-v1',
  cohortId: 'county-v3-migrants',
  seed: 'county-2024-v3-migrant-seed-1',
  occupations: ['厨师', '泥瓦匠', '搬运工'],
  savingsRange: { minimum: 10_000, maximum: 200_000 },
  ageRange: { minimumDays: 18 * 365, maximumDays: 45 * 365 },
  dailyConsiderationCap: 2,
  arrivalPlaceId: 'county-gate',
} satisfies NonNullable<W3Terms['migrantLabor']>);

export const COUNTY_V3_NATURALIZATION = deepFreeze({
  version: 'naturalization-v1',
  minimumResidentDays: 365,
  requiresLawfulHousing: true,
  minimumEmployedDays: 180,
  maximumArrearsDays: 30,
} satisfies NonNullable<W3Terms['naturalization']>);

export const COUNTY_V3_SUBSCRIPTIONS = deepFreeze({
  version: 'subscriptions-v1',
  maximumPeriodMs: 365 * DAY,
  minimumPeriodMs: DAY,
} satisfies NonNullable<W3Terms['subscriptions']>);
