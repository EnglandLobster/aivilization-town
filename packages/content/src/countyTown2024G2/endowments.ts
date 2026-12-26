/**
 * What a town has to live on: which firms and public posts it opens with, and which goods are cheap
 * or dear at its own port. Data only; how many of them open, and with how many hands, follows from
 * the town's headcount (`townOpening.ts`). Firms stand in the order they open: a small town has the
 * first ones. Nothing here names another town, a contract or a price between towns.
 */
import {
  COUNTY_ENTERPRISE_TEMPLATES,
  COUNTY_PUBLIC_TEMPLATES,
  type CountyV2EnterpriseTemplate,
} from './base';
import { deepFreeze } from '../deepFreeze';
import type { BuildingStyle } from './houseTypes';
import { COUNTY_G2_POWER_ENTERPRISE_ID } from './stateOwned';
import type { TownPeople } from './households';
import type { Facing, Landform } from './townMap/landforms';

export type FirmPlan = {
  readonly id: string;
  /** What its trade is called here, where not as elsewhere (`shopNames.ts`). */
  readonly word?: string;
  /** Hands beside the owner, in a town of the endowment's headcount. */
  readonly hands: number;
  /** A trade the county has no template for; absent: the template of `id`. */
  readonly trade?: Omit<CountyV2EnterpriseTemplate, 'id' | 'name' | 'employees'>;
  /** Its cash, stock and plant against the template, whatever the town's size; absent: by size. */
  readonly scale?: number;
  /** The smallest town that has one. */
  readonly from?: number;
};
export type PostPlan = {
  readonly employer: string;
  readonly occupation: string;
  readonly count: number;
};
export type PortAdvantage = {
  readonly abundant: readonly string[];
  readonly scarce: readonly string[];
  /** Reference price at the town's port against the county's, for each. */
  readonly abundantPrice: number;
  readonly scarcePrice: number;
  /** How much more of an abundant good leaves, and of a scarce one comes in, in a day. */
  readonly exportDepth: number;
  readonly importDepth: number;
};
export type TownEndowment = {
  /** The town size the hands and posts are written for. */
  readonly headcount: number;
  readonly label: string;
  /** The land it lies on, which with its id makes its map (`townMap/`), and what it is called by. */
  readonly land: {
    readonly name: string;
    readonly form: Landform;
    /** The side its road leaves by. */
    readonly faces: Facing;
    /** Its river. */
    readonly water: string;
  };
  /** Whom its living brings there (`households.ts`). */
  readonly people: TownPeople;
  /** What its fields grow, against the county's ordinary share of each crop. */
  readonly fields?: Readonly<Partial<Record<'稻谷' | '小麦' | '蔬菜' | '大豆', number>>>;
  /** Outsiders who come for the day or the night and eat in town, at noon and at dusk. */
  readonly guests?: { readonly noon: number; readonly dusk: number };
  readonly firms: readonly FirmPlan[];
  readonly posts: readonly PostPlan[];
  readonly trade?: PortAdvantage;
  /** Whose manner its people build in (`houseTypes.ts`); absent: the European one. */
  readonly builds?: BuildingStyle;
};

