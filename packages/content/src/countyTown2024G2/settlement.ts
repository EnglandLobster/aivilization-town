/**
 * The town's ordinary people: how many of their houses stand when it opens, how high its middle is
 * built, and what they build with, each town in its own manner. Every line of `HOUSES` is a building
 * of the models (`--models`, `apps/server`), as large as it is drawn. Data only; the rules are
 * `packages/settlement`.
 */
import type {
  HouseModel,
  HouseUse,
  SettlementTerms,
  SettlementTradeTerms,
  TownSettlementTerms,
} from '@aivilization/world';
import { deepFreeze } from '../deepFreeze';
import { townEndowment } from './endowments';
import { HOUSE_TYPES, type BuildingStyle } from './houseTypes';
import type { Landform } from './townMap/landforms';

/** Floor one household lives on, and one person works on, in square metres. */
const HOME_M2 = 72;
const WORK_M2 = 30;
/** How much of its lot a house covers with floor: walls, stairs and yards are the rest. */
const BUILT_SHARE = 0.72;

type Look = Pick<HouseModel, 'corner' | 'behind' | 'from'> & {
  /** How many models there are of it (`-v1`, `-v2`, …); 0 for one without a number. */
  readonly kinds: number;
  /** Its ground floor is a shop. */
  readonly shop?: true;
};
/** The models of one building: along the street, back from it, floors. */
function house(
  id: string,
  use: HouseUse,
  grade: HouseModel['grade'],
  [widthM, depthM, floors]: readonly [number, number, number],
  { kinds, shop, ...looks }: Look,
): readonly HouseModel[] {
  const floor = widthM * depthM * BUILT_SHARE;
  const work = use === 'home' ? 0 : shop === true ? 1 : floors;
  const model = {
    use,
    grade,
    widthM,
    depthM,
    floors,
    areaSqm: Math.round(floor * floors),
    homes: floors === work ? 0 : Math.max(1, Math.round(((floors - work) * floor) / HOME_M2)),
    jobs: work === 0 ? 0 : Math.max(2, Math.round((work * floor) / WORK_M2)),
    ...looks,
  };
  return Array.from({ length: Math.max(1, kinds) }, (_, i) => ({
    ...model,
    modelId: kinds === 0 ? id : `${id}-v${i + 1}`,
  }));
}

/** What residents may have built, ordinary people build too (`houseTypes.ts`). */
const common = (style: BuildingStyle): readonly HouseModel[] =>
  HOUSE_TYPES[style].map(({ houseTypeId, uses, areaSqm, widthM, depthM }) => {
    const homes = uses.filter((use) => use === 'residential').length;
    const each = areaSqm / uses.length;
    const work = uses.length - homes;
    return {
      modelId: houseTypeId,
      use: uses[0] === 'residential' ? 'home' : uses[0] === 'commercial' ? 'shop' : 'work',
      grade: homes > 0 && areaSqm >= 150 ? 2 : 1,
      widthM,
      depthM,
      floors: uses.length,
      areaSqm,
      homes: homes === 0 ? 0 : Math.max(1, Math.round((homes * each) / HOME_M2)),
      jobs: work === 0 ? 0 : Math.max(2, Math.round((work * each) / WORK_M2)),
      ...(uses[0] === 'residential' && areaSqm <= 100 ? { behind: true as const } : {}),
    };
  });

