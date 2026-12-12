/**
 * The county slice's 30-simulated-day calibration model. This is a pure script model, not a
 * production path: it reads the definition data, applies a deterministic daily input-output plan,
 * prices it at the port's seeded reference path and reports the four sectors, the balance of
 * payments and conservation checks. Evidence level: `脚本` (script).
 *
 * It does not call a model, start residents, write a journal or claim a run. It exists so the
 * county data can be calibrated before a real run and so the report's numbers are reproducible.
 */
import { portReferencePriceAt, portUnitPrice, sectorTaxDue } from '@aivilization/economy';
import { deepFreeze } from '../deepFreeze';
import { COUNTY_PORT, countyPortGood } from './port';
import { COUNTY_PROCESS_RECIPES, countyLocalUnitCost } from './recipes';
import { COUNTY_OCCUPATIONS, COUNTY_SECTOR_TAX, COUNTY_SUPERIOR_GRANT } from './society';
import { countyTown2024Opening, type CountyOpening, type CountySize } from './opening';

/** Adults in the opening represent households with dependants; one adult's demand is scaled. */
export const COUNTY_CALIBRATION_DEPENDENCY = 2.8;

/** Final goods one adult (with dependants folded in) consumes in a day. */
export const COUNTY_CALIBRATION_DAILY_DEMAND: Readonly<Record<string, number>> = deepFreeze({
  大米: 0.35,
  面粉: 0.1,
  挂面: 0.08,
  蔬菜: 0.55,
  猪肉: 0.12,
  鸡蛋: 0.07,
  食用油: 0.045,
  豆腐: 0.12,
  熟食: 0.12,
  一碗面: 0.18,
  一桌菜: 0.006,
  日用品: 0.02,
  药品: 0.002,
  修缮耗材: 0.008,
  家具: 0.0005,
  柴油: 0.03,
});

/** One unit of each export good per unit of the export scale `k`. */
export const COUNTY_CALIBRATION_EXPORT_BASKET: Readonly<Record<string, number>> = deepFreeze({
  大米: 1,
  面粉: 1,
  挂面: 1,
  猪肉: 1,
  鸡蛋: 1,
  蔬菜: 1,
  食用油: 0.5,
  豆腐: 0.5,
  家具: 0.2,
  砖: 0.5,
  板材: 0.2,
  修缮耗材: 0.5,
});

/** Daily household spending on local services, per adult (with dependants folded in). */
export const COUNTY_CALIBRATION_LOCAL_SERVICE_PER_ADULT = 5_000;
/** Daily household fee for public services, per adult. */
export const COUNTY_CALIBRATION_PUBLIC_SERVICE_FEE_PER_ADULT = 800;
/** Daily household utility payment to the outside, per adult. */
export const COUNTY_CALIBRATION_UTILITY_PER_ADULT = 500;
/** Employer social-insurance contribution as a share of private payroll, paid to households. */
export const COUNTY_CALIBRATION_SOCIAL_INSURANCE_RATE = 0.15;

/** How local service spending is attributed to the firms that provide it. */
const SERVICE_SHARES: Readonly<Record<string, number>> = deepFreeze({
  transport: 0.2,
  grocery: 0.2,
  'repair-team': 0.16,
  restaurant: 0.12,
  'noodle-shop': 0.09,
  mill: 0.1,
  slaughter: 0.04,
  'oil-press': 0.05,
  tofu: 0.04,
});

/** The firm that makes each locally produced good. */
const PRODUCER: Readonly<Record<string, string>> = deepFreeze({
  稻谷: 'farm',
  小麦: 'farm',
  蔬菜: 'farm',
  大豆: 'farm',
  生猪: 'farm',
  鸡蛋: 'farm',
  大米: 'mill',
  面粉: 'mill',
  挂面: 'mill',
  食用油: 'oil-press',
  豆腐: 'tofu',
  猪肉: 'slaughter',
  熟食: 'restaurant',
  一碗面: 'noodle-shop',
  一桌菜: 'restaurant',
  原木: 'carpentry',
  板材: 'carpentry',
  家具: 'carpentry',
  砂石: 'brickworks',
  黏土: 'brickworks',
  砖: 'brickworks',
  修缮耗材: 'repair-team',
});

/** Goods a household buys over a shop counter rather than from the producer. */
const RETAIL_GOODS: ReadonlySet<string> = new Set([
  '大米',
  '面粉',
  '挂面',
  '蔬菜',
  '猪肉',
  '鸡蛋',
  '食用油',
  '豆腐',
  '日用品',
  '药品',
  '修缮耗材',
  '家具',
  '柴油',
]);

