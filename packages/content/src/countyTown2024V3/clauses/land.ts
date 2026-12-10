/**
 * Block Ⅱ land, permit and property clause skeleton for `county-town-2024-v3` (W3 Wave 0).
 */
import { deepFreeze } from '../../deepFreeze';
import type { W3Terms } from '@aivilization/world';

export const COUNTY_V3_PERMITS = deepFreeze({
  version: 'development-permit-v1',
  defaultUse: 'mixed-use',
  industrialDistrictId: 'district-east-industrial-logistics',
  maximumFloorAreaRatio: 6,
  maximumHeightM: 40,
  changeOfUseFee: 50,
} satisfies NonNullable<W3Terms['permits']>);

export const COUNTY_V3_LAND_GRANT = deepFreeze({
  version: 'land-grant-v1',
  methods: ['judicial-auction', 'listed-floor-price', 'negotiated-lease'],
  landFundAccountId: 'land-fund',
} satisfies NonNullable<W3Terms['landGrant']>);

export const COUNTY_V3_PROPERTY = deepFreeze({
  version: 'property-transfer-v1',
  registrationFee: 20,
  transferFeeBps: 200,
} satisfies NonNullable<W3Terms['property']>);

export const COUNTY_V3_CONSTRUCTION_LEDGER = deepFreeze({
  version: 'built-stock-process-v1',
  maximumWasteBps: 500,
} satisfies NonNullable<W3Terms['constructionLedger']>);
