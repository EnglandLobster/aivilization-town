/**
 * `county-town-2024-g2` value-level content calibration (owner decision 2026-12-14).
 *
 * Every industry is brought to the same coarse layer as a city-builder: a good is a common trading
 * unit with one county reference price; a recipe is a way of producing one unit whose inputs are the
 * few value shares that actually move money (material, energy, freight, packaging), sized from
 * 2024 central-China county prices rather than from tiny physical counts. Farm, mill, kiln,
 * workshop, service and construction baskets are all read with the same ruler.
 *
 * The data lives here as an overlay on the county-v2 table so generation-1 definitions, v2/v3
 * snapshots and old towns keep their bytes. `withG2ValueLevel` writes the calibrated inputs into
 * both the process table (`w1.production`) and its legacy mirror (`economy.goods.recipes`, per one
 * output unit), applies the reference-price overrides to the port and market pools, and replaces
 * the built-stock material baskets with a rural self-built brick-concrete house's value mix.
 *
 * Units stay the common trading units already named in the catalog: bricks per thousand (千块),
 * cement and sand/gravel per tonne (吨), steel per kilogram (公斤), logs/boards per cubic metre
 * (立方米), cloth per metre (米), food per kilogram (公斤), meals per bowl/table/portion, and so on.
 * The fake service good 店铺租金 is removed from generation 2 by `fakeServices.ts` (S6); it is a
 * period cost of the lease, never a recipe input.
 */
import type { TownDefinition } from '@aivilization/world';
import { COUNTY_V2_WHOLESALE_PRICES, type CountyV2Opening } from '../countyTown2024V2';
import { deepFreeze } from '../deepFreeze';
import { COUNTY_G2_EBIKE_GOOD_NAME, COUNTY_G2_EBIKE_WHOLESALE_PRICE } from './ebike';

/**
 * Reference price overrides in cents per display unit (2024 central-China county wholesale prices).
 * Foods and farm gate prices were high/low against the county monitoring band; steel at the
 * prefecture mill with county delivery is about 4.6 yuan/kg; compound fertiliser is 130 yuan a bag.
 * Everything not listed keeps the v2 county reference price.
 */
export const G2_VALUE_LEVEL_PRICE_OVERRIDES: Readonly<Record<string, number>> = deepFreeze({
  小麦: 270,
  蔬菜: 360,
  大豆: 400,
  生猪: 1650,
  鸡蛋: 1050,
  大米: 560,
  面粉: 460,
  挂面: 640,
  食用油: 1500,
  豆腐: 600,
  猪肉: 2300,
  黏土: 5000,
  化肥: 13000,
  钢材: 460,
  [COUNTY_G2_EBIKE_GOOD_NAME]: COUNTY_G2_EBIKE_WHOLESALE_PRICE,
});

/** Reference price (cents per display unit) of one generation-2 good. */
export function g2ValueLevelPrice(good: string): number {
  return G2_VALUE_LEVEL_PRICE_OVERRIDES[good] ?? COUNTY_V2_WHOLESALE_PRICES[good] ?? 0;
}

