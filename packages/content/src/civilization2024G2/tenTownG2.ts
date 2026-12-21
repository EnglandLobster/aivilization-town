/**
 * Wave 4 Archetype-Driven Multi-Town Endowment & Spatial Highway Corridor Generator.
 *
 * Provides:
 *   - `civilization-10town-g2`: ten named Chinese county towns with distinct factor endowments,
 *     physical border distances to Outside World Node 0 (`nandu` at 8 km), and a realistic
 *     hub-and-corridor road network (18 corridors, `chengguan` central junction).
 *   - `civilization-ntown-g2` (`2 <= N <= 100`): deterministic ring-and-regional-hub generator
 *     cycling the 10 factor-endowment archetypes with sparse highway corridors, disjoint prefixes,
 *     and automatic `computeOutsideValveScale(N)`.
 *
 * Zero hardcoded industry bans, tariffs, or price controls: specialization emerges purely from
 * factor endowments (port reference price spreads, export/import depth bias, initial firm/utility
 * capacities) and real highway distances (freight fees and transit times).
 */
import { createSeededRandom } from '@aivilization/sim-core';
import type { PortGoodTerms } from '@aivilization/economy';
import {
  CIVILIZATION_DEFINITION_VERSION,
  CIVILIZATION_FEDERATION_VERSION,
  compileRoadNetworkLinks,
  computeOutsideValveScale,
  TOWN_ROAD_NETWORK_VERSION,
  townDefinitionDigest,
  type CivilizationDefinition,
  type CivFederationTerms,
  type InterTownRouteTerms,
  type OpeningBalanceSheet,
  type TownDefinition,
} from '@aivilization/world';
import { deepFreeze } from '../deepFreeze';
import { countyTownG2DefinitionForOpening } from '../countyTown2024G2/definition';
import { withG2EbikeOpening } from '../countyTown2024G2/ebike';
import { withoutFakeServiceOpening } from '../countyTown2024G2/fakeServices';
import { withStreetRentDefaults } from '../countyTown2024G2/map';
import { applyG2OpeningTierCash } from '../countyTown2024G2/opening';
import { withG2StateOwnedOpening } from '../countyTown2024G2/stateOwned';
import { buildG2OpeningTenancies } from '../countyTown2024G2/tenure';
import { withG2ValueLevelOpening } from '../countyTown2024G2/valueLevel';
import {
  COUNTY_V2_ENTERPRISE_TEMPLATES,
  COUNTY_V2_PUBLIC_TEMPLATES,
  COUNTY_V2_RESIDENCE_LOCATIONS,
  countyV2BlockOf,
  countyV2InventoryValue,
  countyV2OccupationWage,
  type CountyV2EmploymentContract,
  type CountyV2Enterprise,
  type CountyV2EnterpriseTemplate,
  type CountyV2FoundingFact,
  type CountyV2Household,
  type CountyV2LandParcel,
  type CountyV2LeaseTerms,
  type CountyV2Opening,
  type CountyV2PublicEmployer,
  type CountyV2Relationship,
  type CountyV2Resident,
  type CountyV2UtilityConnection,
} from '../countyTown2024G2/base';
import type { FirmBlueprint, PublicPostBlueprint } from './blueprints';
import { CIV_G2_DAY_MS, CIV_G2_EPOCH_MS, CIV_G2_STARTS_AT, namespacedId } from './namespace';

export const CIVILIZATION_10TOWN_G2_ID = 'civilization-10town-g2' as const;
export const CIVILIZATION_NTOWN_G2_ID = 'civilization-ntown-g2' as const;
export const CIVILIZATION_NTOWN_G2_PREFIX = 'civilization-ntown-g2-n' as const;
export const DEFAULT_TEN_TOWN_RESIDENTS_PER_TOWN = 50;
export const MIN_MULTI_TOWN_COUNT = 2;
export const MAX_MULTI_TOWN_COUNT = 100;
export const MIN_CORRIDOR_DISTANCE_KM = 42;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const YEAR_MS = 365 * DAY_MS;
const RETIREMENT_AGE_DAYS = 60 * 365;
const BRAIN_THRESHOLD_DAYS = 6 * 365;

export type TenTownArchetypeId =
  | 'chengguan'
  | 'qingxi'
  | 'pingchuan'
  | 'liuhe'
  | 'hewan'
  | 'lingkou'
  | 'jinxi'
  | 'tieshan'
  | 'xinqiao'
  | 'nandu';

export type TenTownArchetypeSpec = {
  readonly archetypeId: TenTownArchetypeId;
  readonly defaultPrefix: string;
  readonly name: string;
  readonly roleLabel: string;
  readonly description: string;
  /** Default coordinates (km) in the curated 10-town cluster. */
  readonly coordinatesKm: { readonly xKm: number; readonly yKm: number };
  /** Physical distance (km) from this town's gate to Outside World Node 0 border port. */
  readonly borderDistanceKm: number;
  readonly abundantGoods: readonly string[];
  readonly scarceGoods: readonly string[];
  readonly abundantPriceMultiplier: number;
  readonly scarcePriceMultiplier: number;
  readonly abundantExportDepthMultiplier: number;
  readonly scarceImportDepthMultiplier: number;
  /** Initial firm priorities (in order; hands scale proportionally for smaller towns). */
  readonly firms: readonly FirmBlueprint[];
  readonly publicEmployers: readonly PublicPostBlueprint[];
  /** Scale factor on power/utility/warehouse starting inventory/cash vs baseline. */
  readonly utilityScale?: number;
};

const school = (teachers: number): PublicPostBlueprint => ({
  id: 'public-school',
  occupations: [{ occupationName: '教师', count: teachers }],
});
const clinic = (doctor: number, nurse: number): PublicPostBlueprint => ({
  id: 'public-clinic',
  occupations: [
    { occupationName: '医生', count: doctor },
    ...(nurse > 0 ? [{ occupationName: '护士', count: nurse }] : []),
  ],
});
const office = (officials: number): PublicPostBlueprint => ({
  id: 'public-office',
  occupations: [{ occupationName: '公务员', count: officials }],
});
const sanitation = (workers: number): PublicPostBlueprint => ({
  id: 'public-sanitation',
  occupations: [{ occupationName: '环卫工', count: workers }],
});

