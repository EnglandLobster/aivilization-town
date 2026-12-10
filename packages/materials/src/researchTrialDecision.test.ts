import { describe, expect, test } from 'vitest';
import type { AttributeDimension } from '@aivilization/economy';
import type { CombinationLaw } from './combinationLaws';
import { decideResearchTrial, trialConservesInputs } from './researchTrialDecision';
import type { ResearchTrialSetting } from './researchTrials';

const dimensions: readonly AttributeDimension[] = [
  { id: 'taste', kind: 'intensive', min: 0, max: 1 },
];

const law: CombinationLaw = {
  version: 'combination-law-v1',
  lawId: 'law:noodle',
  outputCommodity: 'noodles',
  primitives: [{ kind: 'weighted', inputIds: ['flour'], weights: [1] }],
  extensiveAttributeIds: [],
  intensiveAttributeIds: ['taste'],
  technique: { knobId: 'technique', value: 0.5, min: 0, max: 1 },
  hiddenParameterSlot: 'definition-seed-v1',
  masterySlot: 'tier-nominal-v1',
};

const setting: ResearchTrialSetting = {
  version: 'research-trials-v1',
  trialId: 'trial-1',
  researcherId: 'r-a',
  parentArtifactId: 'recipe:noodles',
  lawId: 'law:noodle',
  technique: { technique: 0.5 },
  substitutions: [{ commodity: 'flour', quantity: 4 }],
};

const inputs = [{ commodity: 'flour', quantity: 4, coordinates: { taste: 0.8 } }];

describe('research trial decision', () => {
  test('the same seed and trial reveal the same output', () => {
    const first = decideResearchTrial({
      setting,
      law,
      dimensions,
      inputs,
      quantity: 4,
      mastery: 1,
      hiddenParameter: 0,
    });
    const again = decideResearchTrial({
      setting,
      law,
      dimensions,
      inputs,
      quantity: 4,
      mastery: 1,
      hiddenParameter: 0,
    });
    expect(first).toEqual(again);
    if (first.status !== 'completed') throw new Error('expected completion');
    expect(first.evaluation.coordinates['taste']).toBeGreaterThanOrEqual(0);
    expect(first.evaluation.coordinates['taste']).toBeLessThanOrEqual(1);
    expect(trialConservesInputs(first.evaluation)).toBe(true);
  });

  test('the hidden parameter moves the revealed output inside the law bounds', () => {
    const low = decideResearchTrial({
      setting,
      law,
      dimensions,
      inputs,
      quantity: 4,
      mastery: 1,
      hiddenParameter: -1,
    });
    const high = decideResearchTrial({
      setting,
      law,
      dimensions,
      inputs,
      quantity: 4,
      mastery: 1,
      hiddenParameter: 1,
    });
    if (low.status !== 'completed' || high.status !== 'completed') throw new Error('expected');
    expect(low.evaluation.coordinates['taste']).not.toEqual(high.evaluation.coordinates['taste']);
    for (const evaluation of [low.evaluation, high.evaluation]) {
      expect(evaluation.coordinates['taste']!).toBeGreaterThanOrEqual(0);
      expect(evaluation.coordinates['taste']!).toBeLessThanOrEqual(1);
    }
  });

  test('lower mastery never produces more than nominal', () => {
    const nominal = decideResearchTrial({
      setting,
      law,
      dimensions,
      inputs,
      quantity: 4,
      mastery: 1,
      hiddenParameter: 0,
    });
    const rusty = decideResearchTrial({
      setting,
      law,
      dimensions,
      inputs,
      quantity: 4,
      mastery: 0.2,
      hiddenParameter: 0,
    });
    if (nominal.status !== 'completed' || rusty.status !== 'completed') throw new Error('expected');
    expect(rusty.evaluation.coordinates['taste']!).toBeLessThanOrEqual(
      nominal.evaluation.coordinates['taste']! + 1e-12,
    );
  });

  test('a law that does not match the setting is refused', () => {
    const other = { ...law, lawId: 'law:other' };
    expect(
      decideResearchTrial({
        setting,
        law: other,
        dimensions,
        inputs,
        quantity: 4,
        mastery: 1,
        hiddenParameter: 0,
      }),
    ).toMatchObject({ status: 'refused', reason: 'law-mismatch:law:noodle' });
  });
});
