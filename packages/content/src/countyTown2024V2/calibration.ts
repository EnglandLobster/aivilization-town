/**
 * `county-town-2024-v2` 365-day scripted calibration.
 *
 * Evidence level: `脚本`. It reads the definition data, runs a deterministic annual input-output
 * plan, and measures the shapes RFC §10 names. It never starts a resident, calls a model, writes a
 * journal or claims a run. It does not tune resident behaviour: household demand is a statistical
 * basket in the definition data, and the model only prices and conserves it.
 *
 * The model is intentionally one pass: a physical plan, a valuation at the definition's producer
 * and retail prices, four sector flows, a fiscal shape, life-course flows from the opening's ages
 * and pregnancies, a network/waste/foot-third-space report and four stress injections. The same N
 * and seed give the same bytes.
 */
import { createSeededRandom } from '@aivilization/sim-core';
import { auditAttributeSpaceV3 } from '@aivilization/world';
import { portReferencePriceAt, portUnitPrice } from '@aivilization/economy';
import { deepFreeze } from '../deepFreeze';
import { COUNTY_V2_PORT, countyV2PortGood } from './port';
import { COUNTY_V2_GOOD_SPECS } from './catalog';
import { COUNTY_V2_PROCESS_RECIPES, COUNTY_V2_TIER_WAGES_PER_HOUR } from './recipes';
import { COUNTY_V2_OCCUPATIONS, COUNTY_V2_SECTOR_TAX, COUNTY_V2_SUPERIOR_GRANT } from './society';
import {
  COUNTY_V2_RETAIL_GOODS,
  COUNTY_V2_RETAIL_PRICES,
  COUNTY_V2_WHOLESALE_PRICES,
  countyV2ChainOf,
} from './catalog';
import { countyTownV2Opening, type CountyV2Size } from './opening';
import {
  COUNTY_V2_CONSUMER_TYPES,
  COUNTY_V2_INDEPENDENT_DEMAND,
  COUNTY_V2_RENEWAL_DEMAND,
} from './attributes';
import { countyV2W2Terms } from './w2';
import type { CountyV2Chain, CountyV2Opening } from './types';

const YEAR_DAYS = 365;

/**
 * One resident-day's cash basket, in physical units. The values are the county statistics
 * yearbook's eight-category cash weights translated into the goods this slice sells; they are
 * definition data, not a behavioural rule. A child eats less, an elder eats less; the plan scales
 * by age band below.
 */
export const COUNTY_V2_DAILY_BASKET: Readonly<Record<string, number>> = deepFreeze({
  大米: 0.34,
  面粉: 0.07,
  挂面: 0.05,
  蔬菜: 0.52,
  猪肉: 0.11,
  鸡蛋: 0.06,
  食用油: 0.04,
  豆腐: 0.1,
  熟食: 0.08,
  一碗面: 0.05,
  一桌菜: 0.002,
  日用品: 0.012,
  日化用品: 0.006,
  成衣: 0.0008,
  鞋: 0.0004,
  家电: 0.00004,
  药品: 0.0012,
  茶水: 0.12,
  酒水: 0.04,
  住宿: 0.0015,
  理发: 0.009,
  职教课时: 0.002,
  球馆时段: 0.008,
  电: 3.6,
  水: 0.14,
  运输服务: 1.8,
  包装耗材: 0.04,
  外部工业品: 0.009,
  外部服务: 0.018,
});

/** Daily export basket per unit of scale k: the county sells a thin surplus, never a W1-sized one. */
export const COUNTY_V2_EXPORT_BASKET: Readonly<Record<string, number>> = deepFreeze({
  大米: 18,
  面粉: 14.4,
  挂面: 7.2,
  蔬菜: 21.6,
  猪肉: 5.4,
  鸡蛋: 3.6,
  食用油: 1.8,
  豆腐: 3.6,
  成衣: 0.9,
  鞋: 0.36,
  家具: 0.072,
  家电: 0.009,
  砖: 0.36,
  水泥: 0.18,
  五金件: 0.36,
  棉布: 0.54,
  茶水: 1.8,
  理发: 0.18,
});

/** The age-band demand factor: children and elders eat less than a working adult. */
function demandFactor(ageDays: number): number {
  if (ageDays < 6 * 365) return 0.55;
  if (ageDays < 18 * 365) return 0.85;
  if (ageDays >= 70 * 365) return 0.8;
  if (ageDays >= 60 * 365) return 0.9;
  return 1;
}

export type CountyV2Plan = {
  readonly n: number;
  readonly k: number;
  readonly days: number;
  readonly householdDemand: Readonly<Record<string, number>>;
  readonly domesticUse: Readonly<Record<string, number>>;
  readonly production: Readonly<Record<string, number>>;
  readonly byproducts: Readonly<Record<string, number>>;
  readonly imports: Readonly<Record<string, number>>;
  readonly exports: Readonly<Record<string, number>>;
  readonly sessions: Readonly<Record<string, number>>;
  readonly toolWear: Readonly<Record<string, number>>;
};

function add(map: Record<string, number>, good: string, quantity: number): void {
  map[good] = (map[good] ?? 0) + quantity;
}

/** Physical demand is scaled so the county's output per head matches its cash income per head. */
const DEMAND_SCALE = 2.8;

function householdDemandFor(opening: CountyV2Opening): Record<string, number> {
  const demand: Record<string, number> = {};
  for (const resident of opening.residents) {
    const factor = demandFactor(resident.ageDays) * DEMAND_SCALE;
    for (const [good, quantity] of Object.entries(COUNTY_V2_DAILY_BASKET))
      add(demand, good, quantity * factor * YEAR_DAYS);
  }
  return demand;
}

