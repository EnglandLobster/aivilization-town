import { describe, expect, test } from 'vitest';
import type { AttributeDimension } from '@aivilization/economy';
import {
  compositeLawConserves,
  evaluateCompositeLaw,
  type CompositeLawParent,
} from './compositeLaw';
import {
  bookConstructionLedger,
  constructionLedgerConserves,
  constructionMaterialNeed,
} from './constructionLedger';

const DIMENSIONS: readonly AttributeDimension[] = [
  { id: 'mass', kind: 'extensive', min: 0, max: 12 },
  { id: 'quality', kind: 'intensive', min: 0, max: 1 },
  { id: 'strength', kind: 'intensive', min: 0, max: 1 },
];

const parent = (id: string, family: string, overrides: Partial<CompositeLawParent> = {}) =>
  ({
    artifactId: id,
    productFamily: family,
    depth: 0,
    quantity: 1,
    coordinates: { mass: 1, quality: 0.5, strength: 0.6 },
    unitInputCost: 3,
    ...overrides,
  }) satisfies CompositeLawParent;

const SETTINGS = { dimensions: DIMENSIONS, depthReturnFactor: 0.8, maximumRecursiveDepth: 3 };

describe('composite combination law', () => {
  test('conserves units and extensive totals, mixes intensives with a diminishing return', () => {
    const parents = [
      parent('a', 'f1', { quantity: 2, coordinates: { mass: 1, quality: 0.4, strength: 0.2 } }),
      parent('b', 'f2', { quantity: 1, coordinates: { mass: 4, quality: 1, strength: 0.8 } }),
    ];
    const result = evaluateCompositeLaw(parents, SETTINGS);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.evaluation.outputQuantity).toBe(3);
    // extensive: (2*1 + 1*4) / 3 = 2 per unit, so the total 6 is conserved
    expect(result.evaluation.coordinates['mass']).toBe(2);
    // intensive: mean 0.6 pulled toward the floor by 0.8^1
    expect(result.evaluation.coordinates['quality']).toBeCloseTo(0.48, 9);
    expect(result.evaluation.externalInputCost).toBe(9);
    expect(result.evaluation.depth).toBe(1);
    expect(compositeLawConserves(parents, result.evaluation, DIMENSIONS)).toEqual({ ok: true });
  });

  test('a deeper composite returns less than a shallow one (T12 diminishing returns)', () => {
    const shallow = evaluateCompositeLaw([parent('a', 'f1'), parent('b', 'f2')], SETTINGS);
    const deep = evaluateCompositeLaw(
      [parent('a', 'f1', { depth: 2 }), parent('b', 'f2')],
      SETTINGS,
    );
    if (!shallow.ok || !deep.ok) throw new Error('expected both to evaluate');
    expect(deep.evaluation.coordinates['quality']!).toBeLessThan(
      shallow.evaluation.coordinates['quality']!,
    );
  });

  test('names never enter the law: renaming an artifact changes nothing', () => {
    const one = evaluateCompositeLaw([parent('a', 'f1'), parent('b', 'f2')], SETTINGS);
    const other = evaluateCompositeLaw([parent('x', 'f1'), parent('y', 'f2')], SETTINGS);
    if (!one.ok || !other.ok) throw new Error('expected both to evaluate');
    expect(other.evaluation.coordinates).toEqual(one.evaluation.coordinates);
  });

  test('refuses by rule: same family (T2), depth above the cap (T12), out-of-bounds input (T2)', () => {
    expect(evaluateCompositeLaw([parent('a', 'f1'), parent('b', 'f1')], SETTINGS)).toEqual({
      ok: false,
      ruleId: 'T2',
      reason: 'same-family-parents',
    });
    expect(
      evaluateCompositeLaw([parent('a', 'f1', { depth: 3 }), parent('b', 'f2')], SETTINGS),
    ).toMatchObject({ ok: false, ruleId: 'T12' });
    expect(
      evaluateCompositeLaw(
        [parent('a', 'f1', { coordinates: { quality: 2 } }), parent('b', 'f2')],
        SETTINGS,
      ),
    ).toMatchObject({ ok: false, ruleId: 'T2' });
    expect(evaluateCompositeLaw([parent('a', 'f1')], SETTINGS)).toMatchObject({ ok: false });
  });
});

describe('construction ledger', () => {
  test('every unit of material goes to built stock or waste, per commodity', () => {
    const ledger = bookConstructionLedger({
      processId: 'p-1',
      parcelId: 'parcel-1',
      buildingId: 'b-1',
      materialCostsPerSqm: { 'good-a': 4, 'good-b': 1.5 },
      floorAreaSqm: 30,
      wasteBps: 500,
      laborTier: 'general',
      laborMs: 3_600_000,
      durationMs: 86_400_000,
    });
    expect(ledger.materialInByCommodity).toEqual({ 'good-a': 120, 'good-b': 45 });
    expect(ledger.wasteByCommodity['good-a']).toBeCloseTo(6, 9);
    expect(constructionLedgerConserves(ledger)).toBe(true);
    expect(ledger.lines.map((line) => line.kind)).toEqual([
      'material',
      'material',
      'labor',
      'duration',
    ]);
    expect(
      constructionLedgerConserves({
        ...ledger,
        materialToBuiltByCommodity: { ...ledger.materialToBuiltByCommodity, 'good-a': 200 },
      }),
    ).toBe(false);
    expect(
      constructionLedgerConserves({
        ...ledger,
        wasteByCommodity: { ...ledger.wasteByCommodity, 'good-c': 1 },
      }),
    ).toBe(false);
  });

  test('a plan needs a positive area and well-formed costs', () => {
    expect(() => constructionMaterialNeed({ 'good-a': 1 }, 0)).toThrow('floor-area');
    expect(() => constructionMaterialNeed({ 'good-a': -1 }, 10)).toThrow('material');
  });
});
