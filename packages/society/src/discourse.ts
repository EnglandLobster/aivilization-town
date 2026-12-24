/**
 * Town discourse propagation (town-discourse-v1): when a conversation
 * settles, each direction can carry one of the speaker's recent memories to
 * the listener as a hearsay copy with a deterministically distorted
 * importance. The rule here is a pure decision function: candidates + policy
 * + caller-supplied rolls -> what propagates. The world layer owns the
 * rolls (seeded per command and direction) and maps memory records onto the
 * minimal candidate shape below; the memory package owns the resulting
 * record and already ranks hearsay below firsthand on retrieval.
 *
 * Determinism: candidate SELECTION is a pure sort (importance descending,
 * id ascending as the tiebreak) — no RNG. RNG participates only in (a) the
 * propagation gate and (b) the importance-distortion multiplier, both from
 * caller-seeded rolls in [0, 1).
 */

export type TownDiscoursePolicy = {
  readonly policyVersion: string;
  /**
   * Probability percent that one conversation direction carries a memory
   * from speaker to listener. 0 disables propagation entirely.
   */
  readonly propagationProbabilityPercent: number;
  /**
   * Importance multiplier range for the hearsay copy, [min, max]; the
   * distortion roll lerps inside it. Gossip can inflate or deflate what the
   * listener ends up weighting.
   */
  readonly importanceMultiplierRange: readonly [number, number];
  /**
   * Maximum hearsay chain depth: firsthand memories are depth 0, each hop
   * adds one. Candidates at or beyond this depth no longer re-share, so
   * rumors die out instead of circulating forever.
   */
  readonly maxChainDepth: number;
  readonly source?: string;
};

export function assertValidTownDiscoursePolicy(policy: TownDiscoursePolicy): void {
  if (policy.policyVersion.trim().length === 0) {
    throw new Error('town discourse policyVersion must not be empty');
  }
  if (
    !Number.isFinite(policy.propagationProbabilityPercent) ||
    policy.propagationProbabilityPercent < 0 ||
    policy.propagationProbabilityPercent > 100
  ) {
    throw new Error('town discourse propagationProbabilityPercent must be within [0, 100]');
  }
  const [minMultiplier, maxMultiplier] = policy.importanceMultiplierRange;
  if (
    !Number.isFinite(minMultiplier) ||
    !Number.isFinite(maxMultiplier) ||
    minMultiplier <= 0 ||
    maxMultiplier < minMultiplier
  ) {
    throw new Error('town discourse importanceMultiplierRange must be [positive min, max ≥ min]');
  }
  if (!Number.isInteger(policy.maxChainDepth) || policy.maxChainDepth < 1) {
    throw new Error('town discourse maxChainDepth must be a positive integer');
  }
}
