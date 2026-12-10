import { describe, expect, test } from 'vitest';
import {
  assertTownDefinition,
  auditTownDefinitionV2,
  auditAttributeSpaceV3,
} from '@aivilization/world';
import {
  COUNTY_TOWN_2024_V2_DEFINITION,
  COUNTY_V2_CONSUMER_TYPES,
  COUNTY_V2_INDEPENDENT_DEMAND,
  COUNTY_V2_RENEWAL_DEMAND,
  COUNTY_V2_SUPPORTED_SIZES,
  applyCountyV2Founding,
  countyTownV2DefinitionFor,
  countyTownV2Opening,
  runCountyV2Calibration,
} from './index';
import { COUNTY_V2_GOOD_SPECS } from './catalog';

const SEEDS = ['county-2024-a', 'county-2024-b'] as const;

function v3Audit(definition: ReturnType<typeof countyTownV2DefinitionFor>) {
  const w2 = definition.w2!;
  return auditAttributeSpaceV3({
    attributeSpace: w2.attributeSpace,
    hedonicPricing: w2.hedonicPricing,
    combinationLaws: w2.combinationLaws,
    inputPrices: Object.fromEntries(
      COUNTY_V2_GOOD_SPECS.map((spec) => [spec.name, spec.referencePrice]),
    ),
    consumerTypes: [...COUNTY_V2_CONSUMER_TYPES],
    independentDemandCommodities: [...COUNTY_V2_INDEPENDENT_DEMAND],
    renewalDemand: COUNTY_V2_RENEWAL_DEMAND,
  });
}

describe('county-town-2024-v2 definition', () => {
  test('validates and passes definition-audit-v2 with zero errors for N=150/300', () => {
    for (const n of COUNTY_V2_SUPPORTED_SIZES)
      for (const seed of SEEDS) {
        const definition = countyTownV2DefinitionFor(n, seed);
        expect(() => assertTownDefinition(definition)).not.toThrow();
        const report = auditTownDefinitionV2({ definition });
        expect(report.gate.declared, `${n}/${seed} gate`).toBe(true);
        expect(report.counts.error, `${n}/${seed} errors`).toBe(0);
      }
  }, 120_000);

  test('the generator and the definition are byte-identical at the same N and seed', () => {
    expect(JSON.stringify(countyTownV2DefinitionFor(150, 'county-2024-a'))).toBe(
      JSON.stringify(countyTownV2DefinitionFor(150, 'county-2024-a')),
    );
    expect(JSON.stringify(countyTownV2DefinitionFor(300, 'county-2024-a'))).toBe(
      JSON.stringify(countyTownV2DefinitionFor(300, 'county-2024-a')),
    );
  });

  test('passes definition-audit-v3 T1-T4 and T10 with zero errors', () => {
    const report = v3Audit(COUNTY_TOWN_2024_V2_DEFINITION);
    expect(report.counts.error).toBe(0);
    expect(report.findings.filter((finding) => finding.severity === 'error')).toEqual([]);
  });

  test('declares four physical chains, one service chain, the five D16 intermediates and four formats', () => {
    const definition = COUNTY_TOWN_2024_V2_DEFINITION;
    const goods = new Set(definition.economy.goods.goods.map((good) => good.name));
    for (const good of [
      '电',
      '柴油',
      '包装耗材',
      '店铺租金',
      '运输服务',
      '棉花',
      '棉布',
      '成衣',
      '鞋',
      '日化用品',
      '五金件',
      '家电',
      '茶水',
      '酒水',
      '住宿',
      '理发',
      '职教课时',
      '球馆时段',
    ])
      expect(goods.has(good), good).toBe(true);
    expect(definition.w2?.sectorTax.version).toBe('sector-tax-v2');
    expect(definition.w2?.presenceService.services.map((service) => service.slotKind)).toEqual(
      expect.arrayContaining(['seat-slot', 'bed-night', 'personal-service']),
    );
    expect(definition.w2?.builtStock.specs.map((spec) => spec.specId)).toEqual(
      expect.arrayContaining(['old-brick', 'new-frame']),
    );
    expect(
      definition.w2?.utilityNetwork.connections.some((entry) => entry.mode === 'metered'),
    ).toBe(true);
    expect(
      definition.w2?.utilityNetwork.connections.some((entry) => entry.mode === 'flat-rate'),
    ).toBe(true);
    expect(definition.w2?.wasteStock.stocks.length).toBeGreaterThan(0);
  });

  test('retires the cash-threshold solvency policy and sets the reminder-only mode', () => {
    const definition = COUNTY_TOWN_2024_V2_DEFINITION;
    expect(definition.enterprise.firms.solvency).toBeUndefined();
    expect(definition.w2?.lowCashReminder.mode).toBe('remind-only');
    expect(definition.w2?.lowCashReminder.consequences).toBe('none');
  });
});

