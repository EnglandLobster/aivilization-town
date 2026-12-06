import type { OpenAgentPolicy } from '@aivilization/agent-runtime';
import type { OpenSocietyEffects, OpenSocietyState } from '../types';

/**
 * Stage 1 interrupt delivery hook. With `resident-interrupts-v1`, each source's new signals are
 * deduplicated, throttled, persisted on the resident's attention state and given a delivery
 * instant; Track 2 implements that here. Without the policy this is the identity: every commit's
 * effects pass through byte-for-byte as before.
 */
export function withInterruptSignals(
  state: OpenSocietyState,
  policy: OpenAgentPolicy,
  effects: OpenSocietyEffects,
  _actorId: string,
  _at: number,
  _after?: OpenSocietyState,
): OpenSocietyEffects {
  void _actorId;
  void _at;
  void _after;
  if (policy.interrupts === undefined || state.interrupts === undefined) return effects;
  return effects;
}