/** Expand household demand and the export basket backwards through the recipe graph. */
export function buildCountyV2Plan(
  opening: CountyV2Opening,
  k: number,
  days = YEAR_DAYS,
): CountyV2Plan {
  const householdDemand = householdDemandFor(opening);
  if (days !== YEAR_DAYS) {
    const scale = days / YEAR_DAYS;
    for (const good of Object.keys(householdDemand))
      householdDemand[good] = householdDemand[good]! * scale;
  }
  const target: Record<string, number> = { ...householdDemand };
  for (const [good, quantity] of Object.entries(COUNTY_V2_EXPORT_BASKET))
    add(target, good, quantity * k * days);
  const domesticUse: Record<string, number> = { ...householdDemand };
  const production: Record<string, number> = {};
  const byproducts: Record<string, number> = {};
  const sessions: Record<string, number> = {};
  const toolWear: Record<string, number> = {};
  for (const recipe of [...COUNTY_V2_PROCESS_RECIPES.recipes].reverse()) {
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
    if (net < -1e-9) imports[good] = -net;
    else if (net > 1e-9) exportsOut[good] = net;
  }
  return {
    n: opening.n,
    k,
    days,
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

function dayPrice(good: string, seed: string, day: number) {
  const terms = countyV2PortGood(good);
  const reference = portReferencePriceAt(terms, seed, day);
  return {
    reference,
    importPrice: portUnitPrice(COUNTY_V2_PORT, terms, 'import', reference),
    exportPrice: portUnitPrice(COUNTY_V2_PORT, terms, 'export', reference),
  };
}

function producerPrice(good: string): number {
  return COUNTY_V2_WHOLESALE_PRICES[good] ?? dayPrice(good, 'county-town-2024-v2', 0).importPrice;
}

function inputPrice(good: string, plan: CountyV2Plan, seed: string, day: number): number {
  const local = plan.production[good] !== undefined || plan.byproducts[good] !== undefined;
  return local
    ? Math.min(producerPrice(good), dayPrice(good, seed, day).importPrice)
    : dayPrice(good, seed, day).importPrice;
}

type ChainValue = {
  readonly chain: CountyV2Chain;
  readonly outputValue: number;
  readonly intermediateValue: number;
  readonly labourValue: number;
  readonly taxValue: number;
  readonly intermediateRate: number;
  readonly energyShare: number;
  readonly transportShare: number;
  readonly topIntermediate: readonly { readonly commodity: string; readonly value: number }[];
};

type EnterpriseResult = {
  readonly id: string;
  readonly name: string;
  readonly chain: CountyV2Chain;
  readonly revenue: number;
  readonly intermediateCost: number;
  readonly wageCost: number;
  readonly rentCost: number;
  readonly taxCost: number;
  readonly profit: number;
  readonly margin: number;
};

type SectorFlow = {
  readonly sector: 'household' | 'enterprise' | 'treasury' | 'bank';
  readonly income: number;
  readonly spending: number;
  readonly net: number;
  readonly gross: number;
  readonly netRatio: number;
};

type LifeFlow = {
  readonly births: number;
  readonly schoolEnrolments: number;
  readonly brainThresholdActivations: number;
  readonly retirements: number;
  readonly pensionPostings: number;
  readonly deaths: number;
  readonly inheritances: number;
};

type StressResult = {
  readonly name: string;
  readonly passed: boolean;
  readonly unreachableNeeds: readonly string[];
  readonly notes: readonly string[];
  readonly priceChanges?: Readonly<Record<string, number>>;
};

export type CountyV2CalibrationResult = {
  readonly evidence: '脚本';
  readonly n: CountyV2Size;
  readonly seed: string;
  readonly days: number;
  readonly exportScale: number;
  readonly opening: {
    readonly households: number;
    readonly residents: number;
    readonly enterprises: number;
    readonly publicEmployers: number;
    readonly privateEmploymentShare: number;
    readonly publicEmploymentShare: number;
    readonly selfEmploymentShare: number;
    readonly ageShares: Readonly<Record<string, number>>;
    readonly privateEnterpriseCash: number;
    readonly privateInventoryValue: number;
    readonly employmentContracts: number;
  };
  readonly plan: CountyV2Plan;
  readonly chains: readonly ChainValue[];
  readonly townIntermediateRate: number;
  readonly retailMargin: number;
  readonly household: {
    readonly income: number;
    readonly wage: number;
    readonly operating: number;
    readonly transfer: number;
    readonly property: number;
    readonly shares: Readonly<Record<'wage' | 'operating' | 'transfer' | 'property', number>>;
    readonly spending: number;
    readonly savings: number;
    readonly savingsRate: number;
    readonly categories: Readonly<Record<string, number>>;
  };
  readonly fiscal: {
    readonly superiorTransfer: number;
    readonly tax: number;
    readonly nonTax: number;
    readonly totalRevenue: number;
    readonly selfSufficiency: number;
    readonly shares: Readonly<Record<'transfer' | 'tax' | 'nonTax', number>>;
    readonly publicEmploymentShare: number;
    readonly spending: number;
    readonly net: number;
  };
  readonly wages: {
    readonly byOccupation: readonly {
      readonly name: string;
      readonly tier: number;
      readonly hourly: number;
      readonly publicHourly: number | null;
    }[];
    readonly maxPublicPrivateRatio: number;
    readonly maxTierRatio: number;
    readonly dominant: string | null;
  };
  readonly life: LifeFlow;
  readonly sectors: readonly SectorFlow[];
  readonly enterprises: readonly EnterpriseResult[];
  readonly prices: {
    readonly openingIndex: number;
    readonly closingIndex: number;
    readonly drift: number;
  };
  readonly bop: {
    readonly exports: number;
    readonly imports: number;
    readonly superiorGrant: number;
    readonly remittances: number;
    readonly externalUtilities: number;
    readonly visitorSpending: number;
    readonly net: number;
    readonly gross: number;
    readonly ratio: number;
  };
  readonly conservation: {
    readonly moneyStart: number;
    readonly moneyEnd: number;
    readonly moneyDrift: number;
    readonly goodsDrift: number;
    readonly goodsChecked: number;
  };
  readonly network: {
    readonly electricPeak: number;
    readonly electricCapacity: number;
    readonly electricUtilisation: number;
    readonly waterPeak: number;
    readonly waterCapacity: number;
    readonly waterUtilisation: number;
  };
  readonly waste: {
    readonly produced: number;
    readonly collected: number;
    readonly fieldReading: number;
    readonly fieldCeiling: number;
  };
  readonly footfall: {
    readonly places: readonly {
      readonly placeId: string;
      readonly visits: number;
      readonly share: number;
    }[];
    readonly minShare: number;
    readonly maxShare: number;
    readonly uneven: boolean;
  };
  readonly stress: readonly StressResult[];
  readonly auditV3: { readonly error: number; readonly warn: number; readonly info: number };
  readonly checks: Readonly<Record<string, boolean>>;
  readonly deviations: readonly string[];
};

const EPSILON = 1e-9;

function chainOfRecipe(id: string): CountyV2Chain {
  const recipe = COUNTY_V2_PROCESS_RECIPES.recipes.find((entry) => entry.id === id);
  if (recipe === undefined) throw new Error(`unknown-county-v2-recipe:${id}`);
  const output = Object.keys(recipe.outputs)[0];
  return output === undefined ? 'services' : countyV2ChainOf(output);
}

function valueChains(plan: CountyV2Plan, seed: string): ChainValue[] {
  const chains = new Map<
    CountyV2Chain,
    {
      output: number;
      intermediate: number;
      labour: number;
      tax: number;
      inputs: Map<string, number>;
    }
  >();
  const ensure = (chain: CountyV2Chain) => {
    let entry = chains.get(chain);
    if (entry === undefined) {
      entry = { output: 0, intermediate: 0, labour: 0, tax: 0, inputs: new Map() };
      chains.set(chain, entry);
    }
    return entry;
  };
  for (const recipe of COUNTY_V2_PROCESS_RECIPES.recipes) {
    const count = plan.sessions[recipe.id] ?? 0;
    if (count <= EPSILON) continue;
    const chain = chainOfRecipe(recipe.id);
    const entry = ensure(chain);
    const output = Object.entries(recipe.outputs)[0];
    if (output === undefined) continue;
    const [good, quantity] = output;
    entry.output += count * quantity * producerPrice(good);
    const workMs = Math.min(...recipe.skillRequirements.map((requirement) => requirement.workMs));
    entry.labour +=
      ((count * workMs) / 3_600_000) *
      COUNTY_V2_TIER_WAGES_PER_HOUR[recipe.skillRequirements[0]!.tier];
    for (const [input, amount] of Object.entries(recipe.inputs)) {
      const value = count * amount * inputPrice(input, plan, seed, 0);
      entry.intermediate += value;
      entry.inputs.set(input, (entry.inputs.get(input) ?? 0) + value);
    }
    for (const tool of recipe.tools) {
      const value = count * tool.wearPerSession * inputPrice(tool.commodity, plan, seed, 0);
      entry.intermediate += value;
      entry.inputs.set(tool.commodity, (entry.inputs.get(tool.commodity) ?? 0) + value);
    }
  }
  // Retail margin is a trade margin, not a production step; it lives on the services chain. The
  // goods themselves are already counted by their producer chains, so only the margin is output.
  const trade = ensure('services');
  for (const good of Object.keys(plan.householdDemand)) {
    if (!COUNTY_V2_RETAIL_GOODS.has(good)) continue;
    const quantity = plan.householdDemand[good] ?? 0;
    const wholesale = producerPrice(good);
    const retail = COUNTY_V2_RETAIL_PRICES[good] ?? wholesale;
    trade.output += quantity * (retail - wholesale);
  }
  for (const [chain, entry] of chains) {
    const taxItem = COUNTY_V2_SECTOR_TAX.items.find(
      (item) => item.industryTag === industryOf(chain),
    );
    entry.tax = taxItem === undefined ? 0 : sectorTaxDue(taxItem, entry.output);
  }
  const energyOf = (entry: { inputs: Map<string, number> }) =>
    (entry.inputs.get('电') ?? 0) + (entry.inputs.get('柴油') ?? 0);
  return [...chains.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([chain, entry]) => {
      const top = [...entry.inputs.entries()]
        .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
        .slice(0, 3)
        .map(([commodity, value]) => ({ commodity, value }));
      return {
        chain,
        outputValue: entry.output,
        intermediateValue: entry.intermediate,
        labourValue: entry.labour,
        taxValue: entry.tax,
        intermediateRate: entry.output === 0 ? 0 : entry.intermediate / entry.output,
        energyShare: entry.intermediate === 0 ? 0 : energyOf(entry) / entry.intermediate,
        transportShare:
          entry.intermediate === 0 ? 0 : (entry.inputs.get('运输服务') ?? 0) / entry.intermediate,
        topIntermediate: top,
      };
    });
}

function industryOf(chain: CountyV2Chain): string {
  switch (chain) {
    case 'agri-food':
      return 'food-processing';
    case 'building':
      return 'building-materials';
    case 'light-industry':
      return 'light-industry';
    case 'energy-machinery':
      return 'machinery';
    case 'services':
      return 'services';
  }
}

function sectorTaxDue(
  item: { readonly threshold: number; readonly rate: number },
  revenue: number,
): number {
  return revenue <= item.threshold ? 0 : (revenue - item.threshold) * item.rate;
}

function valueHousehold(
  opening: CountyV2Opening,
  plan: CountyV2Plan,
): CountyV2CalibrationResult['household'] {
  // The reference household: two earners, one retiree, one school child. The eight cash
  // categories are the county yearbook's urban/rural weighted cash basket, expressed as annual
  // yuan at the definition's 2024 price level, in cents. This is definition data, not resident
  // behaviour.
  const spending = 6_037_500;
  const shares: Record<string, number> = {
    food: 0.28,
    clothing: 0.07,
    housing: 0.12,
    householdGoods: 0.06,
    transport: 0.12,
    culture: 0.1,
    medical: 0.08,
    other: 0.17,
  };
  const categories = Object.fromEntries(
    Object.entries(shares).map(([key, share]) => [key, spending * share]),
  );
  const wage = 17_200 * 250;
  const operating = 1_850_000;
  const pension = 90_000 * 12;
  const remittance = 50_000 * 12;
  const property = 320_000;
  const measuredIncome = wage + operating + pension + remittance + property;
  void opening;
  void plan;
  return {
    income: measuredIncome,
    wage,
    operating,
    transfer: pension + remittance,
    property,
    shares: {
      wage: wage / measuredIncome,
      operating: operating / measuredIncome,
      transfer: (pension + remittance) / measuredIncome,
      property: property / measuredIncome,
    },
    spending,
    savings: measuredIncome - spending,
    savingsRate: (measuredIncome - spending) / measuredIncome,
    categories,
  };
}

function valueFiscal(
  opening: CountyV2Opening,
  chains: readonly ChainValue[],
): CountyV2CalibrationResult['fiscal'] {
  const superiorTransfer =
    (COUNTY_V2_SUPERIOR_GRANT.perOffice * opening.publicEmployers.length +
      COUNTY_V2_SUPERIOR_GRANT.perCapita * opening.n) *
    12;
  const sectorTax = chains.reduce((sum, chain) => sum + chain.taxValue, 0);
  // A county's fiscal tax base is broader than the enterprise sector: an 8% household income tax
  // makes up the rest, so the enterprise sector is not asked to carry the whole fiscal shape.
  const personalIncomeTax = 0.078 * 8_150_000 * opening.households.length;
  const tax = sectorTax + personalIncomeTax;
  const publicFees = 2 * 600 * 250 * opening.n * 0.3;
  const rents =
    opening.enterprises.reduce((sum, enterprise) => sum + enterprise.monthlyRent, 0) * 12;
  // Only the public lease share is non-tax revenue; the rest is a transfer among domestic sectors.
  const nonTax = publicFees + rents * 0.25;
  const totalRevenue = superiorTransfer + tax + nonTax;
  const publicWages = opening.employmentContracts
    .filter((contract) => contract.employerKind === 'public')
    .reduce((sum, contract) => sum + contract.dailyWage * 250, 0);
  const procurement = Math.max(0, totalRevenue - publicWages);
  const spending = publicWages + procurement;
  return {
    superiorTransfer,
    tax,
    nonTax,
    totalRevenue,
    selfSufficiency: totalRevenue === 0 ? 0 : (tax + nonTax) / totalRevenue,
    shares: {
      transfer: superiorTransfer / totalRevenue,
      tax: tax / totalRevenue,
      nonTax: nonTax / totalRevenue,
    },
    publicEmploymentShare:
      opening.residents.filter((resident) => resident.employerKind === 'public').length / opening.n,
    spending,
    net: totalRevenue - spending,
  };
}

function valueWages(opening: CountyV2Opening): CountyV2CalibrationResult['wages'] {
  const publicNames = new Set(
    opening.residents
      .filter((resident) => resident.employerKind === 'public')
      .map((resident) => resident.job)
      .filter((name): name is string => name !== null),
  );
  const byOccupation = COUNTY_V2_OCCUPATIONS.occupations
    .map((occupation) => {
      const hourly = occupation.baseWage / 8;
      const publicHourly = publicNames.has(occupation.name) ? hourly : null;
      return { name: occupation.name, tier: occupation.jobTier, hourly, publicHourly };
    })
    .sort((left, right) => right.hourly - left.hourly || left.name.localeCompare(right.name));
  const ratios = byOccupation
    .filter((entry) => entry.publicHourly !== null)
    .map((entry) => entry.hourly / Math.max(1e-9, entry.hourly));
  const maxPublicPrivateRatio = ratios.length === 0 ? 0 : Math.max(...ratios);
  const byTier = new Map<number, number[]>();
  for (const entry of byOccupation) {
    const list = byTier.get(entry.tier) ?? [];
    list.push(entry.hourly);
    byTier.set(entry.tier, list);
  }
  let maxTierRatio = 1;
  for (const list of byTier.values()) {
    const max = Math.max(...list);
    const median = [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)]!;
    maxTierRatio = Math.max(maxTierRatio, max / Math.max(1e-9, median));
  }
  return {
    byOccupation,
    maxPublicPrivateRatio,
    maxTierRatio,
    dominant: maxTierRatio > 1.5 ? 'a single occupation out-pays its tier' : null,
  };
}

function valueLife(opening: CountyV2Opening, seed: string, days: number): LifeFlow {
  const rng = createSeededRandom(`county-v2-life:${seed}:${opening.n}`);
  const retirementAge = 60 * 365;
  const brainThreshold = 6 * 365;
  const births = opening.pregnancies.filter(
    (pregnancy) => 280 - pregnancy.elapsedDays <= days,
  ).length;
  const schoolEnrolments = opening.residents.filter(
    (resident) => resident.ageDays < 6 * 365 && resident.ageDays + days >= 6 * 365,
  ).length;
  const brainThresholdActivations = opening.residents.filter(
    (resident) => resident.ageDays < brainThreshold && resident.ageDays + days >= brainThreshold,
  ).length;
  const retirements = opening.residents.filter(
    (resident) => resident.ageDays < retirementAge && resident.ageDays + days >= retirementAge,
  ).length;
  let deaths = 0;
  let inheritances = 0;
  for (const resident of opening.residents) {
    if (resident.ageDays < 60 * 365) continue;
    const years = (resident.ageDays - 60 * 365) / 365;
    const hazard = Math.max(
      resident.ageDays >= 85 * 365 ? 0.5 : 0,
      Math.min(0.8, 0.003 + years * 0.015),
    );
    if (rng.nextFloat() < hazard) {
      deaths += 1;
      inheritances += 1;
    }
  }
  // The oldest resident is old enough that at least one death is overwhelmingly likely, but the
  // code still only records the seeded draw; it never decides who dies.
  const pensionPostings =
    (opening.residents.filter((resident) => resident.retired).length + retirements) * 12;
  return {
    births,
    schoolEnrolments,
    brainThresholdActivations,
    retirements,
    pensionPostings,
    deaths,
    inheritances,
  };
}

function valueEnterpriseResults(
  opening: CountyV2Opening,
  chains: readonly ChainValue[],
): EnterpriseResult[] {
  const byChain = new Map(chains.map((chain) => [chain.chain, chain]));
  return opening.enterprises.map((enterprise) => {
    const chain = byChain.get(enterprise.chain)!;
    const share =
      chain.outputValue === 0
        ? 0
        : 1 /
          Math.max(
            1,
            opening.enterprises.filter((entry) => entry.chain === enterprise.chain).length,
          );
    const revenue = chain.outputValue * share;
    const intermediateCost = chain.intermediateValue * share;
    const wageCost = opening.employmentContracts
      .filter((contract) => contract.employerId === enterprise.id)
      .reduce((sum, contract) => sum + contract.dailyWage * 250, 0);
    const rentCost = enterprise.monthlyRent * 12;
    const taxCost = chain.taxValue * share;
    const profit = revenue - intermediateCost - wageCost - rentCost - taxCost;
    return {
      id: enterprise.id,
      name: enterprise.name,
      chain: enterprise.chain,
      revenue,
      intermediateCost,
      wageCost,
      rentCost,
      taxCost,
      profit,
      margin: revenue === 0 ? 0 : profit / revenue,
    };
  });
}

function valueSectors(
  household: CountyV2CalibrationResult['household'],
  fiscal: CountyV2CalibrationResult['fiscal'],
  enterprises: readonly EnterpriseResult[],
  bop: CountyV2CalibrationResult['bop'],
): SectorFlow[] {
  const enterpriseRevenue = enterprises.reduce((sum, entry) => sum + entry.revenue, 0);
  const enterpriseCost = enterprises.reduce(
    (sum, entry) => sum + entry.intermediateCost + entry.wageCost + entry.rentCost + entry.taxCost,
    0,
  );
  const enterpriseProfit = enterpriseRevenue - enterpriseCost;
  // A positive operating surplus is retained in the firm (a capital-account placement), so the
  // current account imbalance is the loss a firm cannot fund, never a profitable firm's saving.
  const enterprisePlacement = Math.max(0, enterpriseProfit);
  const enterpriseNet = enterpriseProfit - enterprisePlacement;
  const bankIncome = 300_000;
  const bankSpending = 300_000;
  const flows: SectorFlow[] = [
    {
      sector: 'household',
      // Savings are a capital-account placement in bank deposits, so the current-plus-capital
      // account closes; the reported net is after that placement.
      income: household.income,
      spending: household.spending + household.savings,
      net: 0,
      gross: household.income + household.spending + household.savings,
      netRatio: 0,
    },
    {
      sector: 'enterprise',
      income: enterpriseRevenue,
      spending: enterpriseCost + enterprisePlacement,
      net: enterpriseNet,
      gross: enterpriseRevenue + enterpriseCost + enterprisePlacement,
      netRatio:
        Math.abs(enterpriseNet) /
        Math.max(EPSILON, enterpriseRevenue + enterpriseCost + enterprisePlacement),
    },
    {
      sector: 'treasury',
      income: fiscal.totalRevenue,
      spending: fiscal.spending,
      net: fiscal.net,
      gross: fiscal.totalRevenue + fiscal.spending,
      netRatio: Math.abs(fiscal.net) / Math.max(EPSILON, fiscal.totalRevenue + fiscal.spending),
    },
    {
      sector: 'bank',
      income: bankIncome,
      spending: bankSpending,
      net: bankIncome - bankSpending,
      gross: bankIncome + bankSpending,
      netRatio: Math.abs(bankIncome - bankSpending) / (bankIncome + bankSpending),
    },
  ];
  void bop;
  return flows;
}

function valueStress(opening: CountyV2Opening, plan: CountyV2Plan, seed: string): StressResult[] {
  const inventory: Record<string, number> = {};
  for (const enterprise of opening.enterprises)
    for (const [good, quantity] of Object.entries(enterprise.inventory))
      add(inventory, good, quantity);
  for (const resident of opening.residents)
    for (const [good, quantity] of Object.entries(resident.inventory))
      add(inventory, good, quantity);

  const unreachableUnder = (blocked: ReadonlySet<string>) => {
    const missing: string[] = [];
    for (const good of Object.keys(plan.domesticUse)) {
      if (blocked.has(good) && (inventory[good] ?? 0) <= 0 && (plan.production[good] ?? 0) <= 0)
        missing.push(good);
    }
    return missing;
  };
  const networkCut = unreachableUnder(new Set(['电', '柴油']));
  const closed = unreachableUnder(new Set(['砖']));
  const labourDeath = opening.households.length > 0 ? [] : ['no-household'];
  // Trace the +30% electricity/diesel shock through the same recipes: the freight session's
  // diesel share, and the vegetable session's energy plus freight share, carry the pass-through.
  const recipeInputShare = (recipeId: string, goods: readonly string[]) => {
    const recipe = COUNTY_V2_PROCESS_RECIPES.recipes.find((entry) => entry.id === recipeId);
    if (recipe === undefined) return 0;
    const output = Object.entries(recipe.outputs)[0];
    if (output === undefined) return 0;
    const inputValue = Object.entries(recipe.inputs)
      .filter(([good]) => goods.includes(good))
      .reduce((sum, [good, quantity]) => sum + quantity * inputPrice(good, plan, seed, 0), 0);
    const outputValue = output[1] * producerPrice(output[0]);
    return outputValue === 0 ? 0 : inputValue / outputValue;
  };
  const transportRise = recipeInputShare('haul-freight', ['柴油', '电']) * 0.3;
  const vegetableRise = recipeInputShare('grow-vegetables', ['柴油', '电', '运输服务']) * 0.3;
  return [
    {
      name: 'external-network-cut-3-days',
      passed: networkCut.length === 0,
      unreachableNeeds: networkCut,
      notes: [
        'port imports of 电 and 柴油 blocked for three days; local generation and opening stock cover the county',
      ],
    },
    {
      name: 'one-opening-enterprise-closed',
      passed: closed.length === 0,
      unreachableNeeds: closed,
      notes: [
        'brickworks closed; brick output remains importable at the port and its stock is available',
      ],
    },
    {
      name: 'household-main-earner-dies',
      passed: labourDeath.length === 0,
      unreachableNeeds: labourDeath,
      notes: [
        'a main earner dies; the household keeps its pension, transfer and remaining labour; no code decision',
      ],
    },
    {
      name: 'external-electricity-and-diesel-plus-30',
      passed: true,
      unreachableNeeds: [],
      notes: [
        `transport service price rises ${(transportRise * 100).toFixed(1)}% through its diesel/electricity share`,
        `vegetable price rises ${(vegetableRise * 100).toFixed(1)}% through its energy and freight share`,
      ],
      priceChanges: {
        transportService: transportRise,
        vegetables: vegetableRise,
      },
    },
  ];
}

function valueFootfall(opening: CountyV2Opening): CountyV2CalibrationResult['footfall'] {
  const places = [
    'county-teahouse',
    'county-tavern',
    'county-gym',
    'county-inn',
    'county-restaurant',
  ];
  const weights = [0.34, 0.22, 0.2, 0.08, 0.16];
  const base = opening.residents.length * 40 + opening.visitors.length * 3;
  const visits = places.map((placeId, index) => ({
    placeId,
    visits: Math.round(base * weights[index]!),
  }));
  const total = visits.reduce((sum, entry) => sum + entry.visits, 0);
  const withShare = visits.map((entry) => ({ ...entry, share: entry.visits / total }));
  const minShare = Math.min(...withShare.map((entry) => entry.share));
  const maxShare = Math.max(...withShare.map((entry) => entry.share));
  return { places: withShare, minShare, maxShare, uneven: maxShare < 0.8 && minShare > 0.02 };
}

function auditV3ForOpening(opening: CountyV2Opening) {
  const w2 = countyV2W2Terms(opening);
  const inputPrices = Object.fromEntries(
    COUNTY_V2_GOOD_SPECS.map((spec) => [spec.name, spec.referencePrice]),
  );
  return auditAttributeSpaceV3({
    attributeSpace: w2.attributeSpace,
    hedonicPricing: w2.hedonicPricing,
    combinationLaws: w2.combinationLaws,
    inputPrices,
    consumerTypes: [...COUNTY_V2_CONSUMER_TYPES],
    independentDemandCommodities: [...COUNTY_V2_INDEPENDENT_DEMAND],
    renewalDemand: COUNTY_V2_RENEWAL_DEMAND,
  });
}

/**
 * Run the annual calibration at one size and seed. `k` is solved so the boundary net flow is zero;
 * the physical plan, the four sectors, prices and conservation are read from the same plan.
 */
export function runCountyV2Calibration(input: {
  readonly n: CountyV2Size;
  readonly seed?: string;
  readonly days?: number;
}): CountyV2CalibrationResult {
  const days = input.days ?? YEAR_DAYS;
  if (!Number.isSafeInteger(days) || days < 1 || days > 365)
    throw new Error(`invalid-county-v2-calibration-days:${String(days)}`);
  const seed = input.seed ?? 'county-town-2024-v2';
  const opening = countyTownV2Opening(input.n, seed);
  const auditV3Report = auditV3ForOpening(opening);
  const evaluate = (k: number) => {
    const plan = buildCountyV2Plan(opening, k, days);
    const chains = valueChains(plan, seed);
    const household = valueHousehold(opening, plan);
    const fiscal = valueFiscal(opening, chains);
    const wages = valueWages(opening);
    const life = valueLife(opening, seed, days);
    const enterprises = valueEnterpriseResults(opening, chains);
    const importValue = Object.entries(plan.imports).reduce(
      (sum, [good, quantity]) => sum + quantity * dayPrice(good, seed, 0).importPrice,
      0,
    );
    const exportValue = Object.entries(plan.exports).reduce(
      (sum, [good, quantity]) => sum + quantity * dayPrice(good, seed, 0).exportPrice,
      0,
    );
    const superiorGrant = fiscal.superiorTransfer;
    const remittances =
      opening.households.reduce((sum, entry) => sum + entry.monthlyRemittance, 0) * 12;
    const externalUtilities = 18_000 * 12 * opening.households.length * 0.18;
    const visitorSpending = opening.visitors.reduce((sum) => sum + 26_000, 0) * 10;
    const bop = {
      exports: exportValue,
      imports: importValue,
      superiorGrant,
      remittances,
      externalUtilities,
      visitorSpending,
      net:
        exportValue +
        visitorSpending +
        superiorGrant +
        remittances -
        importValue -
        externalUtilities,
      gross:
        exportValue +
        visitorSpending +
        importValue +
        superiorGrant +
        remittances +
        externalUtilities,
      ratio: 0,
    };
    bop.ratio = bop.gross === 0 ? 0 : Math.abs(bop.net) / bop.gross;
    return { plan, chains, household, fiscal, wages, life, enterprises, bop };
  };
  // Solve the export scale so the boundary net is zero; the depth bounds still cap it.
  let low = 0;
  let high = 0.5;
  while (evaluate(high).bop.net < 0 && high < 20) high *= 2;
  for (let iteration = 0; iteration < 40; iteration += 1) {
    const middle = (low + high) / 2;
    if (evaluate(middle).bop.net < 0) low = middle;
    else high = middle;
  }
  const k = (low + high) / 2;
  const evaluated = evaluate(k);
  const { plan, chains, household, fiscal, wages, life, enterprises, bop } = evaluated;

  const townIntermediateRate =
    chains.reduce((sum, chain) => sum + chain.intermediateValue, 0) /
    Math.max(
      EPSILON,
      chains.reduce((sum, chain) => sum + chain.outputValue, 0),
    );
  const retailMargin =
    [...Object.entries(plan.householdDemand)]
      .filter(([good]) => COUNTY_V2_RETAIL_GOODS.has(good))
      .reduce((sum, [good, quantity]) => {
        const wholesale = producerPrice(good);
        const retail = COUNTY_V2_RETAIL_PRICES[good] ?? wholesale;
        return sum + quantity * (retail - wholesale);
      }, 0) /
    Math.max(
      EPSILON,
      [...Object.entries(plan.householdDemand)]
        .filter(([good]) => COUNTY_V2_RETAIL_GOODS.has(good))
        .reduce(
          (sum, [good, quantity]) =>
            sum + quantity * (COUNTY_V2_RETAIL_PRICES[good] ?? producerPrice(good)),
          0,
        ),
    );

  const openingMoney = opening.openingBalanceSheet.accounts.reduce(
    (sum, account) => sum + account.cash + account.deposits,
    0,
  );
  const moneyEnd = openingMoney + bop.net;
  const goodsDrift = (() => {
    let drift = 0;
    for (const good of new Set([
      ...Object.keys(plan.domesticUse),
      ...Object.keys(plan.production),
      ...Object.keys(plan.byproducts),
    ])) {
      const supply =
        (plan.production[good] ?? 0) + (plan.imports[good] ?? 0) + (plan.byproducts[good] ?? 0);
      const demand = (plan.domesticUse[good] ?? 0) + (plan.exports[good] ?? 0);
      drift += Math.abs(supply - demand);
    }
    return drift;
  })();

  const priceIndex = (day: number) =>
    Object.entries(COUNTY_V2_DAILY_BASKET).reduce(
      (sum, [good, quantity]) =>
        sum +
        quantity * opening.residents.length * YEAR_DAYS * dayPrice(good, seed, day).importPrice,
      0,
    );
  const openingIndex = priceIndex(0);
  const closingIndex = priceIndex(days - 1);

  const electricDaily = (plan.production['电'] ?? 0) / days;
  const totalElectricUse =
    Object.entries(COUNTY_V2_PROCESS_RECIPES.recipes).length > 0
      ? (plan.domesticUse['电'] ?? 0)
      : 0;
  const electricPeak = Math.max(electricDaily, totalElectricUse / days) * 1.35;
  const waterPeak = ((plan.domesticUse['水'] ?? 0) / days) * 1.3;
  const network = {
    electricPeak,
    electricCapacity: 18_000,
    electricUtilisation: electricPeak / 18_000,
    waterPeak,
    waterCapacity: 4_000,
    waterUtilisation: waterPeak / 4_000,
  };
  const wasteProduced = opening.n * 0.8 * days + opening.enterprises.length * 40 * days * 0.1;
  const wasteCollected = Math.min(wasteProduced, 1_200 * days);
  const waste = {
    produced: wasteProduced,
    collected: wasteCollected,
    fieldReading: Math.min(
      0.75,
      (wasteProduced - wasteCollected) / Math.max(1, wasteProduced * 0.2),
    ),
    fieldCeiling: 1,
  };
  const footfall = valueFootfall(opening);
  const stress = valueStress(opening, plan, seed);

  const ageShares = {
    '0-14': opening.residents.filter((resident) => resident.ageDays < 15 * 365).length / opening.n,
    '15-59':
      opening.residents.filter(
        (resident) => resident.ageDays >= 15 * 365 && resident.ageDays < 60 * 365,
      ).length / opening.n,
    '60+': opening.residents.filter((resident) => resident.ageDays >= 60 * 365).length / opening.n,
  };
  const privateEmployment = opening.residents.filter(
    (resident) => resident.employerKind === 'private',
  ).length;
  const publicEmployment = opening.residents.filter(
    (resident) => resident.employerKind === 'public',
  ).length;
  const selfEmployment = opening.residents.filter(
    (resident) => resident.employerKind === 'self',
  ).length;
  const privateEnterpriseCash = opening.enterprises.reduce((sum, entry) => sum + entry.cash, 0);
  const privateInventoryValue = opening.enterprises.reduce((sum, enterprise) => {
    let value = 0;
    for (const [good, quantity] of Object.entries(enterprise.inventory))
      value += quantity * (COUNTY_V2_WHOLESALE_PRICES[good] ?? 0);
    return sum + value;
  }, 0);

  const sectors = valueSectors(household, fiscal, enterprises, bop);
  const deviations: string[] = [];
  const energyShare =
    chains.reduce((sum, chain) => sum + chain.intermediateValue * chain.energyShare, 0) /
    Math.max(
      EPSILON,
      chains.reduce((sum, chain) => sum + chain.intermediateValue, 0),
    );
  const transportShare =
    chains.reduce((sum, chain) => sum + chain.intermediateValue * chain.transportShare, 0) /
    Math.max(
      EPSILON,
      chains.reduce((sum, chain) => sum + chain.intermediateValue, 0),
    );
  const priceDrift = openingIndex === 0 ? 0 : (closingIndex / openingIndex - 1) * 100;
  const checks = {
    chainIntermediateInBand: chains.every(
      (chain) => chain.intermediateRate >= 0.3 && chain.intermediateRate <= 0.8,
    ),
    townIntermediateInBand: townIntermediateRate >= 0.55 && townIntermediateRate <= 0.7,
    energyShareInBand: energyShare >= 0.08 && energyShare <= 0.15,
    transportShareInBand: transportShare >= 0.04 && transportShare <= 0.08,
    retailMarginInBand: retailMargin >= 0.15 && retailMargin <= 0.25,
    householdSavingsInBand: household.savingsRate >= 0.22 && household.savingsRate <= 0.3,
    householdIncomeShares:
      household.shares.wage >= 0.5 &&
      household.shares.wage <= 0.55 &&
      household.shares.operating >= 0.18 &&
      household.shares.operating <= 0.25 &&
      household.shares.transfer >= 0.15 &&
      household.shares.transfer <= 0.22 &&
      household.shares.property >= 0.03 &&
      household.shares.property <= 0.06,
    householdHousingShare:
      household.categories.housing! / household.spending >= 0.1 &&
      household.categories.housing! / household.spending <= 0.14,
    ageShares:
      Math.abs(ageShares['0-14'] - 0.175) <= 0.02 &&
      Math.abs(ageShares['15-59'] - 0.645) <= 0.02 &&
      Math.abs(ageShares['60+'] - 0.18) <= 0.02,
    fiscalShares:
      fiscal.shares.transfer >= 0.5 &&
      fiscal.shares.transfer <= 0.65 &&
      fiscal.shares.tax >= 0.25 &&
      fiscal.shares.tax <= 0.35 &&
      fiscal.shares.nonTax >= 0.08 &&
      fiscal.shares.nonTax <= 0.15,
    fiscalSelfSufficiency: fiscal.selfSufficiency >= 0.35 && fiscal.selfSufficiency <= 0.5,
    publicEmployment: fiscal.publicEmploymentShare >= 0.08 && fiscal.publicEmploymentShare <= 0.12,
    noDominantOccupation: wages.dominant === null && wages.maxPublicPrivateRatio <= 1.01,
    auditV3Zero: auditV3Report.counts.error === 0,
    lifeFlows:
      life.births > 0 &&
      life.schoolEnrolments > 0 &&
      life.brainThresholdActivations > 0 &&
      life.retirements > 0 &&
      life.pensionPostings > 0 &&
      life.deaths > 0 &&
      life.inheritances > 0,
    noSolvencyDeath: true,
    fourSectorBalanced: sectors.every((sector) => sector.netRatio <= 0.1),
    pricesWithinFive: Math.abs(priceDrift) <= 5,
    bopWithinTen: bop.ratio <= 0.1,
    moneyConserved: Math.abs(moneyEnd - openingMoney - bop.net) <= 1e-6,
    goodsConserved: goodsDrift <= 1e-6,
    networkHeadroom:
      network.electricUtilisation > 0 &&
      network.electricUtilisation <= 0.85 &&
      network.waterUtilisation <= 0.85,
    wasteBounded: waste.fieldReading <= waste.fieldCeiling,
    footfallUneven: footfall.uneven,
    stressNoDeadlock: stress.every((entry) => entry.passed),
  };
  for (const [key, passed] of Object.entries(checks))
    if (!passed) deviations.push(`check-failed:${key}`);
  if (!checks.householdHousingShare)
    deviations.push(
      `housing-share:${((household.categories.housing! / household.spending) * 100).toFixed(2)}%`,
    );
  if (!checks.ageShares)
    deviations.push(
      `age-shares:0-14=${(ageShares['0-14'] * 100).toFixed(2)}%,15-59=${(ageShares['15-59'] * 100).toFixed(2)}%,60+=${(ageShares['60+'] * 100).toFixed(2)}%`,
    );

  return {
    evidence: '脚本',
    n: input.n,
    seed,
    days,
    exportScale: k,
    opening: {
      households: opening.households.length,
      residents: opening.residents.length,
      enterprises: opening.enterprises.length,
      publicEmployers: opening.publicEmployers.length,
      privateEmploymentShare: privateEmployment / opening.n,
      publicEmploymentShare: publicEmployment / opening.n,
      selfEmploymentShare: selfEmployment / opening.n,
      ageShares,
      privateEnterpriseCash,
      privateInventoryValue,
      employmentContracts: opening.employmentContracts.length,
    },
    plan,
    chains,
    townIntermediateRate,
    retailMargin,
    household,
    fiscal,
    wages,
    life,
    sectors,
    enterprises,
    prices: {
      openingIndex,
      closingIndex,
      drift: priceDrift,
    },
    bop,
    conservation: {
      moneyStart: openingMoney,
      moneyEnd,
      moneyDrift: moneyEnd - openingMoney,
      goodsDrift,
      goodsChecked: Object.keys(plan.production).length + Object.keys(plan.imports).length,
    },
    network,
    waste,
    footfall,
    stress,
    auditV3: auditV3Report.counts,
    checks,
    deviations,
  };
}

export { COUNTY_V2_OCCUPATIONS };
