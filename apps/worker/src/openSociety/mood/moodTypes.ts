import type { OpenAgentMoodPolicy } from '@aivilization/agent-runtime';
import {
  RESIDENT_MOOD_V1_TERMS,
  residentMoodEfficiency,
  residentMoodTerms,
  type ResidentMoodState,
} from '@aivilization/society';
import {
  residentMoodSelfView,
  type ResidentMoodSelfView,
  type WorldMoodState,
} from '@aivilization/world';
import type { OpenSocietyState } from '../types';

/**
 * Stage 2 mood and illness (`resident-mood-v1`). Two private dimensions (mood, stress; energy
 * stays the body's own axis). Only the resident sees them, through their own `self` view and
 * their own signals; they never enter another resident's context, a signpost, an app or a sort.
 *
 * The durable state and the settlement live in the world (authoritative events). This module is the
 * worker-side shape Wave 2 wires into `context.ts` and the owner's own signals.
 * Evidence level: `脚本`.
 */

export type MoodState = ResidentMoodState;

/** A running illness as the owner sees it (the world's recorded state). */
export type IllnessState = NonNullable<WorldMoodState['illness']>;

/**
 * What the efficiency multiplier is computed from: the resident's own mood state, whether they are
 * ill, and the strength of a good or bad state. The function is pure so labour, production and
 * study apply the same multiplier (D3).
 */
export type MoodEfficiencyInput = {
  readonly policy: OpenAgentMoodPolicy;
  readonly mood: MoodState;
  readonly ill: boolean;
};

export type MoodEfficiency = {
  /** Final multiplier, clamped to the policy window and then scaled by illness. */
  readonly multiplier: number;
  /** The mood/stress part before the clamp, for the resident's own self view only. */
  readonly raw: number;
};

export function moodEfficiency(input: MoodEfficiencyInput): MoodEfficiency {
  return residentMoodEfficiency({
    policy: input.policy,
    mood: input.mood,
    ill: input.ill,
  });
}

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

/** The owner-facing thresholds used by the `immediate` signals. Never a public ranking key. */
export function moodSignalTerms() {
  return { ...RESIDENT_MOOD_V1_TERMS.signal };
}

/** A version's pinned settlement terms (for Wave 2 diagnostics only). */
export function moodTermsFor(policy: OpenAgentMoodPolicy) {
  return residentMoodTerms(policy);
}
