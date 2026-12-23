/**
 * `county-town-2024-v2` opening generator: all ages, real households, real firms.
 *
 * The W1 soak ran a county whose definition carried twelve private firms, but the founded world had
 * zero: the opening was a calibration script, not founding data. v2 makes the opening a complete,
 * deterministic transcript: every household, its members and relations; every private firm with
 * cash, inventory, premises lease and employment contract; the public payroll; the pregnancies a
 * birth can come from; the elders near retirement; utilities, waste route and visitors. The same
 * seed and N give byte-identical data. A founding adapter applies the transcript through the
 * ordinary enterprise aggregate (`founding.ts`), so a founded town has a non-zero private sector
 * instead of a public-only labour market.
 */
import { createSeededRandom } from '@aivilization/sim-core';
import type { OpeningBalanceSheet, TownDefinition } from '@aivilization/world';
import { deepFreeze } from '../../deepFreeze';
import { COUNTY_RETAIL_PRICES, COUNTY_WHOLESALE_PRICES } from './catalog';
import { COUNTY_INDUSTRY_TAGS, COUNTY_OCCUPATIONS, countyV2RemittanceRule } from './society';
import {
  COUNTY_PLACES,
  COUNTY_RESIDENCE_LOCATIONS,
  countyV2ResidenceFor,
  countyV2BlockOf,
} from './spatial';
import type {
  CountyV2EmploymentContract,
  CountyV2Enterprise,
  CountyV2FoundingFact,
  CountyV2Household,
  CountyV2LandParcel,
  CountyV2LeaseTerms,
  CountyOpening,
  CountyV2Pregnancy,
  CountyV2PublicEmployer,
  CountyV2Relationship,
  CountyV2Resident,
  CountyV2StandingCrop,
  CountyV2Visitor,
  CountyV2UtilityConnection,
} from './types';

const DAY_MS = 86_400_000;
const YEAR_MS = 365 * DAY_MS;
export const COUNTY_BASE_DEFINITION_ID = 'county-town-2024-v2';
export const COUNTY_DEFAULT_SEED = 'county-town-2024-v2';
export const COUNTY_SUPPORTED_SIZES = [150, 300] as const;
export type CountyV2Size = (typeof COUNTY_SUPPORTED_SIZES)[number];

const RETIREMENT_AGE_DAYS = 60 * 365;
const BRAIN_THRESHOLD_DAYS = 6 * 365;

export const SURNAMES = [
  '王',
  '李',
  '张',
  '刘',
  '陈',
  '杨',
  '赵',
  '黄',
  '周',
  '吴',
  '徐',
  '孙',
  '胡',
  '朱',
  '高',
  '林',
  '何',
  '郭',
  '马',
  '罗',
];
export const GIVEN_NAMES = [
  '建国',
  '秀兰',
  '桂英',
  '志强',
  '海燕',
  '小军',
  '玉梅',
  '国庆',
  '春霞',
  '德福',
  '秀英',
  '文华',
  '丽娟',
  '永强',
  '淑珍',
  '明辉',
  '红梅',
  '大勇',
  '雪梅',
  '志刚',
  '月兰',
  '金宝',
  '慧芳',
  '振华',
];

type AgeBucket = {
  readonly min: number;
  readonly max: number;
  readonly weight: number;
};

/**
 * Age buckets in percent of the population, from the county census table in specs/data.
 * This is the historical county-v2 table. Do not edit it: old definitions and archives recompute
 * their opening residents from the generator they recorded, and changing a bucket moves resident
 * ids/ages and breaks from-genesis replay (see `CountyV2AgeTable`).
 */
const AGE_BUCKETS: readonly AgeBucket[] = [
  { min: 0, max: 2, weight: 2.2 },
  { min: 3, max: 5, weight: 3.6 },
  { min: 6, max: 11, weight: 6.2 },
  { min: 12, max: 14, weight: 5.4 },
  { min: 15, max: 17, weight: 4.2 },
  { min: 18, max: 22, weight: 5.2 },
  { min: 23, max: 29, weight: 8.4 },
  { min: 30, max: 39, weight: 15.4 },
  { min: 40, max: 49, weight: 16.2 },
  { min: 50, max: 59, weight: 15.0 },
  { min: 60, max: 64, weight: 5.4 },
  { min: 65, max: 74, weight: 7.2 },
  { min: 75, max: 84, weight: 4.2 },
  { min: 85, max: 95, weight: 2.0 },
];

/**
 * Generation-2 county openings (definitions carrying `gen2.aging`): 85+ is about 1% of China's
 * resident population and a little higher in an outflow county; 1.2 puts a 150-person town at
 * about two 85+ elders instead of three. Kept beside the historical table rather than edited in
 * place so old archives replay with the ages they were founded with.
 */
const AGE_BUCKETS_G2: readonly AgeBucket[] = AGE_BUCKETS.map((bucket) =>
  bucket.min === 85 ? { ...bucket, weight: 1.2 } : bucket,
);

/** Which age table an opening generator uses. `original` is frozen for old definitions/archives. */
export type CountyV2AgeTable = 'original' | 'g2-adjusted';

export type CountyV2EnterpriseTemplate = {
  readonly id: string;
  readonly name: string;
  readonly chain: CountyV2Enterprise['chain'];
  readonly industryTag: string;
  readonly form: CountyV2Enterprise['form'];
  readonly placeId: string;
  readonly ownerJob: string;
  readonly workerJobs: readonly string[];
  readonly employees: number;
  readonly cash: number;
  readonly fixedCapitalValue: number;
  readonly monthlyRent: number;
  readonly inventory: Readonly<Record<string, number>>;
  readonly buildings: readonly string[];
  /**
   * What the firm makes when its people come to work (firm-production-v1): one recipe of its
   * trade in the production table. Absent: a shop that only sells.
   */
  readonly line?: string;
};

