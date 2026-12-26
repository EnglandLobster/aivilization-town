/**
 * Block Ⅲ district, network and environment clauses for `county-town-2024-v3` (RFC W3 §4 D11–D12).
 *
 * Three functional districts; which places count in each follows from the town's map
 * (`townMap/places.ts`): the old town centre (market, shops,
 * public services, the oldest courtyards), the residential quarter (schools, newer and
 * village-style housing, small workshops) and the industrial and logistics quarter (kiln, mills,
 * workshops, warehouse and the county gate onto the national road). Where each place lies and how
 * far the districts are from each other is the town's map's to say (`withDistrictDistances`): a
 * district is a statistical, network and distance boundary, never a wall.
 *
 * The founding rent gradient exists only as the opening slice's rent facts below (county
 * monitoring rents per square metre, 2024): the write side has no land-price score. Each district
 * runs its own water and power network with a capacity, a loss rate and an expansion process.
 */
import { deepFreeze } from '../../../../deepFreeze';
import type { W3Terms } from '@aivilization/world';

const CENTRE = 'district-old-town-center';
const WEST = 'district-west-residential';
const EAST = 'district-east-industrial-logistics';

export const COUNTY_DISTRICTS = deepFreeze({
  version: 'functional-districts-v1',
  districts: [
    {
      districtId: CENTRE,
      name: '老城中心',
      function: 'old-town-center',
      areaId: 'area-old-town-center',
      gatewayPlaceId: 'county-market',
      placeIds: [],
    },
    {
      districtId: WEST,
      name: '居住片区',
      function: 'west-residential',
      areaId: 'area-west-residential',
      gatewayPlaceId: 'county-school',
      placeIds: [],
    },
    {
      districtId: EAST,
      name: '工业物流片区',
      function: 'east-industrial-logistics',
      areaId: 'area-east-industrial-logistics',
      gatewayPlaceId: 'county-gate',
      placeIds: [],
    },
  ],
  utilityNetworkLawVersion: 'utility-network-v1',
  townCentreDistrictId: CENTRE,
  distances: [
    { fromDistrictId: CENTRE, toDistrictId: WEST, distanceM: 1_200 },
    { fromDistrictId: CENTRE, toDistrictId: EAST, distanceM: 1_800 },
    { fromDistrictId: WEST, toDistrictId: EAST, distanceM: 2_700 },
  ],
  utilityLaw: {
    version: 'utility-network-v1',
    // The county's published tariffs: one price for households and firms (W2a D16).
    tariffs: [
      { carrier: '电', meteredUnitPrice: 75, flatMonthlyPrice: 18_000, outsideUnitPrice: 160 },
      { carrier: '水', meteredUnitPrice: 320, flatMonthlyPrice: 3500, outsideUnitPrice: 750 },
    ],
    depreciationPerDay: 0.0002,
    maintenanceRestore: 50,
    periodDays: 30,
    rationing: 'proportional',
    demandPerConnectionPerDay: 12,
    networks: [
      {
        districtId: CENTRE,
        carrier: '电',
        capacityPerDay: 7_000,
        lossBps: 300,
        expansion: {
          capacityAdded: 2_000,
          materials: [{ commodity: '钢材', quantity: 2 }],
          laborHours: 160,
          contractPrice: 6_000_000,
        },
      },
      {
        districtId: CENTRE,
        carrier: '水',
        capacityPerDay: 1_500,
        lossBps: 600,
        expansion: {
          capacityAdded: 500,
          materials: [{ commodity: '水泥', quantity: 20 }],
          laborHours: 120,
          contractPrice: 4_000_000,
        },
      },
      {
        districtId: WEST,
        carrier: '电',
        capacityPerDay: 5_000,
        lossBps: 350,
        expansion: {
          capacityAdded: 2_000,
          materials: [{ commodity: '钢材', quantity: 2 }],
          laborHours: 160,
          contractPrice: 6_000_000,
        },
      },
      {
        districtId: WEST,
        carrier: '水',
        capacityPerDay: 1_400,
        lossBps: 650,
        expansion: {
          capacityAdded: 500,
          materials: [{ commodity: '水泥', quantity: 20 }],
          laborHours: 120,
          contractPrice: 4_000_000,
        },
      },
      {
        districtId: EAST,
        carrier: '电',
        capacityPerDay: 6_000,
        lossBps: 400,
        expansion: {
          capacityAdded: 3_000,
          materials: [{ commodity: '钢材', quantity: 3 }],
          laborHours: 200,
          contractPrice: 8_000_000,
        },
      },
      {
        districtId: EAST,
        carrier: '水',
        capacityPerDay: 1_100,
        lossBps: 700,
        expansion: {
          capacityAdded: 400,
          materials: [{ commodity: '水泥', quantity: 16 }],
          laborHours: 100,
          contractPrice: 3_600_000,
        },
      },
    ],
  },
  seriesSuppressionK: 3,
} satisfies NonNullable<W3Terms['districts']>);

/**
 * Field diffusion over the three districts and the kiln: each edge's coefficient is the share of
 * the source node's reading that moves along it per step, already calibrated to the gateway
 * distance (a longer link carries less). DF1: every node's outgoing sum stays below one.
 */
export const COUNTY_DIFFUSION = deepFreeze({
  version: 'field-diffusion-v1',
  edges: [
    {
      fromLocationId: 'county-brickworks',
      toLocationId: 'area-east-industrial-logistics',
      coefficient: 0.3,
      distanceM: 300,
    },
    {
      fromLocationId: 'area-east-industrial-logistics',
      toLocationId: 'area-old-town-center',
      coefficient: 0.15,
      distanceM: 1_800,
    },
    {
      fromLocationId: 'area-east-industrial-logistics',
      toLocationId: 'area-west-residential',
      coefficient: 0.08,
      distanceM: 2_700,
    },
    {
      fromLocationId: 'area-old-town-center',
      toLocationId: 'area-west-residential',
      coefficient: 0.2,
      distanceM: 1_200,
    },
    {
      fromLocationId: 'area-old-town-center',
      toLocationId: 'area-east-industrial-logistics',
      coefficient: 0.12,
      distanceM: 1_800,
    },
    {
      fromLocationId: 'area-west-residential',
      toLocationId: 'area-old-town-center',
      coefficient: 0.2,
      distanceM: 1_200,
    },
  ],
  maximumHops: 4,
} satisfies NonNullable<W3Terms['diffusion']>);
