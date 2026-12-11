import { residentMoodSelfView, type ResidentMoodSelfView } from '@aivilization/world';
import type { OpenSocietyState } from '../types';

/**
 * The owner's own `self` view: mood, stress, illness and the multiplier in force. This is the ONLY
 * worker-side readout of mood and stress, and Wave 2 must call it with the requesting resident's
 * own id. It returns undefined when the town has no mood policy or the resident has no settled
 * mood yet, so a context builder can omit the block entirely.
 */
export function moodSelfContext(
  state: OpenSocietyState,
  actorId: string,
): ResidentMoodSelfView | undefined {
  const policy = state.mood;
  if (policy === undefined) return undefined;
  if (state.world.agents[actorId] === undefined) return undefined;
  if (state.world.moodByAgent?.[actorId] === undefined) return undefined;
  return residentMoodSelfView({ projection: state.world, agentId: actorId, policy });
}
