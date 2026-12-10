/**
 * `county-town-2024-v3`: the W3 golden-town v4 definition skeleton (W3 Wave 0).
 *
 * It is `county-town-2024-v2b` for the same size and seed plus one optional `w3` part. Wave 0 does
 * not publish a rewritten snapshot; the final merge publishes the single immutable
 * `county-town-2024-v3` snapshot after the three blocks fill their clauses. The v2 and v2b
 * definitions are untouched, so their digests, manifests and tool tables do not move.
 */
import type { TownDefinition } from '@aivilization/world';
import { deepFreeze } from '../deepFreeze';
import { COUNTY_V2_DEFAULT_SEED, type CountyV2Size } from '../countyTown2024V2';
import { countyTownV2bDefinitionFor } from '../countyTown2024V2b';
import { COUNTY_V3_W3 } from './w3';

export const COUNTY_V3_DEFINITION_ID = 'county-town-2024-v3';

export type CountyV3Size = CountyV2Size;

/** The v3 definition for one opening: v2b plus the W3 part. */
export function countyTownV3DefinitionFor(
  n: CountyV3Size,
  seed: string = COUNTY_V2_DEFAULT_SEED,
): TownDefinition {
  const base = countyTownV2bDefinitionFor(n, seed);
  const isBase = n === 150 && seed === COUNTY_V2_DEFAULT_SEED;
  const id = `${COUNTY_V3_DEFINITION_ID}${isBase ? '' : `:n${n}:${seed}`}`;
  return deepFreeze({ ...base, id, w3: COUNTY_V3_W3 });
}

/** The canonical slice: N=150, default seed. */
export const COUNTY_TOWN_2024_V3_DEFINITION: TownDefinition = countyTownV3DefinitionFor(
  150,
  COUNTY_V2_DEFAULT_SEED,
);