/** The opening firms' templates (a later generation's opening picks from them). */
export const COUNTY_ENTERPRISE_TEMPLATES: readonly CountyV2EnterpriseTemplate[] = [
  {
    id: 'farm-coop',
    name: '丰收种植合作社',
    chain: 'agri-food',
    industryTag: 'agriculture',
    form: 'cooperative',
    placeId: 'farm-fields',
    ownerJob: '农民',
    workerJobs: ['农民'],
    employees: 14,
    cash: 16_000_000,
    fixedCapitalValue: 24_000_000,
    monthlyRent: 360_000,
    inventory: {
      稻谷: 6_000,
      小麦: 4_000,
      蔬菜: 2_000,
      大豆: 1_200,
      生猪: 60,
      鸡蛋: 400,
      种子: 300,
      化肥: 2,
      饲料: 1_500,
      柴油: 300,
      电: 500,
      包装耗材: 200,
      运输服务: 2_000,
    },
    buildings: ['bld-farm-old', 'bld-farm-shed'],
    line: 'grow-rice',
  },
  {
    id: 'mill',
    name: '老周磨坊',
    chain: 'agri-food',
    industryTag: 'food-processing',
    form: 'sole',
    placeId: 'county-mill',
    ownerJob: '磨坊工',
    workerJobs: ['磨坊工', '榨油工'],
    employees: 4,
    cash: 5_200_000,
    fixedCapitalValue: 9_600_000,
    monthlyRent: 160_000,
    inventory: {
      稻谷: 4_000,
      小麦: 3_000,
      大米: 1_800,
      面粉: 1_200,
      挂面: 500,
      食用油: 200,
      饲料: 300,
      工具: 12,
      电: 900,
      包装耗材: 300,
      运输服务: 800,
    },
    buildings: ['bld-mill-old'],
    line: 'mill-flour',
  },
  {
    id: 'noodle-shop',
    name: '陈记面馆',
    chain: 'agri-food',
    industryTag: 'catering',
    form: 'partnership',
    placeId: 'county-noodle-shop',
    ownerJob: '面馆厨师',
    workerJobs: ['面馆厨师', '茶馆店员'],
    employees: 3,
    cash: 3_600_000,
    fixedCapitalValue: 5_800_000,
    monthlyRent: 180_000,
    inventory: {
      运输服务: 60,
      面粉: 600,
      挂面: 200,
      猪肉: 80,
      蔬菜: 160,
      食用油: 40,
      工具: 6,
      电: 200,
      水: 60,
      包装耗材: 100,
      // Cooked before the door opens: the counter's first hours (a fifth of it in the 40 town).
      一碗面: 100,
    },
    buildings: ['bld-noodle-old'],
    line: 'cook-bowl-noodles',
  },
  {
    id: 'restaurant',
    name: '镇食堂',
    chain: 'agri-food',
    industryTag: 'catering',
    form: 'sole',
    placeId: 'county-restaurant',
    ownerJob: '面馆厨师',
    workerJobs: ['面馆厨师', '超市店员'],
    employees: 4,
    cash: 4_400_000,
    fixedCapitalValue: 7_200_000,
    monthlyRent: 220_000,
    inventory: {
      运输服务: 60,
      大米: 400,
      猪肉: 120,
      蔬菜: 260,
      食用油: 60,
      豆腐: 80,
      鸡蛋: 90,
      工具: 8,
      电: 300,
      水: 80,
      包装耗材: 150,
      熟食: 100,
    },
    buildings: ['bld-restaurant'],
    line: 'cook-cooked-food',
  },
  {
    id: 'grocery',
    name: '镇口小卖部',
    chain: 'services',
    industryTag: 'retail',
    form: 'sole',
    placeId: 'county-grocery',
    ownerJob: '店主',
    workerJobs: ['超市店员'],
    employees: 2,
    cash: 3_000_000,
    fixedCapitalValue: 3_200_000,
    monthlyRent: 110_000,
    inventory: { 日用品: 500, 药品: 80, 包装耗材: 120, 柴油: 120 },
    buildings: ['bld-grocery'],
  },
  {
    id: 'supermarket',
    name: '惠民超市',
    chain: 'services',
    industryTag: 'retail',
    form: 'sole',
    placeId: 'county-supermarket',
    ownerJob: '店主',
    workerJobs: ['超市店员'],
    employees: 5,
    cash: 6_000_000,
    fixedCapitalValue: 9_000_000,
    monthlyRent: 320_000,
    inventory: {
      大米: 600,
      面粉: 300,
      挂面: 200,
      食用油: 100,
      日用品: 800,
      日化用品: 200,
      成衣: 60,
      鞋: 40,
      家电: 12,
      五金件: 120,
      药品: 120,
    },
    buildings: ['bld-supermarket'],
  },
  {
    id: 'brickworks',
    name: '南窑砖瓦作坊',
    chain: 'building',
    industryTag: 'building-materials',
    form: 'sole',
    placeId: 'county-brickworks',
    ownerJob: '砖瓦工',
    workerJobs: ['砖瓦工'],
    employees: 6,
    cash: 4_600_000,
    fixedCapitalValue: 13_000_000,
    monthlyRent: 240_000,
    inventory: { 黏土: 800, 砂石: 200, 砖: 900, 柴油: 200, 电: 2_000, 运输服务: 1_500, 工具: 10 },
    buildings: ['bld-kiln'],
    line: 'fire-bricks',
  },
  {
    id: 'cement-works',
    name: '水泥作坊',
    chain: 'building',
    industryTag: 'building-materials',
    form: 'sole',
    placeId: 'county-cement',
    ownerJob: '水泥工',
    workerJobs: ['水泥工'],
    employees: 4,
    cash: 3_800_000,
    fixedCapitalValue: 11_000_000,
    monthlyRent: 180_000,
    inventory: {
      黏土: 5,
      柴油: 130,
      包装耗材: 110,
      砂石: 1_200,
      水泥: 200,
      电: 1_500,
      运输服务: 1_000,
      工具: 8,
    },
    buildings: ['bld-cement'],
    line: 'make-cement',
  },
  {
    id: 'carpentry',
    name: '张木匠家具铺',
    chain: 'light-industry',
    industryTag: 'carpentry',
    form: 'sole',
    placeId: 'county-carpentry',
    ownerJob: '木工',
    workerJobs: ['木工'],
    employees: 3,
    cash: 4_200_000,
    fixedCapitalValue: 7_000_000,
    monthlyRent: 140_000,
    inventory: {
      电: 60,
      运输服务: 60,
      原木: 200,
      板材: 160,
      家具: 18,
      五金件: 80,
      修缮耗材: 40,
      工具: 14,
    },
    buildings: ['bld-carpentry'],
    line: 'make-furniture',
  },
  {
    id: 'tofu',
    name: '豆香豆腐坊',
    chain: 'agri-food',
    industryTag: 'food-processing',
    form: 'sole',
    placeId: 'county-tofu',
    ownerJob: '豆腐工',
    workerJobs: ['豆腐工'],
    employees: 2,
    cash: 2_000_000,
    fixedCapitalValue: 2_600_000,
    monthlyRent: 70_000,
    inventory: { 运输服务: 20, 大豆: 300, 豆腐: 60, 工具: 5, 电: 120, 包装耗材: 60 },
    buildings: ['bld-tofu'],
    line: 'make-tofu',
  },
  {
    id: 'slaughter',
    name: '镇生猪屠宰点',
    chain: 'agri-food',
    industryTag: 'food-processing',
    form: 'sole',
    placeId: 'county-slaughter',
    ownerJob: '屠宰工',
    workerJobs: ['屠宰工'],
    employees: 2,
    cash: 2_600_000,
    fixedCapitalValue: 4_800_000,
    monthlyRent: 90_000,
    inventory: { 运输服务: 30, 生猪: 40, 猪肉: 40, 工具: 6, 电: 120, 包装耗材: 40 },
    buildings: ['bld-slaughter'],
    line: 'slaughter-pig',
  },
  {
    id: 'oil-press',
    name: '老油坊',
    chain: 'agri-food',
    industryTag: 'food-processing',
    form: 'sole',
    placeId: 'county-oil-press',
    ownerJob: '榨油工',
    workerJobs: ['榨油工'],
    employees: 2,
    cash: 2_400_000,
    fixedCapitalValue: 4_000_000,
    monthlyRent: 80_000,
    inventory: { 运输服务: 15, 大豆: 400, 食用油: 60, 饲料: 100, 工具: 5, 电: 100, 包装耗材: 40 },
    buildings: ['bld-oil'],
    line: 'press-oil',
  },
  {
    id: 'transport',
    name: '镇运输队',
    chain: 'services',
    industryTag: 'logistics',
    form: 'cooperative',
    placeId: 'county-transport',
    ownerJob: '司机',
    workerJobs: ['司机'],
    employees: 5,
    cash: 4_800_000,
    fixedCapitalValue: 18_000_000,
    monthlyRent: 160_000,
    inventory: { 柴油: 1_200, 运输服务: 2_000, 工具: 10 },
    buildings: ['bld-transport'],
    line: 'haul-freight',
  },
  {
    id: 'textile',
    name: '纺织作坊',
    chain: 'light-industry',
    industryTag: 'textiles',
    form: 'sole',
    placeId: 'county-textile',
    ownerJob: '纺织工',
    workerJobs: ['纺织工'],
    employees: 5,
    cash: 4_000_000,
    fixedCapitalValue: 12_000_000,
    monthlyRent: 180_000,
    inventory: { 包装耗材: 20, 棉花: 600, 棉布: 200, 电: 600, 运输服务: 400, 工具: 8 },
    buildings: ['bld-textile'],
    line: 'spin-cotton',
  },
  {
    id: 'garment',
    name: '成衣作坊',
    chain: 'light-industry',
    industryTag: 'textiles',
    form: 'sole',
    placeId: 'county-garment',
    ownerJob: '成衣工',
    workerJobs: ['成衣工'],
    employees: 4,
    cash: 3_400_000,
    fixedCapitalValue: 6_000_000,
    monthlyRent: 140_000,
    inventory: { 运输服务: 30, 棉布: 260, 成衣: 40, 鞋: 30, 五金件: 30, 电: 200, 包装耗材: 100 },
    buildings: ['bld-garment'],
    line: 'make-clothes',
  },
  {
    id: 'hardware',
    name: '五金作坊',
    chain: 'energy-machinery',
    industryTag: 'machinery',
    form: 'sole',
    placeId: 'county-hardware',
    ownerJob: '五金工',
    workerJobs: ['五金工'],
    employees: 3,
    cash: 3_600_000,
    fixedCapitalValue: 8_600_000,
    monthlyRent: 130_000,
    inventory: { 运输服务: 25, 钢材: 400, 五金件: 100, 家电: 8, 电: 600, 工具: 12 },
    buildings: ['bld-hardware'],
    line: 'forge-hardware',
  },
  {
    id: 'repair-shop',
    name: '家电修理铺',
    chain: 'energy-machinery',
    industryTag: 'repair',
    form: 'sole',
    placeId: 'county-repair',
    ownerJob: '家电维修工',
    workerJobs: ['家电维修工', '五金工'],
    employees: 2,
    cash: 2_200_000,
    fixedCapitalValue: 3_400_000,
    monthlyRent: 80_000,
    inventory: { 五金件: 60, 修理服务: 10, 电: 100, 工具: 8 },
    buildings: ['bld-repair'],
    line: 'repair-appliance',
  },
  {
    id: 'teahouse',
    name: '河沿茶馆',
    chain: 'services',
    industryTag: 'services',
    form: 'sole',
    placeId: 'county-teahouse',
    ownerJob: '店主',
    workerJobs: ['茶馆店员'],
    employees: 3,
    cash: 2_600_000,
    fixedCapitalValue: 4_400_000,
    monthlyRent: 120_000,
    inventory: { 运输服务: 10, 茶叶: 40, 茶水: 40, 日用品: 60, 电: 100, 包装耗材: 60 },
    buildings: ['bld-teahouse'],
    line: 'brew-tea',
  },
  {
    id: 'tavern',
    name: '小酒馆',
    chain: 'services',
    industryTag: 'services',
    form: 'sole',
    placeId: 'county-tavern',
    ownerJob: '店主',
    workerJobs: ['茶馆店员'],
    employees: 2,
    cash: 2_400_000,
    fixedCapitalValue: 4_000_000,
    monthlyRent: 110_000,
    inventory: { 运输服务: 10, 白酒: 80, 酒水: 30, 日用品: 40, 电: 100, 包装耗材: 40 },
    buildings: ['bld-tavern'],
    line: 'pour-wine',
  },
  {
    id: 'inn',
    name: '县城旅馆',
    chain: 'services',
    industryTag: 'services',
    form: 'sole',
    placeId: 'county-inn',
    ownerJob: '店主',
    workerJobs: ['旅馆服务员'],
    employees: 3,
    cash: 2_800_000,
    fixedCapitalValue: 12_000_000,
    monthlyRent: 200_000,
    inventory: { 日用品: 200, 住宿: 20, 电: 200, 水: 60, 包装耗材: 40 },
    buildings: ['bld-inn'],
    line: 'lodge-night',
  },
  {
    id: 'gym',
    name: '县球馆',
    chain: 'services',
    industryTag: 'services',
    form: 'sole',
    placeId: 'county-gym',
    ownerJob: '球馆管理员',
    workerJobs: ['球馆管理员'],
    employees: 2,
    cash: 2_200_000,
    fixedCapitalValue: 9_000_000,
    monthlyRent: 140_000,
    inventory: { 日用品: 80, 球馆时段: 20, 电: 200, 工具: 4 },
    buildings: ['bld-gym'],
    line: 'court-hour',
  },
  {
    id: 'barber',
    name: '东街理发店',
    chain: 'services',
    industryTag: 'personal-service',
    form: 'sole',
    placeId: 'county-barber',
    ownerJob: '理发师',
    workerJobs: ['理发师'],
    employees: 1,
    cash: 1_600_000,
    fixedCapitalValue: 2_400_000,
    monthlyRent: 90_000,
    inventory: { 日化用品: 60, 理发: 20, 电: 60, 工具: 4 },
    buildings: ['bld-barber'],
    line: 'haircut',
  },
  {
    id: 'vocational',
    name: '职教中心',
    chain: 'services',
    industryTag: 'education',
    form: 'sole',
    placeId: 'county-vocational',
    ownerJob: '职教教师',
    workerJobs: ['职教教师'],
    employees: 2,
    cash: 3_000_000,
    fixedCapitalValue: 7_000_000,
    monthlyRent: 150_000,
    inventory: { 日用品: 80, 职教课时: 20, 电: 100 },
    buildings: ['bld-vocational'],
    line: 'class-hour',
  },
  {
    id: 'power-station',
    name: '镇变电所',
    chain: 'energy-machinery',
    industryTag: 'energy',
    form: 'cooperative',
    placeId: 'county-power',
    ownerJob: '五金工',
    workerJobs: ['五金工'],
    employees: 3,
    cash: 6_000_000,
    fixedCapitalValue: 22_000_000,
    monthlyRent: 200_000,
    inventory: { 柴油: 200, 电: 3_000, 工具: 10 },
    buildings: ['bld-power'],
    line: 'generate-electricity',
  },
];

