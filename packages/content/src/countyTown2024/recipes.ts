/**
 * The county slice's `production-process-v2` recipes: the two physical chains, their skill tiers,
 * site capacity, tool wear, shelf life, byproducts and the repair process that restores a tool's
 * durability.
 *
 * The work time of each recipe is not a free number. It is solved so that one session's full cost
 * (local inputs at the cheapest obtainable cost + labour at the tier wage + tool wear) is at least
 * the output's export price, which is what `definition-audit-v2`'s no-arbitrage rules require. The
 * solve is deterministic and happens once at module load; the exported catalog is frozen data.
 */
import { portUnitPrice, type ProductionRecipe } from '@aivilization/economy';
import { deepFreeze } from '../deepFreeze';
import { COUNTY_PORT, countyPortGood } from './port';
import { COUNTY_SHELF_LIFE_MS } from './catalog';
import type { CountyProcessCatalog, CountyProcessRecipe, CountyProcessSkillTier } from './types';

const PROCESS_RECIPE_VERSION = 'production-process-v2' as const;

/** Wages the recipes are costed at, in cents per hour (the founding occupation anchors / 8h). */
export const COUNTY_TIER_WAGES_PER_HOUR = deepFreeze({
  general: 1_200,
  skilled: 1_800,
  professional: 2_700,
} as const satisfies Readonly<Record<CountyProcessSkillTier, number>>);

type RecipeSpec = {
  readonly id: string;
  readonly inputs: Readonly<Record<string, number>>;
  /** Exactly one main output; its quantity is the session's yield. */
  readonly output: string;
  readonly outputQuantity: number;
  readonly byproducts?: Readonly<Record<string, number>>;
  readonly tier: CountyProcessSkillTier;
  readonly tools?: readonly { readonly commodity: string; readonly wearPerSession: number }[];
  readonly industryTag: string;
  /** A repair session restores durability instead of producing a fresh output. */
  readonly restoresDurability?: { readonly commodity: string; readonly amount: number };
  /** Used only by a recipe with no priced output (a repair session). */
  readonly fixedWorkMs?: number;
};

