/**
 * Block Ⅱ land, permit and property clauses for `county-town-2024-v3` (W3 block Ⅱ).
 *
 * - Permits: mixed use by default; industrial use only in the east industrial-logistics district;
 *   a floor-area ratio of 6 and 40 m of height, the county's ordinary mid-rise ceiling. The mayor's
 *   office decides applications (the base town's elected seat, or the constitution's seated
 *   `office-mayor` in a town without base offices), and a granted
 *   permit stays good for 180 days.
 * - Land grants: market-priced industrial and commercial lots and collectively allocated homestead
 *   plots for local households. The east plot is an industrial lot sold by a public descending
 *   auction, the centre plot a listed commercial shop site; both carry the county's market price.
 *   The west plots are residential homesteads: a local household may apply for one, the town
 *   reviews it (镇长/office-mayor), and it pays only the published small allocation fee (500元),
 *   not a market land price. Every price goes to the land fund.
 * - Property: a flat registration fee and a 2% transfer fee to the treasury.
 * - Construction ledger: at most 5% of booked material may end as waste.
 */
import { deepFreeze } from '../../../../deepFreeze';
import type { W3Terms } from '@aivilization/world';

const DAY = 86_400_000;
const YEAR = 365 * DAY;

export const COUNTY_PERMITS = deepFreeze({
  version: 'development-permit-v1',
  defaultUse: 'mixed-use',
  industrialDistrictId: 'district-east-industrial-logistics',
  maximumFloorAreaRatio: 6,
  maximumHeightM: 40,
  changeOfUseFee: 5000,
  authorityOfficeIds: ['mayor', 'office-mayor'],
  permitValidityMs: 180 * DAY,
  // A common small village/town self-built home (100㎡; 2020 census town housing ~42㎡/person ×
  // a 2.7-person household ≈114㎡). Residents can still write any area up to the parcel ceiling.
  defaultFloorAreaSqm: 100,
} satisfies NonNullable<W3Terms['permits']>);

/**
 * Land nobody has built on yet, in the order the town would open it up. The mayor puts lots on the
 * list by the town rule `land.releasedLots`; until then they are not to be had. Prices are those
 * of the lots beside them: a homestead's small fee, 300 元 a square metre for a shop site, 30 元
 * for industrial land.
 */
const homestead = (n: number, x: number, y: number) => ({
  parcelId: `parcel-grant-west-${n}`,
  areaSqm: 200,
  districtId: 'district-west-residential',
  use: 'residential' as const,
  method: 'homestead-allocation' as const,
  floorPrice: 50_000,
  useRightTermMs: 70 * YEAR,
  at: { x, y, widthM: 10, heightM: 20, block: '老巷', rentBand: 'back' as const },
});
const shopSite = (n: number, x: number) => ({
  parcelId: `parcel-grant-centre-${n}`,
  areaSqm: 150,
  districtId: 'district-old-town-center',
  use: 'commercial' as const,
  method: 'listed-floor-price' as const,
  floorPrice: 4_500_000,
  useRightTermMs: 40 * YEAR,
  at: { x, y: 2470, widthM: 10, heightM: 15, block: '集市广场', rentBand: 'prime' as const },
});
const workshopSite = (n: number, x: number) => ({
  parcelId: `parcel-grant-east-${n}`,
  areaSqm: 400,
  districtId: 'district-east-industrial-logistics',
  use: 'industrial' as const,
  method: 'listed-floor-price' as const,
  floorPrice: 1_200_000,
  useRightTermMs: 50 * YEAR,
  at: { x, y: 2680, widthM: 20, heightM: 20, block: '车站街', rentBand: 'main' as const },
});
export const COUNTY_LAND_RESERVE = deepFreeze([
  workshopSite(2, 3470),
  homestead(4, 1620, 2840),
  shopSite(2, 2415),
  homestead(5, 1760, 2860),
  workshopSite(3, 3500),
  homestead(6, 1900, 2840),
  shopSite(3, 2430),
  homestead(7, 1620, 2940),
  workshopSite(4, 3530),
  homestead(8, 1760, 2960),
  shopSite(4, 2445),
  homestead(9, 1900, 2940),
]);

export const COUNTY_LAND_GRANT = deepFreeze({
  version: 'land-grant-v1',
  methods: ['judicial-auction', 'listed-floor-price', 'negotiated-lease', 'homestead-allocation'],
  landFundAccountId: 'land-fund',
  parcels: [
    {
      parcelId: 'parcel-grant-east-1',
      areaSqm: 1_200,
      districtId: 'district-east-industrial-logistics',
      use: 'industrial',
      method: 'judicial-auction',
      floorPrice: 3_600_000,
      startingPrice: 6_000_000,
      listedAt: 0,
      useRightTermMs: 50 * YEAR,
    },
    {
      parcelId: 'parcel-grant-centre-1',
      areaSqm: 150,
      districtId: 'district-old-town-center',
      use: 'commercial',
      method: 'listed-floor-price',
      floorPrice: 4_500_000,
      useRightTermMs: 40 * YEAR,
    },
    ...['parcel-grant-west-1', 'parcel-grant-west-2', 'parcel-grant-west-3'].map((parcelId) => ({
      parcelId,
      areaSqm: 200,
      districtId: 'district-west-residential',
      use: 'residential' as const,
      method: 'homestead-allocation' as const,
      // 宅基地集体分配只收 500 元工本/测绘费，不是市场地价。
      floorPrice: 50_000,
      useRightTermMs: 70 * YEAR,
    })),
    ...COUNTY_LAND_RESERVE.map(({ at: _at, ...parcel }, index) => {
      void _at;
      return { ...parcel, reserve: index + 1 };
    }),
  ],
  grantOfficeIds: ['mayor', 'office-mayor'],
  auctionStepBps: 1_000,
  listingWindowMs: 7 * DAY,
} satisfies NonNullable<W3Terms['landGrant']>);

export const COUNTY_PROPERTY = deepFreeze({
  version: 'property-transfer-v1',
  registrationFee: 2000,
  transferFeeBps: 200,
} satisfies NonNullable<W3Terms['property']>);

export const COUNTY_CONSTRUCTION_LEDGER = deepFreeze({
  version: 'built-stock-process-v1',
  maximumWasteBps: 500,
} satisfies NonNullable<W3Terms['constructionLedger']>);
