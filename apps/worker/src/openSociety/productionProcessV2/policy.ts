/**
 * The `production-process-v2` feature directory (W1 Track A). One feature = one policy key + one
 * directory + one registry row (`w1FeatureRegistry.ts`). The switch is the presence of
 * `w1.production` in the town definition; a pre-W1 definition carries none and the feature stays
 * off, byte for byte.
 */
import type { ProcessV2Policy } from '@aivilization/materials';
import type { TownDefinition } from '@aivilization/world';

/** A town-wide bound on live process sessions; calibration belongs to the mechanism, not a name. */
export const PRODUCTION_PROCESS_V2_MAX_OPEN_SESSIONS = 500;
/** The daily spoilage checkpoint; spoilage never runs per tick (RFC §4 D5). */
export const PRODUCTION_PROCESS_V2_SPOILAGE_CHECKPOINT_MS = 24 * 60 * 60 * 1000;

export function productionProcessV2Enabled(definition: Pick<TownDefinition, 'w1'>): boolean {
  return definition.w1?.production !== undefined;
}

/** The policy a chosen town runs, or `undefined` when the feature is off. */
export function productionProcessV2PolicyOf(
  definition: Pick<TownDefinition, 'w1'>,
): ProcessV2Policy | undefined {
  const recipes = definition.w1?.production;
  if (recipes === undefined) return undefined;
  return {
    version: 'production-process-v2',
    recipes,
    maxOpenSessions: PRODUCTION_PROCESS_V2_MAX_OPEN_SESSIONS,
    spoilageCheckpointMs: PRODUCTION_PROCESS_V2_SPOILAGE_CHECKPOINT_MS,
  };
}
