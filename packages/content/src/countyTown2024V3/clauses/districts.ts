/**
 * Block Ⅲ district and environment clause skeleton for `county-town-2024-v3` (W3 Wave 0).
 */
import { deepFreeze } from '../../deepFreeze';
import type { W3Terms } from '@aivilization/world';

export const COUNTY_V3_DISTRICTS = deepFreeze({
  version: 'functional-districts-v1',
  districts: [
    {
      districtId: 'district-old-town-center',
      name: '老城中心',
      function: 'old-town-center',
      areaId: 'area-old-town-center',
      placeIds: ['market', 'town-hall', 'noodle-shop', 'tea-house'],
    },
    {
      districtId: 'district-west-residential',
      name: '城西居住片区',
      function: 'west-residential',
      areaId: 'area-west-residential',
      placeIds: ['home-chen', 'home-zhou', 'school'],
    },
    {
      districtId: 'district-east-industrial-logistics',
      name: '城东工业物流片区',
      function: 'east-industrial-logistics',
      areaId: 'area-east-industrial-logistics',
      placeIds: ['kiln', 'field-north', 'gateway-east'],
    },
  ],
  utilityNetworkLawVersion: 'utility-network-v1',
  townCentreDistrictId: 'district-old-town-center',
} satisfies NonNullable<W3Terms['districts']>);

export const COUNTY_V3_DIFFUSION = deepFreeze({
  version: 'field-diffusion-v1',
  edges: [
    {
      fromLocationId: 'area-old-town-center',
      toLocationId: 'area-west-residential',
      coefficient: 0.2,
      distanceM: 1_200,
    },
    {
      fromLocationId: 'area-old-town-center',
      toLocationId: 'area-east-industrial-logistics',
      coefficient: 0.2,
      distanceM: 1_800,
    },
    {
      fromLocationId: 'area-west-residential',
      toLocationId: 'area-old-town-center',
      coefficient: 0.2,
      distanceM: 1_200,
    },
    {
      fromLocationId: 'area-east-industrial-logistics',
      toLocationId: 'area-old-town-center',
      coefficient: 0.2,
      distanceM: 1_800,
    },
  ],
  maximumHops: 2,
} satisfies NonNullable<W3Terms['diffusion']>);
