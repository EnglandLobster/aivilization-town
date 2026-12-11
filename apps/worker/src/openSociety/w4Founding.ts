/**
 * The W4 founding call point (W4 Wave 0, RFC W4 §6 S8).
 *
 * `manifest.ts` calls `foundW4WorldSlices` once, after the W3 slices. It dispatches to the two block
 * founding files (`banking/founding.ts`, `metro/founding.ts`); block Ⅲ founds no world slice. A town
 * with no W4 key returns the same world object, so every earlier manifest is byte-identical. This
 * file does not change during W4.
 */
import type { TownDefinition, WorldProjection } from '@aivilization/world';
import type { W4FeatureKey } from './featureRegistry';
import { foundW4BankingWorldSlice } from './banking/founding';
import { foundW4MetroWorldSlice } from './metro/founding';

export function foundW4WorldSlices(
  world: WorldProjection,
  definition: TownDefinition,
  enabled: readonly W4FeatureKey[],
): WorldProjection {
  if (enabled.length === 0) return world;
  return foundW4MetroWorldSlice(
    foundW4BankingWorldSlice(world, definition, enabled),
    definition,
    enabled,
  );
}
