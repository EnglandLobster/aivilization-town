/**
 * The brain-tier policy seam (RFC W4 §6 S8/S13, block Ⅲ).
 *
 * `manifest.ts` calls `brainTierPolicyOf` once where it assembles the agent policy. A town gets
 * `brainTiers` only when its manifest enabled `heterogeneous-brain-v1` (its definition carries
 * `w4.brain.brainTiers`, chosen at founding). Every other town, every historical one included,
 * gets `undefined`, so its manifest bytes and every log stay byte-identical (R2).
 *
 * The policy holds only the definition's terms in the units the runtime uses. Which model each
 * tier runs on is a run setting (`--brain-tiers FILE`), never town data.
 */
import {
  HETEROGENEOUS_BRAIN_POLICY_VERSION,
  type OpenAgentBrainTiersPolicy,
} from '@aivilization/agent-runtime';
import type { BrainTierTerms, TownDefinition } from '@aivilization/world';
import type { W4FeatureKey } from '../featureRegistry';

export type BrainTierPolicyInput = {
  readonly enabledW4Features?: readonly W4FeatureKey[];
  readonly definition?: Pick<TownDefinition, 'w4'>;
};

/** Tier B's interrupt latency when the terms do not state it (RFC W4 §4 AC5). */
export const DEFAULT_TIER_B_INTERRUPT_LATENCY_MINUTES = 60;

/** The runtime policy for one set of terms (pure; exported for tests and derived definitions). */
export function brainTierPolicyFromTerms(terms: BrainTierTerms): OpenAgentBrainTiersPolicy {
  return {
    version: HETEROGENEOUS_BRAIN_POLICY_VERSION,
    tierAShareCapBps: terms.tierAShareCapBps,
    significantEventWindowHours: terms.significantEventWindowHours,
    tierCQuietDays: terms.tierCQuietDays,
    tierBInterruptLatencyMs:
      (terms.tierBInterruptLatencyMinutes ?? DEFAULT_TIER_B_INTERRUPT_LATENCY_MINUTES) * 60_000,
    largeTradeShareBps: terms.largeTradeShareBps,
    healthThreshold: terms.healthThreshold,
    organisationSeatEmployees: terms.organisationSeatEmployees,
  };
}

export function brainTierPolicyOf(
  input: BrainTierPolicyInput,
): OpenAgentBrainTiersPolicy | undefined {
  if (!(input.enabledW4Features ?? []).includes('heterogeneous-brain-v1')) return undefined;
  const terms = input.definition?.w4?.brain?.brainTiers;
  return terms === undefined ? undefined : brainTierPolicyFromTerms(terms);
}
