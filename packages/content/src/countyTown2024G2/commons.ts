/** The public fishpond's land; the woodlot's is in the base definition. */
import type { TownDefinition } from '@aivilization/world';
export const COUNTY_G2_FISHPOND_PARCEL = 'parcel-commons-fishpond';

/** The land of the two, which the town's map has as places. */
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

  return {
    ...definition,
    ...(nextW1 === undefined ? {} : { w1: nextW1 }),
  };
}
