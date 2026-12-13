import { OUTWORK_VERSION, type OutworkTerms } from '@aivilization/world';

const HOUR_MS = 3_600_000;

/**
 * Out-of-town migrant work destinations for `county-town-2024-g2` (`outwork-v1`).
 *
 * Pure town-definition data: destinations, travel time, one-way fares, outside daily wages,
 * outside daily room-and-board costs, stay bounds and remittance fees. Residents decide whether
 * to go, how long to stay, how much to remit home, and when to return.
 */
export const COUNTY_G2_OUTWORK: OutworkTerms = {
  version: OUTWORK_VERSION,
  gatewayLocationId: 'county-gate',
  destinations: [
    {
      id: 'prefecture-factory',
      name: '地级市电子厂',
      distanceKm: 80,
      oneWayTravelMs: 4 * HOUR_MS,
      oneWayFareCents: 3_500,
      dailyWageCents: 22_000,
      dailyLivingCostCents: 5_000,
      minStayDays: 3,
      maxStayDays: 90,
      remitFeeCents: 0,
    },
    {
      id: 'provincial-construction',
      name: '省城建筑工地',
      distanceKm: 260,
      oneWayTravelMs: 12 * HOUR_MS,
      oneWayFareCents: 12_000,
      dailyWageCents: 28_000,
      dailyLivingCostCents: 6_000,
      minStayDays: 5,
      maxStayDays: 120,
      remitFeeCents: 500,
    },
    {
      id: 'coastal-garment',
      name: '沿海服装厂',
      distanceKm: 950,
      oneWayTravelMs: 24 * HOUR_MS,
      oneWayFareCents: 28_000,
      dailyWageCents: 32_000,
      dailyLivingCostCents: 7_500,
      minStayDays: 7,
      maxStayDays: 180,
      remitFeeCents: 500,
    },
  ],
};
