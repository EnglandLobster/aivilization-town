/**
 * The registration-port T1/T2 review (Track D2, RFC W2b §4 D11).
 *
 * T1: the external input cost of a setting is at least the hedonic value of what it yields, so a
 * registered variant can never be a money pump. T2: the output conserves every extensive dimension
 * and stays inside the law's declared bounds. The review runs before the registry decision, so a
 * failure is a refusal fact and no fee moves.
 */
import type { AttributeDimension } from '@aivilization/economy';
import {
  evaluateCombinationLaw,
  attributeLawWithinConservation,
  type AttributeLawEvaluation,
  type CombinationLaw,
} from '@aivilization/materials';
import type { ArtifactSpec, RegistrationReview } from '@aivilization/knowledge';

export type ResearchReviewInput = {
  readonly spec: ArtifactSpec;
  readonly law: CombinationLaw;
  readonly dimensions: readonly AttributeDimension[];
  readonly inputs: readonly {
    readonly commodity: string;
    readonly quantity: number;
    readonly coordinates: Readonly<Record<string, number>>;
  }[];
  readonly outputCommodity: string;
  readonly quantity: number;
  readonly mastery: number;
  readonly seed: string;
  readonly trialId: string;
  readonly priceOf: (commodity: string) => number;
};

export type ResearchReviewResult = RegistrationReview & {
  readonly evaluation?: AttributeLawEvaluation;
  readonly inputCost?: number;
  readonly outputValue?: number;
};

/** T1 and T2 in the order the registry refuses them. */
export function reviewInventionSpec(input: ResearchReviewInput): ResearchReviewResult {
  if (input.law.outputCommodity !== input.outputCommodity)
    return { ok: false, reason: 'T2-output-mismatch' };
  if (!(input.quantity > 0)) return { ok: false, reason: 'T2-quantity' };
  let inputCost = 0;
  for (const entry of input.inputs)
    inputCost += entry.quantity * Math.max(0, input.priceOf(entry.commodity));
  const outputValue = input.quantity * Math.max(0, input.priceOf(input.outputCommodity));
  if (inputCost + 1e-9 < outputValue)
    return { ok: false, reason: 'T1-arbitrage', inputCost, outputValue };
  let evaluation: AttributeLawEvaluation;
  try {
    evaluation = evaluateCombinationLaw({
      law: input.law,
      dimensions: input.dimensions,
      inputs: input.inputs,
      quantity: input.quantity,
      setting: {
        techniqueValue: input.spec.technique['technique'] ?? input.law.technique.value,
        hiddenParameter: 0,
        mastery: Math.min(1, Math.max(0, input.mastery)),
      },
    });
  } catch (error) {
    return {
      ok: false,
      reason: `T2-law:${error instanceof Error ? error.message : String(error)}`,
    };
  }
  const conservation = attributeLawWithinConservation(input.law, input.dimensions, evaluation);
  if (!conservation.ok) return { ok: false, reason: `T2-conservation:${conservation.detail}` };
  return { ok: true, evaluation, inputCost, outputValue };
}
