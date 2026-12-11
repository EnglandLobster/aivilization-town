/**
 * The tier function (W4 Wave 0 double, RFC W4 §4 "档位函数", S13).
 *
 * Pure: the inputs are only committed state, the policy and the instant. Wave 0 answers tier B for
 * every resident with reason `default`: the historical behaviour, in which every resident wakes by
 * the same rules. Block Ⅲ fills the A/C rules, the 10% cap and the guaranteed promotion (AC5).
 */
import type { OpenAgentBrainTiersPolicy } from '@aivilization/agent-runtime';
import type { BrainTierAssignment } from './contracts';

export type BrainTierInput = {
  readonly residentId: string;
  readonly policy: OpenAgentBrainTiersPolicy | undefined;
  readonly at: number;
};

export function brainTierOf(input: BrainTierInput): BrainTierAssignment {
  return { residentId: input.residentId, tier: 'B', reason: 'default', at: input.at };
}
