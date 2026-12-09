import { describe, expect, test } from 'vitest';
import {
  assertCombinationLaw,
  assertQuantifiedAttributeBatchKey,
  isLawPrimitiveKind,
  type CombinationLaw,
  type QuantifiedAttributeBatchKey,
} from './combinationLaws';

const law = (): CombinationLaw => ({
  version: 'combination-law-v1',
  lawId: 'cook-noodles',
  outputCommodity: 'noodles',
  primitives: [
    { kind: 'weighted', inputIds: ['flour', 'water'], weights: [1, 1] },
    { kind: 'threshold', inputId: 'heat', threshold: 0.2, slope: 2 },
    { kind: 'saturate', inputId: 'time', cap: 5, halfSaturation: 1 },
    { kind: 'min', inputIds: ['flour', 'water'] },
  ],
  extensiveAttributeIds: ['mass'],
  intensiveAttributeIds: ['taste'],
  technique: { knobId: 'heat', value: 0.5, min: 0, max: 1 },
  hiddenParameterSlot: 'definition-seed-v1',
  masterySlot: 'tier-nominal-v1',
});

describe('combination law contract', () => {
  test('accepts the closed primitive family and freezes both slots', () => {
    expect(() => assertCombinationLaw(law())).not.toThrow();
    for (const kind of ['weighted', 'min', 'threshold', 'saturate'] as const)
      expect(isLawPrimitiveKind(kind)).toBe(true);
    expect(isLawPrimitiveKind('neural')).toBe(false);
  });

  test('rejects an unprovable primitive, a slot drift and an out-of-bounds knob', () => {
    expect(() =>
      assertCombinationLaw({ ...law(), primitives: [{ kind: 'neural' }] as never }),
    ).toThrow('primitive-kind');
    expect(() =>
      assertCombinationLaw({
        ...law(),
        primitives: [{ kind: 'weighted', inputIds: ['flour'], weights: [] }],
      }),
    ).toThrow('weighted-weights');
    expect(() =>
      assertCombinationLaw({ ...law(), primitives: [{ kind: 'min', inputIds: [] }] }),
    ).toThrow('min-inputs');
    expect(() =>
      assertCombinationLaw({
        ...law(),
        primitives: [{ kind: 'threshold', inputId: 'heat', threshold: 0, slope: -1 }],
      }),
    ).toThrow('threshold-term');
    expect(() =>
      assertCombinationLaw({
        ...law(),
        primitives: [{ kind: 'saturate', inputId: 'time', cap: 0, halfSaturation: 1 }],
      }),
    ).toThrow('saturate-term');
    expect(() => assertCombinationLaw({ ...law(), hiddenParameterSlot: 'x' as never })).toThrow(
      'hidden-parameter-slot',
    );
    expect(() => assertCombinationLaw({ ...law(), masterySlot: 'x' as never })).toThrow(
      'mastery-slot',
    );
    expect(() =>
      assertCombinationLaw({ ...law(), technique: { knobId: 'heat', value: 2, min: 0, max: 1 } }),
    ).toThrow('technique-bounds');
    expect(() => assertCombinationLaw({ ...law(), extensiveAttributeIds: ['taste'] })).toThrow(
      'attribute-kind-conflict',
    );
    expect(() => assertCombinationLaw({ ...law(), version: 'x' as never })).toThrow('version');
    expect(() => assertCombinationLaw({ ...law(), primitives: [] })).toThrow('primitives');
  });
});

const key = (): QuantifiedAttributeBatchKey => ({
  commodity: 'noodles',
  attributes: { mass: 3, taste: 0.6 },
  qualityTier: 2,
  revealedAt: 'on-inspection',
});

describe('quantified attribute batch key', () => {
  test('accepts bounded attributes and both reveal timings', () => {
    expect(() => assertQuantifiedAttributeBatchKey(key())).not.toThrow();
    expect(() =>
      assertQuantifiedAttributeBatchKey({ ...key(), revealedAt: 'on-use' }),
    ).not.toThrow();
  });

  test('rejects an empty or non-finite key', () => {
    expect(() => assertQuantifiedAttributeBatchKey({ ...key(), attributes: {} })).toThrow('empty');
    expect(() =>
      assertQuantifiedAttributeBatchKey({ ...key(), attributes: { mass: Number.NaN } }),
    ).toThrow('value');
    expect(() => assertQuantifiedAttributeBatchKey({ ...key(), commodity: '' })).toThrow(
      'commodity',
    );
    expect(() =>
      assertQuantifiedAttributeBatchKey({ ...key(), revealedAt: 'on-label' as never }),
    ).toThrow('reveal-timing');
  });
});