/** Value-level recipe inputs per session: material, energy, freight and packaging only. */
export const G2_VALUE_LEVEL_RECIPES: Readonly<Record<string, Readonly<Record<string, number>>>> =
  deepFreeze({
    // Farm-food chain.
    'grow-rice': { 种子: 0.04, 化肥: 0.0015, 柴油: 0.02, 电: 0.1 },
    'grow-wheat': { 种子: 0.05, 化肥: 0.0015, 柴油: 0.02, 电: 0.08 },
    'grow-vegetables': { 种子: 0.01, 化肥: 0.005, 柴油: 0.05, 包装耗材: 0.2, 运输服务: 0.4 },
    'grow-soy': { 种子: 0.05, 化肥: 0.001, 柴油: 0.005, 电: 0.01 },
    'raise-pig': { 饲料: 2.9, 药品: 0.005, 电: 0.2, 运输服务: 0.2 },
    'raise-hens': { 饲料: 1.7, 药品: 0.003, 电: 0.2, 包装耗材: 0.05, 运输服务: 0.15 },
    'log-timber': { 柴油: 30, 电: 40, 运输服务: 40 },
    'dig-sand': { 柴油: 5, 电: 10, 运输服务: 25 },
    'dig-clay': { 柴油: 2.5, 电: 5, 运输服务: 18 },
    // Backup diesel generation: 0.27 L/kWh is the real specific fuel consumption; the grid
    // distribution station's default mode buys grid power, so this line is deliberately loss-making
    // at the 0.75 yuan/kWh grid tariff and is not the opening line.
    'generate-electricity': { 柴油: 0.27 },
    'mill-rice': { 稻谷: 1.45, 电: 0.6, 包装耗材: 0.08, 运输服务: 0.1 },
    'mill-flour': { 小麦: 1.35, 电: 0.6, 包装耗材: 0.08, 运输服务: 0.1 },
    'press-oil': { 大豆: 2.65, 电: 1, 包装耗材: 0.1, 运输服务: 0.1 },
    'make-tofu': { 大豆: 1.5, 电: 0.5, 包装耗材: 0.15, 运输服务: 0.1 },
    'slaughter-pig': { 生猪: 1.22, 电: 0.2, 包装耗材: 0.05, 运输服务: 0.05 },
    'make-noodles': { 面粉: 0.9, 电: 0.3, 包装耗材: 0.1, 运输服务: 0.05 },
    'cook-cooked-food': {
      猪肉: 0.3,
      蔬菜: 0.6,
      食用油: 0.08,
      大米: 0.1,
      电: 0.5,
      包装耗材: 0.3,
      运输服务: 0.1,
    },
    'cook-bowl-noodles': {
      挂面: 0.16,
      猪肉: 0.1,
      蔬菜: 0.12,
      食用油: 0.03,
      电: 0.5,
      包装耗材: 0.25,
      运输服务: 0.05,
    },
    'cook-table-meal': {
      大米: 1.2,
      猪肉: 0.9,
      蔬菜: 2.4,
      食用油: 0.3,
      豆腐: 0.6,
      鸡蛋: 0.45,
      电: 1,
      包装耗材: 0.5,
    },
    // Building materials and construction inputs.
    'saw-lumber': { 原木: 1.05, 电: 30, 运输服务: 120 },
    'fire-bricks': { 黏土: 2.2, 砂石: 0.2, 柴油: 18, 电: 25, 运输服务: 60 },
    'make-cement': { 砂石: 1.2, 黏土: 0.2, 柴油: 12, 电: 60, 包装耗材: 10, 运输服务: 60 },
    'make-repair-supplies': { 板材: 0.02, 砖: 0.05, 水泥: 0.1, 运输服务: 5 },
    // Light industry.
    'make-furniture': { 板材: 0.4, 五金件: 1.8, 电: 5, 运输服务: 5 },
    'spin-cotton': { 棉花: 0.95, 电: 2, 包装耗材: 0.1, 运输服务: 0.5 },
    'make-clothes': { 棉布: 2.2, 五金件: 1, 电: 0.5, 包装耗材: 0.3, 运输服务: 0.5 },
    'make-shoes': { 棉布: 2.3, 五金件: 1.2, 电: 0.5, 包装耗材: 0.5, 运输服务: 0.5 },
    'make-detergent': { 日用品: 0.6, 电: 0.5, 包装耗材: 0.5, 运输服务: 0.1 },
    'forge-hardware': { 钢材: 2.5, 电: 2, 运输服务: 0.2 },
    'assemble-appliance': { 五金件: 28, 电: 10, 包装耗材: 1, 运输服务: 5 },
    'repair-tool': { 修缮耗材: 0.2, 电: 0.5 },
    // Services and trades (on-site services are ServiceOrder effects after S5/S6).
    'haul-freight': { 柴油: 0.05 },
    'brew-tea': { 茶叶: 0.03, 电: 0.2, 包装耗材: 0.1, 运输服务: 0.02 },
    'pour-wine': { 白酒: 0.12, 电: 0.2, 包装耗材: 0.1, 运输服务: 0.02 },
  });

/**
 * Rural self-built brick-concrete house material baskets per square metre (goods only, valued at
 * the county reference prices above): rebar 35-42 kg, cement 0.28-0.32 t, sand/gravel 0.75-0.8 t,
 * 120-180 bricks, timber/formwork, and hardware/repair supplies for doors, windows and utilities.
 * The engine's self-build loop books these goods; construction labour is resident work (the
 * imputed value of about 350 yuan/m2 is `G2_BUILD_LABOR_PER_SQM_CENTS`, paid to a local contractor
 * through a service order only when the owner hires one). Material + labour = 1,033-1,111 yuan/m2.
 */
export const G2_VALUE_LEVEL_BUILT_STOCK: Readonly<
  Record<string, Readonly<Record<string, number>>>
> = deepFreeze({
  'old-brick': {
    砖: 0.18,
    水泥: 0.28,
    砂石: 0.8,
    钢材: 35,
    板材: 0.1,
    五金件: 2.5,
    修缮耗材: 0.5,
  },
  'new-frame': {
    砖: 0.12,
    水泥: 0.32,
    砂石: 0.75,
    钢材: 42,
    板材: 0.11,
    五金件: 3.5,
    修缮耗材: 0.6,
  },
  'workshop-shed': {
    砖: 0.1,
    水泥: 0.2,
    砂石: 0.5,
    钢材: 25,
    板材: 0.22,
    五金件: 2,
    修缮耗材: 0.4,
  },
});

/** Imputed local construction labour per square metre, in cents (350 yuan/m2). */
export const G2_BUILD_LABOR_PER_SQM_CENTS = 35_000;

