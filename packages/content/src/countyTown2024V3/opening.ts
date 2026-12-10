/**
 * The `county-town-2024-v3` opening: the v2 opening for the same size and seed.
 *
 * The v3 definition is v2b plus the `w3` part, so its people, households, firms, public employers
 * and leases are exactly the v2 opening's. The v2 reader only knows the v2 and v2b ids; this reader
 * maps a v3 id back to its size and seed and returns the same frozen opening.
 */
import type { TownDefinition } from '@aivilization/world';
import {
  COUNTY_V2_DEFAULT_SEED,
  countyTownV2Opening,
  type CountyV2Opening,
  type CountyV2Size,
} from '../countyTown2024V2';
import { COUNTY_V3_DEFINITION_ID } from './definition';

export function countyV3OpeningOfDefinition(
  definition: TownDefinition,
): CountyV2Opening | undefined {
  const id = definition.id;
  if (id !== COUNTY_V3_DEFINITION_ID && !id.startsWith(`${COUNTY_V3_DEFINITION_ID}:n`))
    return undefined;
  const population = definition.founding.population;
  if (population.kind !== 'explicit') return undefined;
  const n = population.residents.length;
  let seed = COUNTY_V2_DEFAULT_SEED;
  if (id !== COUNTY_V3_DEFINITION_ID) {
    const match = /^county-town-2024-v3:n(\d+):(.+)$/u.exec(id);
    if (match === null || Number(match[1]) !== n || match[2] === undefined)
      throw new Error(`county-v3-definition-mismatch:${id}`);
    seed = match[2];
  }
  return countyTownV2Opening(n as CountyV2Size, seed);
}
