import type { OpenAgentMoodPolicy } from '@aivilization/agent-runtime';
import type { OpenSocietyEffects, OpenSocietyState } from '../types';

/**
 * Stage 2 mood hook (`resident-mood-v1`), called once per time advance at its settled end, beside
 * the existing physiology settlement. Wave 0 is a no-op: with the mood policy off this function is
 * never called, and with it on it returns `undefined` until Track T2 fills the deterministic
 * settlement (risk from overwork and stress, illness progress, efficiency, one `immediate` signal
 * when a threshold is crossed).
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
  void input;
  return undefined;
}
