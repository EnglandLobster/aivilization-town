/**
 * The three civ-v5 member towns (W5 block Ⅱ, RFC W5 §9) and the civilization over them.
 */
import type { CivilizationDefinition, TownDefinition } from '@aivilization/world';
import type { CountyV2Size } from '../../countyTown2024V2';
import { civilization2024V5Definition } from '../civilization';
import type { CivV5TownId } from '../namespace';
import { CIV_V5_DEFAULT_TOWN_SIZE } from '../calibration/derive';
import { qingshuiDefinitionFor } from './qingshui';
import { dongduDefinitionFor } from './dongdu';
import { beilingDefinitionFor } from './beiling';

export { qingshuiDefinitionFor, dongduDefinitionFor, beilingDefinitionFor };

/** The three member definitions for one size and seed, keyed by town id. */
export function civV5MemberDefinitions(
  n: CountyV2Size = CIV_V5_DEFAULT_TOWN_SIZE,
  seed?: string,
): Readonly<Record<CivV5TownId, TownDefinition>> {
  return {
    qingshui: qingshuiDefinitionFor(n, seed),
    dongdu: dongduDefinitionFor(n, seed),
    beiling: beilingDefinitionFor(n, seed),
  };
}

/** `civilization-2024-v5` over its three real members. */
export function civilization2024V5(
  n: CountyV2Size = CIV_V5_DEFAULT_TOWN_SIZE,
  seed?: string,
): {
  readonly definition: CivilizationDefinition;
  readonly towns: Readonly<Record<CivV5TownId, TownDefinition>>;
} {
  const towns = civV5MemberDefinitions(n, seed);
  return { definition: civilization2024V5Definition(towns), towns };
}
