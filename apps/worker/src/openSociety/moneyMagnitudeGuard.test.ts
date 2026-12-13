/**
 * CI realistic-magnitude guard for `money-cents-v1` (integer cents).
 *
 * Prevents regressions where a monetary constant, default schedule, or town-definition datum is
 * accidentally left in yuan (100x too small) or double-scaled (100x too large). Every checked
 * datum is asserted against a tight realistic band `[minCents, maxCents]` where BOTH `value / 100`
 * and `value * 100` lie strictly outside the band — so any 100x unit mistake is guaranteed to fail
 * CI.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { COUNTY_TOWN_2024_DEFINITION, TOWN_DEFINITION_V0 } from '@aivilization/content';
import { civV5MemberDefinitions } from '@aivilization/content/civilization2024V5';
import {
  countyG2Opening,
  countyTownG2DefinitionFor,
  type CountyG2Size,
} from '@aivilization/content/countyTown2024G2';
import { COUNTY_TOWN_2024_V2_DEFINITION } from '@aivilization/content/countyTown2024V2';
import { COUNTY_TOWN_2024_V3_DEFINITION } from '@aivilization/content/countyTown2024V3';
import { metroTownV4DefinitionFor } from '@aivilization/content/metro2024V4';
import {
  COMMON_ACCOUNTS_POLICY,
  DEFAULT_PENSION_SCHEDULE,
  MONEY_UNIT,
  pensionBenefitAmount,
} from '@aivilization/economy';
import { PUBLIC_OFFICES_POLICY, TOWN_COURTS_POLICY } from '@aivilization/governance';
import {
  DEFAULT_BIRTH_POLICY,
  PUBLIC_SERVICES_POLICY,
  PUBLIC_TRANSIT_POLICY,
  RESIDENT_DRIVEN_PROVISION_POLICY,
  TOWN_LOGISTICS_POLICY,
} from '@aivilization/society';
import {
  RUNTIME_AGENT_REGISTRATION_INITIAL_BALANCE,
  type TownDefinition,
} from '@aivilization/world';
import { WARD_CARE_COST_CENTS } from './household/lifeCourseGuardianship';
import { forEachCommittedRecord } from './journal';
import { pensionScheduleForTerms } from './lifeCourseRuntime';
import { createPensionSchedulePort } from './lifeCourseV2/pensionPort';
import { createTownManifest, townV2LifeFeatures } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { createDefinitionPensionPort } from './visitors/pensionPort';

const YUAN = 100;

/**
 * Assert that `cents` lies inside `[minYuan, maxYuan]` (in cents), AND that the band itself rejects
 * a 100x unit shift in either direction (`cents / 100 < minCents` and `cents * 100 > maxCents`).
 */
function expectRealisticYuan(label: string, cents: number, minYuan: number, maxYuan: number): void {
  const minCents = minYuan * YUAN;
  const maxCents = maxYuan * YUAN;
  expect(Number.isFinite(cents), `${label} must be finite`).toBe(true);
  expect(
    cents,
    `${label} = ${cents} cents (${(cents / YUAN).toFixed(2)} 元) is below realistic floor ${minYuan} 元`,
  ).toBeGreaterThanOrEqual(minCents);
  expect(
    cents,
    `${label} = ${cents} cents (${(cents / YUAN).toFixed(2)} 元) exceeds realistic ceiling ${maxYuan} 元`,
  ).toBeLessThanOrEqual(maxCents);
  // Guarantee the guard catches a 100x error in either direction.
  expect(
    cents / 100,
    `${label}: guard band [${minYuan}, ${maxYuan}] 元 too wide on low end to catch ÷100`,
  ).toBeLessThan(minCents);
  expect(
    cents * 100,
    `${label}: guard band [${minYuan}, ${maxYuan}] 元 too wide on high end to catch ×100`,
  ).toBeGreaterThan(maxCents);
}

const G2_BANDS: readonly CountyG2Size[] = [40, 150, 300];

