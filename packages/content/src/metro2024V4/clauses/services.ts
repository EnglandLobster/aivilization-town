/**
 * Block Ⅱ's `metro-town-2024-v4` clause: tiered public services (clinic → general hospital by
 * referral; primary → middle → vocational college → research institute by completion; RFC W4 D11).
 *
 * Owned by block Ⅱ. `METRO_V4_SERVICES` stays `undefined` while the Wave 0 skeleton seam pins the
 * metro profile with every W4 key off; the filled clause is `METRO_V4_SERVICES_CLAUSE`.
 */
import type { W4MetroTerms } from '@aivilization/world';
import { deepFreeze } from '../../deepFreeze';
import { METRO_V4_SERVICE_FEES, METRO_V4_TRANSIT_DEPARTURE_COST } from '../calibration/parameters';

export const METRO_V4_SERVICES: Pick<W4MetroTerms, 'publicServices'> | undefined = undefined;

export const METRO_V4_SERVICES_CLAUSE: Pick<W4MetroTerms, 'publicServices'> = deepFreeze({
  publicServices: {
    version: 'tiered-public-services-v1',
    tiers: [
      {
        tierId: 'care-clinic',
        line: 'care',
        level: 1,
        placeTypes: ['卫生室'],
        staffOccupations: ['医生', '护士'],
        consumables: { 药品: 1 },
        feePerService: METRO_V4_SERVICE_FEES.clinic,
        // Basis: a community clinic has a handful of observation beds.
        seats: 6,
        healthRestore: 15,
      },
      {
        tierId: 'care-hospital',
        line: 'care',
        level: 2,
        placeTypes: ['医院'],
        staffOccupations: ['医生', '护士'],
        consumables: { 药品: 3 },
        feePerService: METRO_V4_SERVICE_FEES.hospital,
        referralFromTierId: 'care-clinic',
        // Basis: a 2024 general hospital of a 0.5–1m city runs ~4–6 beds per thousand residents.
        seats: 40,
        healthRestore: 40,
      },
      {
        tierId: 'school-primary',
        line: 'schooling',
        level: 1,
        placeTypes: ['小学'],
        staffOccupations: ['教师'],
        consumables: {},
        feePerService: METRO_V4_SERVICE_FEES.primary,
        programDays: 60,
      },
      {
        tierId: 'school-middle',
        line: 'schooling',
        level: 2,
        placeTypes: ['中学'],
        staffOccupations: ['教师'],
        consumables: {},
        feePerService: METRO_V4_SERVICE_FEES.middle,
        completionOfTierId: 'school-primary',
        programDays: 60,
      },
      {
        tierId: 'school-vocational',
        line: 'schooling',
        level: 3,
        placeTypes: ['职教中心'],
        staffOccupations: ['职教教师'],
        consumables: {},
        feePerService: METRO_V4_SERVICE_FEES.vocational,
        completionOfTierId: 'school-middle',
        programDays: 45,
        skillTier: 'vocational',
      },
      {
        tierId: 'school-research',
        line: 'schooling',
        level: 4,
        placeTypes: ['研究所'],
        staffOccupations: ['教师'],
        consumables: {},
        feePerService: METRO_V4_SERVICE_FEES.research,
        completionOfTierId: 'school-vocational',
        programDays: 90,
        researchTrials: true,
      },
    ],
    // Basis: health below 20 of 100 is an objective emergency (no referral needed).
    emergencyHealthThreshold: 20,
    transitDepartureCost: METRO_V4_TRANSIT_DEPARTURE_COST,
  },
});