describe('county-town-2024-v2 opening', () => {
  test('N=150 and N=300 are deterministic and carry every age band', () => {
    for (const n of COUNTY_V2_SUPPORTED_SIZES) {
      const first = countyTownV2Opening(n, 'county-2024-a');
      const second = countyTownV2Opening(n, 'county-2024-a');
      expect(JSON.stringify(first)).toBe(JSON.stringify(second));
      expect(first.residents).toHaveLength(n);
      const stages = new Set(first.residents.map((resident) => resident.lifeStage));
      for (const stage of ['infant', 'child', 'adolescent', 'adult', 'elder'])
        expect(stages.has(stage as never), stage).toBe(true);
      expect(first.pregnancies.length).toBeGreaterThan(0);
      // Every expecting pair is its household's registered couple.
      for (const pregnancy of first.pregnancies) {
        const household = first.households.find(
          (entry) => entry.householdId === pregnancy.householdId,
        );
        expect(new Set(household?.partnerIds)).toEqual(
          new Set([pregnancy.motherId, pregnancy.partnerId]),
        );
      }
      expect(
        first.residents.some(
          (resident) => resident.ageDays < 6 * 365 && resident.ageDays + 365 >= 6 * 365,
        ),
      ).toBe(true);
      expect(
        first.residents.some(
          (resident) => resident.ageDays < 60 * 365 && resident.ageDays + 365 >= 60 * 365,
        ),
      ).toBe(true);
      expect(first.relationships.some((relation) => relation.kind === 'family')).toBe(true);
      expect(first.relationships.some((relation) => relation.kind === 'colleague')).toBe(true);
      expect(first.relationships.some((relation) => relation.kind === 'neighbour')).toBe(true);
    }
  });

  test('private firms, contracts, leases, cash and inventory are non-zero and mixed with public posts', () => {
    const opening = countyTownV2Opening(150, 'county-2024-a');
    expect(opening.enterprises.length).toBeGreaterThan(0);
    expect(opening.enterprises.every((enterprise) => enterprise.cash > 0)).toBe(true);
    expect(
      opening.enterprises.every((enterprise) => Object.keys(enterprise.inventory).length > 0),
    ).toBe(true);
    expect(opening.employmentContracts.length).toBeGreaterThan(opening.enterprises.length);
    expect(opening.leases.length).toBeGreaterThanOrEqual(opening.enterprises.length);
    const publicShare =
      opening.residents.filter((resident) => resident.employerKind === 'public').length /
      opening.residents.length;
    const privateShare =
      opening.residents.filter((resident) => resident.employerKind === 'private').length /
      opening.residents.length;
    expect(publicShare).toBeGreaterThanOrEqual(0.08);
    expect(publicShare).toBeLessThanOrEqual(0.12);
    expect(privateShare).toBeGreaterThan(0.1);
    expect(opening.publicEmployers.length).toBeGreaterThan(1);
  });

  test('materialises the whole private sector through the ordinary enterprise aggregate', () => {
    const opening = countyTownV2Opening(150, 'county-2024-a');
    const result = applyCountyV2Founding(opening);
    expect(result.privateEnterpriseCount).toBe(opening.enterprises.length);
    expect(result.privateEmployeeCount).toBe(
      opening.enterprises.reduce((sum, enterprise) => sum + enterprise.employeeIds.length, 0),
    );
    expect(result.totalEnterpriseCash).toBeGreaterThan(0);
    expect(result.totalInventoryValue).toBeGreaterThan(0);
    for (const enterprise of opening.enterprises) {
      const state = result.enterprises.get(enterprise.id);
      expect(state, enterprise.id).toBeDefined();
      expect(state!.employeeAgentIds).toHaveLength(enterprise.employeeIds.length);
      expect(state!.balance).toBeGreaterThan(0);
    }
  });
});

describe('county-town-2024-v2 365-day scripted calibration', () => {
  test('N=150 one seed passes every RFC §10 scripted threshold and has no residual deviation', () => {
    const result = runCountyV2Calibration({ n: 150, seed: 'county-2024-a', days: 365 });
    expect(result.evidence).toBe('脚本');
    expect(result.auditV3.error).toBe(0);
    expect(result.deviations).toEqual([]);
    expect(Object.values(result.checks).every(Boolean)).toBe(true);
    expect(result.life.births).toBeGreaterThan(0);
    expect(result.life.schoolEnrolments).toBeGreaterThan(0);
    expect(result.life.brainThresholdActivations).toBeGreaterThan(0);
    expect(result.life.retirements).toBeGreaterThan(0);
    expect(result.life.pensionPostings).toBeGreaterThan(0);
    expect(result.life.deaths).toBeGreaterThan(0);
    expect(result.life.inheritances).toBeGreaterThan(0);
    expect(result.stress.every((stress) => stress.passed)).toBe(true);
    expect(result.conservation.goodsDrift).toBeLessThanOrEqual(1e-6);
    expect(Math.abs(result.conservation.moneyDrift - result.bop.net)).toBeLessThanOrEqual(1e-6);
  }, 180_000);

  test('N=300 also passes the 365-day thresholds and keeps a mixed employment structure', () => {
    const result = runCountyV2Calibration({ n: 300, seed: 'county-2024-a', days: 365 });
    expect(result.auditV3.error).toBe(0);
    expect(result.deviations).toEqual([]);
    expect(result.opening.publicEmploymentShare).toBeGreaterThanOrEqual(0.08);
    expect(result.opening.publicEmploymentShare).toBeLessThanOrEqual(0.12);
    expect(result.opening.privateEmploymentShare).toBeGreaterThan(0.1);
    expect(result.life.births).toBeGreaterThan(0);
    expect(result.life.deaths).toBeGreaterThan(0);
  }, 180_000);
});
