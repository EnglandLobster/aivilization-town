import type { OpenAgentHouseholdPolicy } from '@aivilization/agent-runtime';
import type { HouseholdRegistryState } from './householdTypes';

/**
 * Stage 2 household settlement (`household-registry-v1`). Wave 0 is a pure skeleton: no money moves
 * here. Track T5 fills the due check and returns the balanced journal entries and events it asks
 * the application layer to commit atomically; this module never writes another resident's account,
 * never pays on someone's behalf beyond a signed bounded agreement, and never connects to a
 * household by itself. The succession order is read from the town's recorded policy, not from a
 * current default, so an old town keeps its own order.
 *
 * Evidence level: `脚本`.
 */

/** The order applied at death after the deceased's own arrangement: partner, kin equally, custody. */
export function householdSuccessionOrder(
  policy: OpenAgentHouseholdPolicy,
): OpenAgentHouseholdPolicy['succession'] {
  return policy.succession;
}

/** Wave 0: nothing is due; Track T5 returns the exact agreements due at `at`. */
export function householdAgreementsDue(
  registry: HouseholdRegistryState,
  at: number,
): readonly string[] {
  void registry;
  void at;
  return [];
}
