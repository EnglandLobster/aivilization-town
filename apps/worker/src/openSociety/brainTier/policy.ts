/**
 * The brain-tier policy seam (W4 Wave 0 double, RFC W4 §6 S8/S13).
 *
 * `manifest.ts` calls `brainTierPolicyOf` once where it assembles the agent policy. Wave 0 returns
 * `undefined` for every town, so no manifest gains `brainTiers` and every log stays byte-identical.
 * Block Ⅲ fills the body (a town whose manifest enabled `heterogeneous-brain-v1` and whose definition
 * carries `w4.brain.brainTiers`); the signature does not change.
 */
import type { OpenAgentBrainTiersPolicy } from '@aivilization/agent-runtime';
import type { TownDefinition } from '@aivilization/world';
import type { W4FeatureKey } from '../featureRegistry';

export type BrainTierPolicyInput = {
  readonly enabledW4Features?: readonly W4FeatureKey[];
  readonly definition?: Pick<TownDefinition, 'w4'>;
};

export function brainTierPolicyOf(
  input: BrainTierPolicyInput,
): OpenAgentBrainTiersPolicy | undefined {
  void input;
  return undefined;
}