export type CountyV2PublicTemplate = {
  readonly id: string;
  readonly name: string;
  readonly industryTag: string;
  readonly placeId: string;
  readonly budgetAccount: string;
  readonly posts: readonly { readonly occupationName: string; readonly count: number }[];
};

/** The opening public employers' templates. */
export const COUNTY_PUBLIC_TEMPLATES: readonly CountyV2PublicTemplate[] = [
  {
    id: 'public-school',
    name: '镇中心小学',
    industryTag: 'education',
    placeId: 'county-school',
    budgetAccount: 'budget-education',
    posts: [
      { occupationName: '教师', count: 5 },
      { occupationName: '教师', count: 4 },
    ],
  },
  {
    id: 'public-middle',
    name: '镇中学',
    industryTag: 'education',
    placeId: 'county-middle',
    budgetAccount: 'budget-education',
    posts: [{ occupationName: '教师', count: 5 }],
  },
  {
    id: 'public-clinic',
    name: '镇卫生院',
    industryTag: 'health',
    placeId: 'county-clinic',
    budgetAccount: 'budget-health',
    posts: [
      { occupationName: '医生', count: 2 },
      { occupationName: '护士', count: 3 },
    ],
  },
  {
    id: 'public-office',
    name: '镇人民政府',
    industryTag: 'public-service',
    placeId: 'county-office',
    budgetAccount: 'budget-government',
    posts: [{ occupationName: '公务员', count: 4 }],
  },
  {
    id: 'public-sanitation',
    name: '镇环卫队',
    industryTag: 'public-service',
    placeId: 'county-office',
    budgetAccount: 'budget-sanitation',
    posts: [{ occupationName: '环卫工', count: 4 }],
  },
  {
    id: 'public-vocational',
    name: '县职教中心',
    industryTag: 'education',
    placeId: 'county-vocational',
    budgetAccount: 'budget-education',
    posts: [{ occupationName: '职教教师', count: 2 }],
  },
];

function assertSize(n: number): asserts n is CountyV2Size {
  if (!(COUNTY_SUPPORTED_SIZES as readonly number[]).includes(n))
    throw new Error(`unsupported-county-v2-size:${String(n)}`);
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, '0');
}

