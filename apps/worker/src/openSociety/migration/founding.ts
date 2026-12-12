/**
 * W5 block Ⅱ's founding slice (RFC W5 §6 S8). `foundCivWorldSlices` calls this once for a federated
 * town. A town that enabled `inter-town-migration-v1` or `town-gazette-v1` records its own
 * federation terms and which of the two keys it enabled in the `civMigration` sidecar, so every
 * receipt and every cadence is decided from this town's state alone (D5, CV5). A federated town
 * with neither key keeps its world unchanged.
 */
import {
  EMPTY_CIV_MIGRATION_SLICE,
  writeCivMigration,
  type TownDefinition,
  type WorldProjection,
} from '@aivilization/world';
import type { W5FeatureKey } from '../featureRegistry';

export function foundMigrationWorldSlice(
  world: WorldProjection,
  definition: TownDefinition,
  enabled: readonly W5FeatureKey[],
): WorldProjection {
  const migration = enabled.includes('inter-town-migration-v1');
  const gazette = enabled.includes('town-gazette-v1');
  const federation = definition.civ?.trade?.federation;
  if ((!migration && !gazette) || federation === undefined) return world;
  return writeCivMigration(world, {
    ...EMPTY_CIV_MIGRATION_SLICE,
    federation,
    enabled: { migration, gazette },
  });
}