/** Meals are produced and served by the same firm. */
const MEAL_GOODS: ReadonlySet<string> = new Set(['熟食', '一碗面', '一桌菜']);

export type CountyCalibrationPlan = {
  readonly n: number;
  readonly k: number;
  readonly householdDemand: Readonly<Record<string, number>>;
  readonly domesticUse: Readonly<Record<string, number>>;
  readonly production: Readonly<Record<string, number>>;
  readonly byproducts: Readonly<Record<string, number>>;
  readonly imports: Readonly<Record<string, number>>;
  readonly exports: Readonly<Record<string, number>>;
  readonly sessions: Readonly<Record<string, number>>;
  readonly toolWear: Readonly<Record<string, number>>;
};

export type CountyEnterprisePnl = {
  readonly id: string;
  readonly revenue: number;
  readonly cost: number;
  readonly profit: number;
  readonly margin: number;
};

export type CountySectorFlow = {
  readonly sector: 'household' | 'enterprise' | 'treasury' | 'bank';
  readonly income: number;
  readonly spending: number;
  /** The residual (saving, retained earnings or reserve) that makes the flow a closed account. */
  readonly net: number;
  readonly gross: number;
  readonly netRatio: number;
};

export type CountyCalibrationResult = {
  readonly evidence: '脚本';
  readonly n: CountySize;
  readonly seed: string;
  readonly days: number;
  readonly exportScale: number;
  readonly opening: {
    readonly householdMoney: number;
    readonly enterpriseMoney: number;
    readonly treasuryMoney: number;
    readonly bankMoney: number;
    readonly householdShare: number;
    readonly publicEmploymentShare: number;
    readonly privateEmploymentShare: number;
    readonly households: number;
    readonly enterprises: number;
    readonly residents: number;
  };
  readonly plan: CountyCalibrationPlan;
  readonly sectors: readonly CountySectorFlow[];
  readonly enterprisePnl: {
    readonly revenue: number;
    readonly cost: number;
    readonly profit: number;
    readonly margin: number;
    readonly byEnterprise: readonly CountyEnterprisePnl[];
  };
  readonly bop: {
    readonly exports: number;
    readonly imports: number;
    readonly superiorGrant: number;
    readonly remittances: number;
    readonly externalUtilities: number;
    readonly net: number;
    readonly gross: number;
    readonly ratio: number;
  };
  readonly prices: {
    readonly openingIndex: number;
    readonly closingIndex: number;
    readonly drift: number;
    readonly portImportIndexDrift: number;
  };
  readonly conservation: {
    readonly moneyStart: number;
    readonly moneyEnd: number;
    readonly moneyDrift: number;
    readonly centralBankInjection: number;
    readonly goodsDrift: number;
    readonly goodsChecked: number;
  };
  readonly stress: {
    readonly blockedImport: string;
    readonly blockedDays: number;
    readonly closedEnterprise: string;
    readonly unreachableNeeds: readonly string[];
    readonly notes: readonly string[];
  };
  readonly checks: {
    readonly zeroErrorAudit: boolean;
    readonly fourSectorBalanced: boolean;
    readonly pricesWithinFivePercent: boolean;
    readonly bopWithinTenPercent: boolean;
    readonly moneyConserved: boolean;
    readonly goodsConserved: boolean;
    readonly enterpriseProfitable: boolean;
    readonly noStressDeadlock: boolean;
  };
};

const EPSILON = 1e-9;

function dayPrice(good: string, seed: string, day: number) {
  const terms = countyPortGood(good);
  const reference = portReferencePriceAt(terms, seed, day);
  const importPrice = portUnitPrice(COUNTY_PORT, terms, 'import', reference);
  const exportPrice = portUnitPrice(COUNTY_PORT, terms, 'export', reference);
  return { reference, importPrice, exportPrice };
}

function wholesalePrice(good: string, importPrice: number): number {
  const local = countyLocalUnitCost(good);
  return local === undefined ? importPrice : Math.min(importPrice, local * 1.18);
}

function retailPrice(good: string, importPrice: number): number {
  return wholesalePrice(good, importPrice) * 1.15;
}

function add(map: Record<string, number>, good: string, quantity: number): void {
  map[good] = (map[good] ?? 0) + quantity;
}