function distribute(count: number, weights: readonly number[]): number[] {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const exact = weights.map((weight) => (count * weight) / total);
  const floors = exact.map((value) => Math.floor(value));
  let remaining = count - floors.reduce((sum, value) => sum + value, 0);
  const order = exact
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((left, right) => right.fraction - left.fraction || left.index - right.index);
  for (const entry of order) {
    if (remaining <= 0) break;
    floors[entry.index] = floors[entry.index]! + 1;
    remaining -= 1;
  }
  return floors;
}

function ageOf(bucket: AgeBucket, rng: { nextFloat(): number }): number {
  const years = bucket.min + Math.floor(rng.nextFloat() * (bucket.max - bucket.min + 1));
  const days = Math.floor(rng.nextFloat() * 365);
  return years * 365 + days;
}

function lifeStageOf(ageDays: number): CountyV2Resident['lifeStage'] {
  if (ageDays < 3 * 365) return 'infant';
  if (ageDays < 12 * 365) return 'child';
  if (ageDays < 18 * 365) return 'adolescent';
  if (ageDays < RETIREMENT_AGE_DAYS) return 'adult';
  return 'elder';
}

export function countyV2OccupationWage(name: string | null): number {
  if (name === null) return 0;
  const occupation = COUNTY_OCCUPATIONS.occupations.find((entry) => entry.name === name);
  if (occupation === undefined) throw new Error(`unknown-county-v2-occupation:${name}`);
  return occupation.baseWage;
}

export function countyV2InventoryValue(
  inventory: Readonly<Record<string, number>>,
  referencePriceOverrides?: Readonly<Record<string, number>>,
): number {
  let total = 0;
  for (const [good, quantity] of Object.entries(inventory)) {
    const price = referencePriceOverrides?.[good] ?? COUNTY_WHOLESALE_PRICES[good];
    if (price === undefined) throw new Error(`unknown-county-v2-good:${good}`);
    total += quantity * price;
  }
  return Math.round(total);
}

type PersonDraft = {
  readonly id: string;
  readonly displayName: string;
  ageDays: number;
  readonly gender: 'female' | 'male';
};

/** The census buckets, with the three scripted edge cases forced in deterministically. */
function planPeople(
  n: CountyV2Size,
  rng: { nextFloat(): number },
  ageBuckets: readonly AgeBucket[],
): PersonDraft[] {
  const counts = distribute(
    n,
    ageBuckets.map((bucket) => bucket.weight),
  );
  const drafts: PersonDraft[] = [];
  let index = 0;
  for (let bucketIndex = 0; bucketIndex < ageBuckets.length; bucketIndex += 1) {
    const bucket = ageBuckets[bucketIndex]!;
    for (let count = 0; count < counts[bucketIndex]!; count += 1) {
      index += 1;
      drafts.push({
        id: `ctv2-r${pad(index, 3)}`,
        displayName: `${SURNAMES[(index * 3) % SURNAMES.length]}${GIVEN_NAMES[(index * 5) % GIVEN_NAMES.length]}`,
        ageDays: ageOf(bucket, rng),
        gender: rng.nextFloat() < 0.5 ? 'female' : 'male',
      });
    }
  }
  // A woman whose pregnancy is already far along: a birth inside the first quarter.
  const mother = drafts.find((person) => person.gender === 'female' && person.ageDays > 26 * 365);
  if (mother !== undefined) mother.ageDays = 29 * 365 + 40;
  // A child just short of the six-year brain threshold.
  const child = drafts.find(
    (person) => person.ageDays >= 5 * 365 && person.ageDays < 6 * 365 && person !== mother,
  );
  if (child !== undefined) child.ageDays = BRAIN_THRESHOLD_DAYS - 25;
  // An elder a few weeks short of the retirement age.
  const elder = drafts.find((person) => person.ageDays >= 59 * 365 && person.ageDays < 60 * 365);
  if (elder !== undefined) elder.ageDays = RETIREMENT_AGE_DAYS - 40;
  // The oldest resident, so a death inside the year is possible without code deciding it.
  const oldest = drafts[drafts.length - 1];
  if (oldest !== undefined) oldest.ageDays = 89 * 365 + 20;
  return drafts;
}

type HouseholdDraft = {
  readonly householdId: string;
  readonly memberIds: string[];
  readonly relationships: CountyV2Relationship[];
  /** The household's registered couple, when it has one. */
  partnerIds?: readonly [string, string];
};

function planHouseholds(people: readonly PersonDraft[]): HouseholdDraft[] {
  const byId = new Map(people.map((person) => [person.id, person]));
  const assigned = new Set<string>();
  const households: HouseholdDraft[] = [];
  const adults = people
    .filter((person) => person.ageDays >= 20 * 365 && person.ageDays < 60 * 365)
    .sort((left, right) => left.ageDays - right.ageDays);
  const children = people
    .filter((person) => person.ageDays < 18 * 365)
    .sort((left, right) => left.ageDays - right.ageDays);
  const elders = people
    .filter((person) => person.ageDays >= 60 * 365)
    .sort((left, right) => right.ageDays - left.ageDays);

  const create = (members: readonly PersonDraft[]): HouseholdDraft => {
    const householdId = `ctv2-h${pad(households.length + 1, 3)}`;
    for (const member of members) assigned.add(member.id);
    households.push({
      householdId,
      memberIds: members.map((member) => member.id),
      relationships: [],
    });
    return households[households.length - 1]!;
  };

  // Couples first: the nearest opposite-gender adult within six years.
  for (const person of adults) {
    if (assigned.has(person.id)) continue;
    const partner = adults.find(
      (candidate) =>
        !assigned.has(candidate.id) &&
        candidate.id !== person.id &&
        candidate.gender !== person.gender &&
        Math.abs(candidate.ageDays - person.ageDays) <= 6 * 365,
    );
    if (partner !== undefined) create([person, partner]);
    else create([person]);
  }
  // Children attach to a household with a working-age head, at most four children.
  for (const child of children) {
    if (assigned.has(child.id)) continue;
    const target = households.find(
      (household) =>
        household.memberIds.filter((id) => byId.get(id)!.ageDays < 18 * 365).length < 4 &&
        household.memberIds.some((id) => {
          const age = byId.get(id)!.ageDays;
          return age >= 22 * 365 && age < 58 * 365;
        }),
    );
    if (target !== undefined) {
      target.memberIds.push(child.id);
      assigned.add(child.id);
    } else create([child]);
  }
  // Elders: half live with a younger household, half keep their own; the first household is the
  // three-generation house the RFC asks for.
  for (const [elderIndex, elder] of elders.entries()) {
    if (assigned.has(elder.id)) continue;
    const target =
      elderIndex === 0
        ? households[0]
        : elderIndex % 2 === 1
          ? households.find(
              (household) =>
                household.memberIds.length < 6 &&
                household.memberIds.some((id) => byId.get(id)!.ageDays >= 30 * 365),
            )
          : undefined;
    if (target !== undefined) {
      target.memberIds.push(elder.id);
      assigned.add(elder.id);
    } else create([elder]);
  }
  // Anyone left (rare) forms a single household.
  for (const person of people) if (!assigned.has(person.id)) create([person]);

  for (const household of households) {
    const members = household.memberIds.map((id) => byId.get(id)!);
    const adultsInHouse = members
      .filter((member) => member.ageDays >= 20 * 365 && member.ageDays < 60 * 365)
      .sort((left, right) => right.ageDays - left.ageDays);
    const first = adultsInHouse[0];
    const second = adultsInHouse.find(
      (member) => member !== first && member.gender !== first?.gender,
    );
    if (first !== undefined && second !== undefined) {
      household.relationships.push({ fromId: first.id, toId: second.id, kind: 'family' });
      household.partnerIds = [first.id, second.id];
    }
    for (const member of members) {
      if (member === first || member === second) continue;
      if (first === undefined) continue;
      household.relationships.push({
        fromId: first.id,
        toId: member.id,
        kind: 'family',
      });
    }
    for (const member of members)
      if (member.ageDays >= 60 * 365 && first !== undefined && member !== first)
        household.relationships.push({ fromId: first.id, toId: member.id, kind: 'family' });
    // Who can be whose parent by age: the couple of the children, an elder of each sex of the head.
    const parent = (of: PersonDraft | undefined, child: PersonDraft | undefined) => {
      if (of !== undefined && child !== undefined && of.ageDays - child.ageDays >= 18 * 365)
        household.relationships.push({ fromId: of.id, toId: child.id, kind: 'parent' });
    };
    for (const child of members.filter((member) => member.ageDays < 18 * 365)) {
      parent(first, child);
      parent(second, child);
    }
    for (const gender of ['female', 'male'] as const)
      parent(
        members.find((member) => member.ageDays >= 60 * 365 && member.gender === gender),
        first,
      );
  }
  return households;
}