const eu: readonly HouseModel[] = [
  ...common('eu'),
  ...house('row-a', 'home', 1, [8, 11, 3], { kinds: 3 }),
  ...house('row-b', 'home', 1, [7, 11, 4], { kinds: 3 }),
  ...house('row-c', 'home', 1, [9, 12, 4], { kinds: 3 }),
  ...house('row-d', 'home', 2, [7, 12, 4], { kinds: 4 }),
  ...house('row-e', 'home', 2, [8, 12, 4], { kinds: 3 }),
  ...house('row-f', 'home', 2, [6, 11, 5], { kinds: 3 }),
  ...house('row-g', 'home', 1, [12, 12, 4], { kinds: 3 }),
  ...house('row-h', 'home', 3, [6, 11, 5], { kinds: 4 }),
  ...house('tenement-b', 'home', 1, [14, 16, 7], { kinds: 4 }),
  ...house('apartment-a', 'home', 1, [18, 13, 5], { kinds: 3 }),
  ...house('apartment-b', 'home', 2, [20, 14, 7], { kinds: 3 }),
  ...house('apartment-d', 'home', 2, [22, 16, 8], { kinds: 2 }),
  ...house('apartment-e', 'home', 1, [30, 12, 6], { kinds: 3 }),
  ...house('grand-block', 'home', 1, [36, 30, 4], { kinds: 2 }),
  ...house('block-a', 'home', 1, [34, 30, 3], { kinds: 2, corner: true }),
  ...house('block-b', 'home', 1, [38, 30, 3], { kinds: 2, corner: true }),
  ...house('yard-house', 'home', 1, [9, 8, 2], { kinds: 4, behind: true }),
  ...house('cafe', 'shop', 1, [10, 11, 3], { kinds: 2, shop: true }),
  ...house('bakery', 'shop', 1, [9, 11, 3], { kinds: 2, shop: true }),
  ...house('flower-book', 'shop', 1, [14, 11, 3], { kinds: 2, shop: true }),
  ...house('mixed-a', 'shop', 1, [24, 16, 4], { kinds: 2, shop: true }),
  ...house('corner-a', 'shop', 1, [13, 13, 5], { kinds: 2, shop: true, corner: true }),
  ...house('corner-b', 'shop', 1, [13, 13, 5], { kinds: 2, shop: true, corner: true }),
  ...house('apartment-c', 'home', 1, [20, 20, 6], { kinds: 2, corner: true }),
  ...house('yard-workshop', 'work', 1, [14, 8, 2], { kinds: 3 }),
  ...house('depot', 'work', 1, [30, 18, 1], { kinds: 0 }),
  ...house('office-a', 'civic', 1, [20, 15, 6], { kinds: 1, from: 150 }),
  ...house('church', 'civic', 1, [18, 34, 1], { kinds: 0, from: 0 }),
  ...house('department-store', 'civic', 1, [26, 20, 5], { kinds: 0, from: 60 }),
  ...house('hotel-grand', 'civic', 1, [30, 20, 7], { kinds: 0, from: 200 }),
  ...house('theatre', 'civic', 1, [24, 28, 3], { kinds: 0, from: 320 }),
  ...house('police', 'civic', 1, [18, 14, 3], { kinds: 0, from: 380 }),
  ...house('library', 'civic', 1, [24, 18, 3], { kinds: 0, from: 520 }),
  ...house('opera-arcade', 'civic', 1, [34, 26, 4], { kinds: 0, from: 650 }),
  ...house('fire-station', 'civic', 1, [20, 16, 2], { kinds: 0, from: 800 }),
  ...house('cinema', 'civic', 1, [18, 22, 3], { kinds: 0, from: 950 }),
  ...house('office-c', 'civic', 1, [20, 20, 8], { kinds: 1, from: 1_100 }),
  ...house('chapel', 'civic', 1, [9, 14, 1], { kinds: 0, from: 1_300 }),
  ...house('arcade', 'civic', 1, [30, 14, 3], { kinds: 0, from: 1_500 }),
  ...house('school-hall', 'civic', 1, [20, 26, 2], { kinds: 0, from: 1_700 }),
  ...house('hospital-big', 'civic', 1, [34, 20, 5], { kinds: 0, from: 2_000 }),
  ...house('office-b', 'civic', 1, [22, 18, 9], { kinds: 2, from: 2_300 }),
];
const cn: readonly HouseModel[] = [
  ...common('cn'),
  ...house('cn-row-a', 'home', 1, [7, 12, 2], { kinds: 4, behind: true }),
  ...house('cn-row-d', 'home', 1, [7, 12, 2], { kinds: 4, behind: true }),
  ...house('cn-row-e', 'home', 1, [10, 12, 2], { kinds: 3 }),
  ...house('cn-row-c', 'home', 2, [10, 12, 3], { kinds: 3 }),
  ...house('cn-home-a', 'home', 1, [13, 14, 2], { kinds: 4 }),
  ...house('cn-home-c', 'home', 1, [13, 16, 2], { kinds: 3 }),
  ...house('cn-home-b', 'home', 2, [11, 11, 3], { kinds: 3 }),
  ...house('cn-yard-house', 'home', 1, [8, 7, 1], { kinds: 3, behind: true }),
  ...house('cn-row-b', 'shop', 1, [8, 11, 2], { kinds: 4, shop: true }),
  ...house('cn-shop-row', 'shop', 1, [24, 11, 2], { kinds: 3, shop: true }),
  ...house('cn-corner', 'shop', 1, [11, 11, 3], { kinds: 2, shop: true, corner: true }),
  ...house('cn-opera-stage', 'civic', 1, [14, 12, 2], { kinds: 0, from: 0 }),
  ...house('cn-temple', 'civic', 1, [24, 30, 2], { kinds: 0, from: 40 }),
  ...house('cn-ancestral', 'civic', 1, [18, 26, 1], { kinds: 0, from: 110 }),
  ...house('cn-pagoda', 'civic', 1, [12, 12, 7], { kinds: 0, from: 170 }),
  ...house('cn-garden', 'civic', 1, [26, 24, 1], { kinds: 0, from: 240 }),
  ...house('cn-apartment', 'home', 1, [22, 13, 4], { kinds: 2 }),
];
const jp: readonly HouseModel[] = [
  ...common('jp'),
  ...house('jp-row-a', 'home', 1, [8, 12, 2], { kinds: 4 }),
  ...house('jp-home-a', 'home', 1, [12, 12, 2], { kinds: 4 }),
  ...house('jp-home-b', 'home', 1, [10, 11, 2], { kinds: 3 }),
  ...house('jp-home-c', 'home', 1, [12, 12, 2], { kinds: 3 }),
  ...house('jp-gassho', 'home', 1, [13, 16, 3], { kinds: 3 }),
  ...house('jp-yard-house', 'home', 1, [7, 6, 1], { kinds: 3, behind: true }),
  ...house('jp-row-b', 'shop', 1, [9, 12, 2], { kinds: 3, shop: true }),
  ...house('jp-row-c', 'shop', 1, [9, 12, 3], { kinds: 3, shop: true }),
  ...house('jp-bathhouse', 'civic', 1, [18, 16, 2], { kinds: 0, from: 0 }),
  ...house('jp-shrine', 'civic', 1, [20, 26, 1], { kinds: 0, from: 25 }),
  ...house('jp-ryokan', 'civic', 1, [34, 24, 4], { kinds: 0, from: 50 }),
  ...house('jp-fire-tower', 'civic', 1, [4, 4, 1], { kinds: 0, from: 70 }),
  ...house('jp-onsen-pool', 'civic', 1, [16, 12, 1], { kinds: 2, from: 90 }),
  ...house('jp-pagoda', 'civic', 1, [11, 11, 5], { kinds: 0, from: 130 }),
  ...house('jp-ropeway-station', 'civic', 1, [18, 14, 2], { kinds: 0, from: 180 }),
  ...house('jp-apartment', 'home', 1, [22, 11, 3], { kinds: 2 }),
];
const HOUSES: Readonly<Record<BuildingStyle, readonly HouseModel[]>> = deepFreeze({ eu, cn, jp });

