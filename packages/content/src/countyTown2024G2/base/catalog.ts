/**
 * `county-town-2024-v2` goods, units and reference prices.
 *
 * The v1 slice sold thirty goods along two physical chains. v2 keeps every v1 good and adds the
 * four-chain-one-service slice: light industry (cotton, cloth, clothes, shoes, household chemistry,
 * hardware, appliances), the energy and repair chain (electricity, steel, repair), and the services
 * a county seat actually sells (freight, shop rent, tea, wine, lodging, haircut, class hours, court
 * time). Every good is a port-traded good, so each law input has a source and each output an outlet;
 * the reference prices are 2024 central-China county monitoring values, rounded for calibration.
 *
 * Data only. A name here is a content name: no domain package reads it.
 */
import type {
  CommodityConfig,
  CommodityPriceCategory,
  CommodityTier,
  GoodConsumption,
} from '@aivilization/economy';
import { deepFreeze } from '../../deepFreeze';
import { COUNTY_GOOD_SPECS, type CountyGoodSpec } from './rawCatalog';
import type { CountyV2Chain } from './types';

const source = 'county-town-2024-v2 calibration (2024 county monitoring prices, province-weighted)';

export type CountyV2GoodSpec = Omit<CountyGoodSpec, 'role'> & {
  readonly role: string;
  /** The chain the good is counted in for value composition; services have their own chain. */
  readonly chain: CountyV2Chain;
};

/** A final good bought over a counter: retail price is the wholesale price times the margin. */
const RETAIL_GOODS = new Set([
  '大米',
  '面粉',
  '挂面',
  '蔬菜',
  '猪肉',
  '鸡蛋',
  '食用油',
  '豆腐',
  '熟食',
  '日用品',
  '药品',
  '修缮耗材',
  '家具',
  '柴油',
  '成衣',
  '鞋',
  '日化用品',
  '家电',
  '五金件',
]);

/** The five intermediate inputs D16 puts into every firm's process cost. */
export const COUNTY_INTERMEDIATE_INPUTS = deepFreeze([
  '电',
  '柴油',
  '包装耗材',
  '店铺租金',
  '运输服务',
] as const);

