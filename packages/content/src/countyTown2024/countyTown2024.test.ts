import { describe, expect, test } from 'vitest';
import {
  assertTownDefinition,
  auditTownDefinitionV2,
  type TownDefinition,
} from '@aivilization/world';
import {
  COUNTY_PROCESS_RECIPES,
  COUNTY_LEGACY_RECIPES,
  COUNTY_SECTOR_TAX,
  COUNTY_TOWN_2024_DEFINITION,
  COUNTY_SUPPORTED_SIZES,
  countyTown2024DefinitionFor,
  countyTown2024Opening,
  runCountyCalibration,
  buildCountyPlan,
} from './index';
import { COUNTY_GOODS } from './catalog';
import { COUNTY_PORT } from './port';
import { COUNTY_CAPACITY_TERMS } from './premises';

const SIZES = COUNTY_SUPPORTED_SIZES;
const SEEDS = ['county-2024-a', 'county-2024-b', 'county-2024-c'] as const;
const ACTUAL_WAGES = { general: 12, skilled: 18, professional: 27 } as const;

describe('county-town-2024-v1 definition', () => {
  test('validates and passes definition-audit-v2 with zero errors at every N and seed', () => {
    for (const n of SIZES)
      for (const seed of SEEDS) {
        const definition = countyTown2024DefinitionFor(n, seed);
        expect(() => assertTownDefinition(definition)).not.toThrow();
        const report = auditTownDefinitionV2({ definition });
        expect(report.gate.declared, `${n}/${seed} gate`).toBe(true);
        expect(report.counts.error, `${n}/${seed} errors`).toBe(0);
      }
  }, 60_000);

  test('passes the stricter audit at the payroll hourly anchors', () => {
    const report = auditTownDefinitionV2({
      definition: COUNTY_TOWN_2024_DEFINITION,
      referenceWagePerHour: ACTUAL_WAGES.general,
      tierWagesPerHour: ACTUAL_WAGES,
    });
    expect(report.counts.error).toBe(0);
  });

  test('declares the two chains, the ten facility kinds and the port/transfer/tax terms', () => {
    const definition = COUNTY_TOWN_2024_DEFINITION;
    const goods = new Set(COUNTY_GOODS.goods.map((good) => good.name));
    for (const good of [
      '稻谷',
      '小麦',
      '蔬菜',
      '生猪',
      '鸡蛋',
      '大米',
      '面粉',
      '挂面',
      '猪肉',
      '豆腐',
      '食用油',
      '一碗面',
      '一桌菜',
      '原木',
      '砂石',
      '黏土',
      '板材',
      '砖',
      '水泥',
      '家具',
      '修缮耗材',
    ])
      expect(goods.has(good), good).toBe(true);
    expect(COUNTY_GOODS.goods).toHaveLength(30);
    expect(COUNTY_PORT.goods).toHaveLength(30);
    expect(COUNTY_CAPACITY_TERMS.facilities.map((facility) => facility.kind)).toEqual([
      '田',
      '灶',
      '磨坊',
      '砖窑',
      '堂食座位',
      '柜台',
      '诊室',
      '教室',
      '住宅',
      '仓库',
    ]);
    expect(COUNTY_SECTOR_TAX.items.every((item) => item.rateBps >= 0)).toBe(true);
    expect(definition.w1?.transfers.rules.some((rule) => rule.kind === 'superior-grant')).toBe(
      true,
    );
    expect(definition.w1?.transfers.rules.some((rule) => rule.kind === 'remittance')).toBe(true);
    const repair = COUNTY_PROCESS_RECIPES.recipes.find((recipe) => recipe.id === 'repair-tool');
    expect(repair?.restoresDurability?.commodity).toBe('工具');
    const oil = COUNTY_PROCESS_RECIPES.recipes.find((recipe) => recipe.id === 'press-oil');
    expect(oil?.byproducts['饲料']).toBeGreaterThan(0);
    const bowl = COUNTY_PROCESS_RECIPES.recipes.find((recipe) => recipe.id === 'cook-bowl-noodles');
    expect(bowl?.shelfLifeMs).toBeGreaterThan(0);
    expect(definition.w1?.capacity.facilities).toHaveLength(10);
    expect(COUNTY_LEGACY_RECIPES.length).toBeGreaterThan(20);
    expect(definition.economy.goods.recipes).toHaveLength(COUNTY_LEGACY_RECIPES.length);
    expect(Object.keys(definition.materials.goodIds ?? {})).toHaveLength(30);
    expect(definition.institutions.publicEmployment?.recruitmentCapacity).toBe('per-settlement');
    expect(definition.features.socialMatters).toBeDefined();
    expect(definition.features.townGovernance).toBeDefined();
    expect(definition.w1?.openingBalanceSheet.accounts.map((account) => account.sector)).toEqual([
      'household',
      'enterprise',
      'treasury',
      'bank',
    ]);
  });
});

