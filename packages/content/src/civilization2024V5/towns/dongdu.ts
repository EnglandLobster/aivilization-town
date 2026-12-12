/**
 * 东渡 (`dongdu`), a civ-v5 member town (W5 block Ⅱ, RFC W5 §9): 低税、自由商业. Derived from
 * `county-town-2024-v3` by `calibration/derive.ts` with this town's row of
 * `calibration/parameters.ts`; the content is a new, content-addressed definition id.
 */
import type { TownDefinition } from '@aivilization/world';
import type { CountyV2Size } from '../../countyTown2024V2';
import { CIV_V5_DEFAULT_TOWN_SIZE, civV5TownDefinitionFor } from '../calibration/derive';

export function dongduDefinitionFor(
  n: CountyV2Size = CIV_V5_DEFAULT_TOWN_SIZE,
  seed?: string,
): TownDefinition {
  return civV5TownDefinitionFor('dongdu', n, seed);
}
