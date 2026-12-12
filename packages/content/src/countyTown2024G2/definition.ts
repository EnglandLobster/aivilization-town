/**
 * `county-town-2024-g2`: the first generation-2 definition (owner decision 2026-12-12).
 *
 * It is `county-town-2024-v3` for the same size and seed plus the `gen2` part (`gen2.ts`): the
 * agreements, affordance menus, habits and human units contracts. Generation 1 (v0 … v5) is frozen at
 * git tag `society-gen1`; its towns replay and continue there. Size bands are this module's
 * interface: a band added to the county opening (the 40-resident fishbowl) is a `CountyG2Size`.
 * Size and seed are founding parameters: the id stays `county-town-2024-g2` and the content digest
 * in the town's `<id>@<digest>` reference tells the bands apart.
 */
import type { TownDefinition } from '@aivilization/world';
import { deepFreeze } from '../deepFreeze';
import { COUNTY_V2_DEFAULT_SEED, type CountyV2Size } from '../countyTown2024V2';
import { countyTownV3DefinitionFor } from '../countyTown2024V3';
import { GEN2_CLAUSES } from './gen2';

export const COUNTY_G2_DEFINITION_ID = 'county-town-2024-g2';
export const COUNTY_G2_CANONICAL_SIZE = 150;

export type CountyG2Size = CountyV2Size;

/** The g2 definition for one opening: v3 plus the generation-2 part. */
export function countyTownG2DefinitionFor(
  n: CountyG2Size,
  seed: string = COUNTY_V2_DEFAULT_SEED,
): TownDefinition {
  return deepFreeze({
    ...countyTownV3DefinitionFor(n, seed),
    id: COUNTY_G2_DEFINITION_ID,
    gen2: GEN2_CLAUSES,
  });
}

/** The canonical slice: N=150, default seed. */
export const COUNTY_TOWN_2024_G2_DEFINITION: TownDefinition = countyTownG2DefinitionFor(
  COUNTY_G2_CANONICAL_SIZE,
  COUNTY_V2_DEFAULT_SEED,
);