const NEW_SPECS: readonly CountyV2GoodSpec[] = [
  // Energy, packaging, freight and shop rent: the five D16 intermediate categories.
  {
    name: '水',
    unit: '吨',
    tier: 'SecondaryRefiningMaterial',
    role: 'utility',
    chain: 'energy-machinery',
    priceCategory: 'non-food',
    referencePrice: 320,
    unitWeightKg: 1,
    dailyImportDepth: 80_000,
    dailyExportDepth: 5_000,
    note: 'piped water at the county water works, metered or flat-rate',
  },
  {
    name: '电',
    unit: '千瓦时',
    tier: 'SecondaryRefiningMaterial',
    role: 'energy',
    chain: 'energy-machinery',
    priceCategory: 'non-food',
    referencePrice: 75,
    unitWeightKg: 0,
    dailyImportDepth: 400_000,
    dailyExportDepth: 40_000,
    note: 'grid electricity at the county transformer, residential and commercial same price',
  },
  {
    name: '包装耗材',
    unit: '件',
    tier: 'SecondaryRefiningMaterial',
    role: 'consumable',
    chain: 'light-industry',
    priceCategory: 'non-food',
    referencePrice: 240,
    unitWeightKg: 0.05,
    dailyImportDepth: 30_000,
    dailyExportDepth: 2_000,
    note: 'paper and plastic packaging, bought from the prefecture',
  },
  {
    name: '运输服务',
    unit: '吨公里',
    tier: 'TertiaryHighTech',
    role: 'service',
    chain: 'services',
    priceCategory: 'non-food',
    referencePrice: 62,
    unitWeightKg: 0.001,
    dailyImportDepth: 800_000,
    dailyExportDepth: 30_000,
    note: 'road haulage from the county gate to the prefecture terminal',
  },
  {
    name: '店铺租金',
    unit: '平方米月',
    tier: 'TertiaryHighTech',
    role: 'service',
    chain: 'services',
    priceCategory: 'non-food',
    referencePrice: 2100,
    unitWeightKg: 0.001,
    dailyImportDepth: 30_000,
    dailyExportDepth: 5_000,
    note: 'shop-floor rent per square metre per month on the county street',
  },
  // Light industry: cotton, cloth, clothes, shoes, household chemistry, hardware, appliances.
  {
    name: '棉花',
    unit: '公斤',
    tier: 'Primary',
    role: 'grain',
    chain: 'light-industry',
    priceCategory: 'non-food',
    referencePrice: 1500,
    unitWeightKg: 1,
    dailyImportDepth: 8_000,
    dailyExportDepth: 2_000,
    note: 'ginned cotton, imported from the prefecture',
  },
  {
    name: '棉布',
    unit: '米',
    tier: 'SecondaryRefiningMaterial',
    role: 'fabric',
    chain: 'light-industry',
    priceCategory: 'non-food',
    referencePrice: 2100,
    unitWeightKg: 0.25,
    dailyImportDepth: 12_000,
    dailyExportDepth: 2_000,
    note: 'grey cotton cloth woven on the county looms',
  },
  {
    name: '成衣',
    unit: '件',
    tier: 'SecondaryRefiningMaterial',
    role: 'durable',
    chain: 'light-industry',
    priceCategory: 'non-food',
    referencePrice: 9600,
    unitWeightKg: 0.6,
    consumption: { kind: 'durable', utilityPoints: 18, lifetimeSeconds: 365 * 86_400_000 },
    dailyImportDepth: 4_000,
    dailyExportDepth: 1_000,
    note: 'cotton garments sewn in the county workshop',
  },
  {
    name: '鞋',
    unit: '双',
    tier: 'SecondaryRefiningMaterial',
    role: 'durable',
    chain: 'light-industry',
    priceCategory: 'non-food',
    referencePrice: 12_800,
    unitWeightKg: 0.9,
    consumption: { kind: 'durable', utilityPoints: 16, lifetimeSeconds: 548 * 86_400_000 },
    dailyImportDepth: 3_000,
    dailyExportDepth: 800,
    note: 'cloth shoes and work boots',
  },
  {
    name: '日化用品',
    unit: '瓶',
    tier: 'SecondaryRefiningMaterial',
    role: 'consumable',
    chain: 'light-industry',
    priceCategory: 'non-food',
    referencePrice: 2400,
    unitWeightKg: 0.5,
    consumption: { kind: 'consumable', utilityPoints: 5 },
    dailyImportDepth: 6_000,
    dailyExportDepth: 1_000,
    note: 'soap, detergent and shampoo, blended locally from port inputs',
  },
  {
    name: '钢材',
    unit: '公斤',
    tier: 'SecondaryRefiningMaterial',
    role: 'building-material',
    chain: 'building',
    priceCategory: 'non-food',
    referencePrice: 540,
    unitWeightKg: 1,
    dailyImportDepth: 20_000,
    dailyExportDepth: 2_000,
    note: 'rebar and section steel, imported from the prefecture mill',
  },
  {
    name: '五金件',
    unit: '件',
    tier: 'SecondaryRefiningMaterial',
    role: 'tool',
    chain: 'energy-machinery',
    priceCategory: 'non-food',
    referencePrice: 1900,
    unitWeightKg: 0.8,
    dailyImportDepth: 8_000,
    dailyExportDepth: 1_000,
    note: 'hinges, locks, farm-tool parts and appliance fittings',
  },
  {
    name: '家电',
    unit: '台',
    tier: 'TertiaryHighTech',
    role: 'durable',
    chain: 'energy-machinery',
    priceCategory: 'non-food',
    referencePrice: 88_000,
    unitWeightKg: 18,
    consumption: { kind: 'durable', utilityPoints: 32, lifetimeSeconds: 2_920 * 86_400_000 },
    dailyImportDepth: 800,
    dailyExportDepth: 120,
    note: 'fans, cookers and small refrigerators, assembled and repaired locally',
  },
  // Energy and repair services.
  {
    name: '修理服务',
    unit: '次',
    tier: 'TertiaryHighTech',
    role: 'service',
    chain: 'energy-machinery',
    priceCategory: 'non-food',
    referencePrice: 6500,
    unitWeightKg: 0.001,
    dailyImportDepth: 2_000,
    dailyExportDepth: 200,
    note: 'appliance, pump and farm-machinery repair at the county shop',
  },
  // Services chain: the four commercial formats.
  {
    name: '茶水',
    unit: '杯',
    tier: 'TertiaryHighTech',
    role: 'meal',
    chain: 'services',
    priceCategory: 'food',
    referencePrice: 600,
    unitWeightKg: 0.3,
    satiety: 4,
    dailyImportDepth: 6_000,
    dailyExportDepth: 1_000,
    note: 'a cup of tea in the third space',
  },
  {
    name: '酒水',
    unit: '杯',
    tier: 'TertiaryHighTech',
    role: 'meal',
    chain: 'services',
    priceCategory: 'food',
    referencePrice: 1200,
    unitWeightKg: 0.3,
    satiety: 3,
    dailyImportDepth: 4_000,
    dailyExportDepth: 800,
    note: 'a glass of grain liquor at the small tavern',
  },
  {
    name: '住宿',
    unit: '夜',
    tier: 'TertiaryHighTech',
    role: 'service',
    chain: 'services',
    priceCategory: 'non-food',
    referencePrice: 13_800,
    unitWeightKg: 0.001,
    dailyImportDepth: 1_500,
    dailyExportDepth: 100,
    note: 'one bed-night at the county inn',
  },
  {
    name: '理发',
    unit: '次',
    tier: 'TertiaryHighTech',
    role: 'service',
    chain: 'services',
    priceCategory: 'non-food',
    referencePrice: 2600,
    unitWeightKg: 0.001,
    dailyImportDepth: 2_500,
    dailyExportDepth: 200,
    note: 'a haircut at the street barber',
  },
  {
    name: '职教课时',
    unit: '课时',
    tier: 'TertiaryHighTech',
    role: 'service',
    chain: 'services',
    priceCategory: 'non-food',
    referencePrice: 4500,
    unitWeightKg: 0.001,
    dailyImportDepth: 4_000,
    dailyExportDepth: 300,
    note: 'one vocational class hour at the county training room',
  },
  {
    name: '球馆时段',
    unit: '场',
    tier: 'TertiaryHighTech',
    role: 'service',
    chain: 'services',
    priceCategory: 'non-food',
    referencePrice: 3200,
    unitWeightKg: 0.001,
    dailyImportDepth: 2_000,
    dailyExportDepth: 150,
    note: 'one hour on the county sports-hall court',
  },
  {
    name: '茶叶',
    unit: '公斤',
    tier: 'Primary',
    role: 'grain',
    chain: 'agri-food',
    priceCategory: 'food',
    referencePrice: 9000,
    unitWeightKg: 1,
    dailyImportDepth: 600,
    dailyExportDepth: 200,
    note: 'coarse tea leaf, imported from the hill villages',
  },
  {
    name: '白酒',
    unit: '升',
    tier: 'SecondaryProcessedFood',
    role: 'food-intermediate',
    chain: 'services',
    priceCategory: 'food',
    referencePrice: 5000,
    unitWeightKg: 1,
    dailyImportDepth: 800,
    dailyExportDepth: 200,
    note: 'bulk grain liquor, poured at the tavern',
  },
  {
    name: '外部工业品',
    unit: '件',
    tier: 'TertiaryHighTech',
    role: 'durable',
    chain: 'light-industry',
    priceCategory: 'non-food',
    referencePrice: 22_000,
    unitWeightKg: 5,
    consumption: { kind: 'durable', utilityPoints: 20, lifetimeSeconds: 3 * 365 * 86_400_000 },
    dailyImportDepth: 20_000,
    dailyExportDepth: 500,
    note: 'appliances, electronics and furniture bought from the prefecture, not made in the county',
  },
  {
    name: '外部服务',
    unit: '次',
    tier: 'TertiaryHighTech',
    role: 'service',
    chain: 'services',
    priceCategory: 'non-food',
    referencePrice: 12_000,
    unitWeightKg: 0.001,
    dailyImportDepth: 20_000,
    dailyExportDepth: 500,
    note: 'medical, travel and business services bought outside the county',
  },
  {
    name: '垃圾',
    unit: '公斤',
    tier: 'SpecialReward',
    role: 'waste',
    chain: 'services',
    priceCategory: 'non-food',
    referencePrice: 40,
    unitWeightKg: 1,
    dailyImportDepth: 1,
    dailyExportDepth: 1,
    note: 'collected household and shop waste; a bad thing, not a product',
  },
];

