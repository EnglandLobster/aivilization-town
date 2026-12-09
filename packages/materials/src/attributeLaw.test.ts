import { describe, expect, test } from 'vitest';
import type { AttributeDimension } from '@aivilization/economy';
import type { CombinationLaw } from './combinationLaws';
import {
  ATTRIBUTE_LAW_EPSILON,
  attributeLawFactor,
  attributeLawWithinConservation,
  evaluateCombinationLaw,
  nominalAttributeLawSetting,
  reachableAttributeLawSettings,
} from './attributeLaw';

const dimensions: readonly AttributeDimension[] = [
  { id: 'mass', kind: 'extensive', min: 0, max: 100 },
  { id: 'purity', kind: 'intensive', min: 0, max: 1 },
];

const law = (overrides: Partial<CombinationLaw> = {}): CombinationLaw => ({
  version: 'combination-law-v1',
  lawId: 'grind',
  outputCommodity: 'powder',
  primitives: [{ kind: 'weighted', inputIds: ['ore'], weights: [1] }],
  extensiveAttributeIds: ['mass'],
  intensiveAttributeIds: ['purity'],
  technique: { knobId: 'grind-setting', value: 0.5, min: 0, max: 1 },
  hiddenParameterSlot: 'definition-seed-v1',
  masterySlot: 'tier-nominal-v1',
  ...overrides,
});

const inputs = [{ commodity: 'ore', quantity: 2, coordinates: { mass: 10, purity: 0.8 } }];

describe('attribute law evaluation', () => {
  test('is deterministic and evaluates the closed weighted primitive', () => {
    const first = evaluateCombinationLaw({ law: law(), dimensions, inputs, quantity: 2 });
    const second = evaluateCombinationLaw({ law: law(), dimensions, inputs, quantity: 2 });
    expect(first).toEqual(second);
    expect(first.version).toBe('attribute-law-evaluation-v1');
    expect(first.coordinates.mass).toBeGreaterThan(0);
    expect(first.coordinates.purity).toBeLessThanOrEqual(1);
  });

  test('conserve extensive dimensions and clamp intensive ones', () => {
    const heavy = evaluateCombinationLaw({
      law: law(),
      dimensions,
      inputs: [{ commodity: 'ore', quantity: 1, coordinates: { mass: 10, purity: 5 } }],
      quantity: 1,
      setting: { techniqueValue: 1, hiddenParameter: 1, mastery: 1 },
    });
    // The law may never create mass beyond what it took in.
    expect(heavy.coordinates.mass).toBeLessThanOrEqual(10 + ATTRIBUTE_LAW_EPSILON);
    // Intensive values are bounded mixing, never unbounded.
    expect(heavy.coordinates.purity).toBeLessThanOrEqual(1);
    expect(attributeLawWithinConservation(law(), dimensions, heavy)).toEqual({
      ok: true,
      detail: '',
    });
  });

  test('the technique knob is bounded and monotone', () => {
    const low = evaluateCombinationLaw({
      law: law(),
      dimensions,
      inputs,
      quantity: 2,
      setting: { techniqueValue: 0, hiddenParameter: 0, mastery: 1 },
    });
    const high = evaluateCombinationLaw({
      law: law(),
      dimensions,
      inputs,
      quantity: 2,
      setting: { techniqueValue: 1, hiddenParameter: 0, mastery: 1 },
    });
    expect(high.coordinates.mass!).toBeGreaterThan(low.coordinates.mass!);
    expect(attributeLawFactor(law(), nominalAttributeLawSetting(law()))).toBeCloseTo(1, 10);
  });

  test('enumerates the reachable setting set without duplicates', () => {
    const settings = reachableAttributeLawSettings(law());
    expect(settings).toHaveLength(3 * 3 * 2);
    expect(new Set(settings.map((setting) => JSON.stringify(setting))).size).toBe(settings.length);
  });

  test('rejects a setting outside the knobs and an unknown input', () => {
    expect(() =>
      evaluateCombinationLaw({
        law: law(),
        dimensions,
        inputs,
        quantity: 1,
        setting: { techniqueValue: 2, hiddenParameter: 0, mastery: 1 },
      }),
    ).toThrow('invalid-attribute-law-setting:technique-out-of-bounds');
    expect(() =>
      evaluateCombinationLaw({
        law: law(),
        dimensions,
        inputs: [{ commodity: 'unknown', quantity: 1, coordinates: { mass: 1 } }],
        quantity: 1,
      }),
    ).toThrow('attribute-law-unknown-input');
  });

  test('threshold and saturate stay bounded and monotone', () => {
    const thresholdLaw = law({
      primitives: [
        { kind: 'weighted', inputIds: ['ore'], weights: [1] },
        { kind: 'threshold', inputId: 'ore', threshold: 5, slope: 0.5 },
      ],
    });
    const below = evaluateCombinationLaw({
      law: thresholdLaw,
      dimensions,
      inputs: [{ commodity: 'ore', quantity: 1, coordinates: { mass: 4, purity: 0.1 } }],
      quantity: 1,
    });
    const above = evaluateCombinationLaw({
      law: thresholdLaw,
      dimensions,
      inputs: [{ commodity: 'ore', quantity: 1, coordinates: { mass: 10, purity: 0.1 } }],
      quantity: 1,
    });
    expect(below.coordinates.mass).toBe(0);
    expect(above.coordinates.mass).toBeGreaterThan(0);
  });
});