function chosenPregnancy(
  households: readonly HouseholdDraft[],
  people: readonly PersonDraft[],
  count: number,
): CountyV2Pregnancy[] {
  const byId = new Map(people.map((person) => [person.id, person]));
  const result: CountyV2Pregnancy[] = [];
  for (const household of households) {
    if (result.length >= count) break;
    // Only the household's registered couple can be expecting: two adults of the house who are
    // not partners (a parent and a grown child) never are.
    if (household.partnerIds === undefined) continue;
    const couple = household.partnerIds
      .map((id) => byId.get(id)!)
      .filter((person) => person.ageDays >= 22 * 365 && person.ageDays < 40 * 365);
    const mother = couple.find((person) => person.gender === 'female');
    const partner = couple.find((person) => person.gender === 'male');
    if (mother !== undefined && partner !== undefined)
      result.push({
        householdId: household.householdId,
        motherId: mother.id,
        partnerId: partner.id,
        elapsedDays: 200 + result.length * 7,
        registrationId: `ctv2-register-${household.householdId}-1`,
      });
  }
  return result;
}

function visitorSchedule(n: CountyV2Size, seed: string): CountyV2Visitor[] {
  const rng = createSeededRandom(`${COUNTY_BASE_DEFINITION_ID}:${seed}:${n}:visitors`);
  const count = n === 150 ? 14 : 24;
  const visitors: CountyV2Visitor[] = [];
  for (let index = 0; index < count; index += 1) {
    const day = 8 + Math.floor((index / count) * 340) + Math.floor(rng.nextFloat() * 3);
    const nights = 2 + Math.floor(rng.nextFloat() * 3);
    const arrivesAt = day * DAY_MS;
    visitors.push({
      visitorId: `ctv2-v${pad(index + 1, 3)}`,
      reason: 'passerby',
      walletId: `wallet-outside-${pad(index + 1, 3)}`,
      arrivesAt,
      leavesAt: arrivesAt + nights * DAY_MS,
      scheduleId:
        index % 4 === 0
          ? 'spring-fair'
          : index % 4 === 1
            ? 'summer-market'
            : index % 4 === 2
              ? 'autumn-harvest'
              : 'winter-visit',
    });
  }
  return visitors;
}

/**
 * The opening a `county-town-2024-v2` definition was built from, or `undefined` for any other
 * definition. The id encodes the canonical N and seed for a non-base slice; the explicit population
 * must agree with it, otherwise the definition is a hand-edited copy we refuse to guess about.
 */
export function countyV2OpeningOfDefinition(definition: TownDefinition): CountyOpening | undefined {
  // `county-town-2024-v2b` is the same opening with the W2b clauses mounted (and its control arm
  // without the contact book): read its size and seed exactly as the v2 id's.
  const v2b = `${COUNTY_BASE_DEFINITION_ID}b`;
  const id =
    definition.id === v2b || definition.id.startsWith(`${v2b}:`)
      ? `${COUNTY_BASE_DEFINITION_ID}${definition.id.slice(v2b.length).replace(/:no-contact-book$/u, '')}`
      : definition.id;
  if (id !== COUNTY_BASE_DEFINITION_ID && !id.startsWith(`${COUNTY_BASE_DEFINITION_ID}:n`))
    return undefined;
  const population = definition.founding.population;
  if (population.kind !== 'explicit')
    throw new Error('county-v2-definition-population-not-explicit');
  const n = population.residents.length;
  let seed = COUNTY_DEFAULT_SEED;
  if (id !== COUNTY_BASE_DEFINITION_ID) {
    const match = /^county-town-2024-v2:n(\d+):(.+)$/u.exec(id);
    if (match === null || Number(match[1]) !== n || match[2] === undefined)
      throw new Error(`county-v2-definition-mismatch:${definition.id}`);
    seed = match[2];
  }
  const opening = countyTownV2Opening(n as CountyV2Size, seed);
  const ids = new Set(opening.residents.map((resident) => resident.id));
  for (const resident of population.residents)
    if (!ids.has(resident.id))
      throw new Error(`county-v2-definition-mismatch:${definition.id}:${resident.id}`);
  return opening;
}

/**
 * The opening for N total residents and a seed. N counts every age, not only adults. The returned
 * value is deeply frozen; the same N and seed always give the same bytes.
 */
/**
 * How the opening staffs its firms. `county-sample` (v2, v3): each firm gets 5% of its county
 * headcount (at least one hand). `owners-only` (g2 bands, owner decision 2026-12-13): no hand is
 * placed by formula (a partnership keeps the partner it is founded with); how many people a firm
 * employs is its owner's decision, so every adult the opening gives no employer starts in the
 * labour market.
 */
export type CountyV2Staffing = 'county-sample' | 'owners-only';

/**
 * How households are given homes. `round-robin` (v2, v3, frozen): household i lives in the i-th
 * residence in turn, whatever its size, so a band can put more people in a residence than it holds
 * (300: county-home-1 had 41 for 40). `within-capacity` (g2 bands, 2026-12-13): the same turn, but a
 * household that would overfill its residence goes to the next one with room for all of it.
 */
export type CountyV2Homes = 'round-robin' | 'within-capacity';

/** Each household in its turn's residence, or the next one in turn with room for all of it. */
function homesWithinCapacity(households: readonly HouseholdDraft[]): Map<string, string> {
  const capacity = new Map(
    COUNTY_PLACES.filter((place) => place.type === '住宅').map((place) => [
      place.locationId,
      place.capacity,
    ]),
  );
  const occupied = new Map<string, number>();
  const homes = new Map<string, string>();
  households.forEach((household, index) => {
    const size = household.memberIds.length;
    for (let step = 0; step < COUNTY_RESIDENCE_LOCATIONS.length; step += 1) {
      const home = countyV2ResidenceFor(index + step);
      const used = occupied.get(home) ?? 0;
      if (used + size > (capacity.get(home) ?? 0)) continue;
      occupied.set(home, used + size);
      homes.set(household.householdId, home);
      return;
    }
    throw new Error(`county-v2-homes-full:${household.householdId}`);
  });
  return homes;
}

