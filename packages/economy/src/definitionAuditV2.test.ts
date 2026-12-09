import { describe, expect, test } from 'vitest';
import { auditEconomyTermsV2, type AuditProcessRecipe, type DefinitionAuditV2Input } from './index';
import type { CommodityConfig } from './goods';

function good(name: string, overrides: Partial<CommodityConfig> = {}): CommodityConfig {
  return {
    name,
    tier: 'Primary',
    minResidentialTier: null,
    role: 'test-good',
    source: 'test',
    unit: 'kg',
    marketed: true,
    ...overrides,
  };
}

const goods = {
  goods: [
    good('Wheat', { satiety: 1 }),
    good('Flour', { satiety: 1 }),
    good('Bread', { satiety: 5, consumption: { kind: 'consumable', utilityPoints: 5 } }),
    good('Book'),
    good('Yeast'),
  ],
  recipes: [],
};

function process(
  id: string,
  inputs: Record<string, number>,
  output: string,
  overrides: Partial<AuditProcessRecipe> = {},
): AuditProcessRecipe {
  return {
    id,
    inputs,
    outputs: { [output]: 1 },
    byproducts: {},
    skillRequirements: [{ tier: 'general', workMs: 3_600_000 }],
    siteCapacity: { semantics: 'time-slot', slots: 1, msPerSlot: 3_600_000 },
    tools: [],
    industryTag: 'food',
    ...overrides,
  };
}

const recipes: AuditProcessRecipe[] = [
  process('mill', { Wheat: 2 }, 'Flour'),
  process('bake', { Flour: 1 }, 'Bread'),
];

function portGood(name: string, referencePrice: number) {
  return {
    commodity: name,
    unitWeightKg: 1,
    path: { referencePrice, meanReversion: 0.1, volatility: 0, min: 1, max: referencePrice * 10 },
    importMarkup: 0.1,
    exportDiscount: 0.1,
    dailyImportDepth: 1_000,
    dailyExportDepth: 1_000,
  };
}

function input(overrides: Partial<DefinitionAuditV2Input> = {}): DefinitionAuditV2Input {
  return {
    goods,
    recipes,
    port: {
      version: 'outside-port-v3',
      currency: 'CNY',
      portDistanceKm: 10,
      freightPerKgKm: 0.5,
      goods: [portGood('Wheat', 10), portGood('Flour', 100), portGood('Bread', 1_000)],
    },
    sectorTax: {
      version: 'sector-tax-v1',
      currency: 'CNY',
      items: [{ industryTag: 'food', rateBps: 300, threshold: 0 }],
    },
    openingBalanceSheet: {
      currency: 'CNY',
      accounts: [
        {
          sector: 'household',
          cash: 100,
          deposits: 0,
          loansReceivable: 0,
          loansPayable: 0,
          inventoryValue: 0,
          fixedCapitalValue: 0,
        },
        {
          sector: 'outside',
          cash: 0,
          deposits: 0,
          loansReceivable: 0,
          loansPayable: 100,
          inventoryValue: 0,
          fixedCapitalValue: 0,
        },
      ],
    },
    land: { parcels: 1, leases: 1 },
    referencePrices: {},
    halfSpread: 0.1,
    // High enough that no step in the clean fixture clears a profit.
    referenceWagePerHour: 10_000,
    premisesCostPerSecond: 10,
    ...overrides,
  };
}

function rules(inputValue: DefinitionAuditV2Input): string[] {
  return auditEconomyTermsV2(inputValue)
    .filter((finding) => finding.severity === 'error')
    .map((finding) => finding.rule);
}

