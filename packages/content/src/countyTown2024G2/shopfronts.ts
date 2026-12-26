/**
 * The town's shops to let (`w1.land.shopfronts`): every workplace of the map that is not a public
 * facility, with its floor and whether it is a shop or a workshop; what it goes for is reckoned in
 * town (`landPrices.ts`). The parcel of an empty one joins the town's land and map. Data only.
 */
import type { ShopfrontTerms, TownDefinition } from '@aivilization/world';
import type { CountyOpening } from './base';
import { townPlace, withYards, type TownId } from './townMap';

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
/** Where goods are made or stored rather than sold: these want their lorries, not people. */
const WORKSHOPS: ReadonlySet<string> = new Set([
  'county-brickworks',
  'county-carpentry',
  'county-cement',
  'county-hardware',
  'county-mill',
  'county-sand-pit',
  'county-sawmill',
  'county-timber-yard',
  'county-tofu',
  'county-transport',
  'county-workshop-1',
  'county-workshop-2',
  'farm-fields',
]);
const SQM_A_HEAD = 4;

export function withShopfronts(
  definition: TownDefinition,
  opening: CountyOpening,
  town: TownId,
): TownDefinition {
  const { w1, spatial } = definition;
  if (w1 === undefined) return definition;
  const holds = new Map([...placeIds(definition)].map((id) => [id, townPlace(id).capacity]));
  const areaOf = new Map(w1.land.parcels.map(({ parcelId, areaSqm }) => [parcelId, areaSqm]));
  const taken = new Map(opening.enterprises.map(({ id, placeId }) => [placeId, `parcel-e-${id}`]));
  const shopfronts = [...holds]
    .filter(([placeId]) => !PUBLIC_PLACES.has(placeId) && !isHome(placeId))
    .map(([placeId, heads]): ShopfrontTerms => {
      const parcelId = taken.get(placeId) ?? `parcel-s-${placeId}`;
      return {
        placeId,
        parcelId,
        use: WORKSHOPS.has(placeId) ? 'work' : 'shop',
        areaSqm: areaOf.get(parcelId) ?? heads * SQM_A_HEAD,
      };
    });
  const empty = shopfronts.filter(({ placeId }) => !taken.has(placeId));
  return {
    ...definition,
    ...(!('parcels' in spatial)
      ? {}
      : {
          spatial: withYards(spatial, town, empty),
        }),
    w1: {
      ...w1,
      land: {
        ...w1.land,
        parcels: [
          ...w1.land.parcels,
          ...empty.map(({ parcelId, areaSqm }) => ({
            version: 'land-tenure-v1' as const,
            parcelId,
            owner: 'public' as const,
            areaSqm,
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