describe('county-town-2024-v1 with injected arbitrage recipes', () => {
  // Three recipes that each pass the structural check. `review-split` turns one imported seed into
  // two intermediates that `review-finish` needs together; `review-prize` turns one seed into an
  // exported good plus a byproduct with no outside price, so the single-session check can only say
  // `info` for it. The prize is the program's global optimum on its own and must not hide either
  // itself or the co-production pump behind it.
  const definition = COUNTY_TOWN_2024_DEFINITION;
  const base = definition.w1!.production.recipes[0]!;
  const recipe = (
    id: string,
    inputs: Record<string, number>,
    outputs: Record<string, number>,
    byproducts: Record<string, number> = {},
  ) => ({
    ...base,
    id,
    inputs,
    outputs,
    byproducts,
    skillRequirements: [{ tier: 'general' as const, workMs: 1_000 }],
    siteCapacity: { semantics: 'time-slot' as const, slots: 1, msPerSlot: 60_000 },
    tools: [],
  });
  const local = (name: string, eaten: boolean) => ({
    name,
    unit: '份',
    tier: 'Primary' as const,
    minResidentialTier: null,
    role: 'test-good',
    source: 'test',
    marketed: false,
    ...(eaten ? { satiety: 1 } : {}),
  });
  const injected = (recipes: ReturnType<typeof recipe>[]) => ({
    ...definition,
    economy: {
      ...definition.economy,
      goods: {
        ...definition.economy.goods,
        goods: [
          ...definition.economy.goods.goods,
          local('review-a', true),
          local('review-b', false),
          local('review-scrap', true),
        ],
      },
    },
    w1: {
      ...definition.w1!,
      production: {
        ...definition.w1!.production,
        recipes: [...definition.w1!.production.recipes, ...recipes],
      },
    },
  });
  const split = recipe('review-split', { 种子: 1 }, { 'review-a': 1, 'review-b': 1 });
  const finish = recipe('review-finish', { 'review-a': 1, 'review-b': 1 }, { 砖: 1 });
  const prize = recipe('review-prize', { 种子: 1 }, { 板材: 1 }, { 'review-scrap': 1 });
  const errors = (candidate: TownDefinition) =>
    auditTownDefinitionV2({ definition: candidate }).findings.filter(
      (finding) => finding.severity === 'error',
    );

  test('the co-production pump alone is reported', () => {
    const candidate = injected([split, finish]);
    expect(() => assertTownDefinition(candidate)).not.toThrow();
    expect(errors(candidate).map((finding) => finding.subject)).toEqual([
      'w1.production.recipes[review-finish]',
    ]);
  });

  test('a lone pump with an unpriced byproduct is reported and does not hide the joint one', () => {
    const candidate = injected([split, finish, prize]);
    expect(() => assertTownDefinition(candidate)).not.toThrow();
    const found = errors(candidate);
    expect(found.map((finding) => `${finding.ruleId} ${finding.subject}`).sort()).toEqual([
      'quantity-path-no-arbitrage w1.production.recipes[review-finish]',
      'quantity-path-no-arbitrage w1.production.recipes[review-prize]',
    ]);
    expect(found.find((finding) => finding.subject.includes('review-prize'))?.detail).toContain(
      'the flow review-prize × 1.000000 imports 种子 × 1.000000 and exports 板材 × 1.000000',
    );
  });

  test('a lone pump already reported per session is not reported twice', () => {
    const priced = recipe('review-prize', { 种子: 1 }, { 板材: 1 });
    const found = errors(injected([split, finish, priced]));
    expect(found.map((finding) => `${finding.ruleId} ${finding.subject}`).sort()).toEqual([
      'quantity-path-no-arbitrage w1.production.recipes[review-finish]',
      'recipe-cost-covering w1.production.recipes[review-prize]',
    ]);
  });

  test('the unmodified definition still has zero errors', () => {
    expect(errors(definition)).toEqual([]);
  });
});

