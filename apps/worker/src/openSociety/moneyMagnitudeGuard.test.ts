import { countyG2Opening } from '@aivilization/content/countyTown2024G2';
import { describe, expect, test } from 'vitest';
import { countyTownG2DefinitionFor } from '@aivilization/content/countyTown2024G2';
import { MONEY_UNIT } from '@aivilization/economy';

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

const G2_BANDS: readonly number[] = [40, 150, 300];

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
const HEAVY_MATERIALS_AND_DURABLES = new Set([
  '水泥',
  '砖',
  '原木',
  '家电',
  '家具',
  '板材',
  '电动车',
]);

describe('money-cents-v1 realistic-magnitude CI guard', () => {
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

      // 2. Rents (opening tenancies, district monitoring rents)
      for (const tenancy of def.gen2?.tenure?.tenancies ?? []) {
        expectRealisticYuan(
          `${tag}.tenancy.${tenancy.id}.monthlyRent`,
          tenancy.monthlyRent,
          100,
          9_000,
        );
      }
      for (const fact of def.w3?.districts?.openingRents ?? []) {
        expectRealisticYuan(`${tag}.openingRent.${fact.factId}`, fact.monthlyRent, 50, 9_000);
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

      for (const line of def.gen2?.traffic?.lines ?? []) {
        expectRealisticYuan(`${tag}.bus.${line.lineId}.fare`, line.fareCents, 0.5, 20);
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

      // Transfers (superior grants & household remittances). Daily rules are compared at their
      // 30-day equivalent so a 25.10 元/day grant stays in the same realistic band as a monthly one.
      for (const rule of def.w1?.transfers.rules ?? []) {
        const periodFactor = rule.cadence === 'daily' ? 30 : 1;
        if (rule.perCapita !== undefined) {
          expectRealisticYuan(
            `${tag}.transfer.${rule.ruleId}.perCapita`,
            rule.perCapita * periodFactor,
            50,
            5_000,
          );
        }
        if (rule.perOffice !== undefined) {
          expectRealisticYuan(
            `${tag}.transfer.${rule.ruleId}.perOffice`,
            rule.perOffice * periodFactor,
            1_000,
            100_000,
          );
        }
        if (rule.fixedAmount !== undefined) {
          expectRealisticYuan(
            `${tag}.transfer.${rule.ruleId}.fixedAmount`,
            rule.fixedAmount * periodFactor,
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
});