describe('definition audit v2 economy rules', () => {
  test('a cost-covering, well-fed fixture has no errors', () => {
    expect(rules(input())).toEqual([]);
  });

  test('a recipe that clears a profit against the port is an error with its arithmetic', () => {
    const findings = auditEconomyTermsV2(
      input({ referenceWagePerHour: 1, premisesCostPerSecond: 0 }),
    );
    const finding = findings.find((candidate) => candidate.rule === 'recipe-cost-covering');
    expect(finding?.severity).toBe('error');
    expect(finding?.witness).toContain('profit');
  });

  test('a quantity path through an expensive intermediate is found even when each single recipe is not', () => {
    const pathGoods = {
      goods: [
        good('Ore', { satiety: 1 }),
        good('Ingot'),
        good('Part'),
        good('Gadget', { satiety: 1 }),
      ],
      recipes: [],
    };
    const pathRecipes: AuditProcessRecipe[] = [
      process('smelt', { Ore: 1 }, 'Ingot', {
        skillRequirements: [{ tier: 'general', workMs: 1 }],
        siteCapacity: { semantics: 'time-slot', slots: 1, msPerSlot: 1 },
      }),
      process('cast', { Ingot: 1 }, 'Part', {
        skillRequirements: [{ tier: 'general', workMs: 1 }],
        siteCapacity: { semantics: 'time-slot', slots: 1, msPerSlot: 1 },
      }),
      process('assemble', { Part: 1 }, 'Gadget', {
        skillRequirements: [{ tier: 'general', workMs: 1 }],
        siteCapacity: { semantics: 'time-slot', slots: 1, msPerSlot: 1 },
      }),
    ];
    const pathPort = {
      version: 'outside-port-v3' as const,
      currency: 'CNY',
      portDistanceKm: 0,
      freightPerKgKm: 0,
      goods: [
        portGood('Ore', 10),
        {
          ...portGood('Ingot', 10),
          importMarkup: 9,
          exportDiscount: 0.6,
        },
        {
          ...portGood('Part', 10),
          importMarkup: 9,
          exportDiscount: 0.6,
        },
        portGood('Gadget', 100),
      ],
    };
    const findings = auditEconomyTermsV2(
      input({
        goods: pathGoods,
        recipes: pathRecipes,
        port: pathPort,
        referenceWagePerHour: 0,
        premisesCostPerSecond: 0,
      }),
    );
    expect(findings.some((finding) => finding.rule === 'recipe-cost-covering')).toBe(false);
    const path = findings.find((finding) => finding.rule === 'quantity-path-no-arbitrage');
    expect(path?.severity).toBe('error');
    expect(path?.witness).toContain('Gadget');
    expect(path?.witness).toContain('daily depth');
  });

  test('a produced good with no outlet and an input with no source are errors', () => {
    const orphanGoods = {
      goods: [...goods.goods, good('Widget'), good('Mystery')],
      recipes: [],
    };
    const orphanRecipes = [
      process('widget', { Mystery: 1 }, 'Widget', {
        skillRequirements: [{ tier: 'general', workMs: 1 }],
        siteCapacity: { semantics: 'time-slot', slots: 1, msPerSlot: 1 },
      }),
    ];
    const findings = auditEconomyTermsV2(
      input({
        goods: orphanGoods,
        recipes: orphanRecipes,
        referenceWagePerHour: 0,
        premisesCostPerSecond: 0,
      }),
    );
    expect(findings.some((finding) => finding.rule === 'every-good-has-outlet')).toBe(true);
    expect(findings.some((finding) => finding.rule === 'every-input-has-source')).toBe(true);
  });

  test('free freight, negative tax and an unbalanced sheet are errors', () => {
    const freeFreight = input();
    const findings = auditEconomyTermsV2({
      ...freeFreight,
      port: { ...freeFreight.port!, freightPerKgKm: 0 },
    });
    expect(findings.some((finding) => finding.rule === 'freight-accounted')).toBe(true);

    const negativeTax = auditEconomyTermsV2({
      ...freeFreight,
      sectorTax: {
        ...freeFreight.sectorTax!,
        items: [{ industryTag: 'food', rateBps: -1, threshold: 0 }],
      },
    });
    expect(negativeTax.some((finding) => finding.rule === 'sector-tax-non-negative')).toBe(true);

    const unbalanced = auditEconomyTermsV2({
      ...freeFreight,
      openingBalanceSheet: {
        ...freeFreight.openingBalanceSheet!,
        accounts: [
          freeFreight.openingBalanceSheet!.accounts[0]!,
          { ...freeFreight.openingBalanceSheet!.accounts[1]!, loansPayable: 50 },
        ],
      },
    });
    expect(unbalanced.some((finding) => finding.rule === 'opening-balance-sheet-balanced')).toBe(
      true,
    );
  });

  test('a tool is an input: its wear is costed and an unpriced tool is a source error', () => {
    const toolGoods = { goods: [...goods.goods, good('Wheel')], recipes: [] };
    const toolRecipes = [
      process('mill', { Wheat: 2 }, 'Flour', {
        tools: [{ commodity: 'Wheel', wearPerSession: 0.5 }],
      }),
    ];
    const priced = auditEconomyTermsV2(
      input({
        goods: toolGoods,
        recipes: toolRecipes,
        port: {
          ...input().port!,
          goods: [...input().port!.goods, portGood('Wheel', 40)],
        },
      }),
    );
    expect(priced.some((finding) => finding.rule === 'tool-wear-accounted')).toBe(true);
    expect(rules({ ...input(), goods: toolGoods, recipes: toolRecipes })).toContain(
      'every-input-has-source',
    );
  });

  test('a missing port is reported, not invented, and legacy recipes are read as v2', () => {
    const findings = auditEconomyTermsV2({
      goods: {
        goods: [good('Apple', { satiety: 1 })],
        recipes: [
          {
            output: 'Apple',
            inputs: {},
            energyCost: 0,
            satietyCost: 0,
            timeCostSeconds: 10,
            rewardProbabilityPercent: 0,
            source: 'test',
          },
        ],
      },
      referencePrices: { Apple: 1_000 },
      halfSpread: 0,
      referenceWagePerHour: null,
      premisesCostPerSecond: 0,
    });
    expect(findings.some((finding) => finding.rule === 'freight-accounted')).toBe(true);
    expect(findings.find((finding) => finding.rule === 'recipe-cost-covering')?.severity).not.toBe(
      'error',
    );
  });
});

