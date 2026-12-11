/**
 * W4 block Ⅰ's founding slice (W4 Wave 0 double, RFC W4 §6 S8).
 *
 * `foundW4WorldSlices` calls this once at founding. Wave 0 returns the world unchanged, so no
 * town's opening state moves; block Ⅰ fills it (only for a town whose W4 keys it owns are on).
 */
import type { TownDefinition, WorldProjection } from '@aivilization/world';
import type { W4FeatureKey } from '../featureRegistry';

export function foundW4BankingWorldSlice(
  world: WorldProjection,
  definition: TownDefinition,
  enabled: readonly W4FeatureKey[],
): WorldProjection {
  void definition;
  void enabled;
  return world;
}
