/**
 * Block Ⅱ land, permit and property clauses for `county-town-2024-v3` (W3 block Ⅱ).
 *
 * - Permits: mixed use by default; industrial use only in the east industrial-logistics district;
 *   a floor-area ratio of 6 and 40 m of height, the county's ordinary mid-rise ceiling. The mayor's
 *   office decides applications (the base town's elected seat, or the constitution's seated
 *   `office-mayor` in a town without base offices), and a granted
 *   permit stays good for 180 days.
 * - Land grants: three public parcels on offer, one per closed method, one in each district. The
 *   prices are published parcel data (yuan), calibrated to the county's own ground: the east plot is
 *   an industrial lot sold by a public descending auction, the centre plot a listed shop site and
 *   the west plot a residential lot let by negotiation. Every price goes to the land fund.
 * - Property: a flat registration fee and a 2% transfer fee to the treasury.
 * - Construction ledger: at most 5% of booked material may end as waste.
 */
import { deepFreeze } from '../../deepFreeze';
import type { W3Terms } from '@aivilization/world';

const DAY = 86_400_000;
const YEAR = 365 * DAY;

export const COUNTY_V3_PERMITS = deepFreeze({
  version: 'development-permit-v1',
  defaultUse: 'mixed-use',
  industrialDistrictId: 'district-east-industrial-logistics',
  maximumFloorAreaRatio: 6,
  maximumHeightM: 40,
  changeOfUseFee: 5000,
  authorityOfficeIds: ['mayor', 'office-mayor'],
  permitValidityMs: 180 * DAY,
} satisfies NonNullable<W3Terms['permits']>);

export const COUNTY_V3_LAND_GRANT = deepFreeze({
  version: 'land-grant-v1',
  methods: ['judicial-auction', 'listed-floor-price', 'negotiated-lease'],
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
    {
      parcelId: 'parcel-grant-west-1',
      areaSqm: 200,
      districtId: 'district-west-residential',
      use: 'residential',
      method: 'negotiated-lease',
      floorPrice: 3_000_000,
      useRightTermMs: 70 * YEAR,
    },
  ],
  grantOfficeIds: ['mayor', 'office-mayor'],
  auctionStepBps: 1_000,
  listingWindowMs: 7 * DAY,
} satisfies NonNullable<W3Terms['landGrant']>);

export const COUNTY_V3_PROPERTY = deepFreeze({
  version: 'property-transfer-v1',
  registrationFee: 2000,
  transferFeeBps: 200,
} satisfies NonNullable<W3Terms['property']>);

export const COUNTY_V3_CONSTRUCTION_LEDGER = deepFreeze({
  version: 'built-stock-process-v1',
  maximumWasteBps: 500,
} satisfies NonNullable<W3Terms['constructionLedger']>);