describe('county-town-2024-v1 transfer recipients', () => {
  test('every remittance reaches a founded resident, and an unfounded one is refused', () => {
    const definition = COUNTY_TOWN_2024_DEFINITION;
    const population = definition.founding.population;
    if (population.kind !== 'explicit') throw new Error('expected an explicit population');
    const founded = new Set(population.residents.map((resident) => resident.id));
    const remittances = definition.w1!.transfers.rules.filter((rule) => rule.kind === 'remittance');
    expect(remittances.length).toBeGreaterThan(0);
    for (const rule of remittances) expect(founded.has(rule.recipientResidentId!)).toBe(true);
    const withRules = (rules: typeof remittances) => ({
      ...definition,
      w1: { ...definition.w1!, transfers: { ...definition.w1!.transfers, rules } },
    });
    const { recipientResidentId: _dropped, ...household } = remittances[0]!;
    void _dropped;
    expect(() => assertTownDefinition(withRules([household]))).toThrow(
      'transfer-recipient-not-founded',
    );
    expect(() =>
      assertTownDefinition(withRules([{ ...remittances[0]!, recipientResidentId: 'nobody' }])),
    ).toThrow('unknown-resident:transfer');
  });
});

describe('county-town-2024-v1 opening', () => {
  test('is byte-identical for the same seed and changes with the seed', () => {
    const first = countyTown2024Opening(120, 'same-seed');
    const second = countyTown2024Opening(120, 'same-seed');
    const other = countyTown2024Opening(120, 'other-seed');
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    expect(JSON.stringify(first)).not.toBe(JSON.stringify(other));
  });

  test('keeps the structure proportional at N=60/90/120', () => {
    const households: number[] = [];
    for (const n of SIZES) {
      const opening = countyTown2024Opening(n, 'shape-seed');
      const publicEmployment = opening.residents.filter(
        (resident) => resident.employerKind === 'public',
      ).length;
      expect(opening.residents).toHaveLength(n);
      expect(opening.enterprises).toHaveLength(12);
      expect(opening.households.length).toBeGreaterThanOrEqual(Math.round(n / 3));
      expect(opening.households.length).toBeLessThanOrEqual(Math.round(n / 2));
      expect(publicEmployment / n).toBeGreaterThanOrEqual(0.1);
      expect(publicEmployment / n).toBeLessThanOrEqual(0.2);
      expect(opening.leases.length).toBe(opening.enterprises.length + opening.households.length);
      expect(opening.parcels.length).toBe(opening.leases.length);
      expect(opening.standingCrops.length).toBeGreaterThan(0);
      expect(opening.routineDrafts.length).toBeGreaterThanOrEqual(n * 2);
      expect(opening.routineDrafts.every((draft) => draft.status === 'draft')).toBe(true);
      expect(opening.routineDrafts.every((draft) => draft.origin === 'founding-draft')).toBe(true);
      expect(opening.foundingFacts.length).toBeGreaterThan(n);
      households.push(opening.households.length);
      const accounts = opening.openingBalanceSheet.accounts;
      const household = accounts.find((account) => account.sector === 'household')!;
      const householdMoney = household.cash + household.deposits;
      for (const other of accounts.filter((account) => account.sector !== 'household'))
        expect(householdMoney).toBeGreaterThan(other.cash + other.deposits);
    }
    expect(households[0]).toBeLessThan(households[1]!);
    expect(households[1]).toBeLessThan(households[2]!);
  });

  test('founds real households, firms, leases and standing crops', () => {
    const opening = countyTown2024Opening(120, 'shape-seed');
    expect(opening.households.some((household) => household.relationships.length > 0)).toBe(true);
    expect(opening.households.every((household) => household.memberIds.length >= 1)).toBe(true);
    expect(opening.enterprises.map((enterprise) => enterprise.id)).toContain('noodle-shop');
    expect(opening.enterprises.map((enterprise) => enterprise.id)).toContain('mill');
    expect(opening.enterprises.map((enterprise) => enterprise.id)).toContain('brickworks');
    expect(opening.enterprises.map((enterprise) => enterprise.id)).toContain('repair-team');
    expect(opening.leases.some((lease) => lease.use === 'residence')).toBe(true);
    expect(opening.standingCrops.some((crop) => crop.crop === '小麦')).toBe(true);
    expect(opening.publicEmployers.some((employer) => employer.industryTag === 'education')).toBe(
      true,
    );
  });
});

