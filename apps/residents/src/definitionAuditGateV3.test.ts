import { describe, expect, test } from 'vitest';
import type { AttributeAuditTerms } from './definitionAuditGateV3';
import {
  assertDefinitionAuditGateV3,
  deriveConsumerTypes,
  deriveIntermediateCommodities,
} from './definitionAuditGateV3';

const terms = (): AttributeAuditTerms => ({
  attributeSpace: {
    version: 'attribute-space-v1',
    dimensions: [
      { id: 'mass', kind: 'extensive', min: 0, max: 10 },
      { id: 'taste', kind: 'intensive', min: 0, max: 1 },
    ],
    points: [
      { commodity: 'ore', coordinates: { mass: 8, taste: 0.2 } },
      { commodity: 'powder', coordinates: { mass: 6, taste: 0.6 } },
      { commodity: 'cake', coordinates: { mass: 4, taste: 0.9 } },
    ],
  },
  hedonicPricing: {
    version: 'hedonic-pricing-v1',
    base: 2,
    terms: [
      { dimensionId: 'mass', weight: 1 },
      { dimensionId: 'taste', weight: 6 },
    ],
    saturation: 10,
  },
  combinationLaws: [
    {
      version: 'combination-law-v1',
      lawId: 'grind',
      outputCommodity: 'powder',
      primitives: [{ kind: 'weighted', inputIds: ['ore'], weights: [1] }],
      extensiveAttributeIds: ['mass'],
      intensiveAttributeIds: ['taste'],
      technique: { knobId: 'grind', value: 0.5, min: 0, max: 1 },
      hiddenParameterSlot: 'definition-seed-v1',
      masterySlot: 'tier-nominal-v1',
    },
    {
      version: 'combination-law-v1',
      lawId: 'bake',
      outputCommodity: 'cake',
      primitives: [{ kind: 'weighted', inputIds: ['powder'], weights: [1] }],
      extensiveAttributeIds: ['mass'],
      intensiveAttributeIds: ['taste'],
      technique: { knobId: 'bake', value: 0.5, min: 0, max: 1 },
      hiddenParameterSlot: 'definition-seed-v1',
      masterySlot: 'tier-nominal-v1',
    },
  ],
});

const options = {
  inputPrices: { ore: 20, powder: 25, cake: 35 },
  consumerTypes: [
    { consumerTypeId: 'heavy', weights: { mass: 1 } },
    { consumerTypeId: 'tasty', weights: { taste: 1 } },
  ],
  independentDemandCommodities: ['powder', 'cake'],
  renewalDemand: { ore: 1, powder: 1, cake: 1 },
} as const;

describe('definition-audit-v3 init gate', () => {
  test('never gates a definition without w2', () => {
    expect(assertDefinitionAuditGateV3({ definition: { id: 'v0' }, options })).toBeUndefined();
  });

  test('never gates a definition that did not declare the gate', () => {
    expect(
      assertDefinitionAuditGateV3({
        definition: { id: 'county', w2: terms() },
        options: { ...options, declared: false },
      }),
    ).toBeUndefined();
  });

  test('accepts a passing w2 definition and returns the report', () => {
    const report = assertDefinitionAuditGateV3({
      definition: { id: 'county', w2: terms() },
      options,
    });
    expect(report?.counts.error).toBe(0);
  });

  test('refuses a definition that fails the proof with the full witness', () => {
    expect(() =>
      assertDefinitionAuditGateV3({
        definition: { id: 'bad', w2: terms() },
        options: { ...options, independentDemandCommodities: ['cake'] },
      }),
    ).toThrow('definition-audit-v3-gate-failed:bad');
  });

  test('derives conservative consumer types and intermediate goods', () => {
    const derived = deriveConsumerTypes(terms());
    expect(derived.map((type) => type.consumerTypeId)).toEqual(['prefers-mass', 'prefers-taste']);
    expect(deriveIntermediateCommodities(terms())).toEqual(['powder']);
  });
});