export function countyTownV2Opening(
  n: CountyV2Size,
  seed: string = COUNTY_DEFAULT_SEED,
  staffing: CountyV2Staffing = 'county-sample',
  homes: CountyV2Homes = 'round-robin',
  ageTable: CountyV2AgeTable = 'original',
): CountyOpening {
  assertSize(n);
  if (typeof seed !== 'string' || seed.trim() === '') throw new Error('county-v2-seed-required');
  const rng = createSeededRandom(`${COUNTY_BASE_DEFINITION_ID}:${seed}:${n}`);
  const people = planPeople(n, rng, ageTable === 'g2-adjusted' ? AGE_BUCKETS_G2 : AGE_BUCKETS);
  const householdDrafts = planHouseholds(people);
  const byId = new Map(people.map((person) => [person.id, person]));

  const householdOf = new Map<string, HouseholdDraft>();
  for (const household of householdDrafts)
    for (const memberId of household.memberIds) householdOf.set(memberId, household);

  const housingIndex = new Map(
    householdDrafts.map((household, index) => [household.householdId, index]),
  );
  const homeOf =
    homes === 'round-robin'
      ? new Map(
          householdDrafts.map((household) => [
            household.householdId,
            countyV2ResidenceFor(housingIndex.get(household.householdId)!),
          ]),
        )
      : homesWithinCapacity(householdDrafts);

  const eligible = people
    .filter((person) => person.ageDays >= 18 * 365 && person.ageDays < RETIREMENT_AGE_DAYS)
    .sort((left, right) => left.id.localeCompare(right.id));

  // Owners: a deterministic stride so the same seed always gives the same proprietors.
  const owners: { template: CountyV2EnterpriseTemplate; ownerId: string }[] = [];
  let cursor = 0;
  for (const template of COUNTY_ENTERPRISE_TEMPLATES) {
    const owner = eligible[cursor % eligible.length]!;
    cursor += 3;
    owners.push({ template, ownerId: owner.id });
  }
  const ownerIds = new Set(owners.map((owner) => owner.ownerId));

  // Private employees: fill each template's slots from the remaining eligible adults, scaling the
  // base headcount with N. The pool is walked once; no person takes two contracts.
  const scale = n / 150;
  const employeesByTemplate = new Map<string, string[]>();
  const privateEmployeeIds: string[] = [];
  const ownerOfTemplate = new Map(owners.map((owner) => [owner.template.id, owner.ownerId]));
  for (const template of COUNTY_ENTERPRISE_TEMPLATES) employeesByTemplate.set(template.id, []);
  const employeePool = eligible.filter((person) => !ownerIds.has(person.id));
  const assignedEmployees = new Set<string>();
  let poolCursor = 0;
  for (const template of COUNTY_ENTERPRISE_TEMPLATES) {
    const slots =
      staffing === 'owners-only'
        ? // A partnership is founded with its partner working in it (the opening's own fact).
          template.form === 'partnership'
          ? 1
          : 0
        : Math.max(1, Math.round(template.employees * 0.05 * scale));
    for (let slot = 0; slot < slots && poolCursor < employeePool.length; slot += 1) {
      while (
        poolCursor < employeePool.length &&
        assignedEmployees.has(employeePool[poolCursor]!.id)
      )
        poolCursor += 1;
      const employee = employeePool[poolCursor];
      if (employee === undefined) break;
      poolCursor += 1;
      assignedEmployees.add(employee.id);
      employeesByTemplate.get(template.id)!.push(employee.id);
      privateEmployeeIds.push(employee.id);
    }
  }

  // Public posts: 10% of the population, scaled by N, filled from the remaining adults.
  const publicTarget = Math.round(n * 0.1);
  const publicEmployeeIds: string[] = [];
  const templatePosts = COUNTY_PUBLIC_TEMPLATES.flatMap((employer) =>
    employer.posts.flatMap((post) =>
      Array.from({ length: Math.max(1, Math.round(post.count * scale)) }, () => ({
        employer,
        occupationName: post.occupationName,
      })),
    ),
  );
  const queues = new Map<string, { employer: CountyV2PublicTemplate; occupationName: string }[]>();
  for (const entry of templatePosts) {
    const queue = queues.get(entry.employer.id) ?? [];
    queue.push(entry);
    queues.set(entry.employer.id, queue);
  }
  const publicPlan: { employer: CountyV2PublicTemplate; occupationName: string }[] = [];
  while (publicPlan.length < publicTarget) {
    let added = false;
    for (const employer of COUNTY_PUBLIC_TEMPLATES) {
      if (publicPlan.length >= publicTarget) break;
      const next = queues.get(employer.id)?.shift();
      if (next !== undefined) {
        publicPlan.push(next);
        added = true;
      }
    }
    if (!added) break;
  }
  const publicTemplateById = new Map(
    COUNTY_PUBLIC_TEMPLATES.map((employer) => [employer.id, employer]),
  );
  const publicEmployeeLists = new Map<string, string[]>(
    COUNTY_PUBLIC_TEMPLATES.filter((employer) =>
      publicPlan.some((entry) => entry.employer.id === employer.id),
    ).map((employer) => [employer.id, []]),
  );
  const publicEmployee = new Map<string, { employerId: string; occupationName: string }>();
  let publicCursor = poolCursor;
  for (const entry of publicPlan) {
    while (
      publicCursor < employeePool.length &&
      assignedEmployees.has(employeePool[publicCursor]!.id)
    )
      publicCursor += 1;
    const employee = employeePool[publicCursor];
    if (employee === undefined) break;
    publicCursor += 1;
    assignedEmployees.add(employee.id);
    publicEmployee.set(employee.id, {
      employerId: entry.employer.id,
      occupationName: entry.occupationName,
    });
    publicEmployeeLists.get(entry.employer.id)?.push(employee.id);
    publicEmployeeIds.push(employee.id);
  }
  const publicEmployers: CountyV2PublicEmployer[] = [...publicEmployeeLists.entries()].map(
    ([employerId, employeeIds]) => {
      const template = publicTemplateById.get(employerId)!;
      return {
        id: template.id,
        name: template.name,
        industryTag: template.industryTag,
        placeId: template.placeId,
        employeeIds,
        budgetAccount: template.budgetAccount,
      };
    },
  );
  const publicByEmployer = new Map(publicEmployers.map((employer) => [employer.id, employer]));

  const pregnancies = chosenPregnancy(householdDrafts, people, n === 150 ? 2 : 3).filter(
    (pregnancy) => byId.has(pregnancy.motherId),
  );
  const pregnantIds = new Set(pregnancies.map((pregnancy) => pregnancy.motherId));

  const residents: CountyV2Resident[] = people.map((person) => {
    const household = householdOf.get(person.id)!;
    const owner = owners.find((entry) => entry.ownerId === person.id);
    const privateEmployer = COUNTY_ENTERPRISE_TEMPLATES.find((template) =>
      employeesByTemplate.get(template.id)!.includes(person.id),
    );
    const publicPost = publicEmployee.get(person.id);
    const ageDays = person.ageDays;
    const retired = ageDays >= RETIREMENT_AGE_DAYS;
    const job =
      owner?.template.ownerJob ??
      (privateEmployer === undefined ? undefined : privateEmployer.workerJobs[0]) ??
      publicPost?.occupationName ??
      null;
    const employerKind: CountyV2Resident['employerKind'] =
      owner !== undefined
        ? 'private'
        : privateEmployer !== undefined
          ? 'private'
          : publicPost !== undefined
            ? 'public'
            : ageDays >= 18 * 365 && ageDays < RETIREMENT_AGE_DAYS
              ? 'self'
              : 'none';
    const employerId = owner?.template.id ?? privateEmployer?.id ?? publicPost?.employerId ?? null;
    const base = ageDays >= RETIREMENT_AGE_DAYS ? 600_000 : ageDays >= 18 * 365 ? 900_000 : 0;
    return {
      id: person.id,
      displayName: person.displayName,
      householdId: household.householdId,
      ageDays,
      lifeStage: lifeStageOf(ageDays),
      gender: person.gender,
      background:
        employerKind === 'public'
          ? '在公家单位上班'
          : employerKind === 'private'
            ? '受雇于人或自己做买卖'
            : ageDays < 18 * 365
              ? '由家里照料'
              : retired
                ? '已经退休'
                : '操持家务，也做点自己的营生',
      locationId:
        employerKind === 'private' && owner !== undefined
          ? owner.template.placeId
          : employerKind === 'public' && publicPost !== undefined
            ? publicByEmployer.get(publicPost.employerId)!.placeId
            : ageDays < 18 * 365
              ? 'county-school'
              : homeOf.get(household.householdId)!,
      residenceLocationId: homeOf.get(household.householdId)!,
      educationScore: Math.min(
        500,
        Math.round(ageDays / 365) * 8 + Math.floor(rng.nextFloat() * 60),
      ),
      balance: base + Math.floor(rng.nextFloat() * (ageDays >= 18 * 365 ? 2_600_000 : 400_000)),
      residentialTier: 1,
      job: retired ? null : job,
      employerId: retired ? null : employerId,
      employerKind: retired ? 'none' : employerKind,
      retired,
      pregnant: pregnantIds.has(person.id),
      inventory:
        ageDays > 18 * 365 && rng.nextFloat() < 0.3
          ? { 大米: 4, 蔬菜: 3, 猪肉: 0.5, 食用油: 1 }
          : {},
      relatedIds: household.relationships
        .filter((relation) => relation.kind === 'family')
        .filter((relation) => relation.fromId === person.id || relation.toId === person.id)
        .map((relation) => (relation.fromId === person.id ? relation.toId : relation.fromId)),
    };
  });

  // Enterprises with their employment, cash and inventory.
  const enterprises: CountyV2Enterprise[] = COUNTY_ENTERPRISE_TEMPLATES.map((template) => {
    const ownerId = ownerOfTemplate.get(template.id)!;
    return {
      id: template.id,
      name: template.name,
      chain: template.chain,
      industryTag: template.industryTag,
      form: template.form,
      ownerId,
      partnerIds:
        template.form === 'partnership'
          ? [ownerId, ...employeesByTemplate.get(template.id)!.slice(0, 1)]
          : [],
      placeId: template.placeId,
      employeeIds: employeesByTemplate.get(template.id)!,
      cash: template.cash,
      fixedCapitalValue: template.fixedCapitalValue,
      monthlyRent: template.monthlyRent,
      inventory: template.inventory,
      buildings: template.buildings,
      ...(template.line === undefined ? {} : { productionRecipeId: template.line }),
      note: template.name,
    };
  });

  const contracts: CountyV2EmploymentContract[] = [];
  for (const enterprise of enterprises) {
    const template = COUNTY_ENTERPRISE_TEMPLATES.find((entry) => entry.id === enterprise.id)!;
    const add = (employeeId: string, occupationName: string) => {
      contracts.push({
        contractId: `ctv2-c-${enterprise.id}-${employeeId}`,
        employeeId,
        employerId: enterprise.id,
        employerKind: 'private',
        occupationName,
        industryTag: enterprise.industryTag,
        workplaceId: enterprise.placeId,
        dailyWage: countyV2OccupationWage(occupationName),
        weeklyHours: 40,
        shift: enterprise.id === 'noodle-shop' ? 'split' : 'day',
        termMs: 2 * YEAR_MS,
      });
    };
    add(enterprise.ownerId, template.ownerJob);
    for (const [index, employeeId] of enterprise.employeeIds.entries())
      add(employeeId, template.workerJobs[index % template.workerJobs.length]!);
  }
  for (const employer of publicEmployers) {
    const entries = publicPlan.filter((entry) => entry.employer.id === employer.id);
    for (const [index, employeeId] of employer.employeeIds.entries()) {
      const occupationName =
        entries[index]?.occupationName ?? entries[0]?.occupationName ?? '公务员';
      contracts.push({
        contractId: `ctv2-c-${employer.id}-${employeeId}`,
        employeeId,
        employerId: employer.id,
        employerKind: 'public',
        occupationName,
        industryTag: employer.industryTag,
        workplaceId: employer.placeId,
        dailyWage: countyV2OccupationWage(occupationName),
        weeklyHours: 40,
        shift: 'day',
        termMs: 3 * YEAR_MS,
      });
    }
  }

  // Land: one production parcel per firm and one residence parcel per household.
  const parcels: CountyV2LandParcel[] = [];
  const leases: CountyV2LeaseTerms[] = [];
  const leaseTerm = 10 * YEAR_MS;
  for (const enterprise of enterprises) {
    const parcelId = `parcel-e-${enterprise.id}`;
    parcels.push({
      version: 'land-tenure-v1',
      parcelId,
      owner: 'public',
      areaSqm: 2_400,
      use: 'production',
    });
    leases.push({
      version: 'land-tenure-v1',
      leaseId: `lease-e-${enterprise.id}`,
      parcelId,
      lessorId: 'public',
      lesseeId: enterprise.id,
      use: 'production',
      from: 0,
      to: leaseTerm,
      rentPerPeriod: enterprise.monthlyRent,
      due: {
        version: 'due-schedule-v1',
        cadence: 'monthly',
        firstDueAt: 30 * DAY_MS,
        graceMs: 3 * DAY_MS,
      },
      transferable: true,
      subleaseAllowed: true,
    });
  }
  const households: CountyV2Household[] = householdDrafts.map((household) => ({
    householdId: household.householdId,
    displayName: `${household.householdId}户`,
    residenceLocationId: homeOf.get(household.householdId)!,
    memberIds: household.memberIds,
    relationships: household.relationships,
    ...(household.partnerIds === undefined ? {} : { partnerIds: household.partnerIds }),
    monthlyRemittance: household.memberIds.length > 3 ? 60_000 : 0,
    monthlyRent: 60_000 + (housingIndex.get(household.householdId)! % 4) * 15_000,
  }));
  for (const household of households) {
    const parcelId = `parcel-h-${household.householdId}`;
    parcels.push({
      version: 'land-tenure-v1',
      parcelId,
      owner: 'public',
      areaSqm: 120,
      use: 'residence',
    });
    leases.push({
      version: 'land-tenure-v1',
      leaseId: `lease-h-${household.householdId}`,
      parcelId,
      lessorId: 'public',
      lesseeId: household.householdId,
      use: 'residence',
      from: 0,
      to: leaseTerm,
      rentPerPeriod: household.monthlyRent,
      due: {
        version: 'due-schedule-v1',
        cadence: 'monthly',
        firstDueAt: 30 * DAY_MS,
        graceMs: 3 * DAY_MS,
      },
      transferable: true,
      subleaseAllowed: false,
    });
  }

  const standingCrops: CountyV2StandingCrop[] = [
    {
      parcelId: 'parcel-e-farm-coop',
      crop: '稻谷',
      areaSqm: 48_000,
      plantedOnDay: 0,
      expectedHarvestDay: 210,
      expectedQuantity: 42_000,
    },
    {
      parcelId: 'parcel-e-farm-coop',
      crop: '小麦',
      areaSqm: 30_000,
      plantedOnDay: 0,
      expectedHarvestDay: 200,
      expectedQuantity: 24_000,
    },
    {
      parcelId: 'parcel-e-farm-coop',
      crop: '蔬菜',
      areaSqm: 16_000,
      plantedOnDay: 0,
      expectedHarvestDay: 40,
      expectedQuantity: 14_000,
    },
    {
      parcelId: 'parcel-e-farm-coop',
      crop: '大豆',
      areaSqm: 10_000,
      plantedOnDay: 0,
      expectedHarvestDay: 190,
      expectedQuantity: 3_600,
    },
  ];

  // Relationships: family from households, colleagues from firms, neighbours from blocks.
  const relationships: CountyV2Relationship[] = [];
  for (const household of households)
    for (const relation of household.relationships) relationships.push({ ...relation });
  for (const enterprise of enterprises)
    for (const employeeId of [enterprise.ownerId, ...enterprise.employeeIds])
      for (const otherId of [enterprise.ownerId, ...enterprise.employeeIds])
        if (employeeId < otherId)
          relationships.push({ fromId: employeeId, toId: otherId, kind: 'colleague' });
  for (const employer of publicEmployers)
    for (let left = 0; left < employer.employeeIds.length; left += 1)
      for (let right = left + 1; right < employer.employeeIds.length; right += 1)
        relationships.push({
          fromId: employer.employeeIds[left]!,
          toId: employer.employeeIds[right]!,
          kind: 'colleague',
        });
  const byBlock = new Map<string, string[]>();
  for (const household of households) {
    const block = countyV2BlockOf(household.residenceLocationId);
    const list = byBlock.get(block) ?? [];
    for (const memberId of household.memberIds) if (list.length < 8) list.push(memberId);
    byBlock.set(block, list);
  }
  for (const members of byBlock.values())
    for (let left = 0; left < members.length; left += 1)
      for (let right = left + 1; right < members.length; right += 1)
        relationships.push({ fromId: members[left]!, toId: members[right]!, kind: 'neighbour' });

  // Utilities: firms' electric/water accounts plus the household connections defined in premises.
  const utilityConnections: CountyV2UtilityConnection[] = [];
  for (const enterprise of enterprises.filter((entry) => entry.chain !== 'services').slice(0, 6)) {
    utilityConnections.push({
      connectionId: `conn-${enterprise.id}`,
      accountId: enterprise.id,
      carrier: enterprise.id === 'carpentry' ? '水' : '电',
      mode: 'metered',
      meterId: `meter-${enterprise.id}`,
    });
  }
  for (const household of households.slice(0, Math.max(2, Math.round(households.length * 0.18)))) {
    utilityConnections.push({
      connectionId: `conn-flat-${household.householdId}`,
      accountId: household.householdId,
      carrier: '电',
      mode: 'flat-rate',
      monthlyPrice: 16_000 + (housingIndex.get(household.householdId)! % 3) * 2_000,
    });
  }

  const visitors = visitorSchedule(n, seed);
  const wasteStops = [
    'county-market',
    'county-noodle-shop',
    'county-restaurant',
    'county-supermarket',
    'county-grocery',
    'county-teahouse',
    'county-inn',
  ];

  const foundingFacts: CountyV2FoundingFact[] = [];
  for (const resident of residents)
    foundingFacts.push({
      id: `ctv2-fact-resident-${resident.id}`,
      kind: 'resident-founded',
      at: 0,
      subject: resident.id,
      detail: {
        displayName: resident.displayName,
        householdId: resident.householdId,
        ageDays: resident.ageDays,
        lifeStage: resident.lifeStage,
        job: resident.job,
        employerId: resident.employerId,
        balance: resident.balance,
      },
    });
  for (const household of households)
    foundingFacts.push({
      id: `ctv2-fact-household-${household.householdId}`,
      kind: 'household-registered',
      at: 0,
      subject: household.householdId,
      detail: {
        memberIds: household.memberIds,
        residenceLocationId: household.residenceLocationId,
      },
    });
  for (const enterprise of enterprises)
    foundingFacts.push({
      id: `ctv2-fact-enterprise-${enterprise.id}`,
      kind: 'enterprise-founded',
      at: 0,
      subject: enterprise.id,
      detail: {
        name: enterprise.name,
        chain: enterprise.chain,
        ownerId: enterprise.ownerId,
        employeeIds: enterprise.employeeIds,
        cash: enterprise.cash,
        inventoryValue: countyV2InventoryValue(enterprise.inventory),
        placeId: enterprise.placeId,
      },
    });
  for (const contract of contracts)
    foundingFacts.push({
      id: `ctv2-fact-contract-${contract.contractId}`,
      kind: 'employment-started',
      at: 0,
      subject: contract.employeeId,
      detail: {
        employerId: contract.employerId,
        employerKind: contract.employerKind,
        occupationName: contract.occupationName,
        dailyWage: contract.dailyWage,
      },
    });
  for (const lease of leases)
    foundingFacts.push({
      id: `ctv2-fact-lease-${lease.leaseId}`,
      kind: 'lease-signed',
      at: 0,
      subject: lease.lesseeId,
      detail: { parcelId: lease.parcelId, rentPerPeriod: lease.rentPerPeriod },
    });
  for (const pregnancy of pregnancies)
    foundingFacts.push({
      id: `ctv2-fact-pregnancy-${pregnancy.householdId}`,
      kind: 'pregnancy-registered',
      at: 0,
      subject: pregnancy.motherId,
      detail: {
        householdId: pregnancy.householdId,
        partnerId: pregnancy.partnerId,
        elapsedDays: pregnancy.elapsedDays,
      },
    });
  for (const visitor of visitors)
    foundingFacts.push({
      id: `ctv2-fact-visitor-${visitor.visitorId}`,
      kind: 'visitor-scheduled',
      at: 0,
      subject: visitor.visitorId,
      detail: {
        arrivesAt: visitor.arrivesAt,
        leavesAt: visitor.leavesAt,
        scheduleId: visitor.scheduleId,
      },
    });

  // Opening balance sheet: household cash and deposits, firm cash and inventory, public treasury.
  const householdCash = residents.reduce((sum, resident) => sum + resident.balance, 0);
  const enterpriseCash = enterprises.reduce((sum, enterprise) => sum + enterprise.cash, 0);
  const enterpriseInventory = enterprises.reduce(
    (sum, enterprise) => sum + countyV2InventoryValue(enterprise.inventory),
    0,
  );
  const enterpriseFixed = enterprises.reduce(
    (sum, enterprise) => sum + enterprise.fixedCapitalValue,
    0,
  );
  const treasuryCash = Math.round(n * 900_000);
  const bankReserves = Math.round(n * 240_000);
  const openingBalanceSheet: OpeningBalanceSheet = deepFreeze({
    version: 'opening-balance-sheet-v1',
    currency: 'CNY',
    accounts: [
      {
        sector: 'household',
        cash: householdCash,
        deposits: Math.round(householdCash * 0.35),
        loansReceivable: 0,
        loansPayable: 0,
        inventoryValue: 0,
        fixedCapitalValue: 0,
      },
      {
        sector: 'enterprise',
        cash: enterpriseCash,
        deposits: Math.round(enterpriseCash * 0.2),
        loansReceivable: 0,
        loansPayable: 0,
        inventoryValue: enterpriseInventory,
        fixedCapitalValue: enterpriseFixed,
      },
      {
        sector: 'treasury',
        cash: treasuryCash,
        deposits: 0,
        loansReceivable: 0,
        loansPayable: 0,
        inventoryValue: 0,
        fixedCapitalValue: 0,
      },
      {
        sector: 'bank',
        cash: bankReserves,
        deposits: 0,
        loansReceivable: 0,
        loansPayable: 0,
        inventoryValue: 0,
        fixedCapitalValue: 0,
      },
    ],
  });

  return deepFreeze({
    n,
    seed,
    households,
    residents,
    enterprises,
    publicEmployers,
    employmentContracts: contracts,
    parcels,
    leases,
    standingCrops,
    pregnancies,
    relationships,
    visitors,
    utilityConnections,
    wasteStops,
    foundingFacts,
    openingBalanceSheet,
  });
}

/** The remittance rules a definition carries for this opening (not part of the public opening type). */
export function countyV2RemittanceRules(
  opening: CountyOpening,
): ReturnType<typeof countyV2RemittanceRule>[] {
  const rules: ReturnType<typeof countyV2RemittanceRule>[] = [];
  for (const household of opening.households)
    if (household.monthlyRemittance > 0)
      rules.push(
        countyV2RemittanceRule(
          household.householdId,
          household.memberIds[0]!,
          household.monthlyRemittance,
        ),
      );
  return rules;
}

export { COUNTY_INDUSTRY_TAGS, COUNTY_RETAIL_PRICES, COUNTY_WHOLESALE_PRICES };