const UTILITY_AND_WASTE_GOODS = new Set(['电', '水', '运输服务', '垃圾']);
const STAPLE_FOOD_GOODS = new Set([
  '稻谷',
  '小麦',
  '蔬菜',
  '大豆',
  '生猪',
  '鸡蛋',
  '大米',
  '面粉',
  '挂面',
  '食用油',
  '豆腐',
  '猪肉',
  '熟食',
  '一碗面',
  '鱼',
]);
const DAILY_AND_FARM_INPUT_GOODS = new Set([
  '包装耗材',
  '饲料',
  '钢材',
  '柴油',
  '种子',
  '棉花',
  '五金件',
  '棉布',
  '日化用品',
  '日用品',
  '药品',
]);
const MEAL_AND_SERVICE_GOODS = new Set([
  '茶水',
  '酒水',
  '理发',
  '职教课时',
  '球馆时段',
  '修理服务',
  '住宿',
  '一桌菜',
  '店铺租金',
  '茶叶',
  '白酒',
  '外部服务',
]);
const APPAREL_TOOLS_AND_BULK_MATERIALS = new Set([
  '黏土',
  '砂石',
  '成衣',
  '化肥',
  '鞋',
  '修缮耗材',
  '工具',
  '外部工业品',
]);
const HEAVY_MATERIALS_AND_DURABLES = new Set(['水泥', '砖', '原木', '家电', '家具', '板材']);

