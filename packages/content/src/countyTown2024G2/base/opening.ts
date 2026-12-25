/**
 * What the county's opening is written with: the firms and public employers a town can have, a
 * trade's day wage, the worth of a stock. Who lives in a town and who works where is drawn in
 * `households.ts` and `townOpening.ts`.
 */
import { COUNTY_WHOLESALE_PRICES } from './catalog';
import { COUNTY_OCCUPATIONS, countyV2RemittanceRule } from './society';
import type { CountyOpening, CountyV2Enterprise } from './types';

export const COUNTY_DEFAULT_SEED = 'county-town-2024-v2';

export type CountyV2EnterpriseTemplate = {
  readonly id: string;
  readonly name: string;
  readonly chain: CountyV2Enterprise['chain'];
  readonly industryTag: string;
  /** The percent of it its first hand holds; absent: the owner alone holds it. */
  readonly partnerSharePercent?: number;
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

/** Its first hand holds the share the template gives a partner. */
export const openingPartners = (
  template: { readonly partnerSharePercent?: number },
  hands: readonly string[],
): Pick<CountyV2Enterprise, 'partners'> =>
  template.partnerSharePercent === undefined || hands[0] === undefined
    ? {}
    : { partners: [{ id: hands[0], sharePercent: template.partnerSharePercent }] };

/** The opening firms' templates (a later generation's opening picks from them). */
export const COUNTY_ENTERPRISE_TEMPLATES: readonly CountyV2EnterpriseTemplate[] = [
  {
    id: 'farm-coop',
    name: '丰收种植合作社',
    chain: 'agri-food',
    industryTag: 'agriculture',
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
    partnerSharePercent: 40,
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
    name: '便民小卖部',
    chain: 'services',
    industryTag: 'retail',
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
    name: '大窑砖瓦作坊',
    chain: 'building',
    industryTag: 'building-materials',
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
    name: '清泉茶馆',
    chain: 'services',
    industryTag: 'services',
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
    name: '顺心理发店',
    chain: 'services',
    industryTag: 'personal-service',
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

export { COUNTY_WHOLESALE_PRICES };
