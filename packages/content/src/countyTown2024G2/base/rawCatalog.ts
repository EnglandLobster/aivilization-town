/**
 * The county slice's goods, units and reference prices (`county-town-2024-v1`).
 *
 * This is data only. Every name here is a content name: no domain package or world handler may
 * read it by name (AGENTS.md §8, RFC §5.5). Prices are 2024 central-China county monitoring values
 * rounded for calibration; they are a definition input, not a claim about one real town.
 */
import type {
  CommodityConfig,
  CommodityPriceCategory,
  CommodityTier,
  GoodConsumption,
} from '@aivilization/economy';
import { deepFreeze } from '../../deepFreeze';

export type CountyGoodRole =
  | 'grain'
  | 'vegetable'
  | 'livestock'
  | 'food-intermediate'
  | 'food-final'
  | 'meal'
  | 'timber'
  | 'building-material'
  | 'durable'
  | 'consumable'
  | 'medicine'
  | 'tool'
  | 'farm-input'
  | 'fuel';

/** One good the county slice knows: its catalog row and its port/calibration terms. */
export type CountyGoodSpec = {
  readonly name: string;
  readonly unit: string;
  readonly tier: CommodityTier;
  readonly role: CountyGoodRole;
  readonly priceCategory: CommodityPriceCategory;
  /** Reference price in cents per display unit (the port path's mean). */
  readonly referencePrice: number;
  /** Kilograms per display unit, for freight. */
  readonly unitWeightKg: number;
  /** One unit's satiety when eaten; absent means not eaten. */
  readonly satiety?: number;
  /** One unit's utility when consumed as a final good; absent means not a final good. */
  readonly consumption?: GoodConsumption;
  /** Most units one day may import/export at the port. */
  readonly dailyImportDepth: number;
  readonly dailyExportDepth: number;
  /** Days after production an output spoils; absent means it keeps. */
  readonly shelfLifeDays?: number;
  readonly note: string;
};

const DAY_MS = 86_400_000;
const source = 'county-town-2024-v1 calibration (2024 central-China county monitoring prices)';

/**
 * Thirty goods: two physical chains (farm-food-catering, timber-building) plus the goods a county
 * imports from the port. Quantities are unit-free numbers; the unit is what a resident reads.
 */
