import { describe, expect, test } from 'vitest';
import type { CommodityConfig, GoodsCatalog, ProductionRecipe } from '@aivilization/economy';
import { auditMaterialsTerms, type MaterialsAuditInput } from './definitionAudit';

function good(name: string, extra: Partial<CommodityConfig> = {}): CommodityConfig {
  return {
    name,
    tier: 'Primary',
    minResidentialTier: 1,
    role: 'test',
    source: 'test',
    ...extra,
  };
}

function recipe(output: string, inputs: Record<string, number>): ProductionRecipe {
  return {
    output,
    inputs,
    energyCost: 0,
    satietyCost: 0,
    timeCostSeconds: 1,
    rewardProbabilityPercent: 0,
    source: 'test',
  };
}

function materials(): MaterialsAuditInput['materials'] {
  return {
    recipeTiming: { workMsPerRecipeSecond: 60_000, minimumWorkMs: 60_000 },
    processing: { minResidentialTier: 1 },
    sources: { rule: 'per-raw-recipe-per-settlement', initialQuantity: 100, capacity: 2 },
  };
}

function audit(goods: GoodsCatalog) {
  return auditMaterialsTerms({ goods, materials: materials() });
}

describe('auditMaterialsTerms', () => {
  test('accepts processing whose inputs all come from raw recipes', () => {
    const goods: GoodsCatalog = {
      goods: [good('Ore'), good('Ingot')],
      recipes: [recipe('Ore', {}), recipe('Ingot', { Ore: 1 })],
    };
    expect(audit(goods)).toEqual([]);
  });

  test('accepts a processing input the outside market trades', () => {
    const goods: GoodsCatalog = {
      goods: [good('Sand'), good('Secret'), good('Output')],
      recipes: [recipe('Sand', {}), recipe('Output', { Secret: 1 })],
    };
    expect(audit(goods)).toEqual([]);
  });

  test('reports a processing input with no raw, processing or outside source', () => {
    const goods: GoodsCatalog = {
      goods: [good('Secret', { marketed: false }), good('Output', { marketed: false })],
      recipes: [recipe('Output', { Secret: 1 })],
    };
    const findings = audit(goods);
    const input = findings.find((entry) => entry.rule === 'materials.recipe-input-unsourced')!;
    expect(input.severity).toBe('error');
    expect(input.path).toBe('materials.processing[Output].inputs[Secret]');
    expect(findings.some((entry) => entry.rule === 'materials.processing-output-unreachable')).toBe(
      true,
    );
  });

  test('reports a town with no raw recipe', () => {
    const goods: GoodsCatalog = {
      goods: [good('A'), good('B')],
      recipes: [recipe('A', { B: 1 }), recipe('B', { A: 1 })],
    };
    const findings = audit(goods);
    const finding = findings.find((entry) => entry.rule === 'materials.no-raw-sources')!;
    expect(finding.severity).toBe('warn');
  });

  test('is deterministic', () => {
    const goods: GoodsCatalog = {
      goods: [good('Secret', { marketed: false }), good('Output')],
      recipes: [recipe('Output', { Secret: 1 })],
    };
    expect(JSON.stringify(audit(goods))).toBe(JSON.stringify(audit(goods)));
  });
});
