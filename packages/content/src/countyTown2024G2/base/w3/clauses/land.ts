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
 *   auction, the centre plot a listed commercial shop site; both go at the market price of where they lie.
 *   The west plots are residential homesteads: a local household may apply for one, the town
 *   reviews it (镇长/office-mayor), and it pays only a small share of the market price,
 *   the cost of the survey. Every price goes to the land fund.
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
} satisfies NonNullable<W3Terms['permits']>);

/**
 * Land nobody has built on yet, in the order the town would open it up. The mayor puts lots on the
 * list by the town rule `land.releasedLots`; until then they are not to be had. Where each lies is
 * the map's to say (`townMap/geography.ts`), and what it goes for there the town's (`landPrices.ts`).
 */
/** 宅基地由集体分配，只收工本和测绘费：行情的四十分之一，平常地段一块约 500 元。 */
const HOMESTEAD_BPS = 250;
const homestead = (n: number) => ({
  parcelId: `parcel-grant-west-${n}`,
  areaSqm: 200,
  districtId: 'district-west-residential',
  use: 'residential' as const,
  method: 'homestead-allocation' as const,
  askBps: HOMESTEAD_BPS,
  useRightTermMs: 70 * YEAR,
});
const shopSite = (n: number) => ({
  parcelId: `parcel-grant-centre-${n}`,
  areaSqm: 150,
  districtId: 'district-old-town-center',
  use: 'commercial' as const,
  method: 'listed-floor-price' as const,
  askBps: 10_000,
  useRightTermMs: 40 * YEAR,
});
const workshopSite = (n: number) => ({
  parcelId: `parcel-grant-east-${n}`,
  areaSqm: 400,
  districtId: 'district-east-industrial-logistics',
  use: 'industrial' as const,
  method: 'listed-floor-price' as const,
  askBps: 10_000,
  useRightTermMs: 50 * YEAR,
});
export const COUNTY_LAND_RESERVE = deepFreeze([
  workshopSite(2),
  homestead(4),
  shopSite(2),
  homestead(5),
  workshopSite(3),
  homestead(6),
  shopSite(3),
  homestead(7),
  workshopSite(4),
  homestead(8),
  shopSite(4),
  homestead(9),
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
      askBps: 7_500,
      startBps: 12_500,
      listedAt: 0,
      useRightTermMs: 50 * YEAR,
    },
    {
      parcelId: 'parcel-grant-centre-1',
      areaSqm: 150,
      districtId: 'district-old-town-center',
      use: 'commercial',
      method: 'listed-floor-price',
      askBps: 10_000,
      useRightTermMs: 40 * YEAR,
    },
    ...['parcel-grant-west-1', 'parcel-grant-west-2', 'parcel-grant-west-3'].map((parcelId) => ({
      parcelId,
      areaSqm: 200,
      districtId: 'district-west-residential',
      use: 'residential' as const,
      method: 'homestead-allocation' as const,
      askBps: HOMESTEAD_BPS,
      useRightTermMs: 70 * YEAR,
    })),
    ...COUNTY_LAND_RESERVE.map((parcel, index) => ({ ...parcel, reserve: index + 1 })),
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
