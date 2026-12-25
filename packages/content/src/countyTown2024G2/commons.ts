/** The public woodlot and fishpond: their land and the districts they count in. */
import type { CommodityConfig } from '@aivilization/economy';
import type { TownDefinition } from '@aivilization/world';
import { COUNTY_V2B_WOODLOT_PARCEL } from './base/w2b';
import { deepFreeze } from '../deepFreeze';

export const COUNTY_G2_WOODLOT_LOCATION = 'county-woodlot';
export const COUNTY_G2_FISHPOND_LOCATION = 'county-fishpond';
export const COUNTY_G2_FISHPOND_PARCEL = 'parcel-commons-fishpond';

const WEST_DISTRICT = 'district-west-residential';
const CENTRE_DISTRICT = 'district-old-town-center';

/** The land and the districts of the two, which the town's map has as places. */
export function withG2Commons(definition: TownDefinition): TownDefinition {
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
    ...(nextW1 === undefined ? {} : { w1: nextW1 }),
    ...(nextW3 === undefined ? {} : { w3: nextW3 }),
  };
}
