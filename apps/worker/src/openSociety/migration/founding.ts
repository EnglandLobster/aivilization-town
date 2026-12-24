/**
 * W5 block Ⅱ's founding slice (RFC W5 §6 S8). `foundCivWorldSlices` calls this once for a federated
 * town. A town that enabled `inter-town-migration-v1` or `town-gazette-v1` records its own
 * federation terms and which of the two keys it enabled in the `civMigration` sidecar, so every
 * receipt and every cadence is decided from this town's state alone (D5, CV5). A federated town
 * with neither key keeps its world unchanged. Relatives who live in other towns are known here by
 * name from the start, the way anybody is who moves away later.
 */
import {
  EMPTY_CIV_MIGRATION_SLICE,
  withPeopleElsewhere,
  writeCivMigration,
  type TownDefinition,
  type WorldProjection,
} from '@aivilization/world';

export function foundMigrationWorldSlice(
  world: WorldProjection,
  definition: TownDefinition,
  enabled: readonly string[],
): WorldProjection {
  const migration = enabled.includes('inter-town-migration-v1');
  const gazette = enabled.includes('town-gazette-v1');
  const federation = definition.civ?.trade?.federation;
  if ((!migration && !gazette) || federation === undefined) return world;
  return writeCivMigration(
    withPeopleElsewhere(world, definition.civ?.migration?.relatives?.people ?? [], world.clock.now),
    { ...EMPTY_CIV_MIGRATION_SLICE, federation, enabled: { migration, gazette } },
  );
}
