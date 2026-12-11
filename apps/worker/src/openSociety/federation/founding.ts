/**
 * W5 block Ⅰ's founding slice (W5 Wave 0 seam, RFC W5 §6 S8). `foundCivWorldSlices` calls this
 * once for a federated town; block Ⅰ owns this file. Empty in Wave 0: the world is unchanged.
 */
import type { TownDefinition, WorldProjection } from '@aivilization/world';
import type { W5FeatureKey } from '../featureRegistry';

export function foundFederationWorldSlice(
  world: WorldProjection,
  definition: TownDefinition,
  enabled: readonly W5FeatureKey[],
): WorldProjection {
  void definition;
  void enabled;
  return world;
}