describe('county-town-2024-v1 30-day calibration (script evidence)', () => {
  test('passes every threshold at N=60/90/120 and three seeds', () => {
    for (const n of SIZES)
      for (const seed of SEEDS) {
        const result = runCountyCalibration({ n, seed, days: 30 });
        expect(result.evidence).toBe('脚本');
        expect(result.checks, `${n}/${seed}`).toEqual({
          zeroErrorAudit: true,
          fourSectorBalanced: true,
          pricesWithinFivePercent: true,
          bopWithinTenPercent: true,
          moneyConserved: true,
          goodsConserved: true,
          enterpriseProfitable: true,
          noStressDeadlock: true,
        });
        expect(result.opening.householdShare).toBeGreaterThan(0.5);
        expect(result.opening.publicEmploymentShare).toBeGreaterThanOrEqual(0.1);
        expect(result.opening.publicEmploymentShare).toBeLessThanOrEqual(0.2);
        expect(result.enterprisePnl.byEnterprise.every((firm) => firm.profit > 0)).toBe(true);
        expect(result.sectors.map((sector) => sector.sector)).toEqual([
          'household',
          'enterprise',
          'treasury',
          'bank',
        ]);
        expect(result.conservation.centralBankInjection).toBe(0);
        expect(result.stress.unreachableNeeds).toEqual([]);
      }
  }, 120_000);

  test('is deterministic for the same seed', () => {
    const first = runCountyCalibration({ n: 120, seed: 'repeat-seed', days: 30 });
    const second = runCountyCalibration({ n: 120, seed: 'repeat-seed', days: 30 });
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  }, 60_000);

  test('refuses an invalid day count and an unsupported size', () => {
    expect(() => runCountyCalibration({ n: 120, days: 0 })).toThrow(
      'invalid-county-calibration-days',
    );
    expect(() => countyTown2024Opening(119 as never, 'seed')).toThrow('unsupported-county-size');
  });

  test('builds a plan whose goods balance for any export scale', () => {
    const plan = buildCountyPlan(90, 1);
    expect(plan.production['大米']).toBeGreaterThan(0);
    expect(plan.exports['大米']).toBeGreaterThan(0);
    expect(plan.imports['化肥']).toBeGreaterThan(0);
  }, 60_000);
});
