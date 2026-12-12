/**
 * `county-town-2024-v3`: the W3 county definition (published at W3.F as one immutable snapshot).
 *
 * It is `county-town-2024-v2b` for the same size and seed plus one optional `w3` part, the published
 * flat utility tariff and a work affinity at every place an opening firm occupies. The snapshot's
 * digest is pinned (`definition.test.ts`): any change to this content is a new definition id. The v2
 * and v2b definitions are untouched, so their digests, manifests and tool tables do not move.
 */
import type { TownDefinition } from '@aivilization/world';
import { deepFreeze } from '../deepFreeze';
import {
  COUNTY_V2_DEFAULT_SEED,
  countyTownV2Opening,
  type CountyV2Opening,
  type CountyV2Size,
} from '../countyTown2024V2';
import { countyTownV2bDefinitionFor } from '../countyTown2024V2b';
import { COUNTY_V3_W3 } from './w3';

export const COUNTY_V3_DEFINITION_ID = 'county-town-2024-v3';

export type CountyV3Size = CountyV2Size;

/**
 * The v2 opening wrote each household's flat-rate connection at its own price; the district law the
 * v3 part adds publishes one tariff that every account pays (W2a D16). The v3 network terms carry
 * the published flat price on every flat-rate connection; meters, assets and the rationing order are
 * the v2 terms unchanged.
 */
function publishedTariffNetwork(base: TownDefinition): Pick<TownDefinition, 'w2'> {
  const w2 = base.w2;
  const tariffs = COUNTY_V3_W3.districts.utilityLaw.tariffs;
  if (w2 === undefined) return {};
  return {
    w2: {
      ...w2,
      utilityNetwork: {
        ...w2.utilityNetwork,
        connections: w2.utilityNetwork.connections.map((connection) => {
          const tariff = tariffs.find((entry) => entry.carrier === connection.carrier);
          return connection.mode === 'flat-rate' && tariff !== undefined
            ? { ...connection, monthlyPrice: tariff.flatMonthlyPrice }
            : connection;
        }),
      },
    },
  };
}

/**
 * Every opening firm's own place is a workplace (W3.F; W2b county soak P2-3). The v2 place types of
 * shops and eateries carry no `work` affinity, so a firm sited there (a noodle shop, a canteen) had
 * no place its own staff could work at and the runtime pointed its cook to the nearest workshop.
 * The v3 terms add `work` to exactly the place types an opening firm occupies; v2 and v2b terms are
 * unchanged.
 */
function openingFirmsWorkWhereTheyStand(
  base: TownDefinition,
  opening: CountyV2Opening,
): Partial<Pick<TownDefinition, 'spatial'>> {
  const spatial = base.spatial;
  if (spatial.layout !== 'explicit-areas') return {};
  const firmPlaces = new Set(opening.enterprises.map((firm) => firm.placeId));
  const firmTypes = new Set(
    spatial.places.filter((place) => firmPlaces.has(place.locationId)).map((place) => place.type),
  );
  const placeTypes = Object.fromEntries(
    Object.entries(spatial.placeTypes).map(([type, terms]) => [
      type,
      firmTypes.has(type) && !terms.activityAffinities.includes('work')
        ? { ...terms, activityAffinities: [...terms.activityAffinities, 'work'] }
        : terms,
    ]),
  );
  return { spatial: { ...spatial, placeTypes } };
}

/** The v3 definition for one opening: v2b plus the W3 part. */
export function countyTownV3DefinitionFor(
  n: CountyV3Size,
  seed: string = COUNTY_V2_DEFAULT_SEED,
): TownDefinition {
  const isBase = n === 150 && seed === COUNTY_V2_DEFAULT_SEED;
  const id = `${COUNTY_V3_DEFINITION_ID}${isBase ? '' : `:n${n}:${seed}`}`;
  return countyTownV3DefinitionOf(
    countyTownV2bDefinitionFor(n, seed),
    countyTownV2Opening(n, seed),
    id,
  );
}

/** The v3 definition on any v2b definition and the opening it was built on. */
export function countyTownV3DefinitionOf(
  base: TownDefinition,
  opening: CountyV2Opening,
  id: string,
): TownDefinition {
  return deepFreeze({
    ...base,
    id,
    ...publishedTariffNetwork(base),
    ...openingFirmsWorkWhereTheyStand(base, opening),
    w3: COUNTY_V3_W3,
  });
}

/** The canonical slice: N=150, default seed. */
export const COUNTY_TOWN_2024_V3_DEFINITION: TownDefinition = countyTownV3DefinitionFor(
  150,
  COUNTY_V2_DEFAULT_SEED,
);