describe('money-cents-v1 realistic-magnitude CI guard', () => {
  test('pensions: default schedule, life-course port, and live county-g2 elder payout are in realistic yuan (100–160 元/月)', () => {
    expect(DEFAULT_PENSION_SCHEDULE.cohorts.length).toBeGreaterThanOrEqual(2);
    for (const cohort of DEFAULT_PENSION_SCHEDULE.cohorts) {
      expectRealisticYuan(`${cohort.cohortId}.baseAmount`, cohort.baseAmount, 50, 5_000);
      expectRealisticYuan(`${cohort.cohortId}.ageBonusPerYear`, cohort.ageBonusPerYear, 0.5, 100);
      expectRealisticYuan(`${cohort.cohortId}.maximumAgeBonus`, cohort.maximumAgeBonus, 10, 2_000);
      const atRetirement = pensionBenefitAmount(cohort, cohort.minimumAgeDays);
      const atAge85 = pensionBenefitAmount(cohort, 85 * 365);
      expectRealisticYuan(`${cohort.cohortId}@60yo`, atRetirement, 50, 5_000);
      expectRealisticYuan(`${cohort.cohortId}@85yo`, atAge85, 50, 5_000);
    }

    // Track P trigger port matches the same cents scale.
    const triggerPort = createPensionSchedulePort();
    const due = triggerPort.dueTransfers(
      {
        version: 'retirement-v1',
        residentId: 'r-check',
        retiredAt: 0,
        ageDays: 60 * 365,
        pensionScheduleId: 'pension-v2',
        status: 'retired',
      },
      0,
    );
    expect(due).toHaveLength(1);
    expectRealisticYuan('lifeCourseV2.pensionPort.default', due[0]!.amount, 50, 5_000);

    // Track V definition pension port returns realistic cents from DEFAULT_PENSION_SCHEDULE.
    const defPort = createDefinitionPensionPort();
    const defDue = defPort.dueTransfers(
      {
        version: 'retirement-v1',
        residentId: 'r-check',
        retiredAt: 0,
        ageDays: 60 * 365,
        pensionScheduleId: DEFAULT_PENSION_SCHEDULE.scheduleId,
        status: 'retired',
      },
      0,
    );
    expect(defDue).toHaveLength(1);
    expectRealisticYuan('visitors.pensionPort.default', defDue[0]!.amount, 50, 5_000);

    // Runtime county-g2 schedule adapter preserves realistic cents.
    const g2 = countyTownG2DefinitionFor(150);
    const runtimeSchedule = pensionScheduleForTerms(g2.w2!.lifeCourse);
    for (const cohort of runtimeSchedule.cohorts) {
      expectRealisticYuan(`county-g2:${cohort.cohortId}.baseAmount`, cohort.baseAmount, 50, 5_000);
    }

    // End-to-end live check: founding county-g2 (40) and advancing 1 hour posts realistic pensions
    // (120–160 元 per elder, NOT 1.20–1.60 元).
    const dir = mkdtempSync(join(tmpdir(), 'money-magnitude-pension-'));
    try {
      const manifest = createTownManifest({
        profile: 'county-g2',
        count: 40,
        seed: 'magnitude-guard',
        ...townV2LifeFeatures(1),
      });
      const runtime = new OpenSocietyRuntime(dir, manifest);
      try {
        const res = runtime.advanceTime(3_600_000, 'pension-check-1h');
        expect(res.ok).toBe(true);
        const pensionAmounts: number[] = [];
        forEachCommittedRecord(dir, (record) => {
          for (const event of record.worldEvents ?? []) {
            if (event.type === 'TransferSchedulePosted' && event.payload.kind === 'pension') {
              pensionAmounts.push(event.payload.amount);
            }
          }
        });
        expect(pensionAmounts.length).toBeGreaterThan(0);
        for (const amount of pensionAmounts) {
          expectRealisticYuan('county-g2:live-pension-posting', amount, 50, 5_000);
        }
      } finally {
        runtime.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('runtime defaults & domain policy caps are in realistic cents (not yuan)', () => {
    expectRealisticYuan(
      'RUNTIME_AGENT_REGISTRATION_INITIAL_BALANCE',
      RUNTIME_AGENT_REGISTRATION_INITIAL_BALANCE,
      10,
      5_000,
    );
    expectRealisticYuan(
      'DEFAULT_BIRTH_POLICY.gestationCostPerDay',
      DEFAULT_BIRTH_POLICY.gestationCostPerDay,
      0.5,
      40,
    );
    for (const [kind, cost] of Object.entries(WARD_CARE_COST_CENTS)) {
      expectRealisticYuan(`WARD_CARE_COST_CENTS.${kind}`, cost, 0.2, 15);
    }
    expectRealisticYuan(
      'RESIDENT_DRIVEN_PROVISION_POLICY.maxAmount',
      RESIDENT_DRIVEN_PROVISION_POLICY.maxAmount,
      10,
      2_000,
    );
    expectRealisticYuan(
      'PUBLIC_SERVICES_POLICY.maxWagePerHour',
      PUBLIC_SERVICES_POLICY.maxWagePerHour,
      50,
      20_000,
    );
    expectRealisticYuan(
      'PUBLIC_SERVICES_POLICY.maxCareFeePerHour',
      PUBLIC_SERVICES_POLICY.maxCareFeePerHour,
      20,
      10_000,
    );
    expectRealisticYuan('PUBLIC_TRANSIT_POLICY.maxFare', PUBLIC_TRANSIT_POLICY.maxFare, 10, 5_000);
    expectRealisticYuan(
      'PUBLIC_TRANSIT_POLICY.costPerSeatSpeed',
      PUBLIC_TRANSIT_POLICY.costPerSeatSpeed,
      0.1,
      20,
    );
    expectRealisticYuan(
      'TOWN_COURTS_POLICY.bounds.filingFee.max',
      TOWN_COURTS_POLICY.bounds.filingFee.max,
      50,
      20_000,
    );
    expectRealisticYuan(
      'TOWN_COURTS_POLICY.bounds.maxOrderedPayment.max',
      TOWN_COURTS_POLICY.bounds.maxOrderedPayment.max,
      500,
      200_000,
    );
    expectRealisticYuan(
      'PUBLIC_OFFICES_POLICY.maxSalaryPerDay',
      PUBLIC_OFFICES_POLICY.maxSalaryPerDay,
      100,
      50_000,
    );
    expectRealisticYuan(
      'TOWN_LOGISTICS_POLICY.bounds.baseFee.max',
      TOWN_LOGISTICS_POLICY.bounds.baseFee.max,
      10,
      5_000,
    );
    expectRealisticYuan(
      'COMMON_ACCOUNTS_POLICY.maxTransfer',
      COMMON_ACCOUNTS_POLICY.maxTransfer,
      100_000,
      50_000_000,
    );
    expectRealisticYuan(
      'COMMON_ACCOUNTS_POLICY.maxBalance',
      COMMON_ACCOUNTS_POLICY.maxBalance,
      100_000_000,
      50_000_000_000,
    );
  });

  test('county-g2 (40 / 150 / 300): wages, rents, prices, taxes, fees and public finance stay in realistic bands', () => {
    for (const size of G2_BANDS) {
      const def = countyTownG2DefinitionFor(size);
      const opening = countyG2Opening(size, def.gen2!.opening!.seed);
      const tag = `county-g2(${size})`;
      expect(def.money).toBe(MONEY_UNIT);

      // 1. Wages (daily occupation anchors, opening employment contracts, elected office pay)
      for (const occ of def.society.occupations.occupations) {
        expectRealisticYuan(`${tag}.occupation.${occ.name}`, occ.baseWage, 30, 2_000);
      }
      for (const contract of opening.employmentContracts) {
        expectRealisticYuan(
          `${tag}.contract.${contract.contractId}`,
          contract.dailyWage,
          30,
          2_000,
        );
      }
      for (const office of def.institutions.offices ?? []) {
        expectRealisticYuan(
          `${tag}.office.${office.id}.salaryPerDay`,
          office.salaryPerDay,
          10,
          1_000,
        );
      }

      // 2. Rents (household residential rent, opening tenancies, enterprise land leases, district monitoring rents)
      for (const hh of opening.households) {
        expectRealisticYuan(
          `${tag}.household.${hh.householdId}.monthlyRent`,
          hh.monthlyRent,
          100,
          10_000,
        );
      }
      for (const tenancy of def.gen2?.tenure?.tenancies ?? []) {
        expectRealisticYuan(
          `${tag}.tenancy.${tenancy.id}.monthlyRent`,
          tenancy.monthlyRent,
          100,
          9_000,
        );
      }
      for (const lease of def.w1?.land.leases ?? []) {
        if (lease.use === 'production') {
          expectRealisticYuan(`${tag}.lease.${lease.leaseId}`, lease.rentPerPeriod, 50, 9_000);
        } else {
          expectRealisticYuan(`${tag}.lease.${lease.leaseId}`, lease.rentPerPeriod, 100, 10_000);
        }
      }
      for (const fact of def.w3?.districts?.openingRents ?? []) {
        expectRealisticYuan(`${tag}.openingRent.${fact.factId}`, fact.monthlyRent, 100, 10_000);
      }

      // 3. Prices (port goods, passers-by meal/lodging caps, presence services, loss replacement values)
      for (const good of def.w1?.port.goods ?? []) {
        const price = good.path.referencePrice;
        if (UTILITY_AND_WASTE_GOODS.has(good.commodity)) {
          expectRealisticYuan(`${tag}.port.${good.commodity}`, price, 0.1, 10);
        } else if (STAPLE_FOOD_GOODS.has(good.commodity)) {
          expectRealisticYuan(`${tag}.port.${good.commodity}`, price, 1, 100);
        } else if (DAILY_AND_FARM_INPUT_GOODS.has(good.commodity)) {
          expectRealisticYuan(`${tag}.port.${good.commodity}`, price, 1, 100);
        } else if (MEAL_AND_SERVICE_GOODS.has(good.commodity)) {
          expectRealisticYuan(`${tag}.port.${good.commodity}`, price, 2, 200);
        } else if (APPAREL_TOOLS_AND_BULK_MATERIALS.has(good.commodity)) {
          expectRealisticYuan(`${tag}.port.${good.commodity}`, price, 20, 1_500);
        } else if (HEAVY_MATERIALS_AND_DURABLES.has(good.commodity)) {
          expectRealisticYuan(`${tag}.port.${good.commodity}`, price, 100, 5_000);
        } else {
          // Any newly added commodity still gets a tight <100x band (update tier sets if out of range).
          expectRealisticYuan(`${tag}.port.${good.commodity}`, price, 5, 450);
        }
      }
      for (const meal of def.gen2?.passersBy?.meals ?? []) {
        for (const item of meal.menu) {
          expectRealisticYuan(`${tag}.passersBy.${item.commodity}`, item.maxUnitPrice, 5, 1_000);
        }
      }
      for (const svc of def.w2?.presenceService.services ?? []) {
        expectRealisticYuan(`${tag}.presence.${svc.serviceId}`, svc.price, 2, 500);
      }
      for (const [commodity, repl] of Object.entries(
        def.w2b?.loss?.replacementPriceByCommodity ?? {},
      )) {
        expectRealisticYuan(`${tag}.lossReplacement.${commodity}`, repl, 2, 180);
      }

      // 4. Taxes, fees, utilities, healthcare, education, transfers & capital
      for (const bracket of def.society.tax.incomeTaxBrackets) {
        if (bracket.upToAmount !== null) {
          expectRealisticYuan(`${tag}.incomeTax.upToAmount`, bracket.upToAmount, 100, 9_000);
        }
      }
      for (const item of def.w2?.sectorTax.items ?? []) {
        if (item.threshold > 0) {
          expectRealisticYuan(
            `${tag}.sectorTax.${item.industryTag}.threshold`,
            item.threshold,
            100,
            5_000,
          );
        }
      }
      expectRealisticYuan(`${tag}.agreements.filingFee`, def.gen2!.agreements!.filingFee, 5, 500);
      expectRealisticYuan(
        `${tag}.property.registrationFee`,
        def.w3!.property!.registrationFee,
        5,
        500,
      );
      expectRealisticYuan(
        `${tag}.permits.changeOfUseFee`,
        def.w3!.permits!.changeOfUseFee,
        10,
        1_000,
      );
      expectRealisticYuan(
        `${tag}.composite.registrationFee`,
        def.w3!.composite!.registrationFee,
        10,
        1_000,
      );
      expectRealisticYuan(`${tag}.patents.filingFee`, def.w3!.patents!.filingFee, 20, 2_000);
      expectRealisticYuan(`${tag}.insurance.fixedFee`, def.w2b!.insurance!.fixedFee, 10, 1_000);
      expectRealisticYuan(
        `${tag}.insurance.defaultDeductible`,
        def.w2b!.insurance!.defaultDeductible,
        20,
        2_000,
      );
      expectRealisticYuan(
        `${tag}.meteredAccess.defaultDeposit`,
        def.w2b!.meteredAccess!.defaultDeposit,
        10,
        1_000,
      );

      for (const line of def.w3?.transit?.lines ?? []) {
        expectRealisticYuan(`${tag}.transit.${line.lineId}.fare`, line.farePerSegment, 0.5, 20);
      }
      for (const tariff of def.w3?.districts?.utilityLaw?.tariffs ?? []) {
        expectRealisticYuan(
          `${tag}.utility.${tariff.carrier}.metered`,
          tariff.meteredUnitPrice,
          0.1,
          20,
        );
        expectRealisticYuan(
          `${tag}.utility.${tariff.carrier}.flatMonthly`,
          tariff.flatMonthlyPrice,
          10,
          1_000,
        );
        expectRealisticYuan(
          `${tag}.utility.${tariff.carrier}.outside`,
          tariff.outsideUnitPrice,
          0.5,
          50,
        );
      }

      // Clinic hourly consultation cost (0.12 cents/sec = 4.32 元/hour) & education tuition
      expectRealisticYuan(
        `${tag}.clinic.perHour`,
        def.society.healthcare.treatmentCost.currencyCostPerSecond * 3_600,
        0.5,
        100,
      );
      expectRealisticYuan(
        `${tag}.education.investment.perHour`,
        def.society.education.investment.currencyCostPerHour,
        0.5,
        50,
      );
      for (const [lvl, tuition] of Object.entries(
        def.society.education.system.levelTuitionPerHour,
      )) {
        expectRealisticYuan(`${tag}.education.levelTuition.${lvl}`, tuition, 5, 500);
      }

      // Transfers (superior grants & household remittances)
      for (const rule of def.w1?.transfers.rules ?? []) {
        if (rule.perCapita !== undefined) {
          expectRealisticYuan(
            `${tag}.transfer.${rule.ruleId}.perCapita`,
            rule.perCapita,
            50,
            5_000,
          );
        }
        if (rule.perOffice !== undefined) {
          expectRealisticYuan(
            `${tag}.transfer.${rule.ruleId}.perOffice`,
            rule.perOffice,
            1_000,
            100_000,
          );
        }
        if (rule.fixedAmount !== undefined) {
          expectRealisticYuan(
            `${tag}.transfer.${rule.ruleId}.fixedAmount`,
            rule.fixedAmount,
            100,
            10_000,
          );
        }
      }

      // Capital & credit limits
      expectRealisticYuan(
        `${tag}.enterprise.minimumInitialCapital`,
        def.enterprise.firms.minimumInitialCapital,
        200,
        15_000,
      );
      expectRealisticYuan(
        `${tag}.credit.baseLoanLimit`,
        def.credit.bank.baseLoanLimit,
        5_000,
        400_000,
      );

      // Fishbowl opening obligations & reference incomes
      for (const ob of def.gen2?.circumstances?.obligations ?? []) {
        expectRealisticYuan(`${tag}.obligation.${ob.contractId}`, ob.principal, 100, 9_000);
      }
      for (const inc of def.gen2?.circumstances?.referenceIncomes ?? []) {
        expectRealisticYuan(`${tag}.refIncome.${inc.residentId}`, inc.monthlyIncome, 200, 18_000);
      }
      for (const dispute of def.gen2?.circumstances?.disputes ?? []) {
        expectRealisticYuan(`${tag}.dispute.${dispute.id}`, dispute.amount, 50, 4_500);
      }
    }
  });

  test('all other shipped TownDefinitions (v0, county-v1/v2/v3, metro-v4, civ-v5) pass realistic-magnitude checks', () => {
    const civ = civV5MemberDefinitions();
    const countyAndMetro: readonly (readonly [string, TownDefinition])[] = [
      ['county-v1', COUNTY_TOWN_2024_DEFINITION],
      ['county-v2', COUNTY_TOWN_2024_V2_DEFINITION],
      ['county-v3', COUNTY_TOWN_2024_V3_DEFINITION],
      ['metro-v4', metroTownV4DefinitionFor(500)],
      ...Object.entries(civ).map(([k, d]) => [`civ-v5-${k}`, d] as const),
    ];

    for (const [name, def] of countyAndMetro) {
      expect(def.money).toBe(MONEY_UNIT);
      for (const occ of def.society.occupations.occupations) {
        expectRealisticYuan(`${name}.occupation.${occ.name}`, occ.baseWage, 30, 2_000);
      }
      for (const bracket of def.society.tax.incomeTaxBrackets) {
        if (bracket.upToAmount !== null) {
          expectRealisticYuan(`${name}.incomeTax.upToAmount`, bracket.upToAmount, 100, 10_000);
        }
      }
      for (const line of def.w3?.transit?.lines ?? []) {
        expectRealisticYuan(`${name}.transit.${line.lineId}.fare`, line.farePerSegment, 0.5, 20);
      }
      for (const tariff of def.w3?.districts?.utilityLaw?.tariffs ?? []) {
        expectRealisticYuan(
          `${name}.utility.${tariff.carrier}.metered`,
          tariff.meteredUnitPrice,
          0.1,
          20,
        );
        expectRealisticYuan(
          `${name}.utility.${tariff.carrier}.flatMonthly`,
          tariff.flatMonthlyPrice,
          10,
          1_000,
        );
      }
      expectRealisticYuan(
        `${name}.enterprise.minimumInitialCapital`,
        def.enterprise.firms.minimumInitialCapital,
        100,
        50_000,
      );
      expectRealisticYuan(
        `${name}.credit.baseLoanLimit`,
        def.credit.bank.baseLoanLimit,
        1_000,
        500_000,
      );
    }

    // v0 baseline checks (wages, pensionPerHour, transit, courts, offices, healthcare, tuition)
    expect(TOWN_DEFINITION_V0.money).toBe(MONEY_UNIT);
    for (const occ of TOWN_DEFINITION_V0.society.occupations.occupations) {
      expectRealisticYuan(`v0.occupation.${occ.name}`, occ.baseWage, 50, 5_000);
    }
    expectRealisticYuan(
      'v0.townLifecycle.pensionPerHour',
      TOWN_DEFINITION_V0.features.townLifecycle!.pensionPerHour,
      0.2,
      50,
    );
    expectRealisticYuan(
      'v0.courts.filingFee',
      TOWN_DEFINITION_V0.institutions.courts!.filingFee,
      1,
      500,
    );
    expectRealisticYuan('v0.transit.fare', TOWN_DEFINITION_V0.institutions.transit!.fare, 0.5, 100);
    for (const office of TOWN_DEFINITION_V0.institutions.offices ?? []) {
      expectRealisticYuan(`v0.office.${office.id}.salaryPerDay`, office.salaryPerDay, 5, 1_000);
    }
    expectRealisticYuan(
      'v0.healthcare.perHour',
      TOWN_DEFINITION_V0.society.healthcare.treatmentCost.currencyCostPerSecond * 3_600,
      5,
      1_000,
    );
    expectRealisticYuan(
      'v0.education.investment.perHour',
      TOWN_DEFINITION_V0.society.education.investment.currencyCostPerHour,
      2,
      150,
    );
  });

  test('guard self-check: 100x under-scaled (yuan) or over-scaled values always trip the assertion', () => {
    const base = DEFAULT_PENSION_SCHEDULE.cohorts[0]!.baseAmount;
    expect(() => expectRealisticYuan('pension-in-yuan', base / 100, 50, 4_500)).toThrow();
    expect(() => expectRealisticYuan('pension-double-cents', base * 100, 50, 4_500)).toThrow();
  });
});