describe('joint-production quantity paths', () => {
  const jointGoods = {
    goods: [
      good('Seed', { marketed: true }),
      good('a', { satiety: 1, marketed: false }),
      good('b', { marketed: false }),
      good('Finished', { satiety: 5 }),
    ],
    recipes: [],
  };
  const jointRecipes: AuditProcessRecipe[] = [
    {
      ...process('joint', { Seed: 1 }, 'a', {
        outputs: { a: 1, b: 1 },
      }),
      skillRequirements: [{ tier: 'general', workMs: 3_600_000 }],
    },
    process('finish', { b: 1 }, 'Finished'),
  ];
  const jointInput = (overrides: Partial<DefinitionAuditV2Input> = {}) =>
    input({
      goods: jointGoods,
      recipes: jointRecipes,
      port: {
        version: 'outside-port-v3',
        currency: 'CNY',
        portDistanceKm: 0,
        freightPerKgKm: 0,
        goods: [portGood('Seed', 10), portGood('Finished', 30)],
      },
      referenceWagePerHour: 0.001,
      premisesCostPerSecond: 0,
      ...overrides,
    });

  test('an intermediate produced beside a consumable still has its true path cost', () => {
    expect(rules(jointInput())).toContain('quantity-path-no-arbitrage');
  });

  test('recipe and output order permutations produce the same findings', () => {
    const reversed = jointInput({
      recipes: [...jointRecipes]
        .reverse()
        .map((recipe) => (recipe.id === 'joint' ? { ...recipe, outputs: { b: 1, a: 1 } } : recipe)),
    });
    const forward = rules(jointInput()).sort();
    const backward = rules(reversed).sort();
    expect(backward).toEqual(forward);
    expect(forward).toContain('quantity-path-no-arbitrage');
  });
});