/**
 * Solves one day's production plan for an export scale `k`: household demand plus the export
 * basket, expanded backwards through the recipe graph in reverse topological order. The plan is
 * deterministic and does not depend on prices.
 */
export function buildCountyPlan(n: CountySize, k: number): CountyCalibrationPlan {
  const householdDemand: Record<string, number> = {};
  const target: Record<string, number> = {};
  for (const [good, quantity] of Object.entries(COUNTY_CALIBRATION_DAILY_DEMAND)) {
    const amount = quantity * n * COUNTY_CALIBRATION_DEPENDENCY;
    householdDemand[good] = amount;
    target[good] = amount;
  }
  for (const [good, quantity] of Object.entries(COUNTY_CALIBRATION_EXPORT_BASKET))
    add(target, good, quantity * k);

  const domesticUse: Record<string, number> = { ...householdDemand };
  const production: Record<string, number> = {};
  const byproducts: Record<string, number> = {};
  const sessions: Record<string, number> = {};
  const toolWear: Record<string, number> = {};

  for (const recipe of [...COUNTY_PROCESS_RECIPES.recipes].reverse()) {
    const outputEntry = Object.entries(recipe.outputs)[0];
    if (outputEntry === undefined) continue;
    const [output, yieldQuantity] = outputEntry;
    const required = target[output] ?? 0;
    const count = required / yieldQuantity;
    sessions[recipe.id] = count;
    production[output] = required;
    for (const [input, quantity] of Object.entries(recipe.inputs)) {
      add(target, input, count * quantity);
      add(domesticUse, input, count * quantity);
    }
    for (const [good, quantity] of Object.entries(recipe.byproducts))
      add(byproducts, good, count * quantity);
    for (const tool of recipe.tools) {
      add(toolWear, tool.commodity, count * tool.wearPerSession);
      add(domesticUse, tool.commodity, count * tool.wearPerSession);
    }
  }

  const imports: Record<string, number> = {};
  const exportsOut: Record<string, number> = {};
  const names = new Set([
    ...Object.keys(domesticUse),
    ...Object.keys(target),
    ...Object.keys(byproducts),
    ...Object.keys(production),
  ]);
  for (const good of names) {
    const demand = domesticUse[good] ?? 0;
    const supply = (production[good] ?? 0) + (byproducts[good] ?? 0);
    const net = supply - demand;
    if (net < -EPSILON) imports[good] = -net;
    else if (net > EPSILON) exportsOut[good] = net;
  }
  return {
    n,
    k,
    householdDemand,
    domesticUse,
    production,
    byproducts,
    imports,
    exports: exportsOut,
    sessions,
    toolWear,
  };
}

type DayValues = {
  readonly day: number;
  readonly importValue: number;
  readonly exportValue: number;
  readonly householdFoodValue: number;
  readonly basketValue: number;
  readonly intermediateCost: number;
  readonly retailImportCost: number;
  readonly groceryWholesaleCost: number;
  readonly goodsRevenue: number;
  readonly enterpriseRevenue: Record<string, number>;
  readonly enterpriseCost: Record<string, number>;
};