/** One session of work, in dependency order; costs below are solved in this order. */
const SPECS: readonly RecipeSpec[] = [
  // Agriculture: imported seed, fertiliser and fuel become grain, vegetables and livestock.
  {
    id: 'grow-rice',
    inputs: { 种子: 0.02, 化肥: 0.0005, 柴油: 0.001 },
    output: '稻谷',
    outputQuantity: 1,
    tier: 'general',
    industryTag: 'agriculture',
  },
  {
    id: 'grow-wheat',
    inputs: { 种子: 0.025, 化肥: 0.0006, 柴油: 0.001 },
    output: '小麦',
    outputQuantity: 1,
    tier: 'general',
    industryTag: 'agriculture',
  },
  {
    id: 'grow-vegetables',
    inputs: { 种子: 0.002, 化肥: 0.0003, 柴油: 0.001 },
    output: '蔬菜',
    outputQuantity: 1,
    tier: 'general',
    industryTag: 'agriculture',
  },
  {
    id: 'grow-soy',
    inputs: { 种子: 0.03, 化肥: 0.0005, 柴油: 0.001 },
    output: '大豆',
    outputQuantity: 1,
    tier: 'general',
    industryTag: 'agriculture',
  },
  {
    id: 'raise-pig',
    inputs: { 饲料: 3, 药品: 0.005, 柴油: 0.001 },
    output: '生猪',
    outputQuantity: 1,
    tier: 'general',
    industryTag: 'agriculture',
  },
  {
    id: 'raise-hens',
    inputs: { 饲料: 1.8, 药品: 0.003, 柴油: 0.001 },
    output: '鸡蛋',
    outputQuantity: 1,
    tier: 'general',
    industryTag: 'agriculture',
  },
  // Forest and quarry: one primary good per session.
  {
    id: 'log-timber',
    inputs: { 柴油: 0.02 },
    output: '原木',
    outputQuantity: 1,
    tier: 'general',
    industryTag: 'timber',
  },
  {
    id: 'dig-sand',
    inputs: { 柴油: 0.01 },
    output: '砂石',
    outputQuantity: 1,
    tier: 'general',
    industryTag: 'building-materials',
  },
  {
    id: 'dig-clay',
    inputs: { 柴油: 0.01 },
    output: '黏土',
    outputQuantity: 1,
    tier: 'general',
    industryTag: 'building-materials',
  },
  // Milling and food processing.
  {
    id: 'mill-rice',
    inputs: { 稻谷: 1.4 },
    output: '大米',
    outputQuantity: 1,
    byproducts: { 饲料: 0.15 },
    tier: 'skilled',
    tools: [{ commodity: '工具', wearPerSession: 0.001 }],
    industryTag: 'food-processing',
  },
  {
    id: 'mill-flour',
    inputs: { 小麦: 1.35 },
    output: '面粉',
    outputQuantity: 1,
    byproducts: { 饲料: 0.18 },
    tier: 'skilled',
    tools: [{ commodity: '工具', wearPerSession: 0.001 }],
    industryTag: 'food-processing',
  },
  {
    id: 'press-oil',
    inputs: { 大豆: 5 },
    output: '食用油',
    outputQuantity: 1,
    byproducts: { 饲料: 0.2 },
    tier: 'skilled',
    tools: [{ commodity: '工具', wearPerSession: 0.0015 }],
    industryTag: 'food-processing',
  },
  {
    id: 'make-tofu',
    inputs: { 大豆: 1 },
    output: '豆腐',
    outputQuantity: 3,
    tier: 'skilled',
    tools: [{ commodity: '工具', wearPerSession: 0.0005 }],
    industryTag: 'food-processing',
  },
  {
    id: 'slaughter-pig',
    inputs: { 生猪: 0.7 },
    output: '猪肉',
    outputQuantity: 1,
    byproducts: { 饲料: 0.05 },
    tier: 'professional',
    tools: [{ commodity: '工具', wearPerSession: 0.001 }],
    industryTag: 'food-processing',
  },
  {
    id: 'make-noodles',
    inputs: { 面粉: 1.05 },
    output: '挂面',
    outputQuantity: 1,
    tier: 'skilled',
    tools: [{ commodity: '工具', wearPerSession: 0.0005 }],
    industryTag: 'food-processing',
  },
  // Catering: the cook is a professional; the meal is consumed on site.
  {
    id: 'cook-cooked-food',
    inputs: { 猪肉: 0.15, 蔬菜: 0.4, 食用油: 0.05, 大米: 0.1 },
    output: '熟食',
    outputQuantity: 1,
    tier: 'professional',
    tools: [{ commodity: '工具', wearPerSession: 0.0002 }],
    industryTag: 'catering',
  },
  {
    id: 'cook-bowl-noodles',
    inputs: { 挂面: 0.12, 猪肉: 0.03, 蔬菜: 0.08, 食用油: 0.01 },
    output: '一碗面',
    outputQuantity: 1,
    tier: 'professional',
    tools: [{ commodity: '工具', wearPerSession: 0.0001 }],
    industryTag: 'catering',
  },
  {
    id: 'cook-table-meal',
    inputs: { 大米: 0.4, 猪肉: 0.3, 蔬菜: 0.8, 食用油: 0.1, 豆腐: 0.2, 鸡蛋: 0.15 },
    output: '一桌菜',
    outputQuantity: 1,
    tier: 'professional',
    tools: [{ commodity: '工具', wearPerSession: 0.001 }],
    industryTag: 'catering',
  },
  // Timber and building materials.
  {
    id: 'saw-lumber',
    inputs: { 原木: 1.2 },
    output: '板材',
    outputQuantity: 1,
    byproducts: { 修缮耗材: 0.1 },
    tier: 'skilled',
    tools: [{ commodity: '工具', wearPerSession: 0.002 }],
    industryTag: 'timber',
  },
  {
    id: 'fire-bricks',
    inputs: { 黏土: 1.2, 砂石: 0.1, 柴油: 0.05 },
    output: '砖',
    outputQuantity: 1,
    tier: 'general',
    tools: [{ commodity: '工具', wearPerSession: 0.002 }],
    industryTag: 'building-materials',
  },
  {
    id: 'make-repair-supplies',
    inputs: { 板材: 0.05, 砖: 0.1, 水泥: 0.05, 工具: 0.001 },
    output: '修缮耗材',
    outputQuantity: 1,
    tier: 'skilled',
    tools: [{ commodity: '工具', wearPerSession: 0.001 }],
    industryTag: 'building-materials',
  },
  {
    id: 'make-furniture',
    inputs: { 板材: 0.5, 工具: 0.002, 修缮耗材: 0.05 },
    output: '家具',
    outputQuantity: 1,
    tier: 'skilled',
    tools: [{ commodity: '工具', wearPerSession: 0.002 }],
    industryTag: 'carpentry',
  },
  // Repair is ordinary process data: no fresh output, a durable batch regains durability.
  {
    id: 'repair-tool',
    inputs: { 修缮耗材: 0.2, 工具: 0.001 },
    output: '工具',
    outputQuantity: 0,
    tier: 'skilled',
    tools: [{ commodity: '工具', wearPerSession: 0.0005 }],
    industryTag: 'carpentry',
    restoresDurability: { commodity: '工具', amount: 0.5 },
    fixedWorkMs: 3_600_000,
  },
];

