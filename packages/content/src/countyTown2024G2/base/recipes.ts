/**
 * `county-town-2024-v2` process recipes: four physical chains and one service chain.
 *
 * Every recipe carries the five D16 intermediate categories (electricity, fuel, packaging, shop
 * rent, freight) beside its material inputs, so a power or fuel shock reaches freight and then the
 * counter price instead of disappearing into a residual. The work time is solved so a session's
 * full cost at the export gate is at least its export revenue; the solve is deterministic and the
 * exported catalog is frozen data. This is definition data; the audit and the calibration read it.
 */
import { portUnitPrice } from '@aivilization/economy';
import { deepFreeze } from '../../deepFreeze';
import { COUNTY_V2_SHELF_LIFE_MS } from './shelfLife';
import { COUNTY_V2_PORT, countyV2PortGood } from './port';
import type {
  CountyV2ProcessCatalog,
  CountyV2ProcessRecipe,
  CountyV2ProcessSkillTier,
} from './types';

const PROCESS_RECIPE_VERSION = 'production-process-v2' as const;

/** Wages the recipes are costed at, in cents per hour (the founding occupation anchors / 8 h). */
export const COUNTY_V2_TIER_WAGES_PER_HOUR = deepFreeze({
  general: 1500,
  skilled: 2100,
  professional: 2700,
} as const satisfies Readonly<Record<CountyV2ProcessSkillTier, number>>);

/**
 * The audit-costing wage basis. `definition-audit-v2` falls back to the lowest occupation's daily
 * anchor read as an hourly wage (12,000 cents) when no `laborPay` policy is supplied, so a recipe must cover
 * its session at that stricter basis; otherwise the default gate refuses the definition even though
 * the live payroll anchor would pay it.
 */
const SOLVE_WAGES_PER_HOUR = deepFreeze({
  general: 12_000,
  skilled: 18_000,
  professional: 30_000,
} as const satisfies Readonly<Record<CountyV2ProcessSkillTier, number>>);

type RecipeSpec = {
  readonly id: string;
  readonly inputs: Readonly<Record<string, number>>;
  readonly output: string;
  readonly outputQuantity: number;
  readonly byproducts?: Readonly<Record<string, number>>;
  readonly tier: CountyV2ProcessSkillTier;
  readonly tools?: readonly { readonly commodity: string; readonly wearPerSession: number }[];
  readonly industryTag: string;
  readonly restoresDurability?: { readonly commodity: string; readonly amount: number };
  readonly fixedWorkMs?: number;
};