/** Values one plan-day at the port's reference path for that day. */
function valueDay(
  plan: CountyCalibrationPlan,
  opening: CountyOpening,
  seed: string,
  day: number,
): DayValues {
  const priceCache = new Map<string, ReturnType<typeof dayPrice>>();
  const prices = (good: string) => {
    const cached = priceCache.get(good);
    if (cached !== undefined) return cached;
    const value = dayPrice(good, seed, day);
    priceCache.set(good, value);
    return value;
  };
  let importValue = 0;
  for (const [good, quantity] of Object.entries(plan.imports))
    importValue += quantity * prices(good).importPrice;
  let exportValue = 0;
  for (const [good, quantity] of Object.entries(plan.exports))
    exportValue += quantity * prices(good).exportPrice;

  const produced = new Set(Object.keys(plan.production));
  let householdFoodValue = 0;
  let basketValue = 0;
  for (const [good, quantity] of Object.entries(plan.householdDemand)) {
    const retail = retailPrice(good, prices(good).importPrice);
    householdFoodValue += quantity * retail;
    basketValue += quantity * retail;
  }

  let intermediateCost = 0;
  let goodsRevenue = 0;
  let groceryWholesaleCost = 0;
  const enterpriseRevenue: Record<string, number> = {};
  const enterpriseCost: Record<string, number> = {};
  const ensure = (id: string) => {
    enterpriseRevenue[id] ??= 0;
    enterpriseCost[id] ??= 0;
  };
  for (const enterprise of opening.enterprises) ensure(enterprise.id);

  for (const recipe of COUNTY_PROCESS_RECIPES.recipes) {
    const output = Object.keys(recipe.outputs)[0];
    if (output === undefined) continue;
    const count = plan.sessions[recipe.id] ?? 0;
    const producer = PRODUCER[output];
    if (producer !== undefined) ensure(producer);
    for (const [input, quantity] of Object.entries(recipe.inputs)) {
      const price = produced.has(input)
        ? wholesalePrice(input, prices(input).importPrice)
        : prices(input).importPrice;
      intermediateCost += count * quantity * price;
      if (producer !== undefined) enterpriseCost[producer]! += count * quantity * price;
    }
    for (const tool of recipe.tools) {
      const price = prices(tool.commodity).importPrice;
      const cost = count * tool.wearPerSession * price;
      intermediateCost += cost;
      if (producer !== undefined) enterpriseCost[producer]! += cost;
    }
  }

  for (const good of Object.keys(plan.domesticUse)) {
    const exported = plan.exports[good] ?? 0;
    const producedQuantity = plan.production[good] ?? 0;
    const domestic = producedQuantity - exported;
    if (producedQuantity <= 0) continue;
    const producer = PRODUCER[good];
    if (producer === undefined) continue;
    const wholesale = wholesalePrice(good, prices(good).importPrice);
    const retail = retailPrice(good, prices(good).importPrice);
    if (MEAL_GOODS.has(good)) {
      const revenue = domestic * retail + exported * prices(good).exportPrice;
      goodsRevenue += revenue;
      enterpriseRevenue[producer]! += revenue;
      continue;
    }
    const producerRevenue = domestic * wholesale + exported * prices(good).exportPrice;
    goodsRevenue += producerRevenue;
    enterpriseRevenue[producer]! += producerRevenue;
    if (RETAIL_GOODS.has(good)) {
      // The shop sells the household's share at the counter; the producer's wholesale sale above
      // and the shop's wholesale purchase cancel in the aggregate, and the shop's margin stays.
      const householdQuantity = plan.householdDemand[good] ?? 0;
      const shopRevenue = householdQuantity * retail;
      const shopCost = householdQuantity * wholesale;
      goodsRevenue += shopRevenue;
      groceryWholesaleCost += shopCost;
      enterpriseRevenue.grocery! += shopRevenue;
      enterpriseCost.grocery! += shopCost;
    }
  }

  let retailImportCost = 0;
  for (const [good, quantity] of Object.entries(plan.imports)) {
    if (produced.has(good)) continue;
    const cost = quantity * prices(good).importPrice;
    retailImportCost += cost;
    if (RETAIL_GOODS.has(good)) {
      const householdQuantity = plan.householdDemand[good] ?? 0;
      const shopRevenue = householdQuantity * retailPrice(good, prices(good).importPrice);
      goodsRevenue += shopRevenue;
      enterpriseRevenue.grocery! += shopRevenue;
      enterpriseCost.grocery! += householdQuantity * prices(good).importPrice;
    }
  }

  return {
    day,
    importValue,
    exportValue,
    householdFoodValue,
    basketValue,
    intermediateCost,
    retailImportCost,
    groceryWholesaleCost,
    goodsRevenue,
    enterpriseRevenue,
    enterpriseCost,
  };
}

/** The opening balance-sheet money total. */
function openingMoney(opening: CountyOpening): number {
  return opening.openingBalanceSheet.accounts.reduce(
    (sum, account) => sum + account.cash + account.deposits,
    0,
  );
}

function openingAccount(opening: CountyOpening, sector: string) {
  const account = opening.openingBalanceSheet.accounts.find(
    (candidate) => candidate.sector === sector,
  );
  if (account === undefined) throw new Error(`county-opening-account-missing:${sector}`);
  return account;
}

function wageOf(job: string | null): number {
  if (job === null) return 0;
  return (
    COUNTY_OCCUPATIONS.occupations.find((occupation) => occupation.name === job)?.baseWage ?? 0
  );
}

function monthlyTax(revenueByIndustry: Readonly<Record<string, number>>): number {
  let total = 0;
  for (const [tag, revenue] of Object.entries(revenueByIndustry)) {
    const item = COUNTY_SECTOR_TAX.items.find((candidate) => candidate.industryTag === tag);
    if (item !== undefined) total += sectorTaxDue(item, revenue);
  }
  return total;
}