const sandPit: NonNullable<FirmBlueprint['custom']> = {
  chain: 'building',
  industryTag: 'building-materials',
  form: 'sole',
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

const timberYard: NonNullable<FirmBlueprint['custom']> = {
  chain: 'building',
  industryTag: 'timber',
  form: 'sole',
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

const sawmill: NonNullable<FirmBlueprint['custom']> = {
  chain: 'building',
  industryTag: 'timber',
  form: 'sole',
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

const shoeWorks: NonNullable<FirmBlueprint['custom']> = {
  chain: 'light-industry',
  industryTag: 'textiles',
  form: 'sole',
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

/**
 * Ten authentic differentiated Chinese county-town factor-endowment archetypes.
 * Coordinates are positioned so hub-and-corridor distances naturally satisfy CF1 (>= 42 km)
 * with `chengguan` as the central junction and `nandu` closest to Outside World Node 0 (8 km).
 */
export const TEN_TOWN_ARCHETYPES: readonly TenTownArchetypeSpec[] = deepFreeze([
  {
    archetypeId: 'chengguan',
    defaultPrefix: 'cg10:',
    name: '城关镇',
    roleLabel: '中央商贸与公共服务枢纽',
    description: '位于县域公路网中心，商贸市场、学校、卫生院与仓储能力最强，初级原料依赖外镇输入。',
    coordinatesKm: { xKm: 0, yKm: 0 },
    borderDistanceKm: 65,
    abundantGoods: [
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
    scarceGoods: [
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
    abundantPriceMultiplier: 0.84,
    scarcePriceMultiplier: 1.22,
    abundantExportDepthMultiplier: 1.4,
    scarceImportDepthMultiplier: 1.25,
    firms: [
      { templateId: 'supermarket', name: '城关超市', hands: 2 },
      { templateId: 'grocery', name: '城关小卖部', hands: 1 },
      { templateId: 'restaurant', name: '城关饭店', hands: 2 },
      { templateId: 'noodle-shop', name: '城关面馆', hands: 2 },
      { templateId: 'inn', name: '城关旅馆', hands: 2 },
      { templateId: 'transport', name: '城关运输队', hands: 2 },
      { templateId: 'teahouse', name: '城关茶馆', hands: 1 },
      { templateId: 'tavern', name: '城关酒馆', hands: 1 },
      { templateId: 'repair-shop', name: '城关修理铺', hands: 1 },
      { templateId: 'barber', name: '城关理发店', hands: 1 },
      { templateId: 'gym', name: '城关球馆', hands: 1 },
      { templateId: 'vocational', name: '城关职教班', hands: 1 },
      { templateId: 'mill', name: '城关磨坊', hands: 1 },
      { templateId: 'tofu', name: '城关豆腐坊', hands: 1 },
      { templateId: 'oil-press', name: '城关油坊', hands: 1 },
      { templateId: 'slaughter', name: '城关屠宰点', hands: 1 },
      { templateId: 'power-station', name: '城关变电所', hands: 0 },
    ],
    publicEmployers: [school(2), clinic(1, 1), office(2), sanitation(1)],
  },
  {
    archetypeId: 'qingxi',
    defaultPrefix: 'qx10:',
    name: '清溪水电镇',
    roleLabel: '能源电力产地',
    description: '水电与动力基荷充沛、发电与工业用电成本最低，耕地与轻工日用品偏少。',
    coordinatesKm: { xKm: -42, yKm: 36 },
    borderDistanceKm: 95,
    abundantGoods: ['电', '柴油', '水', '水泥', '砂石'],
    scarceGoods: ['稻谷', '小麦', '蔬菜', '大豆', '成衣', '鞋', '棉布', '家具', '家电', '日用品'],
    abundantPriceMultiplier: 0.72,
    scarcePriceMultiplier: 1.24,
    abundantExportDepthMultiplier: 1.65,
    scarceImportDepthMultiplier: 1.3,
    utilityScale: 1.8,
    firms: [
      { templateId: 'power-station', name: '清溪水电变电所', hands: 0 },
      { templateId: 'transport', name: '清溪电力工程队', hands: 2 },
      { templateId: 'cement-works', name: '清溪坝基建材厂', hands: 2 },
      { templateId: 'hardware', name: '清溪机电维修厂', hands: 2 },
      { templateId: 'repair-shop', name: '清溪电器检修站', hands: 1 },
      { templateId: 'grocery', name: '清溪小卖部', hands: 1 },
      { templateId: 'noodle-shop', name: '清溪面馆', hands: 1 },
      { templateId: 'restaurant', name: '清溪食堂', hands: 1 },
      { templateId: 'teahouse', name: '清溪茶馆', hands: 1 },
    ],
    publicEmployers: [school(1), clinic(1, 0), office(1), sanitation(1)],
  },
  {
    archetypeId: 'pingchuan',
    defaultPrefix: 'pc10:',
    name: '平川粮仓镇',
    roleLabel: '粮油主食主产区',
    description: '地势平坦、土壤肥沃，稻谷小麦大豆与面粉产出成本低，矿产与机电加工稀缺。',
    coordinatesKm: { xKm: 48, yKm: 28 },
    borderDistanceKm: 85,
    abundantGoods: ['稻谷', '小麦', '大豆', '大米', '面粉', '挂面', '种子', '化肥', '食用油'],
    scarceGoods: ['钢材', '水泥', '砖', '柴油', '电', '成衣', '家电', '五金件', '工具'],
    abundantPriceMultiplier: 0.78,
    scarcePriceMultiplier: 1.24,
    abundantExportDepthMultiplier: 1.55,
    scarceImportDepthMultiplier: 1.25,
    firms: [
      { templateId: 'farm-coop', name: '平川粮食合作社', hands: 6 },
      { templateId: 'mill', name: '平川大磨坊', hands: 2 },
      { templateId: 'oil-press', name: '平川榨油坊', hands: 1 },
      { templateId: 'tofu', name: '平川豆制品坊', hands: 1 },
      { templateId: 'noodle-shop', name: '平川挂面坊', hands: 2 },
      { templateId: 'transport', name: '平川粮运队', hands: 2 },
      { templateId: 'grocery', name: '平川小卖部', hands: 1 },
      { templateId: 'restaurant', name: '平川食堂', hands: 1 },
      { templateId: 'power-station', name: '平川变电所', hands: 0 },
    ],
    publicEmployers: [school(1), clinic(1, 0), office(1), sanitation(1)],
  },
  {
    archetypeId: 'liuhe',
    defaultPrefix: 'lh10:',
    name: '柳河菜蔬农牧镇',
    roleLabel: '鲜蔬畜牧副食产区',
    description: '蔬菜、生猪、蛋奶与熟食原料供应丰裕，依赖外镇工具、衣料与能源。',
    coordinatesKm: { xKm: 38, yKm: -32 },
    borderDistanceKm: 78,
    abundantGoods: ['蔬菜', '生猪', '猪肉', '鸡蛋', '大豆', '豆腐', '熟食'],
    scarceGoods: ['工具', '棉布', '成衣', '鞋', '电', '柴油', '钢材', '水泥', '家电'],
    abundantPriceMultiplier: 0.79,
    scarcePriceMultiplier: 1.22,
    abundantExportDepthMultiplier: 1.5,
    scarceImportDepthMultiplier: 1.25,
    firms: [
      { templateId: 'farm-coop', name: '柳河菜蔬合作社', hands: 5 },
      { templateId: 'slaughter', name: '柳河肉联屠宰点', hands: 2 },
      { templateId: 'tofu', name: '柳河豆腐坊', hands: 1 },
      { templateId: 'restaurant', name: '柳河农家饭庄', hands: 2 },
      { templateId: 'noodle-shop', name: '柳河面馆', hands: 1 },
      { templateId: 'supermarket', name: '柳河生鲜铺', hands: 1 },
      { templateId: 'grocery', name: '柳河小卖部', hands: 1 },
      { templateId: 'transport', name: '柳河冷链运队', hands: 2 },
      { templateId: 'power-station', name: '柳河变电所', hands: 0 },
    ],
    publicEmployers: [school(1), clinic(1, 0), office(1), sanitation(1)],
  },
  {
    archetypeId: 'hewan',
    defaultPrefix: 'hw10:',
    name: '河湾林竹镇',
    roleLabel: '林木板材与家具产区',
    description: '山地林竹资源丰富，原木锯材与家具链成本占优，进出县城需翻越山路。',
    coordinatesKm: { xKm: -76, yKm: 12 },
    borderDistanceKm: 105,
    abundantGoods: ['原木', '板材', '家具', '修缮耗材', '工具', '茶叶'],
    scarceGoods: ['稻谷', '小麦', '蔬菜', '棉布', '成衣', '钢材', '柴油', '家电', '药品'],
    abundantPriceMultiplier: 0.78,
    scarcePriceMultiplier: 1.24,
    abundantExportDepthMultiplier: 1.5,
    scarceImportDepthMultiplier: 1.25,
    firms: [
      { templateId: 'timber-yard', name: '河湾林场原木场', hands: 3, custom: timberYard },
      { templateId: 'sawmill', name: '河湾锯材加工场', hands: 2, custom: sawmill },
      { templateId: 'carpentry', name: '河湾木器家具铺', hands: 3 },
      { templateId: 'transport', name: '河湾山地运队', hands: 2 },
      { templateId: 'mill', name: '河湾磨坊', hands: 1 },
      { templateId: 'grocery', name: '河湾小卖部', hands: 1 },
      { templateId: 'noodle-shop', name: '河湾面馆', hands: 1 },
      { templateId: 'restaurant', name: '河湾食堂', hands: 1 },
      { templateId: 'teahouse', name: '河湾山茶馆', hands: 1 },
      { templateId: 'power-station', name: '河湾变电所', hands: 0 },
    ],
    publicEmployers: [school(1), clinic(1, 0), office(1), sanitation(1)],
  },
  {
    archetypeId: 'lingkou',
    defaultPrefix: 'lk10:',
    name: '岭口矿建材镇',
    roleLabel: '矿石黏土与建材产区',
    description: '黏土砂石与建材矿脉集中，砖瓦水泥与钢材基础原料优势明显，轻工与粮蔬偏紧。',
    coordinatesKm: { xKm: -82, yKm: -34 },
    borderDistanceKm: 115,
    abundantGoods: ['黏土', '砂石', '砖', '水泥', '钢材', '修缮耗材'],
    scarceGoods: [
      '蔬菜',
      '稻谷',
      '成衣',
      '鞋',
      '棉布',
      '日用品',
      '日化用品',
      '家电',
      '熟食',
      '药品',
    ],
    abundantPriceMultiplier: 0.76,
    scarcePriceMultiplier: 1.25,
    abundantExportDepthMultiplier: 1.55,
    scarceImportDepthMultiplier: 1.3,
    firms: [
      { templateId: 'brickworks', name: '岭口砖瓦窑厂', hands: 4 },
      { templateId: 'sand-pit', name: '岭口采砂矿场', hands: 3, custom: sandPit },
      { templateId: 'cement-works', name: '岭口水泥窑厂', hands: 3 },
      { templateId: 'transport', name: '岭口重卡运队', hands: 2 },
      { templateId: 'hardware', name: '岭口矿修五金铺', hands: 1 },
      { templateId: 'grocery', name: '岭口小卖部', hands: 1 },
      { templateId: 'noodle-shop', name: '岭口面馆', hands: 1 },
      { templateId: 'restaurant', name: '岭口食堂', hands: 1 },
      { templateId: 'power-station', name: '岭口变电所', hands: 0 },
    ],
    publicEmployers: [school(1), clinic(1, 0), office(1), sanitation(1)],
  },
  {
    archetypeId: 'jinxi',
    defaultPrefix: 'jx10:',
    name: '锦溪纺纱镇',
    roleLabel: '棉纺服装轻工重镇',
    description: '纺纱织布、成衣鞋帽与日化轻工集群完善，依赖外镇燃料电力与粮棉原料。',
    coordinatesKm: { xKm: 24, yKm: 56 },
    borderDistanceKm: 72,
    abundantGoods: ['棉花', '棉布', '成衣', '鞋', '日化用品', '包装耗材'],
    scarceGoods: ['原木', '砂石', '黏土', '砖', '水泥', '钢材', '柴油', '稻谷', '小麦', '生猪'],
    abundantPriceMultiplier: 0.8,
    scarcePriceMultiplier: 1.23,
    abundantExportDepthMultiplier: 1.5,
    scarceImportDepthMultiplier: 1.25,
    firms: [
      { templateId: 'textile', name: '锦溪纺纱织布厂', hands: 3 },
      { templateId: 'garment', name: '锦溪成衣厂', hands: 3 },
      { templateId: 'shoe-works', name: '锦溪鞋业作坊', hands: 2, custom: shoeWorks },
      { templateId: 'supermarket', name: '锦溪百货铺', hands: 1 },
      { templateId: 'grocery', name: '锦溪小卖部', hands: 1 },
      { templateId: 'noodle-shop', name: '锦溪面馆', hands: 1 },
      { templateId: 'restaurant', name: '锦溪食堂', hands: 1 },
      { templateId: 'transport', name: '锦溪轻货队', hands: 2 },
      { templateId: 'power-station', name: '锦溪变电所', hands: 0 },
    ],
    publicEmployers: [school(1), clinic(1, 0), office(1), sanitation(1)],
  },
  {
    archetypeId: 'tieshan',
    defaultPrefix: 'ts10:',
    name: '铁山五金镇',
    roleLabel: '五金工具与机修加工镇',
    description: '毗邻岭口矿源与清溪水电，主打五金件、工具与设备维修，生活消费品依赖外购。',
    coordinatesKm: { xKm: -48, yKm: -18 },
    borderDistanceKm: 100,
    abundantGoods: ['五金件', '工具', '钢材', '修理服务', '修缮耗材'],
    scarceGoods: ['稻谷', '小麦', '蔬菜', '猪肉', '棉布', '成衣', '原木', '药品'],
    abundantPriceMultiplier: 0.8,
    scarcePriceMultiplier: 1.23,
    abundantExportDepthMultiplier: 1.5,
    scarceImportDepthMultiplier: 1.25,
    firms: [
      { templateId: 'hardware', name: '铁山五金制造厂', hands: 4 },
      { templateId: 'repair-shop', name: '铁山综合机修站', hands: 2 },
      { templateId: 'cement-works', name: '铁山铸件建材坊', hands: 2 },
      { templateId: 'carpentry', name: '铁山木模铺', hands: 1 },
      { templateId: 'transport', name: '铁山工业运队', hands: 2 },
      { templateId: 'grocery', name: '铁山小卖部', hands: 1 },
      { templateId: 'noodle-shop', name: '铁山面馆', hands: 1 },
      { templateId: 'restaurant', name: '铁山食堂', hands: 1 },
      { templateId: 'power-station', name: '铁山变电所', hands: 0 },
    ],
    publicEmployers: [school(1), clinic(1, 0), office(1), sanitation(1)],
  },
  {
    archetypeId: 'xinqiao',
    defaultPrefix: 'xq10:',
    name: '新桥家电工业镇',
    roleLabel: '家电总装工业园区',
    description: '邻近城关主干走廊，厂房规模与配电接入齐全，高度依赖上游材料五金与农产粮食。',
    coordinatesKm: { xKm: 10, yKm: -44 },
    borderDistanceKm: 58,
    abundantGoods: ['家电', '五金件', '包装耗材', '日用品', '家具', '日化用品'],
    scarceGoods: [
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
    abundantPriceMultiplier: 0.82,
    scarcePriceMultiplier: 1.22,
    abundantExportDepthMultiplier: 1.45,
    scarceImportDepthMultiplier: 1.25,
    firms: [
      { templateId: 'hardware', name: '新桥家电配件厂', hands: 3 },
      { templateId: 'repair-shop', name: '新桥家电总装维修中心', hands: 2 },
      { templateId: 'garment', name: '新桥工装厂', hands: 2 },
      { templateId: 'carpentry', name: '新桥箱体木工坊', hands: 2 },
      { templateId: 'supermarket', name: '新桥园区超市', hands: 2 },
      { templateId: 'grocery', name: '新桥便利店', hands: 1 },
      { templateId: 'noodle-shop', name: '新桥园区面馆', hands: 1 },
      { templateId: 'restaurant', name: '新桥园区食堂', hands: 1 },
      { templateId: 'transport', name: '新桥工业物流队', hands: 2 },
      { templateId: 'power-station', name: '新桥园区变电所', hands: 0 },
    ],
    publicEmployers: [school(1), clinic(1, 0), office(1), sanitation(1)],
  },
  {
    archetypeId: 'nandu',
    defaultPrefix: 'nd10:',
    name: '南渡口岸集散镇',
    roleLabel: '对外口岸与大宗集散网关',
    description: '位于通往外部 0 号世界节点的高速口岸，边境货运距离最短，天然承担批发转运角色。',
    coordinatesKm: { xKm: 30, yKm: -84 },
    borderDistanceKm: 8,
    abundantGoods: [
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
    scarceGoods: ['稻谷', '小麦', '蔬菜', '原木', '黏土', '砂石', '砖', '熟食'],
    abundantPriceMultiplier: 0.86,
    scarcePriceMultiplier: 1.2,
    abundantExportDepthMultiplier: 1.5,
    scarceImportDepthMultiplier: 1.35,
    firms: [
      { templateId: 'transport', name: '南渡口岸干线物流', hands: 4 },
      { templateId: 'supermarket', name: '南渡口岸批发市场', hands: 2 },
      { templateId: 'inn', name: '南渡客商驿站', hands: 2 },
      { templateId: 'restaurant', name: '南渡口岸酒楼', hands: 2 },
      { templateId: 'grocery', name: '南渡小卖部', hands: 1 },
      { templateId: 'noodle-shop', name: '南渡面馆', hands: 1 },
      { templateId: 'teahouse', name: '南渡商旅茶馆', hands: 1 },
      { templateId: 'tavern', name: '南渡夜酒馆', hands: 1 },
      { templateId: 'repair-shop', name: '南渡货车快修站', hands: 1 },
      { templateId: 'power-station', name: '南渡变电所', hands: 0 },
    ],
    publicEmployers: [school(1), clinic(1, 0), office(1), sanitation(1)],
  },
]);

export const TEN_TOWN_ARCHETYPE_MAP: Readonly<Record<TenTownArchetypeId, TenTownArchetypeSpec>> =
  Object.fromEntries(TEN_TOWN_ARCHETYPES.map((spec) => [spec.archetypeId, spec])) as Readonly<
    Record<TenTownArchetypeId, TenTownArchetypeSpec>
  >;

/**
 * Curated realistic hub-and-corridor highway graph for the 10-town county cluster (18 edges).
 * Mountain corridors carry a higher terrain winding factor than flat plains expressways.
 */
const TEN_TOWN_CORRIDORS: readonly (readonly [
  from: TenTownArchetypeId,
  to: TenTownArchetypeId,
  windingFactor: number,
])[] = [
  // Central hub spokes from chengguan
  ['chengguan', 'qingxi', 1.18],
  ['chengguan', 'pingchuan', 1.12],
  ['chengguan', 'liuhe', 1.12],
  ['chengguan', 'tieshan', 1.18],
  ['chengguan', 'xinqiao', 1.1],
  ['chengguan', 'jinxi', 1.14],
  ['chengguan', 'nandu', 1.08], // Direct expressway between county seat & border port
  // West resource / industry corridor
  ['lingkou', 'tieshan', 1.25],
  ['lingkou', 'hewan', 1.38], // Mountain road
  ['hewan', 'qingxi', 1.32],
  ['hewan', 'chengguan', 1.22],
  ['tieshan', 'qingxi', 1.2],
  // North textile / grain corridor
  ['qingxi', 'jinxi', 1.16],
  ['jinxi', 'pingchuan', 1.14],
  ['pingchuan', 'liuhe', 1.12],
  // South industrial / border port corridor
  ['xinqiao', 'tieshan', 1.15],
  ['xinqiao', 'liuhe', 1.12],
  ['xinqiao', 'nandu', 1.1],
  ['liuhe', 'nandu', 1.14],
];

export type MultiTownTopologyNode = {
  readonly townId: string;
  readonly namespacePrefix: string;
  readonly name: string;
  readonly archetypeId: TenTownArchetypeId;
  readonly coordinatesKm: { readonly xKm: number; readonly yKm: number };
  readonly borderDistanceKm: number;
  readonly ringIndex: number;
};

export type MultiTownTopology = {
  readonly civilizationId: string;
  readonly townCount: number;
  readonly outsideValveScale: number;
  readonly nodes: readonly MultiTownTopologyNode[];
  readonly routes: readonly InterTownRouteTerms[];
};

const round1 = (v: number) => Math.round(v * 10) / 10;
const round2 = (v: number) => Math.round(v * 100) / 100;
const roundPositive = (v: number) => Math.max(1, Math.round(v * 100) / 100);

function makeRoute(
  a: MultiTownTopologyNode,
  b: MultiTownTopologyNode,
  windingFactor: number,
): InterTownRouteTerms {
  const [left, right] = a.townId < b.townId ? [a, b] : [b, a];
  const dx = left.coordinatesKm.xKm - right.coordinatesKm.xKm;
  const dy = left.coordinatesKm.yKm - right.coordinatesKm.yKm;
  const euclidean = Math.hypot(dx, dy);
  const distanceKm = Math.max(MIN_CORRIDOR_DISTANCE_KM, Math.round(euclidean * windingFactor));
  return {
    routeId: `${left.townId}-${right.townId}`,
    towns: [left.townId, right.townId],
    distanceKm,
    freight: {
      departures: [0, 8 * 60, 14 * 60],
      speedKmPerHour: 40,
      dailyCapacityKg: 20_000,
      feePerKgKm: 0.12,
    },
    passenger: {
      departures: [7 * 60 + 30, 12 * 60 + 30, 17 * 60 + 30],
      speedKmPerHour: 40,
      farePerKm: 40,
    },
    messageLatencyMs: HOUR_MS,
    gazetteLatencyMs: DAY_MS,
  };
}

function addUniqueRoute(
  routes: InterTownRouteTerms[],
  seen: Set<string>,
  a: MultiTownTopologyNode,
  b: MultiTownTopologyNode,
  windingFactor: number,
): void {
  if (a.townId === b.townId) return;
  const [left, right] = a.townId < b.townId ? [a.townId, b.townId] : [b.townId, a.townId];
  const key = `${left}::${right}`;
  if (seen.has(key)) return;
  seen.add(key);
  routes.push(makeRoute(a, b, windingFactor));
}

function pad(n: number, width: number): string {
  return String(n).padStart(width, '0');
}

/**
 * Pure, deterministic O(N) spatial topology & factor-endowment generator supporting:
 *   - Curated 10-town cluster (`named10: true` or `civilizationId === 'civilization-10town-g2'`)
 *   - General ring-and-regional-hub network for any `2 <= townCount <= 100`.
 */
export function generateMultiTownTopology(
  townCount: number,
  options: {
    readonly seed?: string;
    readonly civilizationId?: string;
    readonly outsideValveScale?: number;
    readonly named10?: boolean;
  } = {},
): MultiTownTopology {
  if (
    !Number.isInteger(townCount) ||
    townCount < MIN_MULTI_TOWN_COUNT ||
    townCount > MAX_MULTI_TOWN_COUNT
  ) {
    throw new Error(`invalid-multi-town-count:${String(townCount)}`);
  }
  const useNamed10 =
    options.named10 ??
    (townCount === 10 &&
      (options.civilizationId === undefined ||
        options.civilizationId === CIVILIZATION_10TOWN_G2_ID));
  const civilizationId =
    options.civilizationId ??
    (useNamed10 ? CIVILIZATION_10TOWN_G2_ID : `${CIVILIZATION_NTOWN_G2_PREFIX}${townCount}`);
  const outsideValveScale = options.outsideValveScale ?? computeOutsideValveScale(townCount);

  if (useNamed10 && townCount === 10) {
    const nodes: MultiTownTopologyNode[] = TEN_TOWN_ARCHETYPES.map((spec) => ({
      townId: spec.archetypeId,
      namespacePrefix: spec.defaultPrefix,
      name: spec.name,
      archetypeId: spec.archetypeId,
      coordinatesKm: { ...spec.coordinatesKm },
      borderDistanceKm: spec.borderDistanceKm,
      ringIndex: spec.archetypeId === 'chengguan' ? 0 : 1,
    }));
    const byId = new Map(nodes.map((n) => [n.townId, n]));
    const routes: InterTownRouteTerms[] = [];
    const seen = new Set<string>();
    for (const [from, to, winding] of TEN_TOWN_CORRIDORS) {
      addUniqueRoute(routes, seen, byId.get(from)!, byId.get(to)!, winding);
    }
    return deepFreeze({ civilizationId, townCount, outsideValveScale, nodes, routes });
  }

  // Scalable ring-and-regional-hub network for arbitrary N in [2, 100].
  const rng = createSeededRandom(`${options.seed ?? 'multi-town-default'}:topology:${townCount}`);
  const nonHubArchetypes = TEN_TOWN_ARCHETYPES.filter((a) => a.archetypeId !== 'chengguan');
  const nodes: MultiTownTopologyNode[] = [
    {
      townId: 'chengguan',
      namespacePrefix: 't00:',
      name: '城关总枢镇',
      archetypeId: 'chengguan',
      coordinatesKm: { xKm: 0, yKm: 0 },
      borderDistanceKm: 65,
      ringIndex: 0,
    },
  ];

  // Partition remaining N-1 towns into concentric rings (~6 towns on ring 1, growing outward).
  const rings: MultiTownTopologyNode[][] = [[nodes[0]!]];
  let placed = 1;
  let ringIdx = 1;
  while (placed < townCount) {
    const ringCapacity = Math.min(townCount - placed, ringIdx === 1 ? 6 : 6 * ringIdx);
    const baseRadiusKm = 52 * ringIdx;
    const ringNodes: MultiTownTopologyNode[] = [];
    for (let k = 0; k < ringCapacity; k += 1) {
      const idx = placed;
      const isOuterRing = placed + (ringCapacity - k) >= townCount;
      // Pick archetype cycling deterministically; bias border gateway (`nandu`) onto outer rings.
      let spec = nonHubArchetypes[(idx - 1) % nonHubArchetypes.length]!;
      if (isOuterRing && k === ringCapacity - 1 && townCount >= 3) {
        spec = TEN_TOWN_ARCHETYPE_MAP.nandu;
      }
      const angle =
        (2 * Math.PI * k) / ringCapacity + (ringIdx % 2 === 0 ? Math.PI / ringCapacity : 0);
      const jitterR = (rng.nextFloat() - 0.5) * 8;
      const radius = baseRadiusKm + jitterR;
      const xKm = round1(Math.cos(angle) * radius);
      const yKm = round1(Math.sin(angle) * radius);
      const borderDistanceKm =
        spec.archetypeId === 'nandu'
          ? 8
          : Math.max(25, Math.round(115 - ringIdx * 12 + (rng.nextFloat() - 0.5) * 16));
      const townId = `town-${pad(idx, 2)}`;
      const node: MultiTownTopologyNode = {
        townId,
        namespacePrefix: `t${pad(idx, 2)}:`,
        name: `${spec.name.replace(/镇$/u, '')}${pad(idx, 2)}镇`,
        archetypeId: spec.archetypeId,
        coordinatesKm: { xKm, yKm },
        borderDistanceKm,
        ringIndex: ringIdx,
      };
      nodes.push(node);
      ringNodes.push(node);
      placed += 1;
    }
    rings.push(ringNodes);
    ringIdx += 1;
  }

  const routes: InterTownRouteTerms[] = [];
  const seen = new Set<string>();
  const hub = nodes[0]!;

  // Connect ring 1 to central hub.
  const ring1 = rings[1] ?? [];
  for (const node of ring1) {
    addUniqueRoute(routes, seen, hub, node, 1.15);
  }
  // Connect neighbors along every ring & connect outer rings to nearest nodes on previous ring.
  for (let r = 1; r < rings.length; r += 1) {
    const ring = rings[r]!;
    for (let i = 0; i < ring.length; i += 1) {
      if (ring.length >= 2) {
        addUniqueRoute(routes, seen, ring[i]!, ring[(i + 1) % ring.length]!, 1.18);
      }
    }
    if (r >= 2) {
      const inner = rings[r - 1]!;
      for (const node of ring) {
        let best = inner[0]!;
        let bestDist = Infinity;
        for (const cand of inner) {
          const d = Math.hypot(
            cand.coordinatesKm.xKm - node.coordinatesKm.xKm,
            cand.coordinatesKm.yKm - node.coordinatesKm.yKm,
          );
          if (d < bestDist) {
            bestDist = d;
            best = cand;
          }
        }
        addUniqueRoute(routes, seen, node, best, 1.16);
      }
    }
  }

  return deepFreeze({ civilizationId, townCount, outsideValveScale, nodes, routes });
}

// --- Opening builder for any archetype town and configurable resident count ---------------------

const SURNAMES = [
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
  '梁',
  '宋',
  '郑',
  '谢',
  '韩',
  '唐',
  '冯',
  '于',
  '董',
  '萧',
];
const MALE_NAMES = [
  '建国',
  '志强',
  '国庆',
  '德福',
  '永强',
  '明辉',
  '大勇',
  '志刚',
  '振华',
  '海涛',
  '卫东',
  '建军',
  '春生',
  '保平',
  '新民',
  '俊杰',
  '浩然',
  '子轩',
  '宇航',
  '博文',
  '金宝',
  '树林',
  '长江',
  '红兵',
  '立新',
];
const FEMALE_NAMES = [
  '秀兰',
  '桂英',
  '秀英',
  '丽华',
  '淑芬',
  '敏静',
  '桂兰',
  '玉梅',
  '翠花',
  '晓燕',
  '春梅',
  '小红',
  '芳芳',
  '欣怡',
  '思涵',
  '梦琪',
  '雨欣',
  '嘉怡',
  '静怡',
  '雅琴',
  '素珍',
  '金莲',
  '红梅',
  '燕子',
  '美玲',
];

function shuffled<T>(values: readonly T[], rng: ReturnType<typeof createSeededRandom>): T[] {
  const out = [...values];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng.nextFloat() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

function lifeStageOf(ageDays: number): 'child' | 'adult' | 'elder' {
  if (ageDays < 18 * 365) return 'child';
  if (ageDays >= RETIREMENT_AGE_DAYS) return 'elder';
  return 'adult';
}

function templateOf(id: string): CountyV2EnterpriseTemplate | undefined {
  return COUNTY_V2_ENTERPRISE_TEMPLATES.find((entry) => entry.id === id);
}

function publicTemplateOf(id: string) {
  const template = COUNTY_V2_PUBLIC_TEMPLATES.find((entry) => entry.id === id);
  if (template === undefined) throw new Error(`civ-g2-unknown-public-template:${id}`);
  return template;
}

function firmData(firm: FirmBlueprint) {
  const template = templateOf(firm.templateId);
  const custom = firm.custom;
  if (custom === undefined && template === undefined) {
    throw new Error(`civ-g2-unknown-firm-template:${firm.templateId}`);
  }
  return {
    chain: custom?.chain ?? template!.chain,
    industryTag: custom?.industryTag ?? template!.industryTag,
    form: custom?.form ?? template!.form,
    placeId: custom?.placeId ?? template!.placeId,
    ownerJob: custom?.ownerJob ?? template!.ownerJob,
    workerJobs: custom?.workerJobs ?? template!.workerJobs,
    cash: custom?.cash ?? template!.cash,
    fixedCapitalValue: custom?.fixedCapitalValue ?? template!.fixedCapitalValue,
    monthlyRent: custom?.monthlyRent ?? template!.monthlyRent,
    inventory: custom?.inventory ?? template!.inventory,
    buildings: custom?.buildings ?? template!.buildings,
    line: custom?.line ?? template!.line,
  };
}

function scaleInventory(
  inventory: Readonly<Record<string, number>>,
  factor: number,
): Readonly<Record<string, number>> {
  return Object.fromEntries(
    Object.entries(inventory).map(([good, amount]) => [
      good,
      Math.max(1, Math.round(amount * factor)),
    ]),
  );
}

function rebindName(firmName: string, fromTownName: string, toTownName: string): string {
  const fromShort = fromTownName.replace(/镇$/u, '');
  const toShort = toTownName.replace(/镇$/u, '');
  return firmName.startsWith(fromShort)
    ? `${toShort}${firmName.slice(fromShort.length)}`
    : firmName;
}

/**
 * Generates a balanced, replayable town opening for any archetype and resident count `>= 40`.
 * Automatically scales firm hands and public seats so water-works, e-bike shop, and natural
 * ~10–15% unemployment all have room regardless of whether the town has 40, 50, or 100 people.
 */
export function buildArchetypeTownOpening(
  node: MultiTownTopologyNode,
  options: { readonly seed: string; readonly residentsPerTown: number },
): CountyV2Opening {
  const size = options.residentsPerTown;
  if (!Number.isInteger(size) || size < 40 || size > 150) {
    throw new Error(`invalid-residents-per-town:${String(size)}`);
  }
  const spec = TEN_TOWN_ARCHETYPE_MAP[node.archetypeId];
  const prefix = node.namespacePrefix;
  const rng = createSeededRandom(`${options.seed}:${node.townId}:n${size}:opening`);
  const surnames = shuffled(SURNAMES, rng);
  const pools = { male: shuffled(MALE_NAMES, rng), female: shuffled(FEMALE_NAMES, rng) };
  const taken = new Set<string>();
  const givenName = (gender: 'female' | 'male', surname: string) => {
    const pool = pools[gender];
    let index = pool.findIndex((g) => !taken.has(surname + g));
    if (index < 0) {
      pool.push(...shuffled(gender === 'male' ? MALE_NAMES : FEMALE_NAMES, rng));
      index = pool.findIndex((g) => !taken.has(surname + g));
    }
    const [given] = pool.splice(index, 1);
    taken.add(surname + given!);
    return given!;
  };

  // Build households (~6 people per household, capped at 16 households = 8 residences × 2).
  const householdCount = Math.min(16, Math.max(8, Math.round(size / 6.25)));
  const shapes = Array.from({ length: householdCount }, (_, i) => {
    const base = Math.floor(size / householdCount);
    const total = base + (i < size % householdCount ? 1 : 0);
    const adults = Math.max(3, Math.round(total * 0.62));
    const children = Math.max(1, Math.round(total * 0.2));
    const elders = Math.max(0, total - adults - children);
    const adjustedAdults = adults + (total - adults - children - elders);
    return { size: total, adults: adjustedAdults, children, elders };
  });

  type Draft = {
    readonly id: string;
    readonly householdId: string;
    readonly roleInHousehold: string;
    readonly householdIndex: number;
    readonly displayName: string;
    readonly ageDays: number;
    readonly gender: 'female' | 'male';
  };
  const people: Draft[] = [];
  let serial = 0;
  for (let h = 0; h < householdCount; h += 1) {
    const shape = shapes[h]!;
    const householdId = `h${pad(h + 1, 3)}`;
    const surname = surnames[h % surnames.length]!;
    const draw = (role: string, gender: 'female' | 'male', ageDays: number, s = surname): Draft => {
      serial += 1;
      return {
        id: namespacedId(prefix, `r${pad(serial, 3)}`),
        householdId,
        roleInHousehold: role,
        householdIndex: h,
        displayName: `${s}${givenName(gender, s)}`,
        ageDays,
        gender,
      };
    };
    const headGender: 'female' | 'male' = h % 2 === 0 ? 'male' : 'female';
    const partnerGender: 'female' | 'male' = headGender === 'male' ? 'female' : 'male';
    const headAge = 30 + Math.floor(rng.nextFloat() * 22);
    const partnerAge = Math.max(24, headAge - 1 - Math.floor(rng.nextFloat() * 4));
    people.push(draw('head', headGender, headAge * 365 + Math.floor(rng.nextFloat() * 365)));
    if (shape.adults >= 2) {
      people.push(
        draw(
          'partner',
          partnerGender,
          partnerAge * 365 + Math.floor(rng.nextFloat() * 365),
          surnames[(h + 7) % surnames.length],
        ),
      );
    }
    for (let e = 2; e < shape.adults; e += 1) {
      const years = 18 + Math.floor(rng.nextFloat() * 14);
      const gender: 'female' | 'male' = (h + e) % 2 === 0 ? 'male' : 'female';
      people.push(draw(`adult${e}`, gender, years * 365 + Math.floor(rng.nextFloat() * 365)));
    }
    for (let c = 0; c < shape.children; c += 1) {
      const age = c === 0 ? Math.floor(rng.nextFloat() * 6) : 6 + Math.floor(rng.nextFloat() * 11);
      people.push(
        draw(`child${c + 1}`, rng.nextFloat() < 0.5 ? 'female' : 'male', age * 365 + 120),
      );
    }
    for (let el = 0; el < shape.elders; el += 1) {
      const years = 60 + Math.floor(rng.nextFloat() * 22);
      people.push(draw(`elder${el + 1}`, (h + el) % 2 === 0 ? 'male' : 'female', years * 365 + 90));
    }
  }

  // Assign households to residences (largest first, always into the least-occupied home so every
  // residence stays within `g2HomeCapacity(size)` for any town size 40..150).
  const homesOrder = shuffled(COUNTY_V2_RESIDENCE_LOCATIONS, rng);
  const bySize = Array.from({ length: householdCount }, (_, i) => i).sort(
    (a, b) => shapes[b]!.size - shapes[a]!.size || a - b,
  );
  const homeOccupancy = new Map<string, number>(homesOrder.map((h) => [h, 0]));
  const homeOfHousehold = new Map<number, string>();
  for (const h of bySize) {
    let bestHome = homesOrder[0]!;
    let bestOcc = homeOccupancy.get(bestHome) ?? 0;
    for (const candidate of homesOrder) {
      const occ = homeOccupancy.get(candidate) ?? 0;
      if (occ < bestOcc) {
        bestOcc = occ;
        bestHome = candidate;
      }
    }
    homeOfHousehold.set(h, bestHome);
    homeOccupancy.set(bestHome, bestOcc + shapes[h]!.size);
  }

  const householdById = new Map<string, Draft[]>();
  for (const p of people) {
    const list = householdById.get(p.householdId) ?? [];
    list.push(p);
    householdById.set(p.householdId, list);
  }

  // Hiring budget: reserve >= 3 adults for state-owned water-works + e-bike shop + ~14% unemployed.
  const eligible = shuffled(
    people.filter((p) => p.ageDays >= 18 * 365 && p.ageDays < RETIREMENT_AGE_DAYS),
    rng,
  );
  const unemployedReserve = Math.max(4, Math.round(eligible.length * 0.14));
  const utilityReserve = 3; // water-works manager + operator + e-bike shop
  const maxAssigned = Math.max(
    spec.firms.length + 2,
    eligible.length - unemployedReserve - utilityReserve,
  );
  let cursor = 0;
  const take = () => {
    const p = eligible[cursor];
    if (p === undefined) throw new Error(`multi-town-short-of-adults:${node.townId}:n${size}`);
    cursor += 1;
    return p;
  };

  // Scale firm hands down gracefully when size < 100 so every firm gets an owner.
  const handScale = Math.min(
    1,
    Math.max(
      0.35,
      (maxAssigned - spec.firms.length - 4) /
        Math.max(
          1,
          spec.firms.reduce((s, f) => s + f.hands, 0),
        ),
    ),
  );
  const publicSeatsTotal = Math.min(
    Math.max(2, Math.floor((maxAssigned - spec.firms.length) * 0.3)),
    spec.publicEmployers.reduce(
      (s, pe) => s + pe.occupations.reduce((os, o) => os + o.count, 0),
      0,
    ),
  );
  let remainingFirmHands = Math.max(0, maxAssigned - spec.firms.length - publicSeatsTotal);

  type WorkAssignment = {
    readonly employerId: string;
    readonly employerKind: 'private' | 'public';
    readonly occupationName: string;
    readonly workplaceId: string;
    readonly dailyWage: number;
    readonly industryTag: string;
    readonly shift: 'day' | 'split';
    readonly contractId: string;
    readonly termMs: number;
  };
  const assigned = new Map<string, WorkAssignment>();
  const contracts: CountyV2EmploymentContract[] = [];
  const utilScale = spec.utilityScale ?? 1;

  const firms: CountyV2Enterprise[] = spec.firms.map((bp) => {
    const data = firmData(bp);
    const owner = take();
    const desiredHands =
      bp.hands === 0 ? 0 : Math.min(bp.hands, Math.max(0, Math.round(bp.hands * handScale)));
    const actualHands = Math.min(desiredHands, remainingFirmHands);
    remainingFirmHands -= actualHands;
    const hands = Array.from({ length: actualHands }, () => take());

    const ownerContractId = `civ-c-${bp.templateId}-${owner.id}`;
    const ownerAssignment: WorkAssignment = {
      employerId: bp.templateId,
      employerKind: 'private',
      occupationName: data.ownerJob,
      workplaceId: data.placeId,
      dailyWage: countyV2OccupationWage(data.ownerJob),
      industryTag: data.industryTag,
      shift: 'day',
      contractId: ownerContractId,
      termMs: 2 * YEAR_MS,
    };
    assigned.set(owner.id, ownerAssignment);
    contracts.push({
      contractId: ownerContractId,
      employeeId: owner.id,
      employerId: bp.templateId,
      employerKind: 'private',
      occupationName: data.ownerJob,
      industryTag: data.industryTag,
      workplaceId: data.placeId,
      dailyWage: ownerAssignment.dailyWage,
      weeklyHours: 40,
      shift: 'day',
      termMs: 2 * YEAR_MS,
    });

    const employeeIds = hands.map((hand, idx) => {
      const occ = data.workerJobs[idx % data.workerJobs.length] ?? data.ownerJob;
      const cid = `civ-c-${bp.templateId}-${hand.id}`;
      const a: WorkAssignment = {
        employerId: bp.templateId,
        employerKind: 'private',
        occupationName: occ,
        workplaceId: data.placeId,
        dailyWage: countyV2OccupationWage(occ),
        industryTag: data.industryTag,
        shift: bp.templateId === 'noodle-shop' ? 'split' : 'day',
        contractId: cid,
        termMs: 2 * YEAR_MS,
      };
      assigned.set(hand.id, a);
      contracts.push({
        contractId: cid,
        employeeId: hand.id,
        employerId: bp.templateId,
        employerKind: 'private',
        occupationName: occ,
        industryTag: data.industryTag,
        workplaceId: data.placeId,
        dailyWage: a.dailyWage,
        weeklyHours: 40,
        shift: a.shift,
        termMs: 2 * YEAR_MS,
      });
      return hand.id;
    });

    const invFactor = bp.templateId === 'power-station' ? 0.45 * utilScale : 0.45;
    const weeklyWages = [ownerAssignment, ...hands.map((h) => assigned.get(h.id)!)].reduce(
      (s, a) => s + a.dailyWage * 5,
      0,
    );
    const cash = Math.max(
      Math.round(data.cash * 0.45 * (bp.templateId === 'power-station' ? utilScale : 1)),
      data.monthlyRent + weeklyWages + 150_000,
    );
    return {
      id: bp.templateId,
      name: rebindName(bp.name, spec.name, node.name),
      chain: data.chain,
      industryTag: data.industryTag,
      form: data.form,
      ownerId: owner.id,
      partnerIds: data.form === 'partnership' ? [owner.id, ...employeeIds.slice(0, 1)] : [],
      placeId: data.placeId,
      employeeIds,
      cash,
      fixedCapitalValue: Math.round(
        data.fixedCapitalValue * 0.55 * (bp.templateId === 'power-station' ? utilScale : 1),
      ),
      monthlyRent: data.monthlyRent,
      inventory: scaleInventory(data.inventory, invFactor),
      buildings: data.buildings,
      ...(data.line === undefined ? {} : { productionRecipeId: data.line }),
      note: rebindName(bp.name, spec.name, node.name),
    };
  });

  const publicEmployers: CountyV2PublicEmployer[] = [];
  let publicLeft = publicSeatsTotal;
  for (const pe of spec.publicEmployers) {
    const template = publicTemplateOf(pe.id);
    const employeeIds: string[] = [];
    for (const post of pe.occupations) {
      for (let seat = 0; seat < post.count; seat += 1) {
        if (publicLeft <= 0 || cursor >= eligible.length - utilityReserve) break;
        const p = take();
        publicLeft -= 1;
        const cid = `civ-c-${pe.id}-${p.id}`;
        const dailyWage = countyV2OccupationWage(post.occupationName);
        assigned.set(p.id, {
          employerId: pe.id,
          employerKind: 'public',
          occupationName: post.occupationName,
          workplaceId: template.placeId,
          dailyWage,
          industryTag: template.industryTag,
          shift: 'day',
          contractId: cid,
          termMs: 3 * YEAR_MS,
        });
        contracts.push({
          contractId: cid,
          employeeId: p.id,
          employerId: pe.id,
          employerKind: 'public',
          occupationName: post.occupationName,
          industryTag: template.industryTag,
          workplaceId: template.placeId,
          dailyWage,
          weeklyHours: 40,
          shift: 'day',
          termMs: 3 * YEAR_MS,
        });
        employeeIds.push(p.id);
      }
    }
    if (employeeIds.length > 0) {
      publicEmployers.push({
        id: pe.id,
        name: template.name,
        industryTag: template.industryTag,
        placeId: template.placeId,
        employeeIds,
        budgetAccount: template.budgetAccount,
      });
    }
  }

  const contractOf = new Map(contracts.map((c) => [c.employeeId, c]));
  const residents: CountyV2Resident[] = people
    .map((p): CountyV2Resident => {
      const c = contractOf.get(p.id);
      const home = homeOfHousehold.get(p.householdIndex)!;
      const retired = p.ageDays >= RETIREMENT_AGE_DAYS;
      const adult = p.ageDays >= 18 * 365;
      const employerKind: CountyV2Resident['employerKind'] =
        c === undefined ? (adult && !retired ? 'self' : 'none') : c.employerKind;
      const members = householdById.get(p.householdId) ?? [];
      return {
        id: p.id,
        displayName: p.displayName,
        householdId: p.householdId,
        ageDays: p.ageDays,
        lifeStage: lifeStageOf(p.ageDays),
        gender: p.gender,
        background:
          employerKind === 'public'
            ? 'public post'
            : employerKind === 'private'
              ? 'private wage or own account'
              : !adult
                ? 'dependent'
                : retired
                  ? 'retired'
                  : 'household and own account',
        locationId:
          c !== undefined
            ? c.workplaceId
            : !adult && p.ageDays >= BRAIN_THRESHOLD_DAYS
              ? 'county-school'
              : home,
        residenceLocationId: home,
        educationScore: Math.min(
          500,
          Math.round(p.ageDays / 365) * 7 + Math.floor(rng.nextFloat() * 80),
        ),
        balance: adult ? 2_500_000 : 50_000,
        residentialTier: 1,
        job: c?.occupationName ?? null,
        employerId: c?.employerId ?? null,
        employerKind,
        retired,
        pregnant: false,
        inventory: adult && rng.nextFloat() < 0.5 ? { 大米: 4, 蔬菜: 2, 食用油: 0.5 } : {},
        relatedIds: members.filter((o) => o !== p).map((o) => o.id),
      };
    })
    .sort((a, b) => a.id.localeCompare(b.id, 'en'));

  const relationships: CountyV2Relationship[] = [];
  const households: CountyV2Household[] = Array.from(householdById.entries())
    .map(([householdId, members]) => {
      const sorted = [...members].sort((a, b) => a.id.localeCompare(b.id, 'en'));
      const head = sorted[0]!;
      const partner = sorted.find((p) => p.roleInHousehold === 'partner');
      const own = sorted
        .filter((p) => p.id !== head.id)
        .map((p) => ({ fromId: head.id, toId: p.id, kind: 'family' as const }));
      for (const rel of own) relationships.push(rel);
      return {
        householdId,
        displayName: `${head.displayName.slice(0, 1)}家`,
        residenceLocationId: homeOfHousehold.get(head.householdIndex)!,
        memberIds: sorted.map((p) => p.id),
        relationships: own,
        ...(partner === undefined ? {} : { partnerIds: [head.id, partner.id] as const }),
        monthlyRemittance: sorted.length > 3 ? 60_000 : 0,
        monthlyRent: 50_000 + (head.householdIndex % 4) * 10_000,
      };
    })
    .sort((a, b) => a.householdId.localeCompare(b.householdId, 'en'));

  const byBlock = new Map<string, string[]>();
  for (const h of households) {
    const block = countyV2BlockOf(h.residenceLocationId);
    byBlock.set(block, [...(byBlock.get(block) ?? []), ...h.memberIds]);
  }
  for (const members of byBlock.values()) {
    for (let a = 0; a < members.length; a += 1) {
      for (let b = a + 1; b < members.length; b += 1) {
        relationships.push({ fromId: members[a]!, toId: members[b]!, kind: 'neighbour' });
      }
    }
  }

  const parcels: CountyV2LandParcel[] = [];
  const leases: CountyV2LeaseTerms[] = [];
  for (const e of firms) {
    const parcelId = `parcel-e-${e.id}`;
    parcels.push({
      version: 'land-tenure-v1',
      parcelId,
      owner: 'public',
      areaSqm: 1_200,
      use: 'production',
    });
    leases.push({
      version: 'land-tenure-v1',
      leaseId: `lease-e-${e.id}`,
      parcelId,
      lessorId: 'public',
      lesseeId: e.id,
      use: 'production',
      from: 0,
      to: 10 * YEAR_MS,
      rentPerPeriod: e.monthlyRent,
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
  for (const h of households) {
    const parcelId = `parcel-h-${h.householdId}`;
    parcels.push({
      version: 'land-tenure-v1',
      parcelId,
      owner: 'public',
      areaSqm: 120,
      use: 'residence',
    });
    leases.push({
      version: 'land-tenure-v1',
      leaseId: `lease-h-${h.householdId}`,
      parcelId,
      lessorId: 'public',
      lesseeId: h.householdId,
      use: 'residence',
      from: 0,
      to: 10 * YEAR_MS,
      rentPerPeriod: h.monthlyRent,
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

  const utilityConnections: CountyV2UtilityConnection[] = [
    ...firms.map((e) => ({
      connectionId: `conn-g2-electric-${e.id}`,
      accountId: e.id,
      carrier: '电',
      mode: 'metered' as const,
      meterId: `meter-g2-electric-${e.id}`,
    })),
    ...firms.map((e) => ({
      connectionId: `conn-g2-water-${e.id}`,
      accountId: e.id,
      carrier: '水',
      mode: 'metered' as const,
      meterId: `meter-g2-water-${e.id}`,
    })),
    ...households.flatMap((h) => [
      {
        connectionId: `conn-g2-electric-${h.householdId}`,
        accountId: h.householdId,
        carrier: '电',
        mode: 'metered' as const,
        meterId: `meter-g2-electric-${h.householdId}`,
      },
      {
        connectionId: `conn-g2-water-${h.householdId}`,
        accountId: h.householdId,
        carrier: '水',
        mode: 'metered' as const,
        meterId: `meter-g2-water-${h.householdId}`,
      },
    ]),
  ];

  const foundingFacts: CountyV2FoundingFact[] = [
    ...residents.map((r) => ({
      id: `${node.townId}-fact-resident-${r.id}`,
      kind: 'resident-founded',
      at: 0,
      subject: r.id,
      detail: {
        displayName: r.displayName,
        householdId: r.householdId,
        job: r.job,
        balance: r.balance,
      },
    })),
  ];

  const treasury = size * 900_000;
  const bankReserves = size * 240_000;
  const openingBalanceSheet: OpeningBalanceSheet = {
    version: 'opening-balance-sheet-v1',
    currency: 'CNY',
    accounts: [
      {
        sector: 'household',
        cash: residents.reduce((s, r) => s + r.balance, 0),
        deposits: 0,
        loansReceivable: 0,
        loansPayable: 0,
        inventoryValue: 0,
        fixedCapitalValue: 0,
      },
      {
        sector: 'enterprise',
        cash: firms.reduce((s, e) => s + e.cash, 0),
        deposits: 0,
        loansReceivable: 0,
        loansPayable: 0,
        inventoryValue: firms.reduce((s, e) => s + countyV2InventoryValue(e.inventory), 0),
        fixedCapitalValue: firms.reduce((s, e) => s + e.fixedCapitalValue, 0),
      },
      {
        sector: 'treasury',
        cash: treasury,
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
  };

  const baseOpening: CountyV2Opening = {
    n: size,
    seed: options.seed,
    households,
    residents,
    enterprises: firms,
    publicEmployers,
    employmentContracts: contracts,
    parcels,
    leases,
    standingCrops: [],
    pregnancies: [],
    relationships,
    visitors: [],
    utilityConnections,
    wasteStops: [
      'county-market',
      'county-grocery',
      'county-supermarket',
      'county-noodle-shop',
      'county-restaurant',
    ],
    foundingFacts,
    openingBalanceSheet,
  };
  const stateOwned = withG2StateOwnedOpening({
    ...baseOpening,
    residents: residents.map((r) =>
      r.ageDays < BRAIN_THRESHOLD_DAYS && r.locationId === 'county-school'
        ? { ...r, locationId: r.residenceLocationId }
        : r,
    ),
  });
  return deepFreeze(
    withG2ValueLevelOpening(
      withoutFakeServiceOpening(
        withStreetRentDefaults(
          applyG2OpeningTierCash(
            withG2EbikeOpening(stateOwned, `${node.townId}:${options.seed}`),
            options.seed,
          ),
        ),
      ),
    ),
  );
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

function withStations(definition: TownDefinition, federation: CivFederationTerms): TownDefinition {
  const spatial = definition.spatial;
  if (spatial.layout !== 'explicit-areas') throw new Error('civ-g2-county-layout');
  const settlement = spatial.areas.find(
    (area) => area.kind === 'settlement' && area.gatewayLocationId !== undefined,
  );
  const gatewayId = settlement?.gatewayLocationId ?? spatial.places[0]!.locationId;
  const stationSpecs = [
    { locationId: federation.passengerStationId, name: '客运站' },
    { locationId: federation.freightStationId, name: '货运站' },
  ];
  if (spatial.version === TOWN_ROAD_NETWORK_VERSION) {
    const gateway = spatial.places.find((p) => p.locationId === gatewayId) ?? spatial.places[0]!;
    const access =
      spatial.placeAccess.find((e) => e.locationId === gateway.locationId) ??
      spatial.placeAccess[0];
    if (access === undefined) throw new Error('civ-g2-map-no-place-access');
    const basePosition = gateway.mapPosition ?? { x: 0.5, y: 0.5, width: 0.02, height: 0.02 };
    const stationPlaces = stationSpecs.map((spec, idx) => ({
      ...spec,
      type: '镇口',
      areaId: gateway.areaId,
      capacity: 200,
      x: (gateway.x ?? 0) + 60 * (idx + 1),
      y: (gateway.y ?? 0) + 40 * (idx + 1),
      ...(gateway.block === undefined ? {} : { block: gateway.block }),
      widthM: 36,
      heightM: 28,
      mapPosition: {
        x: clamp01(basePosition.x + 0.01 * (idx + 1)),
        y: clamp01(basePosition.y + 0.01 * (idx + 1)),
        width: basePosition.width,
        height: basePosition.height,
      },
    }));
    const stationAccess = stationSpecs.map((spec, idx) => ({
      locationId: spec.locationId,
      roadNodeId: access.roadNodeId,
      accessM: access.accessM + 30 * (idx + 1),
    }));
    const next = {
      ...spatial,
      places: [...spatial.places, ...stationPlaces],
      placeAccess: [...spatial.placeAccess, ...stationAccess],
    };
    return deepFreeze({
      ...definition,
      spatial: { ...next, links: compileRoadNetworkLinks(next) },
    });
  }
  const gateway = spatial.places.find((p) => p.locationId === gatewayId) ?? spatial.places[0]!;
  return deepFreeze({
    ...definition,
    spatial: {
      ...spatial,
      places: [
        ...spatial.places,
        ...stationSpecs.map((spec) => ({
          ...spec,
          type: '镇口',
          areaId: gateway.areaId,
          capacity: 200,
        })),
      ],
      links: [
        ...spatial.links,
        ...stationSpecs.map((spec) => ({
          from: gateway.locationId,
          to: spec.locationId,
          travelDurationSeconds: 240,
        })),
      ],
    },
  });
}

function applyArchetypePortEndowment(
  definition: TownDefinition,
  node: MultiTownTopologyNode,
  townIndex: number,
  townCount: number,
): TownDefinition {
  const w1 = definition.w1;
  if (w1 === undefined) return definition;
  const spec = TEN_TOWN_ARCHETYPE_MAP[node.archetypeId];
  const abundant = new Set(spec.abundantGoods);
  const scarce = new Set(spec.scarceGoods);
  // Subtle deterministic intra-archetype tilt when N > 10 so identical archetypes still differ.
  const tilt = townCount > 10 ? ((townIndex % 5) - 2) * 0.015 : 0;

  const goods: PortGoodTerms[] = w1.port.goods.map((good) => {
    const isAbundant = abundant.has(good.commodity);
    const isScarce = scarce.has(good.commodity);
    if (!isAbundant && !isScarce) return good;
    const rawMult = isAbundant
      ? spec.abundantPriceMultiplier + tilt
      : spec.scarcePriceMultiplier + tilt;
    const priceMult = round2(Math.min(1.6, Math.max(0.55, rawMult)));
    const ref = roundPositive(good.path.referencePrice * priceMult);
    const min = Math.min(ref, roundPositive(good.path.min * priceMult));
    const max = Math.max(ref, roundPositive(good.path.max * priceMult));
    return {
      ...good,
      path: { ...good.path, referencePrice: ref, min, max },
      dailyExportDepth: isAbundant
        ? Math.max(1, Math.round(good.dailyExportDepth * spec.abundantExportDepthMultiplier))
        : good.dailyExportDepth,
      dailyImportDepth: isScarce
        ? Math.max(1, Math.round(good.dailyImportDepth * spec.scarceImportDepthMultiplier))
        : good.dailyImportDepth,
    };
  });

  return deepFreeze({
    ...definition,
    w1: {
      ...w1,
      port: {
        ...w1.port,
        portDistanceKm: node.borderDistanceKm,
        goods,
      },
    },
  });
}

export function buildMultiTownCivilization(
  topology: MultiTownTopology,
  options: { readonly seed?: string; readonly residentsPerTown?: number } = {},
): {
  readonly topology: MultiTownTopology;
  readonly definition: CivilizationDefinition;
  readonly towns: Readonly<Record<string, TownDefinition>>;
} {
  const seed = options.seed ?? `${topology.civilizationId}-default`;
  const residentsPerTown = options.residentsPerTown ?? DEFAULT_TEN_TOWN_RESIDENTS_PER_TOWN;
  const towns: Record<string, TownDefinition> = {};

  topology.nodes.forEach((node, index) => {
    const opening = buildArchetypeTownOpening(node, { seed, residentsPerTown });
    const townDefId = `${topology.civilizationId}/${node.townId}:n${residentsPerTown}:${seed}`;
    const base = countyTownG2DefinitionForOpening(opening, {
      id: townDefId,
      seed,
      generator: 'civ-g2-towns-v1',
      tenancies: buildG2OpeningTenancies(opening, seed),
    });
    const federation: CivFederationTerms = {
      version: CIVILIZATION_FEDERATION_VERSION,
      civilizationId: topology.civilizationId,
      townId: node.townId,
      namespacePrefix: node.namespacePrefix,
      epochMs: CIV_G2_EPOCH_MS,
      dayLengthMs: CIV_G2_DAY_MS,
      startsAt: CIV_G2_STARTS_AT,
      passengerStationId: namespacedId(node.namespacePrefix, 'passenger-station'),
      freightStationId: namespacedId(node.namespacePrefix, 'freight-station'),
      routes: topology.routes.filter((r) => r.towns.includes(node.townId)),
      townCount: topology.townCount,
      outsideValveScale: topology.outsideValveScale,
      coordinatesKm: node.coordinatesKm,
      borderDistanceKm: node.borderDistanceKm,
    };
    const withSt = withStations(base, federation);
    const endowed = applyArchetypePortEndowment(withSt, node, index, topology.townCount);
    towns[node.townId] = deepFreeze({
      ...endowed,
      id: townDefId,
      civ: {
        trade: {
          federation,
          trade: { version: 'inter-town-trade-v2' },
        },
        migration: {
          migration: { version: 'inter-town-migration-v1' },
          gazette: { version: 'town-gazette-v1', publishMinute: 0 },
        },
      },
    });
  });

  const definition: CivilizationDefinition = deepFreeze({
    version: CIVILIZATION_DEFINITION_VERSION,
    id: topology.civilizationId,
    epochMs: CIV_G2_EPOCH_MS,
    dayLengthMs: CIV_G2_DAY_MS,
    startsAt: CIV_G2_STARTS_AT,
    townCount: topology.townCount,
    outsideValveScale: topology.outsideValveScale,
    towns: topology.nodes.map((node) => ({
      townId: node.townId,
      namespacePrefix: node.namespacePrefix,
      definitionId: towns[node.townId]!.id,
      definitionDigest: townDefinitionDigest(towns[node.townId]!),
    })),
    routes: topology.routes,
  });

  return { topology, definition, towns };
}

/** Named 10-town differentiated cluster (`civilization-10town-g2`, default `50` residents/town). */
export function civilization10TownG2(
  options: {
    readonly seed?: string;
    readonly residentsPerTown?: number;
    readonly outsideValveScale?: number;
  } = {},
) {
  const topology = generateMultiTownTopology(10, {
    civilizationId: CIVILIZATION_10TOWN_G2_ID,
    named10: true,
    ...(options.seed === undefined ? {} : { seed: options.seed }),
    ...(options.outsideValveScale === undefined
      ? {}
      : { outsideValveScale: options.outsideValveScale }),
  });
  return buildMultiTownCivilization(topology, options);
}

/** Scalable N-town civilization (`2 <= N <= 100`) with ring-and-hub highway corridors. */
export function civilizationNTownG2(
  townCount: number,
  options: {
    readonly seed?: string;
    readonly residentsPerTown?: number;
    readonly outsideValveScale?: number;
  } = {},
) {
  const topology = generateMultiTownTopology(townCount, {
    named10: false,
    ...(options.seed === undefined ? {} : { seed: options.seed }),
    ...(options.outsideValveScale === undefined
      ? {}
      : { outsideValveScale: options.outsideValveScale }),
  });
  return buildMultiTownCivilization(topology, options);
}
