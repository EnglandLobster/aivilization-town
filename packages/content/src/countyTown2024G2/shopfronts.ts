/**
 * The town's shops to let (`w1.land.shopfronts`): every workplace of the map that is not a public
 * facility. A shop a founding firm is in lets at that firm's own rent. An empty one lets at the
 * going rate of the firms already trading: the middle one of their rents a head the place holds,
 * times what the empty shop holds. Its parcel joins the town's land and map. Data only.
 */
import type { TownDefinition } from '@aivilization/world';
import { COUNTY_PLACES, type CountyOpening } from './base';
import { FISHBOWL_RENT_FLOOR } from './rentCalibration';
import { parcelOnMap } from './map';

/** Nobody's shop: health, schools, the office, the gate, the market, utilities and the commons. */
const PUBLIC_PLACES: ReadonlySet<string> = new Set([
  'county-clinic',
  'county-school',
  'county-middle',
  'county-office',
  'county-gate',
  'county-market',
  'county-power',
  'county-water',
  'county-woodlot',
  'county-fishpond',
]);
const SQM_A_HEAD = 4;
/** Whole 10 元. */
const round = (cents: number) => Math.max(FISHBOWL_RENT_FLOOR, Math.round(cents / 1_000) * 1_000);

export function withShopfronts(definition: TownDefinition, opening: CountyOpening): TownDefinition {
  const { w1, spatial } = definition;
  if (w1 === undefined) return definition;
  const holds = new Map(COUNTY_PLACES.map((place) => [place.locationId, place.capacity]));
  const leaseOf = new Map(w1.land.leases.map((lease) => [lease.lesseeId, lease]));
  const taken = new Map(
    opening.enterprises.flatMap((firm) => {
      const lease = leaseOf.get(firm.id);
      return lease === undefined ? [] : [[firm.placeId, lease] as const];
    }),
  );
  const rates = [...taken]
    .flatMap(([placeId, lease]) => {
      const heads = holds.get(placeId);
      return heads === undefined ? [] : [lease.rentPerPeriod / heads];
    })
    .sort((a, b) => a - b);
  const rate = rates[Math.floor(rates.length / 2)] ?? 0;
  const shopfronts = [...holds]
    .filter(
      ([placeId]) =>
        !PUBLIC_PLACES.has(placeId) && placeIds(definition).has(placeId) && !isHome(placeId),
    )
    .map(([placeId, heads]) => {
      const lease = taken.get(placeId);
      return lease === undefined
        ? { placeId, parcelId: `parcel-s-${placeId}`, rentPerPeriod: round(rate * heads) }
        : { placeId, parcelId: lease.parcelId, rentPerPeriod: lease.rentPerPeriod };
    });
  const empty = shopfronts.filter(({ placeId }) => !taken.has(placeId));
  const areaOf = (placeId: string) => holds.get(placeId)! * SQM_A_HEAD;
  return {
    ...definition,
    ...(!('parcels' in spatial)
      ? {}
      : {
          spatial: {
            ...spatial,
            parcels: [
              ...spatial.parcels,
              ...empty.map(({ placeId, parcelId }) =>
                parcelOnMap(placeId, parcelId, areaOf(placeId)),
              ),
            ],
          },
        }),
    w1: {
      ...w1,
      land: {
        ...w1.land,
        parcels: [
          ...w1.land.parcels,
          ...empty.map(({ placeId, parcelId }) => ({
            version: 'land-tenure-v1' as const,
            parcelId,
            owner: 'public' as const,
            areaSqm: areaOf(placeId),
            use: 'production',
          })),
        ],
        shopfronts,
      },
    },
  };
}

const isHome = (placeId: string) => placeId.startsWith('county-home');
const placeIds = ({ spatial }: TownDefinition): ReadonlySet<string> =>
  new Set('places' in spatial ? spatial.places.map((place) => place.locationId) : []);
