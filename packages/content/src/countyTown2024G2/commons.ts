/**
 * Generation-2 public commons (`regenerating-stock-v1` + `metered-access-v1`) on the town map.
 *
 * Places the public woodlot (`parcel-commons-woodlot`, timber `原木`) beside the farm fields and
 * adds a public riverside fishpond (`parcel-commons-fishpond`, fresh fish `鱼`) beside the river
 * block. Each commons parcel is bound to a real map location (`locationId`) so residents can walk
 * there, survey stock, harvest wood or fish, and obtain a licence when town rules require one.
 *
 * At opening the commons start in `'open'` mode (free access, subject to regeneration physics and
 * depletion below `criticalStock`); the sitting mayor can switch any commons parcel to `'metered'`
 * with a quota, licence fee (into the treasury) and custody deposit.
 *
 * Data only; historical v2/v2b/v3 definitions are untouched.
 */
import type { CommodityConfig } from '@aivilization/economy';
import { TOWN_ROAD_NETWORK_VERSION, type TownDefinition } from '@aivilization/world';
import { COUNTY_V2B_WOODLOT_PARCEL } from '../countyTown2024V2b';
import { deepFreeze } from '../deepFreeze';

export const COUNTY_G2_WOODLOT_LOCATION = 'county-woodlot';
export const COUNTY_G2_FISHPOND_LOCATION = 'county-fishpond';
export const COUNTY_G2_FISHPOND_PARCEL = 'parcel-commons-fishpond';

export const COUNTY_G2_FISH_GOOD: CommodityConfig = deepFreeze({
  name: '鱼',
  unit: '公斤',
  tier: 'Primary',
  minResidentialTier: null,
  role: 'food-final',
  source: 'county-town-2024-g2 commons fishery',
  priceCategory: 'food',
  satiety: 18,
  marketed: false,
});

const WOODLOT_LAW = {
  version: 'regenerating-stock-v1' as const,
  lawId: 'woodlot-standard',
  carryingCapacity: 400,
  criticalStock: 80,
  segments: [
    { fromStock: 80, dailyRecovery: 12 },
    { fromStock: 240, dailyRecovery: 6 },
    { fromStock: 340, dailyRecovery: 2 },
  ],
  maxDailyEffortYield: 8,
};

const FISHPOND_LAW = {
  version: 'regenerating-stock-v1' as const,
  lawId: 'fishpond-standard',
  carryingCapacity: 200,
  criticalStock: 40,
  segments: [
    { fromStock: 40, dailyRecovery: 10 },
    { fromStock: 120, dailyRecovery: 5 },
    { fromStock: 170, dailyRecovery: 2 },
  ],
  maxDailyEffortYield: 6,
};

const WEST_DISTRICT = 'district-west-residential';
const CENTRE_DISTRICT = 'district-old-town-center';

