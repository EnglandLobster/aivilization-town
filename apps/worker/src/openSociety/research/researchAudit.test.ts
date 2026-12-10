import { describe, expect, test } from 'vitest';
import type { AttributeDimension } from '@aivilization/economy';
import type { CombinationLaw } from '@aivilization/materials';
import {
  auditResearchLandscape,
  landscapeAt,
  landscapeRoughness,
  techniqueGrid,
} from './researchAudit';
import { reviewInventionSpec } from './researchReview';

const terms = {
  roughnessMin: 0.02,
  roughnessMax: 0.05,
  minimumDiscoveries: 3,
  budgets: [20, 40, 80],
};

describe('research landscape audits T5–T9', () => {
  test('the scripted county landscape passes every rule', () => {
    const results = auditResearchLandscape(terms, 'county-seed');
    expect(results.map((result) => result.rule)).toEqual(['T5', 'T6', 'T7', 'T8', 'T9']);
    expect(results.filter((result) => !result.ok)).toEqual([]);
  });

  test('the landscape is deterministic and its grid is endpoint-inclusive', () => {
    expect(landscapeAt({ seed: 'a', technique: 0.5, roughness: 0.02 })).toEqual(
      landscapeAt({ seed: 'a', technique: 0.5, roughness: 0.02 }),
    );
    expect(techniqueGrid(4)).toEqual([0, 0.25, 0.5, 0.75, 1]);
    expect(landscapeRoughness({ seed: 'a', roughness: 0.02, steps: 20 })).toBeGreaterThan(0);
  });

  test('a roughness interval the landscape cannot meet fails T5', () => {
    const impossible = { ...terms, roughnessMin: 0.5, roughnessMax: 0.6 };
    expect(auditResearchLandscape(impossible, 'county-seed')[0]?.ok).toBe(false);
  });
});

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

const dimensions: readonly AttributeDimension[] = [
  { id: 'taste', kind: 'intensive', min: 0, max: 1 },
];

const spec = {
  version: 'invention-registry-v1' as const,
  parentArtifactId: 'recipe:noodles',
  lawId: 'law:noodle',
  technique: { technique: 0.5 },
  substitutions: [{ commodity: 'flour', quantity: 4 }],
};

const review = (prices: Record<string, number>) =>
  reviewInventionSpec({
    spec,
    law,
    dimensions,
    inputs: [{ commodity: 'flour', quantity: 4, coordinates: { taste: 0.8 } }],
    outputCommodity: 'noodles',
    quantity: 4,
    mastery: 1,
    seed: 'county-seed',
    trialId: 'trial-1',
    priceOf: (commodity) => prices[commodity] ?? 0,
  });

describe('registration T1/T2 review', () => {
  test('a setting whose inputs cost more than its output passes', () => {
    const result = review({ flour: 2, noodles: 1 });
    expect(result.ok).toBe(true);
    expect(result.inputCost).toBe(8);
    expect(result.outputValue).toBe(4);
  });

  test('a setting that turns cheap input into dear output is a money pump and is refused', () => {
    expect(review({ flour: 1, noodles: 3 })).toMatchObject({ ok: false, reason: 'T1-arbitrage' });
  });

  test('an output the law does not produce fails conservation', () => {
    const result = reviewInventionSpec({
      spec,
      law,
      dimensions,
      inputs: [{ commodity: 'flour', quantity: 4, coordinates: { taste: 0.8 } }],
      outputCommodity: 'bricks',
      quantity: 4,
      mastery: 1,
      seed: 'county-seed',
      trialId: 'trial-1',
      priceOf: () => 1,
    });
    expect(result).toMatchObject({ ok: false, reason: 'T2-output-mismatch' });
  });
});