/** By the land a town lies on: a county seat is wide and high, a town in a valley small and low. */
const BY_LAND: Readonly<
  Record<Landform, Pick<SettlementTerms, 'opening' | 'villages' | 'floorPerM'>>
> = {
  plain: { opening: 240, villages: 0.9, floorPerM: { inside: 75, outside: 20, fadesM: 200 } },
  bend: { opening: 220, villages: 0.9, floorPerM: { inside: 19, outside: 11, fadesM: 170 } },
  valley: { opening: 120, villages: 0.9, floorPerM: { inside: 19, outside: 11, fadesM: 120 } },
};

/**
 * How far the tap is open: of the custom that falls to residents' shops, building sites and inns by
 * their number in town, so much comes to them. The day a town lives by itself it can be shut.
 */
export const SETTLEMENT_TAP = 0.5;

/** The post residents are taken on for at the building sites. */
export const BUILDER_POST = '建筑工';

/**
 * A household's purse for a round of the shops. A county household of three spent some 45,000 元 in
 * 2024, a third of it on food (国家统计局 2024 年居民收支, 农村与城镇之间); how the rest divides over
 * what is sold here is reasoned, not measured.
 */
const TRADE: SettlementTradeTerms = {
  households: {
    atMinutes: [10 * 60 + 30, 17 * 60 + 30],
    mostOverPort: 0.35,
    spending: [
      {
        what: '买菜',
        cents: 3_500,
        oneIn: 1,
        commodities: ['大米', '面粉', '挂面', '食用油', '豆腐', '猪肉', '鸡蛋', '蔬菜'],
      },
      {
        what: '在外面吃',
        cents: 4_000,
        oneIn: 6,
        commodities: ['一碗面', '熟食', '茶水', '酒水'],
        madeFood: true,
      },
      { what: '日用', cents: 6_000, oneIn: 8, commodities: ['日用品', '日化用品', '药品'] },
      { what: '衣鞋', cents: 20_000, oneIn: 25, commodities: ['成衣', '鞋'] },
      { what: '家具家电', cents: 150_000, oneIn: 200, commodities: ['家具', '家电'] },
      { what: '烟酒茶', cents: 9_000, oneIn: 30, commodities: ['白酒', '茶叶'] },
      { what: '修房', cents: 30_000, oneIn: 60, commodities: ['五金件', '工具', '修缮耗材'] },
    ],
  },
  builders: {
    atMinute: 8 * 60 + 30,
    floorSqm: 20,
    post: BUILDER_POST,
    handsAHouse: 0.8,
    lodgersAHouse: 2,
    nightCents: 6_000,
    usualNightCents: 4_500,
  },
};

/** Shops of ordinary people, by how many of each a county town has. */
const TRADES: SettlementTerms['trades'] = [
  { trade: '小吃饭馆', share: 0.28 },
  { trade: '杂货', share: 0.22 },
  { trade: '衣鞋', share: 0.14 },
  { trade: '菜肉', share: 0.12 },
  { trade: '五金日杂', share: 0.09 },
  { trade: '理发修理', share: 0.09 },
  { trade: '药店', share: 0.06 },
];

/** How many sleep in a home of ordinary size. */
const HOME_BEDS = 4;

/** `rents`: what the town's households pay a month when it opens. */
export function townSettlement(endowment: string, rents: readonly number[]): TownSettlementTerms {
  const middle = [...rents].sort((a, b) => a - b)[Math.floor(rents.length / 2)];
  const { land, builds = 'eu' } = townEndowment(endowment);
  return {
    town: {
      version: 'settlement-v1',
      models: HOUSES[builds],
      tap: SETTLEMENT_TAP,
      trades: TRADES,
      ...BY_LAND[land.form],
    },
    trade: TRADE,
    // Till homes were let here, one costs what a household of the opening pays.
    home: { beds: HOME_BEDS, monthlyCents: middle ?? 60_000 },
  };
}