/**
 * v2 wholesale prices where the v1 reference no longer matches the four-chain slice. A new
 * definition id may restate its own prices; the v1 table is untouched. The values keep each
 * recipe's material cost near 55–70% of its producer price, as the county IO table says.
 */
const V2_PRICE_OVERRIDES: Readonly<Record<string, number>> = deepFreeze({
  生猪: 1800,
  大米: 700,
  面粉: 700,
  挂面: 900,
  食用油: 2200,
  豆腐: 700,
  熟食: 2000,
  一桌菜: 16_000,
});

/** Every v2 good spec: the v1 thirty with their chain, then the twenty new goods. */
export const COUNTY_CATALOG_GOOD_SPECS: readonly CountyV2GoodSpec[] = deepFreeze([
  ...COUNTY_GOOD_SPECS.map((spec) => ({
    ...spec,
    referencePrice: V2_PRICE_OVERRIDES[spec.name] ?? spec.referencePrice,
    chain: chainOfV1Good(spec.name),
  })),
  ...NEW_SPECS,
]);

function chainOfV1Good(name: string): CountyV2Chain {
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
    ].includes(name)
  )
    return 'agri-food';
  if (['原木', '砂石', '黏土', '板材', '砖', '水泥', '修缮耗材'].includes(name)) return 'building';
  if (['家具', '日用品', '药品'].includes(name)) return 'light-industry';
  if (['柴油', '工具', '化肥', '种子', '饲料'].includes(name)) return 'energy-machinery';
  return 'services';
}

