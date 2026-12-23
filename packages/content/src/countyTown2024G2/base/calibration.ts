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
import { portReferencePriceAt, portUnitPrice } from '@aivilization/economy';
import { deepFreeze } from '../../deepFreeze';
import { COUNTY_PORT, countyV2PortGood } from './port';
import { COUNTY_PROCESS_RECIPES } from './recipes';
import { COUNTY_OCCUPATIONS, COUNTY_SECTOR_TAX, COUNTY_SUPERIOR_GRANT } from './society';
import { COUNTY_RETAIL_GOODS, COUNTY_WHOLESALE_PRICES } from './catalog';
import { countyTownV2Opening, type CountyV2Size } from './opening';
import type { CountyV2Chain, CountyOpening } from './types';

const YEAR_DAYS = 365;

/**
 * One resident-day's cash basket, in physical units. The values are the county statistics
 * yearbook's eight-category cash weights translated into the goods this slice sells; they are
 * definition data, not a behavioural rule. A child eats less, an elder eats less; the plan scales
 * by age band below.
 */
export const COUNTY_DAILY_BASKET: Readonly<Record<string, number>> = deepFreeze({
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
export const COUNTY_EXPORT_BASKET: Readonly<Record<string, number>> = deepFreeze({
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

function householdDemandFor(opening: CountyOpening): Record<string, number> {
  const demand: Record<string, number> = {};
  for (const resident of opening.residents) {
    const factor = demandFactor(resident.ageDays) * DEMAND_SCALE;
    for (const [good, quantity] of Object.entries(COUNTY_DAILY_BASKET))
      add(demand, good, quantity * factor * YEAR_DAYS);
  }
  return demand;
}

/** Expand household demand and the export basket backwards through the recipe graph. */
export function buildCountyV2Plan(
  opening: CountyOpening,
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
  for (const [good, quantity] of Object.entries(COUNTY_EXPORT_BASKET))
    add(target, good, quantity * k * days);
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

export { COUNTY_OCCUPATIONS };
