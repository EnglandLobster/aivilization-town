import { describe, expect, test } from 'vitest';
import {
  auditEconomyTerms,
  type DefinitionAuditFinding,
  type EconomyAuditInput,
} from './definitionAudit';
import type { CommodityConfig, GoodsCatalog, ProductionRecipe } from './goods';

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

function recipe(output: string, inputs: Record<string, number>, seconds = 1): ProductionRecipe {
  return {
    output,
    inputs,
    energyCost: 0,
    satietyCost: 0,
    timeCostSeconds: seconds,
    rewardProbabilityPercent: 0,
    source: 'test',
  };
}

function audit(input: Partial<EconomyAuditInput> & Pick<EconomyAuditInput, 'goods'>) {
  return auditEconomyTerms({
    referencePrices: {},
    halfSpread: 0,
    referenceWagePerHour: null,
    premisesCostPerSecond: 0,
    ...input,
  });
}

function rules(findings: readonly DefinitionAuditFinding[]): string[] {
  return findings.map((finding) => finding.rule);
}

describe('auditEconomyTerms', () => {
  test('accepts a DAG whose recipes are not profitable after labour and premises', () => {
    const goods: GoodsCatalog = {
      goods: [good('Ore'), good('Ingot')],
      recipes: [recipe('Ore', {}, 10), recipe('Ingot', { Ore: 1 }, 10)],
    };
    const findings = audit({
      goods,
      referencePrices: { Ore: 10, Ingot: 20 },
      halfSpread: 0.25,
      referenceWagePerHour: 3600,
    });
    expect(findings).toEqual([]);
  });

  test('reports a single recipe that profits from buying inputs and selling the output', () => {
    const goods: GoodsCatalog = {
      goods: [good('Ore')],
      recipes: [recipe('Ore', {}, 1)],
    };
    const findings = audit({
      goods,
      referencePrices: { Ore: 10 },
      halfSpread: 0.25,
    });
    expect(rules(findings)).toContain('economy.single-recipe-arbitrage');
    const finding = findings.find((entry) => entry.rule === 'economy.single-recipe-arbitrage')!;
    expect(finding.severity).toBe('warn');
    expect(finding.witness).toContain('buy inputs at the outside ask for 0.000000');
    expect(finding.witness).toContain('export at the outside bid for 7.500000');
    expect(finding.witness).toContain('profit 7.500000 per unit');
  });

  test('the same profit becomes an error when the effective terms name a reference wage', () => {
    const goods: GoodsCatalog = {
      goods: [good('Ore')],
      recipes: [recipe('Ore', {}, 1)],
    };
    const findings = audit({
      goods,
      referencePrices: { Ore: 10 },
      halfSpread: 0.25,
      referenceWagePerHour: 3600,
      premisesCostPerSecond: 0.5,
    });
    const finding = findings.find((entry) => entry.rule === 'economy.single-recipe-arbitrage')!;
    expect(finding.severity).toBe('error');
    expect(finding.witness).toContain('labour @ 3600.000000/hour');
  });

  test('prices a single recipe with imported inputs, not with locally produced inputs', () => {
    const goods: GoodsCatalog = {
      goods: [good('Ore'), good('Ingot')],
      recipes: [recipe('Ore', {}), recipe('Ingot', { Ore: 1 })],
    };
    const findings = audit({
      goods,
      referencePrices: { Ore: 10, Ingot: 15 },
      halfSpread: 0.25,
    });
    const paths = findings
      .filter((entry) => entry.rule === 'economy.single-recipe-arbitrage')
      .map((entry) => entry.path);
    expect(paths).toEqual(['economy.goods.recipes[Ore]']);
  });

  test('reports a profitable recipe cycle with its material product and profit witness', () => {
    const goods: GoodsCatalog = {
      goods: [good('A'), good('B')],
      recipes: [recipe('A', { B: 0.5 }), recipe('B', { A: 0.5 })],
    };
    const findings = audit({
      goods,
      referencePrices: { A: 10, B: 10 },
      halfSpread: 0.25,
    });
    expect(rules(findings)).toContain('economy.recipe-cycle');
    const cycle = findings.find((entry) => entry.rule === 'economy.recipe-cycle')!;
    expect(cycle.severity).toBe('error');
    expect(cycle.witness).toContain('A -> B -> A');
    const arbitrage = findings.find((entry) => entry.rule === 'economy.recipe-arbitrage-cycle')!;
    expect(arbitrage.severity).toBe('warn');
    expect(arbitrage.witness).toContain('material product 0.250000');
    expect(arbitrage.witness).toContain('profit');
  });

  test('reports a cycle even when it is not profitable (the graph itself is invalid)', () => {
    const goods: GoodsCatalog = {
      goods: [good('A'), good('B')],
      recipes: [recipe('A', { B: 1 }), recipe('B', { A: 1 })],
    };
    const findings = audit({
      goods,
      referencePrices: { A: 10, B: 10 },
      halfSpread: 0.25,
      referenceWagePerHour: 3600,
    });
    expect(rules(findings)).toContain('economy.recipe-cycle');
    expect(rules(findings)).not.toContain('economy.recipe-arbitrage-cycle');
  });

  test('reports a recipe that mixes goods with and without a display unit', () => {
    const goods: GoodsCatalog = {
      goods: [good('Wheat', { unit: 'kg' }), good('Bread')],
      recipes: [recipe('Bread', { Wheat: 1 })],
    };
    const findings = audit({ goods, referencePrices: {} });
    const finding = findings.find((entry) => entry.rule === 'economy.unit-mismatch')!;
    expect(finding.severity).toBe('error');
    expect(finding.witness).toContain('Wheat(kg)');
    expect(finding.witness).toContain('Bread');
  });

  test('accepts a recipe whose goods all declare a unit, and one where none does', () => {
    const withUnits: GoodsCatalog = {
      goods: [good('Wheat', { unit: 'kg' }), good('Flour', { unit: 'kg' })],
      recipes: [recipe('Flour', { Wheat: 1 })],
    };
    const withoutUnits: GoodsCatalog = {
      goods: [good('Wheat'), good('Flour')],
      recipes: [recipe('Flour', { Wheat: 1 })],
    };
    expect(rules(audit({ goods: withUnits }))).not.toContain('economy.unit-mismatch');
    expect(rules(audit({ goods: withoutUnits }))).not.toContain('economy.unit-mismatch');
  });

  test('reports an unpriced input instead of pretending it is free', () => {
    const goods: GoodsCatalog = {
      goods: [good('Output'), good('Secret')],
      recipes: [recipe('Output', { Secret: 1 })],
    };
    const findings = audit({ goods, referencePrices: { Output: 10 } });
    const finding = findings.find((entry) => entry.rule === 'economy.recipe-arbitrage-unpriced')!;
    expect(finding.severity).toBe('info');
    expect(finding.witness).toContain('Secret');
  });

  test('is deterministic: same input, same findings and witnesses', () => {
    const goods: GoodsCatalog = {
      goods: [good('A'), good('B')],
      recipes: [recipe('A', { B: 0.5 }), recipe('B', { A: 0.5 })],
    };
    const input = { goods, referencePrices: { A: 10, B: 10 }, halfSpread: 0.25 };
    expect(JSON.stringify(audit(input))).toBe(JSON.stringify(audit(input)));
  });
});
