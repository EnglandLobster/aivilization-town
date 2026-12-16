import { OUTWORK_VERSION, type OutworkTerms } from '@aivilization/world';

const HOUR_MS = 3_600_000;

/**
 * Out-of-town migrant work destinations for `county-town-2024-g2` (`outwork-v2`).
 *
 * Pure town-definition data: destinations, travel time, one-way fares, outside daily wages,
 * outside daily room-and-board costs and stay bounds. Residents decide whether to go, how long to
 * stay, how much to send home through ordinary transfers, and when to return. Wages are paid each
 * day as wage minus outside living cost straight into the resident's own account; fares are
 * deducted from that account; there is no outside pocket or dedicated remittance fee.
 *
 * Wages are 2024 central/outside-migrant monthly earnings divided by 30 days
 * (`specs/data/snapshot-2024-calibration.md` §3c: migrant workers all 4,961元/month, central
 * region 4,745, outside home area 5,634, manufacturing 4,978, construction 5,743): the county
 * prefecture factory pays 165元/day (~4,950元/month), the provincial construction site
 * 190元/day (~5,700元/month), and the coastal garment factory 200元/day (~6,000元/month).
 * Living costs 50–60元/day are modest migrant room-and-board; one-way bus/train fares stay
 * 35/120/280元 for 80/260/950 km. No wage is tuned to balance the town's accounts.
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
      dailyWageCents: 16_500,
      dailyLivingCostCents: 5_000,
      minStayDays: 3,
      maxStayDays: 90,
    },
    {
      id: 'provincial-construction',
      name: '省城建筑工地',
      distanceKm: 260,
      oneWayTravelMs: 12 * HOUR_MS,
      oneWayFareCents: 12_000,
      dailyWageCents: 19_000,
      dailyLivingCostCents: 5_500,
      minStayDays: 5,
      maxStayDays: 120,
    },
    {
      id: 'coastal-garment',
      name: '沿海服装厂',
      distanceKm: 950,
      oneWayTravelMs: 24 * HOUR_MS,
      oneWayFareCents: 28_000,
      dailyWageCents: 20_000,
      dailyLivingCostCents: 6_000,
      minStayDays: 7,
      maxStayDays: 180,
    },
  ],
};