export const COUNTY_GOOD_SPECS: readonly CountyGoodSpec[] = deepFreeze([
  // Farm-food chain: raw.
  {
    name: '稻谷',
    unit: '公斤',
    tier: 'Primary',
    role: 'grain',
    priceCategory: 'food',
    referencePrice: 260,
    unitWeightKg: 1,
    dailyImportDepth: 4_000,
    dailyExportDepth: 4_000,
    note: 'paddy, 2024 middle-season rice purchase price',
  },
  {
    name: '小麦',
    unit: '公斤',
    tier: 'Primary',
    role: 'grain',
    priceCategory: 'food',
    referencePrice: 300,
    unitWeightKg: 1,
    dailyImportDepth: 4_000,
    dailyExportDepth: 4_000,
    note: 'wheat, 2024 minimum purchase price band',
  },
  {
    name: '蔬菜',
    unit: '公斤',
    tier: 'Primary',
    role: 'vegetable',
    priceCategory: 'food',
    referencePrice: 400,
    unitWeightKg: 1,
    satiety: 10,
    dailyImportDepth: 3_000,
    dailyExportDepth: 3_000,
    shelfLifeDays: 7,
    note: 'leaf vegetables, county market average',
  },
  {
    name: '大豆',
    unit: '公斤',
    tier: 'Primary',
    role: 'grain',
    priceCategory: 'food',
    referencePrice: 300,
    unitWeightKg: 1,
    dailyImportDepth: 3_000,
    dailyExportDepth: 3_000,
    note: 'imported and local soybeans for oil and tofu',
  },
  {
    name: '生猪',
    unit: '公斤',
    tier: 'Primary',
    role: 'livestock',
    priceCategory: 'food',
    referencePrice: 1500,
    unitWeightKg: 1,
    dailyImportDepth: 1_000,
    dailyExportDepth: 1_000,
    note: 'live hog, 2024 county farm-gate price',
  },
  {
    name: '鸡蛋',
    unit: '公斤',
    tier: 'Primary',
    role: 'livestock',
    priceCategory: 'food',
    referencePrice: 1200,
    unitWeightKg: 1,
    satiety: 15,
    dailyImportDepth: 1_500,
    dailyExportDepth: 1_500,
    shelfLifeDays: 14,
    note: 'shell eggs, county market average',
  },

  // Farm-food chain: processed.
  {
    name: '大米',
    unit: '公斤',
    tier: 'SecondaryProcessedFood',
    role: 'food-intermediate',
    priceCategory: 'food',
    referencePrice: 600,
    unitWeightKg: 1,
    satiety: 40,
    dailyImportDepth: 4_000,
    dailyExportDepth: 4_000,
    shelfLifeDays: 180,
    note: 'milled rice, 2.6–3.2 yuan per jin band converted to kilograms',
  },
  {
    name: '面粉',
    unit: '公斤',
    tier: 'SecondaryProcessedFood',
    role: 'food-intermediate',
    priceCategory: 'food',
    referencePrice: 450,
    unitWeightKg: 1,
    satiety: 40,
    dailyImportDepth: 4_000,
    dailyExportDepth: 4_000,
    shelfLifeDays: 120,
    note: 'wheat flour, county flour mill ex-works',
  },
  {
    name: '挂面',
    unit: '公斤',
    tier: 'SecondaryProcessedFood',
    role: 'food-intermediate',
    priceCategory: 'food',
    referencePrice: 700,
    unitWeightKg: 1,
    satiety: 40,
    dailyImportDepth: 3_000,
    dailyExportDepth: 3_000,
    shelfLifeDays: 180,
    note: 'dried noodles, county retail',
  },
  {
    name: '食用油',
    unit: '公斤',
    tier: 'SecondaryProcessedFood',
    role: 'food-intermediate',
    priceCategory: 'food',
    referencePrice: 1500,
    unitWeightKg: 1,
    satiety: 20,
    dailyImportDepth: 1_500,
    dailyExportDepth: 1_500,
    shelfLifeDays: 180,
    note: 'soybean oil, county retail',
  },
  {
    name: '豆腐',
    unit: '公斤',
    tier: 'SecondaryProcessedFood',
    role: 'food-final',
    priceCategory: 'food',
    referencePrice: 500,
    unitWeightKg: 1,
    satiety: 15,
    dailyImportDepth: 1_500,
    dailyExportDepth: 1_500,
    shelfLifeDays: 2,
    note: 'fresh tofu, county market',
  },
  {
    name: '猪肉',
    unit: '公斤',
    tier: 'SecondaryProcessedFood',
    role: 'food-intermediate',
    priceCategory: 'food',
    referencePrice: 2600,
    unitWeightKg: 1,
    satiety: 30,
    dailyImportDepth: 1_500,
    dailyExportDepth: 1_500,
    shelfLifeDays: 3,
    note: 'pork, 15.5 yuan per jin converted to kilograms',
  },
  {
    name: '熟食',
    unit: '份',
    tier: 'SecondaryProcessedFood',
    role: 'food-final',
    priceCategory: 'food',
    referencePrice: 1800,
    unitWeightKg: 0.5,
    satiety: 35,
    dailyImportDepth: 800,
    dailyExportDepth: 800,
    shelfLifeDays: 1,
    note: 'cooked deli portion, county cooked-food counter',
  },
  {
    name: '一碗面',
    unit: '碗',
    tier: 'SecondaryProcessedFood',
    role: 'meal',
    priceCategory: 'food',
    referencePrice: 1200,
    unitWeightKg: 0.6,
    satiety: 50,
    dailyImportDepth: 800,
    dailyExportDepth: 800,
    shelfLifeDays: 1,
    note: 'a bowl of noodles served hot, 10–15 yuan',
  },
  {
    name: '一桌菜',
    unit: '桌',
    tier: 'SecondaryProcessedFood',
    role: 'meal',
    priceCategory: 'food',
    referencePrice: 18_000,
    unitWeightKg: 5,
    satiety: 200,
    dailyImportDepth: 200,
    dailyExportDepth: 200,
    shelfLifeDays: 1,
    note: 'a table meal for a family gathering, 25–50 yuan per head',
  },

  // Timber-building chain: raw.
  {
    name: '原木',
    unit: '立方米',
    tier: 'Primary',
    role: 'timber',
    priceCategory: 'non-food',
    referencePrice: 70_000,
    unitWeightKg: 700,
    dailyImportDepth: 80,
    dailyExportDepth: 80,
    note: 'softwood log, county timber yard',
  },
  {
    name: '砂石',
    unit: '吨',
    tier: 'Primary',
    role: 'building-material',
    priceCategory: 'non-food',
    referencePrice: 9000,
    unitWeightKg: 1_000,
    dailyImportDepth: 300,
    dailyExportDepth: 300,
    note: 'river sand and crushed stone, delivered',
  },
  {
    name: '黏土',
    unit: '吨',
    tier: 'Primary',
    role: 'building-material',
    priceCategory: 'non-food',
    referencePrice: 6000,
    unitWeightKg: 1_000,
    dailyImportDepth: 300,
    dailyExportDepth: 300,
    note: 'brick clay, local pit',
  },

  // Timber-building chain: processed.
  {
    name: '板材',
    unit: '立方米',
    tier: 'SecondaryRefiningMaterial',
    role: 'timber',
    priceCategory: 'non-food',
    referencePrice: 130_000,
    unitWeightKg: 600,
    dailyImportDepth: 120,
    dailyExportDepth: 120,
    note: 'sawn boards and panels, county sawmill',
  },
  {
    name: '砖',
    unit: '千块',
    tier: 'SecondaryRefiningMaterial',
    role: 'building-material',
    priceCategory: 'non-food',
    referencePrice: 55_000,
    unitWeightKg: 2_500,
    dailyImportDepth: 300,
    dailyExportDepth: 300,
    note: 'fired clay bricks, per thousand',
  },
  {
    name: '水泥',
    unit: '吨',
    tier: 'SecondaryRefiningMaterial',
    role: 'building-material',
    priceCategory: 'non-food',
    referencePrice: 42_000,
    unitWeightKg: 1_000,
    dailyImportDepth: 200,
    dailyExportDepth: 200,
    note: 'ordinary Portland cement, imported by the port',
  },
  {
    name: '家具',
    unit: '件',
    tier: 'SecondaryRefiningMaterial',
    role: 'durable',
    priceCategory: 'non-food',
    referencePrice: 90_000,
    unitWeightKg: 30,
    consumption: { kind: 'durable', utilityPoints: 30, lifetimeSeconds: 3_650 * 24 * 3600 },
    dailyImportDepth: 80,
    dailyExportDepth: 80,
    note: 'carpenter-built table or wardrobe',
  },
  {
    name: '修缮耗材',
    unit: '套',
    tier: 'SecondaryRefiningMaterial',
    role: 'consumable',
    priceCategory: 'non-food',
    referencePrice: 15_000,
    unitWeightKg: 10,
    dailyImportDepth: 200,
    dailyExportDepth: 200,
    note: 'repair consumables: mortar, nails, timber offcuts, fittings',
  },

  // Imports the county does not make in this slice.
  {
    name: '日用品',
    unit: '件',
    tier: 'TertiaryHighTech',
    role: 'consumable',
    priceCategory: 'non-food',
    referencePrice: 2500,
    unitWeightKg: 1,
    consumption: { kind: 'consumable', utilityPoints: 5 },
    dailyImportDepth: 2_000,
    dailyExportDepth: 2_000,
    note: 'soap, clothing, batteries and other daily goods from the port',
  },
  {
    name: '药品',
    unit: '盒',
    tier: 'TertiaryHighTech',
    role: 'medicine',
    priceCategory: 'non-food',
    referencePrice: 3000,
    unitWeightKg: 0.2,
    consumption: { kind: 'consumable', utilityPoints: 20 },
    dailyImportDepth: 1_000,
    dailyExportDepth: 1_000,
    note: 'clinic medicines from the port',
  },
  {
    name: '工具',
    unit: '件',
    tier: 'TertiaryHighTech',
    role: 'tool',
    priceCategory: 'non-food',
    referencePrice: 16_000,
    unitWeightKg: 5,
    dailyImportDepth: 300,
    dailyExportDepth: 300,
    note: 'durable tools: mill roller, butcher knife, carpenter plane',
  },
  {
    name: '化肥',
    unit: '袋',
    tier: 'TertiaryHighTech',
    role: 'farm-input',
    priceCategory: 'non-food',
    referencePrice: 11_000,
    unitWeightKg: 50,
    dailyImportDepth: 600,
    dailyExportDepth: 600,
    note: 'compound fertiliser, 50 kg bag, port import',
  },
  {
    name: '种子',
    unit: '公斤',
    tier: 'TertiaryHighTech',
    role: 'farm-input',
    priceCategory: 'non-food',
    referencePrice: 900,
    unitWeightKg: 1,
    dailyImportDepth: 600,
    dailyExportDepth: 600,
    note: 'certified rice, wheat and vegetable seed, port import',
  },
  {
    name: '饲料',
    unit: '公斤',
    tier: 'TertiaryHighTech',
    role: 'farm-input',
    priceCategory: 'non-food',
    referencePrice: 320,
    unitWeightKg: 1,
    dailyImportDepth: 8_000,
    dailyExportDepth: 8_000,
    note: 'compound feed and milling byproduct, port import',
  },
  {
    name: '柴油',
    unit: '升',
    tier: 'TertiaryHighTech',
    role: 'fuel',
    priceCategory: 'non-food',
    referencePrice: 760,
    unitWeightKg: 0.85,
    dailyImportDepth: 3_000,
    dailyExportDepth: 3_000,
    note: 'diesel for field machinery, kiln and haulage',
  },
]);