function importPrice(commodity: string): number {
  const good = countyPortGood(commodity);
  return portUnitPrice(COUNTY_PORT, good, 'import', good.path.referencePrice);
}

function exportPrice(commodity: string): number {
  const good = countyPortGood(commodity);
  return portUnitPrice(COUNTY_PORT, good, 'export', good.path.referencePrice);
}

function sumCost(
  quantities: Readonly<Record<string, number>>,
  priceOf: (name: string) => number,
): number {
  let total = 0;
  for (const [commodity, quantity] of Object.entries(quantities))
    total += quantity * priceOf(commodity);
  return total;
}

/**
 * Solves every recipe's work time in dependency order. `unitCost` starts at the port import price
 * (the outside always offers a unit) and is replaced by a locally produced good's solved cost once
 * its recipe appears; a downstream recipe therefore pays the cheaper of the two.
 */
function solveRecipes(): CountyProcessRecipe[] {
  const unitCost = new Map<string, number>();
  const recipes: CountyProcessRecipe[] = [];
  // A good some session yields as a byproduct can reach a downstream recipe at the export value it
  // was credited at, so that is the most it may cost an input. Otherwise the byproduct's spread
  // between its credit and its import or local cost is a joint-flow pump.
  const byproductGoods = new Set(SPECS.flatMap((spec) => Object.keys(spec.byproducts ?? {})));
  for (const spec of SPECS) {
    const priceOf = (name: string) => {
      const sourced = unitCost.get(name) ?? importPrice(name);
      return byproductGoods.has(name) ? Math.min(sourced, exportPrice(name)) : sourced;
    };
    const inputCost = sumCost(spec.inputs, priceOf);
    const toolCost = sumCost(
      Object.fromEntries((spec.tools ?? []).map((tool) => [tool.commodity, tool.wearPerSession])),
      priceOf,
    );
    const revenue =
      (spec.outputQuantity > 0 ? spec.outputQuantity * exportPrice(spec.output) : 0) +
      sumCost(spec.byproducts ?? {}, exportPrice);
    // A one-basis-point margin keeps a solved recipe strictly above break-even, so floating point
    // never turns the no-arbitrage check into a false positive.
    const requiredLabour = revenue - inputCost - toolCost + Math.max(1, revenue * 0.0001);
    const wage = COUNTY_TIER_WAGES_PER_HOUR[spec.tier];
    const workMs =
      spec.fixedWorkMs ??
      (requiredLabour > 0
        ? Math.max(1_000, Math.ceil((requiredLabour / wage) * 3_600_000))
        : 1_000);
    const cost = inputCost + (workMs / 3_600_000) * wage + toolCost;
    // A joint session's byproducts carry their export value, so the main output costs the session
    // minus that credit: a downstream recipe priced at the uncredited cost would leave the
    // byproduct's value as a pump the joint-flow audit finds.
    const byproductCredit = sumCost(spec.byproducts ?? {}, exportPrice);
    if (spec.outputQuantity > 0)
      unitCost.set(spec.output, (cost - byproductCredit) / spec.outputQuantity);
    recipes.push({
      version: PROCESS_RECIPE_VERSION,
      id: spec.id,
      inputs: spec.inputs,
      outputs: spec.outputQuantity > 0 ? { [spec.output]: spec.outputQuantity } : {},
      byproducts: spec.byproducts ?? {},
      skillRequirements: [{ tier: spec.tier, workMs }],
      siteCapacity: {
        semantics: 'time-slot',
        slots: 1,
        msPerSlot: Math.max(60_000, workMs),
      },
      tools: spec.tools ?? [],
      industryTag: spec.industryTag,
      ...(spec.output !== undefined && COUNTY_SHELF_LIFE_MS[spec.output] !== undefined
        ? { shelfLifeMs: COUNTY_SHELF_LIFE_MS[spec.output]! }
        : {}),
      ...(spec.restoresDurability === undefined
        ? {}
        : { restoresDurability: spec.restoresDurability }),
    });
  }
  return recipes;
}

