/**
 * `research-trials-v1` decision: a trial is a real, costly process whose output is produced by the
 * closed combination-law family and a deterministic draw (RFC W2b §4 D11).
 *
 * The result is a pure function of `(law, dimensions, inputs, setting, definition seed, trial id)`.
 * The draw is the law's local hidden parameter; it is keyed on the trial id, so the same trial in
 * the same definition always reveals the same output, and no text can affect the physical result.
 */
import type { AttributeDimension } from '@aivilization/economy';
import {
  assertAttributeLawSetting,
  evaluateCombinationLaw,
  type AttributeLawEvaluation,
  type AttributeLawInput,
} from './attributeLaw';
import type { CombinationLaw } from './combinationLaws';
import { assertResearchTrialSetting, type ResearchTrialSetting } from './researchTrials';

export type ResearchTrialDecision =
  | { readonly status: 'completed'; readonly evaluation: AttributeLawEvaluation }
  | { readonly status: 'refused'; readonly reason: string };

/** The continuous mastery value the trial runs at; it can only lower the nominal output. */
export function trialMasteryValue(mastery: number): number {
  return Math.min(1, Math.max(0, mastery));
}

export type ResearchTrialRequest = {
  readonly setting: ResearchTrialSetting;
  readonly law: CombinationLaw;
  readonly dimensions: readonly AttributeDimension[];
  /** Named input points, one per substituted commodity, with the quantities the process consumes. */
  readonly inputs: readonly AttributeLawInput[];
  /** Total output quantity in commodity units; conservation caps it at the input total. */
  readonly quantity: number;
  readonly mastery: number;
  /** The law's hidden parameter in [-1, 1], derived by `world` from the definition seed and trial. */
  readonly hiddenParameter: number;
};

/**
 * Evaluate one trial. A refusal is a stable code; the caller has already checked that the input
 * stock exists and that the researcher holds the parent artifact.
 */
export function decideResearchTrial(request: ResearchTrialRequest): ResearchTrialDecision {
  try {
    assertResearchTrialSetting(request.setting);
  } catch (error) {
    return {
      status: 'refused',
      reason: `invalid-setting:${error instanceof Error ? error.message : String(error)}`,
    };
  }
  if (request.setting.lawId !== request.law.lawId)
    return { status: 'refused', reason: `law-mismatch:${request.setting.lawId}` };
  if (request.law.outputCommodity.trim() === '')
    return { status: 'refused', reason: 'law-without-output' };
  if (!(request.quantity > 0)) return { status: 'refused', reason: 'quantity' };
  const techniqueValue = request.setting.technique['technique'] ?? request.law.technique.value;
  const setting = {
    techniqueValue,
    hiddenParameter: request.hiddenParameter,
    mastery: trialMasteryValue(request.mastery),
  };
  try {
    assertAttributeLawSetting(request.law, setting);
    const evaluation = evaluateCombinationLaw({
      law: request.law,
      dimensions: request.dimensions,
      inputs: request.inputs,
      quantity: request.quantity,
      setting,
    });
    return { status: 'completed', evaluation };
  } catch (error) {
    return { status: 'refused', reason: error instanceof Error ? error.message : String(error) };
  }
}

/** The commodity quantities a completed trial consumed: one per substitution. */
export function trialConsumedInputs(
  setting: ResearchTrialSetting,
): readonly { readonly commodity: string; readonly quantity: number }[] {
  return setting.substitutions.map((entry) => ({
    commodity: entry.commodity,
    quantity: entry.quantity,
  }));
}

/** True when the evaluation keeps every extensive dimension at or under the input total. */
export function trialConservesInputs(evaluation: AttributeLawEvaluation): boolean {
  return Object.entries(evaluation.inputTotals).every(
    ([dimension, total]) =>
      (evaluation.coordinates[dimension] ?? 0) * evaluation.quantity <= total + 1e-9,
  );
}