function catalogGood(spec: CountyGoodSpec): CommodityConfig {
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

/** The 30-good catalog. The legacy recipe table is empty: this slice's processing is `w1` data. */
export const COUNTY_GOODS = deepFreeze({
  goods: COUNTY_GOOD_SPECS.map(catalogGood),
  recipes: [],
});

/** Reference prices by good, in yuan per display unit. */
export const COUNTY_REFERENCE_PRICES: Readonly<Record<string, number>> = deepFreeze(
  Object.fromEntries(COUNTY_GOOD_SPECS.map((spec) => [spec.name, spec.referencePrice])),
);

/** Unit weights by good. */
export const COUNTY_UNIT_WEIGHTS: Readonly<Record<string, number>> = deepFreeze(
  Object.fromEntries(COUNTY_GOOD_SPECS.map((spec) => [spec.name, spec.unitWeightKg])),
);

/** Shelf life in milliseconds by good, when the good spoils. */
export const COUNTY_SHELF_LIFE_MS: Readonly<Record<string, number>> = deepFreeze(
  Object.fromEntries(
    COUNTY_GOOD_SPECS.filter((spec) => spec.shelfLifeDays !== undefined).map((spec) => [
      spec.name,
      spec.shelfLifeDays! * DAY_MS,
    ]),
  ),
);

/** The spec of one good; throws `unknown-county-good` for a name outside the slice. */
export function countyGoodSpec(name: string): CountyGoodSpec {
  const spec = COUNTY_GOOD_SPECS.find((candidate) => candidate.name === name);
  if (spec === undefined) throw new Error(`unknown-county-good:${name}`);
  return spec;
}
