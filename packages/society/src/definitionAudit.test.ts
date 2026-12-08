import { describe, expect, test } from 'vitest';
import type { CommodityConfig, GoodsCatalog, ProductionRecipe } from '@aivilization/economy';
import { auditSocietyDemand, type SocietyDemandAuditInput } from './definitionAudit';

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

type Terms = SocietyDemandAuditInput['society'];

function terms(overrides: {
  essential?: Record<string, number>;
  study?: Record<string, number>;
  prerequisite?: string | null;
}): Terms {
  return {
    survival: {
      physiologicalSafetyNet: {
        essentialInventoryTargets: overrides.essential ?? {},
      },
    } as Terms['survival'],
    education: {
      investment: { inventoryCostsPerHour: overrides.study ?? {} },
    } as Terms['education'],
    occupations: {
      occupations: [],
      ...(overrides.prerequisite === undefined
        ? {}
        : {
            jobLadder: [
              {
                tier: 1,
                tierName: 'Test',
                minResidentialTier: 1,
                minEducationScore: 0,
                prerequisiteCommodity: overrides.prerequisite,
                source: 'test',
              },
            ],
          }),
    },
  };
}

function audit(goods: GoodsCatalog, society: Terms) {
  return auditSocietyDemand({ goods, society });
}

describe('auditSocietyDemand', () => {
  test('accepts a terminal demand reached by a local recipe chain', () => {
    const goods: GoodsCatalog = {
      goods: [good('Wheat'), good('Bread', { satiety: 50 })],
      recipes: [recipe('Wheat', {}), recipe('Bread', { Wheat: 1 })],
    };
    expect(audit(goods, terms({}))).toEqual([]);
  });

  test('accepts a terminal demand whose local recipe consumes a marketable import', () => {
    const goods: GoodsCatalog = {
      goods: [
        good('ImportedOil', { marketed: true }),
        good('Cake', {
          tier: 'SecondaryProcessedFood',
          satiety: 50,
          marketed: false,
        }),
      ],
      recipes: [recipe('Cake', { ImportedOil: 1 })],
    };
    expect(audit(goods, terms({}))).toEqual([]);
  });

  test('accepts a terminal demand that only the outside market supplies', () => {
    const goods: GoodsCatalog = {
      goods: [good('Fish', { satiety: 50 })],
      recipes: [],
    };
    expect(audit(goods, terms({}))).toEqual([]);
  });

  test('reports a terminal demand with no recipe and no outside market', () => {
    const goods: GoodsCatalog = {
      goods: [good('Rock', { satiety: 1, marketed: false })],
      recipes: [],
    };
    const findings = audit(goods, terms({}));
    const finding = findings.find((entry) => entry.rule === 'society.terminal-demand-unreachable')!;
    expect(finding.severity).toBe('error');
    expect(finding.witness).toContain('no way to obtain Rock');
  });

  test('reports a deadlocked demand with the blocked cycle as witness', () => {
    const goods: GoodsCatalog = {
      goods: [good('A', { satiety: 1, marketed: false }), good('B', { marketed: false })],
      recipes: [recipe('A', { B: 1 }), recipe('B', { A: 1 })],
    };
    const findings = audit(goods, terms({}));
    const finding = findings.find((entry) => entry.rule === 'society.demand-deadlock')!;
    expect(finding.severity).toBe('error');
    expect(finding.witness).toContain('A -> B -> A');
  });

  test('reports a society-named good with no source', () => {
    const goods: GoodsCatalog = {
      goods: [good('Book', { marketed: false })],
      recipes: [],
    };
    const findings = audit(goods, terms({ study: { Book: 1 } }));
    const finding = findings.find(
      (entry) => entry.rule === 'society.demand-reference-unreachable',
    )!;
    expect(finding.path).toBe('society.education.investment.inventoryCostsPerHour[Book]');
  });

  test('reports a job-ladder prerequisite with no source', () => {
    const goods: GoodsCatalog = {
      goods: [good('Transistor', { marketed: false })],
      recipes: [],
    };
    const findings = audit(goods, terms({ prerequisite: 'Transistor' }));
    expect(
      findings.some(
        (entry) =>
          entry.rule === 'society.demand-reference-unreachable' &&
          entry.path === 'society.occupations.jobLadder[tier=1].prerequisiteCommodity',
      ),
    ).toBe(true);
  });

  test('reports an empty final demand as information, not an error', () => {
    const goods: GoodsCatalog = { goods: [good('Ore')], recipes: [recipe('Ore', {})] };
    const findings = audit(goods, terms({}));
    expect(findings).toHaveLength(1);
    expect(findings[0]!.rule).toBe('society.terminal-demand-empty');
    expect(findings[0]!.severity).toBe('info');
  });

  test('is deterministic', () => {
    const goods: GoodsCatalog = {
      goods: [good('A', { satiety: 1, marketed: false }), good('B', { marketed: false })],
      recipes: [recipe('A', { B: 1 }), recipe('B', { A: 1 })],
    };
    const input = { goods, society: terms({}) };
    expect(JSON.stringify(auditSocietyDemand(input))).toBe(
      JSON.stringify(auditSocietyDemand(input)),
    );
  });
});