const SAND_PIT: FirmPlan['trade'] = {
  chain: 'building',
  industryTag: 'building-materials',
  placeId: 'county-sand-pit',
  ownerJob: '砖瓦工',
  workerJobs: ['砖瓦工', '司机'],
  cash: 3_200_000,
  fixedCapitalValue: 7_000_000,
  monthlyRent: 110_000,
  inventory: { 黏土: 400, 砂石: 500, 柴油: 120, 电: 300, 运输服务: 400, 工具: 6 },
  buildings: ['bld-kiln'],
  line: 'dig-sand',
};
const TIMBER_YARD: FirmPlan['trade'] = {
  chain: 'building',
  industryTag: 'timber',
  placeId: 'county-timber-yard',
  ownerJob: '木工',
  workerJobs: ['木工', '司机'],
  cash: 3_000_000,
  fixedCapitalValue: 5_500_000,
  monthlyRent: 100_000,
  inventory: { 原木: 120, 柴油: 100, 电: 300, 运输服务: 300, 工具: 8 },
  buildings: ['bld-carpentry'],
  line: 'log-timber',
};
const SAWMILL: FirmPlan['trade'] = {
  chain: 'building',
  industryTag: 'timber',
  placeId: 'county-sawmill',
  ownerJob: '木工',
  workerJobs: ['木工'],
  cash: 3_800_000,
  fixedCapitalValue: 7_000_000,
  monthlyRent: 140_000,
  inventory: { 原木: 90, 板材: 60, 电: 500, 运输服务: 500, 工具: 10 },
  buildings: ['bld-carpentry'],
  line: 'saw-lumber',
};
const SHOE_WORKS: FirmPlan['trade'] = {
  chain: 'light-industry',
  industryTag: 'textiles',
  placeId: 'county-shoe-works',
  ownerJob: '成衣工',
  workerJobs: ['成衣工'],
  cash: 3_000_000,
  fixedCapitalValue: 5_500_000,
  monthlyRent: 130_000,
  inventory: { 棉布: 180, 鞋: 30, 五金件: 30, 电: 200, 包装耗材: 100, 工具: 6 },
  buildings: ['bld-garment'],
  line: 'make-shoes',
};
/** An inn at a hot spring: it lets its beds by the night or the month and cooks for its guests. */
const HOT_SPRING_INN: FirmPlan['trade'] = {
  chain: 'services',
  industryTag: 'catering',
  placeId: 'county-inn',
  ownerJob: '店主',
  workerJobs: ['面馆厨师', '旅馆服务员'],
  cash: 2_800_000,
  fixedCapitalValue: 12_000_000,
  monthlyRent: 200_000,
  inventory: {
    大米: 300,
    猪肉: 80,
    蔬菜: 180,
    食用油: 40,
    豆腐: 60,
    鸡蛋: 60,
    日用品: 120,
    电: 300,
    水: 120,
    工具: 6,
    包装耗材: 100,
    运输服务: 40,
    熟食: 60,
  },
  buildings: ['bld-inn'],
  line: 'cook-cooked-food',
};
/** The county's own woodlot on the north slope: a family that fells logs. */
const NORTH_SLOPE: FirmPlan['trade'] = {
  chain: 'building',
  industryTag: 'timber',
  placeId: 'county-woodlot',
  ownerJob: '木工',
  workerJobs: ['木工'],
  cash: 2_000_000,
  fixedCapitalValue: 5_000_000,
  monthlyRent: 120_000,
  inventory: { 原木: 10, 柴油: 50, 电: 200, 运输服务: 500, 工具: 4 },
  buildings: [],
  line: 'log-timber',
};

/** The town's substation, with the water works beside it (`stateOwned.ts`): from a hundred people. */
const power = (scale = 1): FirmPlan => ({
  id: COUNTY_G2_POWER_ENTERPRISE_ID,
  hands: 0,
  scale,
  from: 100,
});

const TOWN_POSTS: readonly PostPlan[] = [
  { employer: 'public-school', occupation: '教师', count: 1 },
  { employer: 'public-clinic', occupation: '医生', count: 1 },
  { employer: 'public-office', occupation: '公务员', count: 1 },
  { employer: 'public-sanitation', occupation: '环卫工', count: 1 },
];
const COUNTY_SEAT_POSTS: readonly PostPlan[] = [
  { employer: 'public-school', occupation: '教师', count: 2 },
  { employer: 'public-clinic', occupation: '医生', count: 1 },
  { employer: 'public-clinic', occupation: '护士', count: 1 },
  { employer: 'public-office', occupation: '公务员', count: 2 },
  { employer: 'public-sanitation', occupation: '环卫工', count: 1 },
];

/** Hands of each county trade in a town of 150: a small shop keeps one, the trades that haul, build
 *  or farm a few more. */
const COUNTY_HANDS: Readonly<Record<string, number>> = {
  'farm-coop': 6,
  mill: 2,
  'noodle-shop': 2,
  restaurant: 2,
  supermarket: 3,
  brickworks: 2,
  'cement-works': 2,
  carpentry: 2,
  transport: 3,
  textile: 2,
  garment: 2,
};