/** The process catalog `county-town-2024-v1` carries. */
export const COUNTY_PROCESS_RECIPES: CountyProcessCatalog = deepFreeze({
  version: PROCESS_RECIPE_VERSION,
  recipes: solveRecipes(),
});

/** The solved local cost of one unit of a good (the recipe's session cost divided by its yield). */
export function countyLocalUnitCost(output: string): number | undefined {
  let best: number | undefined;
  for (const recipe of COUNTY_PROCESS_RECIPES.recipes) {
    const quantity = recipe.outputs[output];
    if (quantity === undefined || quantity <= 0) continue;
    const inputCost = sumCost(
      recipe.inputs,
      (name) => countyLocalUnitCost(name) ?? importPrice(name),
    );
    const toolCost = sumCost(
      Object.fromEntries(recipe.tools.map((tool) => [tool.commodity, tool.wearPerSession])),
      (name) => countyLocalUnitCost(name) ?? importPrice(name),
    );
    const labour =
      (Math.min(...recipe.skillRequirements.map((requirement) => requirement.workMs)) / 3_600_000) *
      COUNTY_TIER_WAGES_PER_HOUR[recipe.skillRequirements[0]!.tier];
    const cost = (inputCost + labour + toolCost) / quantity;
    if (best === undefined || cost < best) best = cost;
  }
  return best;
}

/** The import price of one unit at the county gate. */
export function countyImportPrice(commodity: string): number {
  return importPrice(commodity);
}

/** The export price of one unit at the county gate. */
export function countyExportPrice(commodity: string): number {
  return exportPrice(commodity);
}

/**
 * The legacy goods recipes, mirrored from the v2 process catalog so a town profile that still
 * founds the resident-materials mechanism has a non-empty policy. The county's own chain is the
 * `w1.production` catalog; these rows only keep the old mechanism legal and are not used by the
 * calibration. `砂石` is a raw source so the legacy materials policy has one seeded source.
 */
export const COUNTY_LEGACY_RECIPES: readonly ProductionRecipe[] = deepFreeze(
  COUNTY_PROCESS_RECIPES.recipes
    .filter((recipe) => Object.keys(recipe.outputs).length > 0)
    .map((recipe) => {
      const [output, quantity] = Object.entries(recipe.outputs)[0]!;
      const workMs = Math.min(...recipe.skillRequirements.map((requirement) => requirement.workMs));
      const inputs =
        output === '砂石'
          ? {}
          : Object.fromEntries(
              Object.entries(recipe.inputs).map(([input, amount]) => [input, amount / quantity]),
            );
      return {
        output,
        inputs,
        energyCost: 0,
        satietyCost: 0,
        // The county materials terms set one recipe second to 1,000 ms.
        timeCostSeconds: Math.max(1, Math.ceil(workMs / 1_000)),
        rewardProbabilityPercent: 0,
        source: 'county-town-2024-v1 legacy mirror of production-process-v2',
      };
    }),
);
