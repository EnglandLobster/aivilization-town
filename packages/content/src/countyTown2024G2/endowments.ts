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
import type { Facing, Landform } from './townMap/landforms';

export type FirmPlan = {
  readonly id: string;
  readonly name: string;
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
  readonly firms: readonly FirmPlan[];
  readonly posts: readonly PostPlan[];
  readonly trade?: PortAdvantage;
  /** Whose manner its people build in (`houseTypes.ts`); absent: the European one. */
  readonly builds?: BuildingStyle;
};

const SAND_PIT: FirmPlan['trade'] = {
  chain: 'building',
  industryTag: 'building-materials',
  placeId: 'county-brickworks',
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
  placeId: 'county-carpentry',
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
  placeId: 'county-carpentry',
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
  placeId: 'county-garment',
  ownerJob: '成衣工',
  workerJobs: ['成衣工'],
  cash: 3_000_000,
  fixedCapitalValue: 5_500_000,
  monthlyRent: 130_000,
  inventory: { 棉布: 180, 鞋: 30, 五金件: 30, 电: 200, 包装耗材: 100, 工具: 6 },
  buildings: ['bld-garment'],
  line: 'make-shoes',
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
const power = (name: string, scale = 1): FirmPlan => ({
  id: COUNTY_G2_POWER_ENTERPRISE_ID,
  name,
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
    firms: [
      ...COUNTY_ENTERPRISE_TEMPLATES.map(({ id, name }) =>
        id === COUNTY_G2_POWER_ENTERPRISE_ID
          ? power(name)
          : { id, name, hands: COUNTY_HANDS[id] ?? 1 },
      ),
      { id: 'timber-farm', name: '小林场', hands: 1, trade: NORTH_SLOPE },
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
    firms: [
      { id: 'supermarket', name: '城关超市', hands: 2 },
      { id: 'grocery', name: '城关小卖部', hands: 1 },
      { id: 'restaurant', name: '城关饭店', hands: 2 },
      { id: 'noodle-shop', name: '城关面馆', hands: 2 },
      { id: 'mill', name: '城关磨坊', hands: 1 },
      { id: 'tofu', name: '城关豆腐坊', hands: 1 },
      { id: 'transport', name: '城关运输队', hands: 2 },
      { id: 'inn', name: '城关旅馆', hands: 2 },
      { id: 'repair-shop', name: '城关修理铺', hands: 1 },
      { id: 'teahouse', name: '城关茶馆', hands: 1 },
      { id: 'slaughter', name: '城关屠宰点', hands: 1 },
      { id: 'oil-press', name: '城关油坊', hands: 1 },
      { id: 'tavern', name: '城关酒馆', hands: 1 },
      { id: 'barber', name: '城关理发店', hands: 1 },
      { id: 'gym', name: '城关球馆', hands: 1 },
      { id: 'vocational', name: '城关职教班', hands: 1 },
      power('城关变电所'),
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
    firms: [
      { id: 'transport', name: '清溪电力工程队', hands: 2 },
      { id: 'cement-works', name: '清溪坝基建材厂', hands: 2 },
      { id: 'hardware', name: '清溪机电维修厂', hands: 2 },
      { id: 'repair-shop', name: '清溪电器检修站', hands: 1 },
      { id: 'grocery', name: '清溪小卖部', hands: 1 },
      { id: 'noodle-shop', name: '清溪面馆', hands: 1 },
      { id: 'restaurant', name: '清溪食堂', hands: 1 },
      { id: 'teahouse', name: '清溪茶馆', hands: 1 },
      power('清溪水电变电所', 1.8),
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
    firms: [
      { id: 'farm-coop', name: '平川粮食合作社', hands: 6 },
      { id: 'mill', name: '平川大磨坊', hands: 2 },
      { id: 'oil-press', name: '平川榨油坊', hands: 1 },
      { id: 'tofu', name: '平川豆制品坊', hands: 1 },
      { id: 'noodle-shop', name: '平川挂面坊', hands: 2 },
      { id: 'transport', name: '平川粮运队', hands: 2 },
      { id: 'grocery', name: '平川小卖部', hands: 1 },
      { id: 'restaurant', name: '平川食堂', hands: 1 },
      power('平川变电所'),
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
    firms: [
      { id: 'farm-coop', name: '柳河菜蔬合作社', hands: 5 },
      { id: 'slaughter', name: '柳河肉联屠宰点', hands: 2 },
      { id: 'tofu', name: '柳河豆腐坊', hands: 1 },
      { id: 'restaurant', name: '柳河农家饭庄', hands: 2 },
      { id: 'noodle-shop', name: '柳河面馆', hands: 1 },
      { id: 'supermarket', name: '柳河生鲜铺', hands: 1 },
      { id: 'grocery', name: '柳河小卖部', hands: 1 },
      { id: 'transport', name: '柳河冷链运队', hands: 2 },
      power('柳河变电所'),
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
    land: { name: '河湾', form: 'bend', faces: 'east', water: '河湾大河' },
    firms: [
      { id: 'timber-yard', name: '河湾林场原木场', hands: 3, trade: TIMBER_YARD },
      { id: 'sawmill', name: '河湾锯材加工场', hands: 2, trade: SAWMILL },
      { id: 'carpentry', name: '河湾木器家具铺', hands: 3 },
      { id: 'transport', name: '河湾山地运队', hands: 2 },
      { id: 'mill', name: '河湾磨坊', hands: 1 },
      { id: 'grocery', name: '河湾小卖部', hands: 1 },
      { id: 'noodle-shop', name: '河湾面馆', hands: 1 },
      { id: 'restaurant', name: '河湾食堂', hands: 1 },
      { id: 'teahouse', name: '河湾山茶馆', hands: 1 },
      power('河湾变电所'),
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
    firms: [
      { id: 'brickworks', name: '岭口砖瓦窑厂', hands: 4 },
      { id: 'sand-pit', name: '岭口采砂矿场', hands: 3, trade: SAND_PIT },
      { id: 'cement-works', name: '岭口水泥窑厂', hands: 3 },
      { id: 'transport', name: '岭口重卡运队', hands: 2 },
      { id: 'hardware', name: '岭口矿修五金铺', hands: 1 },
      { id: 'grocery', name: '岭口小卖部', hands: 1 },
      { id: 'noodle-shop', name: '岭口面馆', hands: 1 },
      { id: 'restaurant', name: '岭口食堂', hands: 1 },
      { id: 'farm-coop', name: '岭口种植合作社', hands: 4 },
      power('岭口变电所'),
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
    firms: [
      { id: 'textile', name: '锦溪纺纱织布厂', hands: 3 },
      { id: 'garment', name: '锦溪成衣厂', hands: 3 },
      { id: 'shoe-works', name: '锦溪鞋业作坊', hands: 2, trade: SHOE_WORKS },
      { id: 'supermarket', name: '锦溪百货铺', hands: 1 },
      { id: 'grocery', name: '锦溪小卖部', hands: 1 },
      { id: 'noodle-shop', name: '锦溪面馆', hands: 1 },
      { id: 'restaurant', name: '锦溪食堂', hands: 1 },
      { id: 'transport', name: '锦溪轻货队', hands: 2 },
      power('锦溪变电所'),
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
    firms: [
      { id: 'hardware', name: '铁山五金制造厂', hands: 4 },
      { id: 'repair-shop', name: '铁山综合机修站', hands: 2 },
      { id: 'cement-works', name: '铁山铸件建材坊', hands: 2 },
      { id: 'carpentry', name: '铁山木模铺', hands: 1 },
      { id: 'transport', name: '铁山工业运队', hands: 2 },
      { id: 'grocery', name: '铁山小卖部', hands: 1 },
      { id: 'noodle-shop', name: '铁山面馆', hands: 1 },
      { id: 'restaurant', name: '铁山食堂', hands: 1 },
      power('铁山变电所'),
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
    firms: [
      { id: 'hardware', name: '新桥家电配件厂', hands: 3 },
      { id: 'repair-shop', name: '新桥家电总装维修中心', hands: 2 },
      { id: 'garment', name: '新桥工装厂', hands: 2 },
      { id: 'carpentry', name: '新桥箱体木工坊', hands: 2 },
      { id: 'supermarket', name: '新桥园区超市', hands: 2 },
      { id: 'grocery', name: '新桥便利店', hands: 1 },
      { id: 'noodle-shop', name: '新桥园区面馆', hands: 1 },
      { id: 'restaurant', name: '新桥园区食堂', hands: 1 },
      { id: 'transport', name: '新桥工业物流队', hands: 2 },
      power('新桥园区变电所'),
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
    firms: [
      { id: 'transport', name: '南渡口岸干线物流', hands: 4 },
      { id: 'supermarket', name: '南渡口岸批发市场', hands: 2 },
      { id: 'inn', name: '南渡客商驿站', hands: 2 },
      { id: 'restaurant', name: '南渡口岸酒楼', hands: 2 },
      { id: 'grocery', name: '南渡小卖部', hands: 1 },
      { id: 'noodle-shop', name: '南渡面馆', hands: 1 },
      { id: 'teahouse', name: '南渡商旅茶馆', hands: 1 },
      { id: 'tavern', name: '南渡夜酒馆', hands: 1 },
      { id: 'repair-shop', name: '南渡货车快修站', hands: 1 },
      power('南渡变电所'),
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
export type TownEndowmentId = keyof typeof TOWN_ENDOWMENTS;

export function townEndowment(id: string): TownEndowment {
  if (!Object.hasOwn(TOWN_ENDOWMENTS, id)) throw new Error(`county-g2-unknown-endowment:${id}`);
  return TOWN_ENDOWMENTS[id as TownEndowmentId];
}
