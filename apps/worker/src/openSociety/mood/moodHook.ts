import type { OpenAgentMoodPolicy } from '@aivilization/agent-runtime';
import { residentMoodTerms } from '@aivilization/society';
import { assertWorldMoodState } from '@aivilization/world';
import type { OpenSocietyEffects, OpenSocietyState } from '../types';

/**
 * Stage 2 mood hook (`resident-mood-v1`), called once per time advance at its settled end, beside
 * the existing physiology settlement.
 *
 * The authoritative settlement is part of the world's time advancement (mood/stress targets,
 * overwork window, deterministic illness onset, health decay, natural recovery), because those are
 * body facts that replay must reproduce from recorded events. This hook is the worker-side guard
 * invoked after that commit: it fails closed if the committed slice is malformed and otherwise
 * returns no effects, so the advance never issues a second, worker-owned truth.
 *
 * The hook never decides for a resident and never sends anyone to a doctor or pays a fee.
 * Evidence level: `脚本`.
 */
export type MoodSettlement = {
  readonly effects?: OpenSocietyEffects;
};

export function settleMoodAfterAdvance(input: {
  readonly state: OpenSocietyState;
  readonly policy: OpenAgentMoodPolicy;
  readonly at: number;
}): MoodSettlement | undefined {
  if (!Number.isSafeInteger(input.at) || input.at < 0) {
    throw new Error('mood settlement instant must be a non-negative safe integer');
  }
  // One read of the version's terms: an unknown version is a composition error, not a silent
  // fallback, and a malformed entry can never be presented as a settled mood.
  residentMoodTerms(input.policy);
  for (const [agentId, entry] of Object.entries(input.state.world.moodByAgent ?? {})) {
    if (input.state.world.agents[agentId] === undefined) continue;
    assertWorldMoodState(entry);
    if (entry.illness !== undefined && entry.illness.startedAt > input.at) {
      throw new Error(`resident illness for ${agentId} starts after the settled instant`);
    }
  }
  return undefined;
}