function catalogGood(spec: CountyV2GoodSpec): CommodityConfig {
  return {
    name: spec.name,
    unit: spec.unit,
    tier: spec.tier,
    minResidentialTier: null,
    role: spec.role,
    source,
    priceCategory: spec.priceCategory,
    ...(spec.satiety === undefined ? {} : { satiety: spec.satiety }),
    ...(spec.consumption === undefined ? {} : { consumption: spec.consumption }),
  };
}

/** The 50-good catalog. The legacy recipe table is empty; v2 processing is `w1.production`. */
export const COUNTY_CATALOG_GOODS = deepFreeze({
  goods: COUNTY_CATALOG_GOOD_SPECS.map(catalogGood),
  recipes: [],
});

/** Producer (wholesale) price by good, in cents per display unit. */
export const COUNTY_WHOLESALE_PRICES: Readonly<Record<string, number>> = deepFreeze(
  Object.fromEntries(COUNTY_CATALOG_GOOD_SPECS.map((spec) => [spec.name, spec.referencePrice])),
);

/** Retail price by good: a 20% gross margin on the counter goods, the producer price elsewhere. */
export const COUNTY_RETAIL_PRICES: Readonly<Record<string, number>> = deepFreeze(
  Object.fromEntries(
    COUNTY_CATALOG_GOOD_SPECS.map((spec) => [
      spec.name,
      RETAIL_GOODS.has(spec.name) ? Math.round(spec.referencePrice * 1.2) : spec.referencePrice,
    ]),
  ),
);

/** Which goods are sold over a shop counter (retail margin applies). */
export const COUNTY_RETAIL_GOODS: ReadonlySet<string> = new Set(RETAIL_GOODS);

export function countyV2GoodSpec(name: string): CountyV2GoodSpec {
  const spec = COUNTY_CATALOG_GOOD_SPECS.find((candidate) => candidate.name === name);
  if (spec === undefined) throw new Error(`unknown-county-v2-good:${name}`);
  return spec;
}

export function countyV2ChainOf(name: string): CountyV2Chain {
  return countyV2GoodSpec(name).chain;
}

export type { CommodityTier, CommodityPriceCategory, GoodConsumption };