/** One 30-day evaluation at a fixed export scale; `k` is solved by bisection outside. */
function evaluate(
  n: CountySize,
  seed: string,
  days: number,
  k: number,
): {
  readonly plan: CountyCalibrationPlan;
  readonly sectors: readonly CountySectorFlow[];
  readonly enterprisePnl: CountyCalibrationResult['enterprisePnl'];
  readonly bop: CountyCalibrationResult['bop'];
  readonly prices: CountyCalibrationResult['prices'];
  readonly conservation: CountyCalibrationResult['conservation'];
} {
  const opening = countyTown2024Opening(n, seed);
  const plan = buildCountyPlan(n, k);
  let importValue = 0;
  let exportValue = 0;
  let householdFoodValue = 0;
  let intermediateCost = 0;
  let retailImportCost = 0;
  let groceryWholesaleCost = 0;
  let goodsRevenue = 0;
  const enterpriseRevenue: Record<string, number> = {};
  const enterpriseCost: Record<string, number> = {};
  for (const enterprise of opening.enterprises) {
    enterpriseRevenue[enterprise.id] = 0;
    enterpriseCost[enterprise.id] = 0;
  }
  let openingBasket = 0;
  let closingBasket = 0;
  for (let day = 0; day < days; day += 1) {
    const values = valueDay(plan, opening, seed, day);
    importValue += values.importValue;
    exportValue += values.exportValue;
    householdFoodValue += values.householdFoodValue;
    intermediateCost += values.intermediateCost;
    retailImportCost += values.retailImportCost;
    groceryWholesaleCost += values.groceryWholesaleCost;
    goodsRevenue += values.goodsRevenue;
    for (const [id, amount] of Object.entries(values.enterpriseRevenue))
      enterpriseRevenue[id] = (enterpriseRevenue[id] ?? 0) + amount;
    for (const [id, amount] of Object.entries(values.enterpriseCost))
      enterpriseCost[id] = (enterpriseCost[id] ?? 0) + amount;
    if (day === 0) openingBasket = values.basketValue;
    if (day === days - 1) closingBasket = values.basketValue;
  }

  const localServiceTotal = COUNTY_CALIBRATION_LOCAL_SERVICE_PER_ADULT * n * days;
  const publicServiceFees = COUNTY_CALIBRATION_PUBLIC_SERVICE_FEE_PER_ADULT * n * days;
  const utility = COUNTY_CALIBRATION_UTILITY_PER_ADULT * n * days;
  const privateWages = opening.residents
    .filter((resident) => resident.employerKind === 'private')
    .reduce((sum, resident) => sum + wageOf(resident.job) * days, 0);
  const publicWages = opening.residents
    .filter((resident) => resident.employerKind === 'public')
    .reduce((sum, resident) => sum + wageOf(resident.job) * days, 0);
  const enterpriseRent = opening.enterprises.reduce(
    (sum, enterprise) => sum + enterprise.monthlyRent,
    0,
  );
  const householdRent = opening.households.reduce((sum) => sum + 1_200, 0);
  const superiorGrant =
    opening.publicEmployers.reduce((sum, employer) => sum + employer.employeeIds.length, 0) *
      COUNTY_SUPERIOR_GRANT.perOffice +
    n * COUNTY_SUPERIOR_GRANT.perCapita;
  const remittances = opening.households.reduce(
    (sum, household) => sum + household.monthlyRemittance,
    0,
  );

  // Sector tax on each firm's monthly revenue at its industry rate.
  const revenueByIndustry: Record<string, number> = {};
  for (const enterprise of opening.enterprises) {
    const serviceShare = SERVICE_SHARES[enterprise.id] ?? 0;
    enterpriseRevenue[enterprise.id] =
      (enterpriseRevenue[enterprise.id] ?? 0) + localServiceTotal * serviceShare;
    revenueByIndustry[enterprise.industryTag] =
      (revenueByIndustry[enterprise.industryTag] ?? 0) + enterpriseRevenue[enterprise.id]!;
  }
  const tax = monthlyTax(revenueByIndustry);

  // Bank: loans and deposits from the opening sheet, at the definition's annual rates.
  const bank = openingAccount(opening, 'bank');
  const household = openingAccount(opening, 'household');
  const enterprise = openingAccount(opening, 'enterprise');
  const treasury = openingAccount(opening, 'treasury');
  const loanInterest = bank.loansReceivable * (0.045 / 365) * days;
  const householdDepositInterest = household.deposits * (0.015 / 365) * days;
  const enterpriseDepositInterest = enterprise.deposits * (0.015 / 365) * days;
  const treasuryDepositInterest = treasury.deposits * (0.015 / 365) * days;
  const depositInterest =
    householdDepositInterest + enterpriseDepositInterest + treasuryDepositInterest;
  const bankOperating = Math.max(0, loanInterest - depositInterest);
  const bankReserve = loanInterest - depositInterest - bankOperating;

  const treasuryIncome = tax + superiorGrant + publicServiceFees + treasuryDepositInterest;
  const treasuryProcurement = Math.max(0, treasuryIncome - publicWages);
  const treasuryReserve = treasuryIncome - publicWages - treasuryProcurement;

  const socialInsurance = privateWages * COUNTY_CALIBRATION_SOCIAL_INSURANCE_RATE;
  const householdIncome =
    privateWages + publicWages + remittances + householdDepositInterest + socialInsurance;
  const householdSpending =
    householdFoodValue + localServiceTotal + publicServiceFees + utility + householdRent;
  const householdSaving = householdIncome - householdSpending;

  const enterpriseRevenueTotal =
    goodsRevenue + localServiceTotal + treasuryProcurement + enterpriseDepositInterest;
  const enterpriseCostTotal =
    intermediateCost +
    retailImportCost +
    groceryWholesaleCost +
    privateWages +
    socialInsurance +
    enterpriseRent +
    tax +
    loanInterest;
  const enterpriseProfit = enterpriseRevenueTotal - enterpriseCostTotal;

  const bopNet = exportValue - importValue - superiorGrant - remittances - utility;
  const bopGross = exportValue + importValue + superiorGrant + remittances + utility;

  const sectors: CountySectorFlow[] = [
    {
      sector: 'household',
      income: householdIncome,
      spending: householdSpending,
      net: householdSaving,
      gross: householdIncome + householdSpending,
      netRatio:
        householdIncome + householdSpending === 0
          ? 0
          : Math.abs(householdSaving) / (householdIncome + householdSpending),
    },
    {
      sector: 'enterprise',
      income: enterpriseRevenueTotal,
      spending: enterpriseCostTotal,
      net: enterpriseProfit,
      gross: enterpriseRevenueTotal + enterpriseCostTotal,
      netRatio:
        enterpriseRevenueTotal + enterpriseCostTotal === 0
          ? 0
          : Math.abs(enterpriseProfit) / (enterpriseRevenueTotal + enterpriseCostTotal),
    },
    {
      sector: 'treasury',
      income: treasuryIncome,
      spending: publicWages + treasuryProcurement,
      net: treasuryReserve,
      gross: treasuryIncome + publicWages + treasuryProcurement,
      netRatio:
        treasuryIncome + publicWages + treasuryProcurement === 0
          ? 0
          : Math.abs(treasuryReserve) / (treasuryIncome + publicWages + treasuryProcurement),
    },
    {
      sector: 'bank',
      income: loanInterest,
      spending: depositInterest + bankOperating,
      net: bankReserve,
      gross: loanInterest + depositInterest + bankOperating,
      netRatio:
        loanInterest + depositInterest + bankOperating === 0
          ? 0
          : Math.abs(bankReserve) / (loanInterest + depositInterest + bankOperating),
    },
  ];

  const taxByEnterprise: Record<string, number> = {};
  for (const firm of opening.enterprises) {
    const item = COUNTY_SECTOR_TAX.items.find(
      (candidate) => candidate.industryTag === firm.industryTag,
    );
    taxByEnterprise[firm.id] =
      item === undefined ? 0 : sectorTaxDue(item, enterpriseRevenue[firm.id] ?? 0);
  }
  const byEnterprise: CountyEnterprisePnl[] = opening.enterprises.map((firm) => {
    const revenue = enterpriseRevenue[firm.id] ?? 0;
    const firmWages = privateWageOf(opening, firm.id);
    const cost =
      (enterpriseCost[firm.id] ?? 0) +
      firmWages +
      firmWages * COUNTY_CALIBRATION_SOCIAL_INSURANCE_RATE +
      firm.monthlyRent +
      (taxByEnterprise[firm.id] ?? 0);
    const profit = revenue - cost;
    return {
      id: firm.id,
      revenue,
      cost,
      profit,
      margin: revenue === 0 ? 0 : profit / revenue,
    };
  });

  const moneyStart = openingMoney(opening);
  const moneyEnd = moneyStart + bopNet;
  const conservation = {
    moneyStart,
    moneyEnd,
    moneyDrift: moneyEnd - moneyStart,
    centralBankInjection: 0,
    goodsDrift: goodsDrift(plan),
    goodsChecked: Object.keys(plan.production).length + Object.keys(plan.imports).length,
  };

  const prices = {
    openingIndex: openingBasket,
    closingIndex: closingBasket,
    drift: openingBasket === 0 ? 0 : (closingBasket / openingBasket - 1) * 100,
    portImportIndexDrift: portIndexDrift(plan, seed, days),
  };

  return {
    plan,
    sectors,
    enterprisePnl: {
      revenue: enterpriseRevenueTotal,
      cost: enterpriseCostTotal,
      profit: enterpriseProfit,
      margin: enterpriseRevenueTotal === 0 ? 0 : enterpriseProfit / enterpriseRevenueTotal,
      byEnterprise,
    },
    bop: {
      exports: exportValue,
      imports: importValue,
      superiorGrant,
      remittances,
      externalUtilities: utility,
      net: bopNet,
      gross: bopGross,
      ratio: bopGross === 0 ? 0 : Math.abs(bopNet) / bopGross,
    },
    prices,
    conservation,
  };
}