/** One session of work, in dependency order. */
const SPECS: readonly RecipeSpec[] = [
  // Agriculture: imported seed, fertiliser, fuel and grid power become grain and livestock.
  {
    id: 'grow-rice',
    inputs: {
      种子: 0.04,
      化肥: 0.003,
      柴油: 0.01,
      电: 0.5,
      店铺租金: 0.015,
      运输服务: 0.3,
    },
    output: '稻谷',
    outputQuantity: 1,
    tier: 'general',
    industryTag: 'agriculture',
  },
  {
    id: 'grow-wheat',
    inputs: {
      种子: 0.045,
      化肥: 0.0035,
      柴油: 0.01,
      电: 0.5,
      店铺租金: 0.015,
      运输服务: 0.3,
    },
    output: '小麦',
    outputQuantity: 1,
    tier: 'general',
    industryTag: 'agriculture',
  },
  {
    id: 'grow-vegetables',
    inputs: {
      种子: 0.01,
      化肥: 0.002,
      柴油: 0.01,
      电: 0.5,
      包装耗材: 0.05,
      店铺租金: 0.05,
      运输服务: 0.3,
    },
    output: '蔬菜',
    outputQuantity: 1,
    tier: 'general',
    industryTag: 'agriculture',
  },
  {
    id: 'grow-soy',
    inputs: {
      种子: 0.05,
      化肥: 0.003,
      柴油: 0.01,
      电: 0.5,
      店铺租金: 0.015,
      运输服务: 0.3,
    },
    output: '大豆',
    outputQuantity: 1,
    tier: 'general',
    industryTag: 'agriculture',
  },
  {
    id: 'raise-pig',
    inputs: {
      饲料: 3,
      药品: 0.005,
      柴油: 0.01,
      电: 1,
      店铺租金: 0.02,
      运输服务: 0.2,
    },
    output: '生猪',
    outputQuantity: 1,
    tier: 'general',
    industryTag: 'agriculture',
  },
  {
    id: 'raise-hens',
    inputs: {
      饲料: 1.8,
      药品: 0.003,
      柴油: 0.005,
      电: 1,
      包装耗材: 0.02,
      店铺租金: 0.02,
      运输服务: 0.2,
    },
    output: '鸡蛋',
    outputQuantity: 1,
    tier: 'general',
    industryTag: 'agriculture',
  },
  {
    id: 'log-timber',
    inputs: { 柴油: 5, 电: 20, 店铺租金: 0.1, 运输服务: 100 },
    output: '原木',
    outputQuantity: 1,
    tier: 'general',
    industryTag: 'timber',
  },
  {
    id: 'dig-sand',
    inputs: { 柴油: 1, 电: 2, 店铺租金: 0.02, 运输服务: 8 },
    output: '砂石',
    outputQuantity: 1,
    tier: 'general',
    industryTag: 'building-materials',
  },
  {
    id: 'dig-clay',
    inputs: { 柴油: 1, 电: 2, 店铺租金: 0.02, 运输服务: 8 },
    output: '黏土',
    outputQuantity: 1,
    tier: 'general',
    industryTag: 'building-materials',
  },
  {
    id: 'generate-electricity',
    inputs: { 柴油: 0.03, 店铺租金: 0.01, 运输服务: 0.02 },
    output: '电',
    outputQuantity: 1,
    tier: 'skilled',
    industryTag: 'energy',
  },
  // Milling and food processing.
  {
    id: 'mill-rice',
    inputs: {
      稻谷: 1.4,
      电: 1.2,
      包装耗材: 0.05,
      店铺租金: 0.05,
      运输服务: 0.1,
      工具: 0.001,
    },
    output: '大米',
    outputQuantity: 1,
    byproducts: { 饲料: 0.15 },
    tier: 'skilled',
    industryTag: 'food-processing',
  },
  {
    id: 'mill-flour',
    inputs: {
      小麦: 1.35,
      电: 1.2,
      包装耗材: 0.05,
      店铺租金: 0.05,
      运输服务: 0.1,
      工具: 0.001,
    },
    output: '面粉',
    outputQuantity: 1,
    byproducts: { 饲料: 0.18 },
    tier: 'skilled',
    industryTag: 'food-processing',
  },
  {
    id: 'press-oil',
    inputs: {
      大豆: 5,
      电: 2,
      包装耗材: 0.1,
      店铺租金: 0.1,
      运输服务: 0.2,
      工具: 0.0015,
    },
    output: '食用油',
    outputQuantity: 1,
    byproducts: { 饲料: 0.2 },
    tier: 'skilled',
    industryTag: 'food-processing',
  },
  {
    id: 'make-tofu',
    inputs: { 大豆: 1, 电: 1, 包装耗材: 0.05, 店铺租金: 0.1, 运输服务: 0.05, 工具: 0.0005 },
    output: '豆腐',
    outputQuantity: 3,
    tier: 'skilled',
    industryTag: 'food-processing',
  },
  {
    id: 'slaughter-pig',
    inputs: {
      生猪: 0.7,
      电: 1.5,
      包装耗材: 0.1,
      店铺租金: 0.1,
      运输服务: 0.2,
      工具: 0.001,
    },
    output: '猪肉',
    outputQuantity: 1,
    byproducts: { 饲料: 0.05 },
    tier: 'professional',
    industryTag: 'food-processing',
  },
  {
    id: 'make-noodles',
    inputs: { 面粉: 1, 电: 1, 包装耗材: 0.05, 店铺租金: 0.05, 运输服务: 0.1, 工具: 0.0005 },
    output: '挂面',
    outputQuantity: 1,
    tier: 'skilled',
    industryTag: 'food-processing',
  },
  // Catering: the cook is a professional; the meal is consumed on site.
  {
    id: 'cook-cooked-food',
    inputs: {
      猪肉: 0.15,
      蔬菜: 0.4,
      食用油: 0.05,
      大米: 0.1,
      电: 2,
      包装耗材: 0.05,
      店铺租金: 0.1,
      运输服务: 0.05,
      工具: 0.0002,
    },
    output: '熟食',
    outputQuantity: 1,
    tier: 'professional',
    industryTag: 'catering',
  },
  {
    id: 'cook-bowl-noodles',
    inputs: {
      挂面: 0.12,
      猪肉: 0.03,
      蔬菜: 0.08,
      食用油: 0.01,
      电: 1.5,
      包装耗材: 0.1,
      店铺租金: 0.2,
      运输服务: 0.02,
      工具: 0.0001,
    },
    output: '一碗面',
    outputQuantity: 1,
    tier: 'professional',
    industryTag: 'catering',
  },
  {
    id: 'cook-table-meal',
    inputs: {
      大米: 1.2,
      猪肉: 0.9,
      蔬菜: 2.4,
      食用油: 0.3,
      豆腐: 0.6,
      鸡蛋: 0.45,
      电: 6,
      包装耗材: 0.5,
      店铺租金: 1,
      运输服务: 0.2,
      工具: 0.001,
    },
    output: '一桌菜',
    outputQuantity: 1,
    tier: 'professional',
    industryTag: 'catering',
  },
  // Building materials and construction inputs.
  {
    id: 'saw-lumber',
    inputs: { 原木: 1.1, 电: 5, 店铺租金: 0.1, 运输服务: 10, 工具: 0.002 },
    output: '板材',
    outputQuantity: 1,
    byproducts: { 修缮耗材: 0.1 },
    tier: 'skilled',
    industryTag: 'timber',
  },
  {
    id: 'fire-bricks',
    inputs: {
      黏土: 1.2,
      砂石: 0.1,
      柴油: 0.5,
      电: 140,
      包装耗材: 5,
      店铺租金: 14,
      运输服务: 200,
      工具: 0.002,
    },
    output: '砖',
    outputQuantity: 1,
    tier: 'general',
    industryTag: 'building-materials',
  },
  {
    id: 'make-cement',
    inputs: { 砂石: 0.6, 电: 130, 包装耗材: 5, 店铺租金: 8, 运输服务: 240, 工具: 0.002 },
    output: '水泥',
    outputQuantity: 1,
    tier: 'skilled',
    industryTag: 'building-materials',
  },
  {
    id: 'make-repair-supplies',
    inputs: {
      板材: 0.05,
      砖: 0.08,
      水泥: 0.05,
      工具: 0.001,
      电: 2,
      包装耗材: 0.1,
      店铺租金: 0.05,
      运输服务: 1,
    },
    output: '修缮耗材',
    outputQuantity: 1,
    tier: 'skilled',
    industryTag: 'building-materials',
  },
  // Light industry: timber became furniture; cotton becomes cloth, clothes, shoes and chemistry.
  {
    id: 'make-furniture',
    inputs: {
      板材: 0.5,
      五金件: 0.1,
      修缮耗材: 0.05,
      工具: 0.002,
      电: 3,
      包装耗材: 0.2,
      店铺租金: 0.3,
      运输服务: 0.5,
    },
    output: '家具',
    outputQuantity: 1,
    tier: 'skilled',
    industryTag: 'carpentry',
  },
  {
    id: 'spin-cotton',
    inputs: { 棉花: 1.1, 电: 5, 包装耗材: 0.05, 店铺租金: 0.2, 运输服务: 0.5, 工具: 0.001 },
    output: '棉布',
    outputQuantity: 1,
    tier: 'skilled',
    industryTag: 'textiles',
  },
  {
    id: 'make-clothes',
    inputs: {
      棉布: 2.2,
      五金件: 0.1,
      电: 1,
      包装耗材: 0.2,
      店铺租金: 0.2,
      运输服务: 0.2,
      工具: 0.001,
    },
    output: '成衣',
    outputQuantity: 1,
    tier: 'skilled',
    industryTag: 'textiles',
  },
  {
    id: 'make-shoes',
    inputs: {
      棉布: 1.8,
      五金件: 0.05,
      电: 1,
      包装耗材: 0.3,
      店铺租金: 0.2,
      运输服务: 0.2,
      工具: 0.001,
    },
    output: '鞋',
    outputQuantity: 1,
    tier: 'skilled',
    industryTag: 'textiles',
  },
  {
    id: 'make-detergent',
    inputs: {
      日用品: 0.5,
      电: 1,
      包装耗材: 0.1,
      店铺租金: 0.05,
      运输服务: 0.1,
      工具: 0.001,
    },
    output: '日化用品',
    outputQuantity: 1,
    tier: 'skilled',
    industryTag: 'light-industry',
  },
  {
    id: 'forge-hardware',
    inputs: {
      钢材: 1.5,
      电: 3,
      包装耗材: 0.02,
      店铺租金: 0.1,
      运输服务: 0.2,
      工具: 0.001,
    },
    output: '五金件',
    outputQuantity: 1,
    tier: 'skilled',
    industryTag: 'machinery',
  },
  {
    id: 'assemble-appliance',
    inputs: {
      五金件: 20,
      电: 40,
      包装耗材: 1,
      店铺租金: 2,
      运输服务: 5,
      工具: 0.01,
    },
    output: '家电',
    outputQuantity: 1,
    tier: 'professional',
    industryTag: 'machinery',
  },
  // Repair and services.
  {
    id: 'repair-appliance',
    inputs: { 五金件: 1, 电: 1, 店铺租金: 0.2, 运输服务: 0.1, 工具: 0.001 },
    output: '修理服务',
    outputQuantity: 1,
    tier: 'skilled',
    industryTag: 'repair',
  },
  {
    id: 'repair-tool',
    inputs: { 修缮耗材: 0.2, 工具: 0.001, 电: 1, 店铺租金: 0.1, 运输服务: 0.05 },
    output: '工具',
    outputQuantity: 0,
    tier: 'skilled',
    tools: [{ commodity: '工具', wearPerSession: 0.0005 }],
    industryTag: 'repair',
    restoresDurability: { commodity: '工具', amount: 0.5 },
    fixedWorkMs: 3_600_000,
  },
  {
    id: 'haul-freight',
    inputs: { 柴油: 0.04, 电: 0.1, 店铺租金: 0.001, 工具: 0.0001 },
    output: '运输服务',
    outputQuantity: 1,
    tier: 'skilled',
    industryTag: 'logistics',
  },
  {
    id: 'brew-tea',
    inputs: { 茶叶: 0.01, 电: 0.5, 包装耗材: 0.1, 店铺租金: 0.05, 运输服务: 0.02, 工具: 0.0001 },
    output: '茶水',
    outputQuantity: 1,
    tier: 'general',
    industryTag: 'services',
  },
  {
    id: 'pour-wine',
    inputs: { 白酒: 0.05, 电: 0.5, 包装耗材: 0.1, 店铺租金: 0.05, 运输服务: 0.02 },
    output: '酒水',
    outputQuantity: 1,
    tier: 'general',
    industryTag: 'services',
  },
  {
    id: 'lodge-night',
    inputs: { 日用品: 1, 电: 8, 包装耗材: 0.2, 店铺租金: 0.8, 运输服务: 0.1 },
    output: '住宿',
    outputQuantity: 1,
    tier: 'skilled',
    industryTag: 'services',
  },
  {
    id: 'haircut',
    inputs: { 日化用品: 0.1, 电: 0.5, 店铺租金: 0.3, 运输服务: 0.02, 工具: 0.0001 },
    output: '理发',
    outputQuantity: 1,
    tier: 'skilled',
    industryTag: 'personal-service',
  },
  {
    id: 'class-hour',
    inputs: { 日用品: 0.2, 电: 1, 店铺租金: 0.5, 运输服务: 0.02 },
    output: '职教课时',
    outputQuantity: 1,
    tier: 'professional',
    industryTag: 'education',
  },
  {
    id: 'court-hour',
    inputs: { 日用品: 0.1, 电: 2, 店铺租金: 0.4, 运输服务: 0.02 },
    output: '球馆时段',
    outputQuantity: 1,
    tier: 'general',
    industryTag: 'services',
  },
];

