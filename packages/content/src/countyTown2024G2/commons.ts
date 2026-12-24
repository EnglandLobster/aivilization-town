/** The public woodlot and the riverside fishpond, as places on the town map. */
import type { CommodityConfig } from '@aivilization/economy';
import { TOWN_ROAD_NETWORK_VERSION, type TownDefinition } from '@aivilization/world';
import { COUNTY_V2B_WOODLOT_PARCEL } from './base/w2b';
import { deepFreeze } from '../deepFreeze';

export const COUNTY_G2_WOODLOT_LOCATION = 'county-woodlot';
export const COUNTY_G2_FISHPOND_LOCATION = 'county-fishpond';
export const COUNTY_G2_FISHPOND_PARCEL = 'parcel-commons-fishpond';

const WEST_DISTRICT = 'district-west-residential';
const CENTRE_DISTRICT = 'district-old-town-center';

/** Puts the two places and their parcels on the map of a g2 definition. */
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
    ...(nextW1 === undefined ? {} : { w1: nextW1 }),
    ...(nextW3 === undefined ? {} : { w3: nextW3 }),
  };
}