function roundQuantity(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

function valueInventory(inventory: Readonly<Record<string, number>>): number {
  let total = 0;
  for (const [good, quantity] of Object.entries(inventory))
    total += quantity * g2ValueLevelPrice(good);
  return Math.round(total);
}

/** Revalue an opening's enterprise inventories at the calibrated reference prices. */
export function withG2ValueLevelOpening(opening: CountyV2Opening): CountyV2Opening {
  const inventoryValueOf = new Map(
    opening.enterprises.map((enterprise) => [enterprise.id, valueInventory(enterprise.inventory)]),
  );
  const totalInventoryValue = opening.enterprises.reduce(
    (sum, enterprise) => sum + (inventoryValueOf.get(enterprise.id) ?? 0),
    0,
  );
  return deepFreeze({
    ...opening,
    openingBalanceSheet: {
      ...opening.openingBalanceSheet,
      accounts: opening.openingBalanceSheet.accounts.map((account) =>
        account.sector === 'enterprise'
          ? { ...account, inventoryValue: totalInventoryValue }
          : account,
      ),
    },
    foundingFacts: opening.foundingFacts.map((fact) =>
      fact.kind === 'enterprise-founded'
        ? {
            ...fact,
            detail: {
              ...fact.detail,
              inventoryValue: inventoryValueOf.get(fact.subject) ?? fact.detail.inventoryValue,
            },
          }
        : fact,
    ),
  });
}

/** Apply the value-level prices, recipe inputs and building baskets to a generation-2 definition. */
export function withG2ValueLevel(definition: TownDefinition): TownDefinition {
  const w1 = definition.w1;
  if (w1 === undefined) return definition;

  const priceOf = (good: string) => g2ValueLevelPrice(good);
  const portGoods = w1.port.goods.map((good) => {
    const override = G2_VALUE_LEVEL_PRICE_OVERRIDES[good.commodity];
    if (override === undefined) return good;
    return {
      ...good,
      path: {
        ...good.path,
        referencePrice: override,
        min: Math.max(1, override * 0.5),
        max: override * 2,
      },
    };
  });

  const productionRecipes = w1.production.recipes.map((recipe) => {
    const inputs = G2_VALUE_LEVEL_RECIPES[recipe.id];
    return inputs === undefined ? recipe : { ...recipe, inputs };
  });
  const outputQuantityOf = new Map(
    w1.production.recipes.map((recipe) => {
      const output = Object.entries(recipe.outputs)[0];
      return [recipe.id, output?.[1] ?? 1] as const;
    }),
  );
  const legacyRecipes = definition.economy.goods.recipes.map((recipe) => {
    const source = w1.production.recipes.find((entry) =>
      Object.hasOwn(entry.outputs, recipe.output),
    );
    if (source === undefined) return recipe;
    // Sand/gravel stays the raw source of the legacy physical-production mirror.
    if (recipe.output === '砂石') return recipe;
    const inputs = G2_VALUE_LEVEL_RECIPES[source.id];
    if (inputs === undefined) return recipe;
    const quantity = outputQuantityOf.get(source.id) ?? 1;
    return {
      ...recipe,
      inputs: Object.fromEntries(
        Object.entries(inputs).map(([good, amount]) => [
          good,
          roundQuantity(amount / Math.max(1e-9, quantity)),
        ]),
      ),
    };
  });

  const builtStock =
    definition.w2 === undefined
      ? undefined
      : {
          ...definition.w2.builtStock,
          specs: definition.w2.builtStock.specs.map((spec) => {
            const materialCosts = G2_VALUE_LEVEL_BUILT_STOCK[spec.specId];
            return materialCosts === undefined ? spec : { ...spec, materialCosts };
          }),
        };

  const endowment = definition.founding.endowment;
  const marketReservesByGood =
    endowment.marketReservesByGood === undefined
      ? undefined
      : Object.fromEntries(
          Object.entries(endowment.marketReservesByGood).map(([good, pool]) => [
            good,
            { ...pool, currencyReserve: pool.commodityReserve * priceOf(good) },
          ]),
        );

  const baseMaterials = G2_VALUE_LEVEL_BUILT_STOCK['old-brick']!;
  return {
    ...definition,
    economy: {
      ...definition.economy,
      goods: { ...definition.economy.goods, recipes: legacyRecipes },
    },
    founding: {
      ...definition.founding,
      endowment: {
        ...endowment,
        ...(marketReservesByGood === undefined ? {} : { marketReservesByGood }),
      },
    },
    premises: {
      ...definition.premises,
      policy: { ...definition.premises.policy, baseMaterialsPerArea: baseMaterials },
    },
    ...(builtStock === undefined ? {} : { w2: { ...definition.w2!, builtStock } }),
    w1: {
      ...w1,
      production: { ...w1.production, recipes: productionRecipes },
      port: { ...w1.port, goods: portGoods },
    },
  };
}