/**
 * The chain-level material coefficient scale. It keeps each chain's intermediate input rate in the
 * county IO band after the five D16 categories were added; it is definition data, not a behaviour
 * knob. Energy coefficients are handled separately below.
 */
const INPUT_SCALE: Readonly<Record<CountyV2ChainForScale, number>> = deepFreeze({
  'agri-food': 0.95,
  building: 0.9,
  'light-industry': 0.85,
  'energy-machinery': 1.0,
  services: 1.5,
});

type CountyV2ChainForScale =
  | 'agri-food'
  | 'building'
  | 'light-industry'
  | 'energy-machinery'
  | 'services';

function chainOfOutput(output: string): CountyV2ChainForScale {
  if (
    [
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
      '一桌菜',
      '茶叶',
      '白酒',
    ].includes(output)
  )
    return 'agri-food';
  if (['原木', '砂石', '黏土', '板材', '砖', '水泥', '修缮耗材', '钢材'].includes(output))
    return 'building';
  if (
    ['棉花', '棉布', '成衣', '鞋', '日化用品', '家具', '日用品', '药品', '外部工业品'].includes(
      output,
    )
  )
    return 'light-industry';
  if (
    ['柴油', '工具', '化肥', '种子', '饲料', '电', '水', '五金件', '家电', '修理服务'].includes(
      output,
    )
  )
    return 'energy-machinery';
  return 'services';
}

