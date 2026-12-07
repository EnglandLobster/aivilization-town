import type { OpenAgentMoodPolicy } from '@aivilization/agent-runtime';

/**
 * Stage 2 mood and illness (`resident-mood-v1`). Two private dimensions (mood, stress; energy
 * stays the body's own axis). Only the resident sees them, through their own `self` view and
 * their own signals; they never enter another resident's context, a signpost, an app or a sort.
 *
 * Wave 0 fixes the shapes; Track T2 owns the domain decision in `@aivilization/society`, the world
 * events and the time-advance settlement.
 * Evidence level: `脚本`.
 */

export type MoodState = {
  readonly mood: number;
  readonly stress: number;
};

/** A running illness: started by the policy's risk rate, ended by treatment or recovery. */
export type IllnessState = {
  readonly id: string;
  readonly startedAt: number;
  readonly reason: 'overwork' | 'stress' | 'other';
  /** Health loss per simulated second while ill, fixed when the illness starts. */
  readonly healthDecayPerSecond: number;
};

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

/** Wave 0: identity until Track T2 fills the formula. */
export function moodEfficiency(input: MoodEfficiencyInput): MoodEfficiency {
  void input;
  return { multiplier: 1, raw: 1 };
}
