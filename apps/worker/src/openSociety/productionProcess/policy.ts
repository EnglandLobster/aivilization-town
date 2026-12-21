/**
 * The `production-process` feature policy. The switch is the presence of `w1.production` in the
 * town definition; a definition without it keeps the feature off.
 */
import { PROCESS_POLICY_VERSION, type ProcessPolicy } from '@aivilization/materials';
import type { TownDefinition } from '@aivilization/world';

/** A town-wide bound on live process sessions; calibration belongs to the mechanism, not a name. */
const PRODUCTION_PROCESS_MAX_OPEN_SESSIONS = 500;
/** The daily spoilage checkpoint; spoilage never runs per tick (RFC §4 D5). */
const PRODUCTION_PROCESS_SPOILAGE_CHECKPOINT_MS = 24 * 60 * 60 * 1000;

/** The policy a chosen town runs, or `undefined` when the feature is off. */
export function productionProcessPolicyOf(
  definition: Pick<TownDefinition, 'w1'>,
): ProcessPolicy | undefined {
  const recipes = definition.w1?.production;
  if (recipes === undefined) return undefined;
  return {
    version: PROCESS_POLICY_VERSION,
    recipes,
    maxOpenSessions: PRODUCTION_PROCESS_MAX_OPEN_SESSIONS,
    spoilageCheckpointMs: PRODUCTION_PROCESS_SPOILAGE_CHECKPOINT_MS,
  };
}