function scaledInputs(spec: RecipeSpec): Readonly<Record<string, number>> {
  const chain = chainOfOutput(spec.output);
  const factor = INPUT_SCALE[chain];
  // Energy is a smaller share of intermediate inputs in a county than the first pass implied;
  // rent and freight carry more of the service and energy-chain cost.
  const energyFactor =
    chain === 'services'
      ? 0.4
      : chain === 'building'
        ? 0.35
        : chain === 'energy-machinery'
          ? 0.3
          : 0.55;
  return Object.fromEntries(
    Object.entries(spec.inputs).map(([good, amount]) => [
      good,
      amount *
        factor *
        (good === '电'
          ? energyFactor
          : good === '柴油'
            ? 0.8
            : good === '店铺租金' && chain === 'services'
              ? 1.6
              : good === '店铺租金' && chain === 'energy-machinery'
                ? 1.5
                : 1),
    ]),
  );
}

function importPrice(commodity: string): number {
  const good = countyV2PortGood(commodity);
  return portUnitPrice(COUNTY_V2_PORT, good, 'import', good.path.referencePrice);
}

function exportPrice(commodity: string): number {
  const good = countyV2PortGood(commodity);
  return portUnitPrice(COUNTY_V2_PORT, good, 'export', good.path.referencePrice);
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

function solveRecipes(): CountyV2ProcessRecipe[] {
  const unitCost = new Map<string, number>();
  const recipes: CountyV2ProcessRecipe[] = [];
  const byproductGoods = new Set(SPECS.flatMap((spec) => Object.keys(spec.byproducts ?? {})));
  for (const spec of SPECS) {
    const priceOf = (name: string) => {
      const imported = importPrice(name);
      const local = unitCost.get(name);
      const sourced = local === undefined ? imported : Math.min(local, imported);
      return byproductGoods.has(name) ? Math.min(sourced, exportPrice(name)) : sourced;
    };
    const inputs = scaledInputs(spec);
    const inputCost = sumCost(inputs, priceOf);
    const toolCost = sumCost(
      Object.fromEntries((spec.tools ?? []).map((tool) => [tool.commodity, tool.wearPerSession])),
      priceOf,
    );
    const revenue =
      (spec.outputQuantity > 0 ? spec.outputQuantity * exportPrice(spec.output) : 0) +
      sumCost(spec.byproducts ?? {}, exportPrice);
    const requiredLabour = revenue - inputCost - toolCost + Math.max(1, revenue * 0.05);
    const wage = SOLVE_WAGES_PER_HOUR[spec.tier];
    const workMs =
      spec.fixedWorkMs ??
      (requiredLabour > 0
        ? Math.max(1_000, Math.ceil((requiredLabour / wage) * 3_600_000))
        : 1_000);
    const cost = inputCost + (workMs / 3_600_000) * wage + toolCost;
    const byproductCredit = sumCost(spec.byproducts ?? {}, exportPrice);
    if (spec.outputQuantity > 0)
      unitCost.set(spec.output, (cost - byproductCredit) / spec.outputQuantity);
    recipes.push({
      version: PROCESS_RECIPE_VERSION,
      id: spec.id,
      inputs,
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
      ...(spec.output !== undefined && COUNTY_V2_SHELF_LIFE_MS[spec.output] !== undefined
        ? { shelfLifeMs: COUNTY_V2_SHELF_LIFE_MS[spec.output]! }
        : {}),
      ...(spec.restoresDurability === undefined
        ? {}
        : { restoresDurability: spec.restoresDurability }),
    });
  }
  return recipes;
}

export const COUNTY_V2_PROCESS_RECIPES: CountyV2ProcessCatalog = deepFreeze({
  version: PROCESS_RECIPE_VERSION,
  recipes: solveRecipes(),
});

/** The solved local cost of one unit of a good (the cheapest recipe session cost per unit). */
export function countyV2LocalUnitCost(output: string): number | undefined {
  let best: number | undefined;
  for (const recipe of COUNTY_V2_PROCESS_RECIPES.recipes) {
    const quantity = recipe.outputs[output];
    if (quantity === undefined || quantity <= 0) continue;
    const inputCost = sumCost(
      recipe.inputs,
      (name) => countyV2LocalUnitCost(name) ?? importPrice(name),
    );
    const toolCost = sumCost(
      Object.fromEntries(recipe.tools.map((tool) => [tool.commodity, tool.wearPerSession])),
      (name) => countyV2LocalUnitCost(name) ?? importPrice(name),
    );
    const labour =
      (Math.min(...recipe.skillRequirements.map((requirement) => requirement.workMs)) / 3_600_000) *
      SOLVE_WAGES_PER_HOUR[recipe.skillRequirements[0]!.tier];
    const cost = (inputCost + labour + toolCost) / quantity;
    if (best === undefined || cost < best) best = cost;
  }
  return best;
}

export function countyV2ImportPrice(commodity: string): number {
  return importPrice(commodity);
}

export function countyV2ExportPrice(commodity: string): number {
  return exportPrice(commodity);
}

/** The legacy goods recipes, mirrored from the v2 process catalog for the old materials policy. */
export const COUNTY_V2_LEGACY_RECIPES = deepFreeze(
  COUNTY_V2_PROCESS_RECIPES.recipes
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
        timeCostSeconds: Math.max(1, Math.ceil(workMs / 1_000)),
        rewardProbabilityPercent: 0,
        source: 'county-town-2024-v2 legacy mirror of production-process-v2',
      };
    }),
);