/** The town that stands alone: every trade and every public employer the county has. */
export const COUNTY_ENDOWMENT_ID = 'county';

export const TOWN_ENDOWMENTS = deepFreeze({
  [COUNTY_ENDOWMENT_ID]: {
    headcount: 150,
    label: '样样都有一点的县城',
    land: { name: '县城', form: 'plain', faces: 'east', water: '南河' },
    people: { surnames: '王李张刘陈' },
    firms: [
      ...COUNTY_ENTERPRISE_TEMPLATES.map(({ id }) =>
        id === COUNTY_G2_POWER_ENTERPRISE_ID ? power() : { id, hands: COUNTY_HANDS[id] ?? 1 },
      ),
      { id: 'timber-farm', hands: 1, trade: NORTH_SLOPE },
    ],
    posts: COUNTY_PUBLIC_TEMPLATES.flatMap(({ id, posts }) =>
      posts.map(({ occupationName, count }) => ({
        employer: id,
        occupation: occupationName,
        count,
      })),
    ),
  },
  chengguan: {
    headcount: 40,
    label: '中央商贸与公共服务枢纽',
    land: { name: '城关', form: 'plain', faces: 'west', water: '护城河' },
    people: {
      surnames: '王李周许沈',
      kinds: { young: 1.4, family: 1.2, singleWoman: 1.8, generations: 0.8 },
    },
    firms: [
      { id: 'supermarket', hands: 2 },
      { id: 'grocery', hands: 1 },
      { id: 'restaurant', hands: 2 },
      { id: 'noodle-shop', hands: 2 },
      { id: 'mill', hands: 1 },
      { id: 'tofu', hands: 1 },
      { id: 'transport', hands: 2 },
      { id: 'inn', hands: 2 },
      { id: 'repair-shop', hands: 1 },
      { id: 'teahouse', hands: 1 },
      { id: 'slaughter', hands: 1 },
      { id: 'oil-press', hands: 1 },
      { id: 'tavern', hands: 1 },
      { id: 'barber', hands: 1 },
      { id: 'gym', hands: 1 },
      { id: 'vocational', hands: 1 },
      power(),
    ],
    posts: COUNTY_SEAT_POSTS,
    trade: {
      abundant: [
        '日用品',
        '药品',
        '包装耗材',
        '运输服务',
        '食用油',
        '豆腐',
        '猪肉',
        '家电',
        '茶叶',
        '白酒',
        '店铺租金',
      ],
      scarce: [
        '原木',
        '砂石',
        '黏土',
        '砖',
        '水泥',
        '钢材',
        '柴油',
        '稻谷',
        '小麦',
        '棉花',
        '板材',
      ],
      abundantPrice: 0.84,
      scarcePrice: 1.22,
      exportDepth: 1.4,
      importDepth: 1.25,
    },
  },
  qingxi: {
    headcount: 40,
    label: '能源电力产地',
    land: { name: '清溪', form: 'valley', faces: 'west', water: '清溪' },
    people: { surnames: '龙罗石田向', kinds: { bachelor: 1.8, young: 1.5, brothers: 1.5 } },
    firms: [
      { id: 'transport', hands: 2 },
      { id: 'cement-works', hands: 2 },
      { id: 'hardware', hands: 2 },
      { id: 'repair-shop', hands: 1 },
      { id: 'grocery', hands: 1 },
      { id: 'noodle-shop', hands: 1 },
      { id: 'restaurant', hands: 1 },
      { id: 'teahouse', hands: 1 },
      power(1.8),
    ],
    posts: TOWN_POSTS,
    trade: {
      abundant: ['电', '柴油', '水', '水泥', '砂石'],
      scarce: ['稻谷', '小麦', '蔬菜', '大豆', '成衣', '鞋', '棉布', '家具', '家电', '日用品'],
      abundantPrice: 0.72,
      scarcePrice: 1.24,
      exportDepth: 1.65,
      importDepth: 1.3,
    },
  },
  pingchuan: {
    headcount: 40,
    label: '粮油主食主产区',
    land: { name: '平川', form: 'plain', faces: 'south', water: '平川河' },
    people: { surnames: '刘郭宋田冯', kinds: { generations: 1.7, leftBehind: 1.8, family: 1.2 } },
    fields: { 稻谷: 1.4, 小麦: 1.6, 蔬菜: 0.4 },
    firms: [
      { id: 'farm-coop', hands: 6 },
      { id: 'mill', hands: 2 },
      { id: 'oil-press', hands: 1 },
      { id: 'tofu', hands: 1 },
      { id: 'noodle-shop', hands: 2 },
      { id: 'transport', hands: 2 },
      { id: 'grocery', hands: 1 },
      { id: 'restaurant', hands: 1 },
      power(),
    ],
    posts: TOWN_POSTS,
    trade: {
      abundant: ['稻谷', '小麦', '大豆', '大米', '面粉', '挂面', '种子', '化肥', '食用油'],
      scarce: ['钢材', '水泥', '砖', '柴油', '电', '成衣', '家电', '五金件', '工具'],
      abundantPrice: 0.78,
      scarcePrice: 1.24,
      exportDepth: 1.55,
      importDepth: 1.25,
    },
  },
  liuhe: {
    headcount: 40,
    label: '鲜蔬畜牧副食产区',
    land: { name: '柳河', form: 'bend', faces: 'north', water: '柳河' },
    people: { surnames: '苏何梁蒋柳', kinds: { generations: 1.5, family: 1.4 } },
    fields: { 稻谷: 0.4, 小麦: 0.3, 蔬菜: 3, 大豆: 1.5 },
    firms: [
      { id: 'farm-coop', hands: 5 },
      { id: 'slaughter', hands: 2 },
      { id: 'tofu', hands: 1 },
      { id: 'restaurant', hands: 2 },
      { id: 'noodle-shop', hands: 1 },
      { id: 'supermarket', hands: 1 },
      { id: 'grocery', hands: 1 },
      { id: 'transport', hands: 2 },
      power(),
    ],
    posts: TOWN_POSTS,
    trade: {
      abundant: ['蔬菜', '生猪', '猪肉', '鸡蛋', '大豆', '豆腐', '熟食'],
      scarce: ['工具', '棉布', '成衣', '鞋', '电', '柴油', '钢材', '水泥', '家电'],
      abundantPrice: 0.79,
      scarcePrice: 1.22,
      exportDepth: 1.5,
      importDepth: 1.25,
    },
  },
  hewan: {
    headcount: 40,
    builds: 'cn',
    label: '林木板材与家具产区',
    land: { name: '河湾', form: 'bend', faces: 'east', water: '菱溪' },
    people: {
      surnames: '林陆顾钱余',
      kinds: { oldCouple: 2, generations: 1.8, widowed: 1.6, sisters: 1.5, bachelor: 0.5 },
    },
    firms: [
      { id: 'timber-yard', hands: 3, trade: TIMBER_YARD },
      { id: 'sawmill', hands: 2, trade: SAWMILL },
      { id: 'carpentry', hands: 3 },
      { id: 'transport', hands: 2 },
      { id: 'mill', hands: 1 },
      { id: 'grocery', hands: 1 },
      { id: 'noodle-shop', hands: 1 },
      { id: 'restaurant', hands: 1 },
      { id: 'teahouse', hands: 1 },
      power(),
    ],
    posts: TOWN_POSTS,
    trade: {
      abundant: ['原木', '板材', '家具', '修缮耗材', '工具', '茶叶'],
      scarce: ['稻谷', '小麦', '蔬菜', '棉布', '成衣', '钢材', '柴油', '家电', '药品'],
      abundantPrice: 0.78,
      scarcePrice: 1.24,
      exportDepth: 1.5,
      importDepth: 1.25,
    },
  },
  lingkou: {
    headcount: 40,
    builds: 'jp',
    label: '矿石黏土与建材产区',
    land: { name: '岭口', form: 'valley', faces: 'south', water: '岭溪' },
    people: {
      surnames: '高马熊雷石',
      kinds: {
        bachelor: 3,
        brothers: 3,
        loner: 2.2,
        generations: 0.6,
        singleWoman: 0.5,
        widowed: 0.6,
      },
    },
    fields: { 稻谷: 0.3, 小麦: 0.6, 蔬菜: 1.4, 大豆: 1.6 },
    guests: { noon: 3, dusk: 6 },
    firms: [
      { id: 'brickworks', hands: 4 },
      { id: 'sand-pit', hands: 3, trade: SAND_PIT },
      { id: 'cement-works', hands: 3 },
      { id: 'transport', hands: 2 },
      { id: 'inn', word: '温泉旅馆', hands: 2, trade: HOT_SPRING_INN },
      { id: 'hardware', hands: 1 },
      { id: 'grocery', hands: 1 },
      { id: 'noodle-shop', hands: 1 },
      { id: 'restaurant', hands: 1 },
      { id: 'farm-coop', hands: 4 },
      power(),
    ],
    posts: TOWN_POSTS,
    trade: {
      abundant: ['黏土', '砂石', '砖', '水泥', '钢材', '修缮耗材'],
      scarce: ['蔬菜', '稻谷', '成衣', '鞋', '棉布', '日用品', '日化用品', '家电', '熟食', '药品'],
      abundantPrice: 0.76,
      scarcePrice: 1.25,
      exportDepth: 1.55,
      importDepth: 1.3,
    },
  },
  jinxi: {
    headcount: 40,
    label: '棉纺服装轻工重镇',
    land: { name: '锦溪', form: 'bend', faces: 'south', water: '锦溪' },
    people: { surnames: '金邹丁袁叶', kinds: { singleWoman: 3, sisters: 3, family: 1.2 } },
    firms: [
      { id: 'textile', hands: 3 },
      { id: 'garment', hands: 3 },
      { id: 'shoe-works', hands: 2, trade: SHOE_WORKS },
      { id: 'supermarket', hands: 1 },
      { id: 'grocery', hands: 1 },
      { id: 'noodle-shop', hands: 1 },
      { id: 'restaurant', hands: 1 },
      { id: 'transport', hands: 2 },
      power(),
    ],
    posts: TOWN_POSTS,
    trade: {
      abundant: ['棉花', '棉布', '成衣', '鞋', '日化用品', '包装耗材'],
      scarce: ['原木', '砂石', '黏土', '砖', '水泥', '钢材', '柴油', '稻谷', '小麦', '生猪'],
      abundantPrice: 0.8,
      scarcePrice: 1.23,
      exportDepth: 1.5,
      importDepth: 1.25,
    },
  },
  tieshan: {
    headcount: 40,
    label: '五金工具与机修加工镇',
    land: { name: '铁山', form: 'valley', faces: 'east', water: '铁山溪' },
    people: { surnames: '赵孟秦段邵', kinds: { bachelor: 2.2, brothers: 2.2, family: 1.2 } },
    firms: [
      { id: 'hardware', hands: 4 },
      { id: 'repair-shop', hands: 2 },
      { id: 'cement-works', hands: 2 },
      { id: 'carpentry', hands: 1 },
      { id: 'transport', hands: 2 },
      { id: 'grocery', hands: 1 },
      { id: 'noodle-shop', hands: 1 },
      { id: 'restaurant', hands: 1 },
      power(),
    ],
    posts: TOWN_POSTS,
    trade: {
      abundant: ['五金件', '工具', '钢材', '修理服务', '修缮耗材'],
      scarce: ['稻谷', '小麦', '蔬菜', '猪肉', '棉布', '成衣', '原木', '药品'],
      abundantPrice: 0.8,
      scarcePrice: 1.23,
      exportDepth: 1.5,
      importDepth: 1.25,
    },
  },
  xinqiao: {
    headcount: 40,
    label: '家电总装工业园区',
    land: { name: '新桥', form: 'plain', faces: 'north', water: '新桥河' },
    people: {
      surnames: '黄吴曾谭彭',
      kinds: { young: 2.4, bachelor: 2, singleWoman: 2, oldCouple: 0.4 },
    },
    firms: [
      { id: 'hardware', hands: 3 },
      { id: 'repair-shop', hands: 2 },
      { id: 'garment', hands: 2 },
      { id: 'carpentry', hands: 2 },
      { id: 'supermarket', hands: 2 },
      { id: 'grocery', hands: 1 },
      { id: 'noodle-shop', hands: 1 },
      { id: 'restaurant', hands: 1 },
      { id: 'transport', hands: 2 },
      power(),
    ],
    posts: TOWN_POSTS,
    trade: {
      abundant: ['家电', '五金件', '包装耗材', '日用品', '家具', '日化用品'],
      scarce: [
        '原木',
        '砂石',
        '黏土',
        '钢材',
        '电',
        '柴油',
        '稻谷',
        '小麦',
        '蔬菜',
        '猪肉',
        '棉花',
      ],
      abundantPrice: 0.82,
      scarcePrice: 1.22,
      exportDepth: 1.45,
      importDepth: 1.25,
    },
  },
  nandu: {
    headcount: 40,
    label: '对外口岸与大宗集散网关',
    land: { name: '南渡', form: 'bend', faces: 'west', water: '南江' },
    people: { surnames: '郑潘蔡卢方', kinds: { bachelor: 1.8, young: 1.6, loner: 1.8 } },
    firms: [
      { id: 'transport', hands: 4 },
      { id: 'supermarket', hands: 2 },
      { id: 'inn', hands: 2 },
      { id: 'restaurant', hands: 2 },
      { id: 'grocery', hands: 1 },
      { id: 'noodle-shop', hands: 1 },
      { id: 'teahouse', hands: 1 },
      { id: 'tavern', hands: 1 },
      { id: 'repair-shop', hands: 1 },
      power(),
    ],
    posts: TOWN_POSTS,
    trade: {
      abundant: [
        '运输服务',
        '外部工业品',
        '外部服务',
        '包装耗材',
        '日用品',
        '柴油',
        '棉花',
        '钢材',
        '茶叶',
        '白酒',
      ],
      scarce: ['稻谷', '小麦', '蔬菜', '原木', '黏土', '砂石', '砖', '熟食'],
      abundantPrice: 0.86,
      scarcePrice: 1.2,
      exportDepth: 1.5,
      importDepth: 1.35,
    },
  },
} satisfies Readonly<Record<string, TownEndowment>>);
/** What people who come to a town have worked as, by what most of its firms do. */
export const comersOf = (
  id: string,
): readonly { readonly name: string; readonly trade: string }[] => {
  const known = Object.hasOwn(TOWN_ENDOWMENTS, id)
    ? townEndowment(id)
    : townEndowment(COUNTY_ENDOWMENT_ID);
  const list = known.firms.slice(0, 3).map((plan) => {
    const { ownerJob, industryTag } =
      plan.trade ?? COUNTY_ENTERPRISE_TEMPLATES.find((one) => one.id === plan.id)!;
    return { name: ownerJob, trade: industryTag };
  });
  return list.filter(({ name }, i) => list.findIndex((one) => one.name === name) === i);
};

/** Where a firm of the plan has its place. */
export function placeOfFirm({ id, trade }: FirmPlan): string {
  const { placeId } = trade ?? COUNTY_ENTERPRISE_TEMPLATES.find((one) => one.id === id)!;
  return placeId;
}

export const placeOfEmployer = (id: string): string =>
  COUNTY_PUBLIC_TEMPLATES.find((one) => one.id === id)!.placeId;

export type TownEndowmentId = keyof typeof TOWN_ENDOWMENTS;

export function townEndowment(id: string): TownEndowment {
  if (!Object.hasOwn(TOWN_ENDOWMENTS, id)) throw new Error(`county-g2-unknown-endowment:${id}`);
  return TOWN_ENDOWMENTS[id as TownEndowmentId];
}