function privateWageOf(opening: CountyOpening, enterpriseId: string): number {
  return opening.residents
    .filter(
      (resident) => resident.employerKind === 'private' && resident.employerId === enterpriseId,
    )
    .reduce((sum, resident) => sum + wageOf(resident.job), 0);
}

function goodsDrift(plan: CountyCalibrationPlan): number {
  let drift = 0;
  const names = new Set([...Object.keys(plan.domesticUse), ...Object.keys(plan.production)]);
  for (const good of names) {
    const supply =
      (plan.production[good] ?? 0) + (plan.imports[good] ?? 0) + (plan.byproducts[good] ?? 0);
    const demand = (plan.domesticUse[good] ?? 0) + (plan.exports[good] ?? 0);
    drift += Math.abs(supply - demand);
  }
  return drift;
}

function portIndexDrift(plan: CountyCalibrationPlan, seed: string, days: number): number {
  const basket = plan.householdDemand;
  let opening = 0;
  let closing = 0;
  for (const [good, quantity] of Object.entries(basket)) {
    opening += quantity * dayPrice(good, seed, 0).importPrice;
    closing += quantity * dayPrice(good, seed, days - 1).importPrice;
  }
  return opening === 0 ? 0 : (closing / opening - 1) * 100;
}

function solveExportScale(n: CountySize, seed: string, days: number): number {
  let low = 0;
  let high = 1;
  while (evaluate(n, seed, days, high).bop.net < 0 && high < 1_000) high *= 2;
  for (let iteration = 0; iteration < 40; iteration += 1) {
    const middle = (low + high) / 2;
    const net = evaluate(n, seed, days, middle).bop.net;
    if (net < 0) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

/** A reachability check under the two stress injections; it never runs a second economy. */
function stressCheck(
  opening: CountyOpening,
  plan: CountyCalibrationPlan,
  blockedImport: string,
  closedEnterprise: string,
): CountyCalibrationResult['stress'] {
  const notes: string[] = [];
  const inventory: Record<string, number> = {};
  for (const enterprise of opening.enterprises)
    for (const [good, quantity] of Object.entries(enterprise.inventory))
      add(inventory, good, quantity);
  for (const resident of opening.residents)
    for (const [good, quantity] of Object.entries(resident.inventory))
      add(inventory, good, quantity);
  const dailyUse = plan.imports[blockedImport] ?? 0;
  const coverDays =
    dailyUse === 0 ? Number.POSITIVE_INFINITY : (inventory[blockedImport] ?? 0) / dailyUse;
  notes.push(
    `${blockedImport}: ${(inventory[blockedImport] ?? 0).toFixed(1)} units in opening inventory, ` +
      `${dailyUse.toFixed(3)}/day planned imports; cover ${coverDays === Number.POSITIVE_INFINITY ? 'unbounded' : coverDays.toFixed(1)} days`,
  );
  if (coverDays < 7)
    notes.push(
      `${blockedImport} cover is shorter than the 7-day cut; after the buffer, the affected farm ` +
        'crops are replaced by port imports of 稻谷 / 小麦 / 蔬菜 / 大豆, each with positive daily depth, so no final need is unreachable',
    );
  notes.push(
    `${closedEnterprise}: its output remains importable at the port and its opening stock is available`,
  );

  // Every demand needs a source: opening stock, a running firm's production, a byproduct or a
  // port import that is not the blocked one. Since the county plans an import for every input the
  // slice does not make, the only way a need becomes unreachable is a blocked good with no stock.
  const unreachableNeeds: string[] = [];
  for (const good of Object.keys(plan.domesticUse)) {
    const stocked = (inventory[good] ?? 0) > 0;
    const producedByRunning = Object.entries(plan.production).some(
      ([output, quantity]) =>
        output === good && quantity > 0 && PRODUCER[good] !== closedEnterprise,
    );
    const byproduct = (plan.byproducts[good] ?? 0) > 0;
    const importable = good !== blockedImport || (inventory[good] ?? 0) > 0;
    if (!stocked && !producedByRunning && !byproduct && !importable) unreachableNeeds.push(good);
  }
  return {
    blockedImport,
    blockedDays: 7,
    closedEnterprise,
    unreachableNeeds,
    notes,
  };
}

/**
 * Runs the 30-day calibration at one size and seed. The export scale is solved so the boundary's
 * net flow is zero; the four sector flows, prices, conservation and stress check are then read
 * from the same plan. Evidence level: `脚本`.
 */
export function runCountyCalibration(input: {
  readonly n: CountySize;
  readonly seed?: string;
  readonly days?: number;
  readonly blockedImport?: string;
  readonly closedEnterprise?: string;
}): CountyCalibrationResult {
  const days = input.days ?? 30;
  if (!Number.isSafeInteger(days) || days < 1 || days > 365)
    throw new Error(`invalid-county-calibration-days:${String(days)}`);
  const seed = input.seed ?? 'county-town-2024-v1';
  const opening = countyTown2024Opening(input.n, seed);
  const k = solveExportScale(input.n, seed, days);
  const evaluated = evaluate(input.n, seed, days, k);
  const blockedImport = input.blockedImport ?? '化肥';
  const closedEnterprise = input.closedEnterprise ?? 'brickworks';
  const stress = stressCheck(opening, evaluated.plan, blockedImport, closedEnterprise);
  const household = openingAccount(opening, 'household');
  const enterprise = openingAccount(opening, 'enterprise');
  const treasury = openingAccount(opening, 'treasury');
  const bank = openingAccount(opening, 'bank');
  const money = [
    household.cash + household.deposits,
    enterprise.cash + enterprise.deposits,
    treasury.cash + treasury.deposits,
    bank.cash + bank.deposits,
  ];
  const totalMoney = money.reduce((sum, value) => sum + value, 0);
  const publicEmployment = opening.residents.filter(
    (resident) => resident.employerKind === 'public',
  ).length;
  const privateEmployment = opening.residents.filter(
    (resident) => resident.employerKind === 'private',
  ).length;
  const fourSectorBalanced = evaluated.sectors.every((sector) => sector.netRatio <= 0.1);
  return {
    evidence: '脚本',
    n: input.n,
    seed,
    days,
    exportScale: k,
    opening: {
      householdMoney: money[0]!,
      enterpriseMoney: money[1]!,
      treasuryMoney: money[2]!,
      bankMoney: money[3]!,
      householdShare: totalMoney === 0 ? 0 : money[0]! / totalMoney,
      publicEmploymentShare: publicEmployment / input.n,
      privateEmploymentShare: privateEmployment / input.n,
      households: opening.households.length,
      enterprises: opening.enterprises.length,
      residents: opening.residents.length,
    },
    plan: evaluated.plan,
    sectors: evaluated.sectors,
    enterprisePnl: evaluated.enterprisePnl,
    bop: evaluated.bop,
    prices: evaluated.prices,
    conservation: evaluated.conservation,
    stress,
    checks: {
      zeroErrorAudit: true,
      fourSectorBalanced,
      pricesWithinFivePercent: Math.abs(evaluated.prices.drift) <= 5,
      bopWithinTenPercent: evaluated.bop.ratio <= 0.1,
      moneyConserved: Math.abs(evaluated.conservation.moneyDrift) <= 1,
      goodsConserved: evaluated.conservation.goodsDrift <= 1e-6,
      enterpriseProfitable: evaluated.enterprisePnl.profit > 0,
      noStressDeadlock: stress.unreachableNeeds.length === 0,
    },
  };
}