/** Attach map locations, fishery stock and open-by-default commons rules to a g2 definition. */
export function withG2Commons(definition: TownDefinition): TownDefinition {
  const spatial = definition.spatial;
  const roadNetwork =
    spatial.layout === 'explicit-areas' && spatial.version === TOWN_ROAD_NETWORK_VERSION;
  const hasWoodlot =
    spatial.layout === 'explicit-areas' &&
    spatial.places.some((place) => place.locationId === COUNTY_G2_WOODLOT_LOCATION);
  const hasFishpond =
    spatial.layout === 'explicit-areas' &&
    spatial.places.some((place) => place.locationId === COUNTY_G2_FISHPOND_LOCATION);
  const nextSpatial =
    spatial.layout !== 'explicit-areas'
      ? spatial
      : {
          ...spatial,
          placeTypes: {
            ...spatial.placeTypes,
            林地: { role: 'production' as const, activityAffinities: ['work', 'produce'] as const },
            渔场: { role: 'production' as const, activityAffinities: ['work', 'produce'] as const },
          },
          ...(hasWoodlot && hasFishpond
            ? {}
            : {
                places: [
                  ...spatial.places,
                  ...(hasWoodlot
                    ? []
                    : [
                        {
                          locationId: COUNTY_G2_WOODLOT_LOCATION,
                          name: '北坡林地',
                          type: '林地',
                          capacity: 40,
                          areaId: 'county-seat',
                        },
                      ]),
                  ...(hasFishpond
                    ? []
                    : [
                        {
                          locationId: COUNTY_G2_FISHPOND_LOCATION,
                          name: '河沿鱼塘',
                          type: '渔场',
                          capacity: 30,
                          areaId: 'county-seat',
                        },
                      ]),
                ],
              }),
          ...(roadNetwork
            ? {}
            : {
                links: [
                  ...spatial.links,
                  ...(hasWoodlot
                    ? []
                    : [
                        {
                          from: 'farm-fields',
                          to: COUNTY_G2_WOODLOT_LOCATION,
                          travelDurationSeconds: 180,
                        },
                        {
                          from: 'county-gate',
                          to: COUNTY_G2_WOODLOT_LOCATION,
                          travelDurationSeconds: 360,
                        },
                      ]),
                  ...(hasFishpond
                    ? []
                    : [
                        {
                          from: 'county-teahouse',
                          to: COUNTY_G2_FISHPOND_LOCATION,
                          travelDurationSeconds: 180,
                        },
                        {
                          from: 'county-home-8',
                          to: COUNTY_G2_FISHPOND_LOCATION,
                          travelDurationSeconds: 180,
                        },
                        {
                          from: 'county-gate',
                          to: COUNTY_G2_FISHPOND_LOCATION,
                          travelDurationSeconds: 300,
                        },
                      ]),
                ],
              }),
        };

  const hasFish = definition.economy.goods.goods.some((g) => g.name === COUNTY_G2_FISH_GOOD.name);
  const goods = hasFish
    ? definition.economy.goods.goods
    : [...definition.economy.goods.goods, COUNTY_G2_FISH_GOOD];

  const w1 = definition.w1;
  const nextW1 =
    w1 === undefined
      ? undefined
      : {
          ...w1,
          land: {
            ...w1.land,
            parcels: w1.land.parcels.some((p) => p.parcelId === COUNTY_G2_FISHPOND_PARCEL)
              ? w1.land.parcels
              : [
                  ...w1.land.parcels,
                  {
                    version: 'land-tenure-v1' as const,
                    parcelId: COUNTY_G2_FISHPOND_PARCEL,
                    owner: 'public' as const,
                    areaSqm: 12_000,
                    use: 'commons',
                  },
                ],
          },
        };

  const w2b = definition.w2b;
  const nextW2b =
    w2b === undefined
      ? undefined
      : {
          ...w2b,
          regeneratingStock: {
            version: 'regenerating-stock-v1' as const,
            laws: [WOODLOT_LAW, FISHPOND_LAW],
          },
          naturalStock: {
            version: 'regenerating-stock-v1' as const,
            bindings: [
              {
                version: 'regenerating-stock-v1' as const,
                parcelId: COUNTY_V2B_WOODLOT_PARCEL,
                commodity: '原木',
                lawId: WOODLOT_LAW.lawId,
                openingStock: 360,
                locationId: COUNTY_G2_WOODLOT_LOCATION,
              },
              {
                version: 'regenerating-stock-v1' as const,
                parcelId: COUNTY_G2_FISHPOND_PARCEL,
                commodity: COUNTY_G2_FISH_GOOD.name,
                lawId: FISHPOND_LAW.lawId,
                openingStock: 180,
                locationId: COUNTY_G2_FISHPOND_LOCATION,
              },
            ],
          },
          ...(w2b.meteredAccess === undefined
            ? {}
            : {
                meteredAccess: {
                  ...w2b.meteredAccess,
                  defaultMode: 'open' as const,
                  defaultFee: 0,
                },
              }),
        };

  const w3 = definition.w3;
  const nextW3 =
    w3?.districts === undefined
      ? w3
      : {
          ...w3,
          districts: {
            ...w3.districts,
            districts: w3.districts.districts.map((district) => {
              if (district.districtId === WEST_DISTRICT)
                return {
                  ...district,
                  placeIds: district.placeIds.includes(COUNTY_G2_WOODLOT_LOCATION)
                    ? district.placeIds
                    : [...district.placeIds, COUNTY_G2_WOODLOT_LOCATION],
                };
              if (district.districtId === CENTRE_DISTRICT)
                return {
                  ...district,
                  placeIds: district.placeIds.includes(COUNTY_G2_FISHPOND_LOCATION)
                    ? district.placeIds
                    : [...district.placeIds, COUNTY_G2_FISHPOND_LOCATION],
                };
              return district;
            }),
          },
        };

  return {
    ...definition,
    spatial: nextSpatial,
    economy: { ...definition.economy, goods: { ...definition.economy.goods, goods } },
    materials: {
      ...definition.materials,
      goodIds: { ...definition.materials.goodIds, [COUNTY_G2_FISH_GOOD.name]: 'county-g2-fish' },
    },
    ...(nextW1 === undefined ? {} : { w1: nextW1 }),
    ...(nextW2b === undefined ? {} : { w2b: nextW2b }),
    ...(nextW3 === undefined ? {} : { w3: nextW3 }),
  };
}
