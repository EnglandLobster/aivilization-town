/**
 * `market-calendar-v1` for `county-town-2024-g2`: a central-China county seat's lunar calendar,
 * market days, temporary stalls and festival spending/demand windows.
 *
 * Town Day 1 is 2025-01-01 (lunar 2024 腊月初二). Market days follow the county's 逢一、四、七
 * lunar-day cycle; stalls open in the market square (`county-market`) for a 5 元/day fee paid to the
 * treasury. A county-town market day draws buyers from the surrounding villages: 20 on an ordinary
 * day and 60 on a market day (3x). Festival categories use the existing goods catalog — 年货,
 * 祭扫, 粽子 and 月饼 are shopping categories, not new goods — with a typical county household's
 * pre/post-festival demand window and spending facts. Residents decide whether to open a stall,
 * what to sell, at what price, whether to buy and whether to give; the terms carry facts only.
 */
import type {
  MarketCalendarCategory,
  MarketCalendarFestival,
  MarketCalendarGood,
  MarketCalendarTerms,
} from '@aivilization/world';
import { MARKET_CALENDAR_VERSION } from '@aivilization/world';
import { g2ValueLevelPrice } from './valueLevel';

/** One unit's upper price for an outside buyer: county reference price +25% at most. */
function good(commodity: string, markupBps = 12_500): MarketCalendarGood {
  const reference = g2ValueLevelPrice(commodity);
  if (!(reference > 0)) throw new Error(`market-calendar-unknown-good:${commodity}`);
  return { commodity, maxUnitPriceCents: Math.round((reference * markupBps) / 10_000) };
}

function category(
  id: string,
  label: string,
  spendShareBps: number,
  goods: readonly string[],
): MarketCalendarCategory {
  return { id, label, spendShareBps, goods: goods.map((name) => good(name)) };
}

const SPRING_FESTIVAL: MarketCalendarFestival = {
  id: 'spring-festival',
  name: '春节',
  lunarMonth: 1,
  lunarDay: 1,
  beforeDays: 7,
  afterDays: 5,
  beforeDemandBps: 25_000,
  afterDemandBps: 12_000,
  baseDailyBuyers: 8,
  typicalHouseholdSpendCents: 300_000,
  categories: [
    category('new-year-goods', '年货（粮油肉蛋、熟食、酒茶）', 4_800, [
      '大米',
      '面粉',
      '挂面',
      '食用油',
      '猪肉',
      '鸡蛋',
      '蔬菜',
      '豆腐',
      '熟食',
      '酒水',
      '茶叶',
    ]),
    category('new-clothes', '新衣新鞋、洗护用品', 2_200, ['成衣', '鞋', '日用品', '日化用品']),
    category('visiting-gifts', '走亲礼品（酒茶、蛋、熟食、新衣）', 2_200, [
      '酒水',
      '茶叶',
      '鸡蛋',
      '熟食',
      '成衣',
    ]),
    category('ancestor-offerings', '祭祖供品（香烛纸钱按日用杂货计）', 800, [
      '日用品',
      '酒水',
      '猪肉',
    ]),
  ],
};

const QINGMING: MarketCalendarFestival = {
  id: 'qingming',
  name: '清明节',
  solarMonth: 4,
  solarDay: 4,
  beforeDays: 3,
  afterDays: 1,
  beforeDemandBps: 16_000,
  afterDemandBps: 10_500,
  baseDailyBuyers: 6,
  typicalHouseholdSpendCents: 40_000,
  categories: [
    category('tomb-sweeping', '祭扫（香烛纸钱按日用杂货计、供品）', 6_500, [
      '日用品',
      '酒水',
      '猪肉',
      '鸡蛋',
      '熟食',
    ]),
    category('spring-outing', '踏青吃食', 3_500, ['熟食', '鸡蛋', '茶水', '一碗面']),
  ],
};

const DRAGON_BOAT: MarketCalendarFestival = {
  id: 'dragon-boat',
  name: '端午节',
  lunarMonth: 5,
  lunarDay: 5,
  beforeDays: 3,
  afterDays: 1,
  beforeDemandBps: 18_000,
  afterDemandBps: 11_000,
  baseDailyBuyers: 6,
  typicalHouseholdSpendCents: 50_000,
  categories: [
    category('zongzi', '粽子原料（大米、猪肉、鸡蛋、油）', 6_000, [
      '大米',
      '猪肉',
      '鸡蛋',
      '食用油',
    ]),
    category('festival-foods', '端午吃食与走节礼', 4_000, ['熟食', '酒水', '茶叶', '成衣', '鸡蛋']),
  ],
};

const MID_AUTUMN: MarketCalendarFestival = {
  id: 'mid-autumn',
  name: '中秋节',
  lunarMonth: 8,
  lunarDay: 15,
  beforeDays: 5,
  afterDays: 1,
  beforeDemandBps: 20_000,
  afterDemandBps: 11_000,
  baseDailyBuyers: 7,
  typicalHouseholdSpendCents: 80_000,
  categories: [
    category('mooncake', '月饼原料（面粉、鸡蛋、油、大米）', 5_500, [
      '面粉',
      '鸡蛋',
      '食用油',
      '大米',
    ]),
    category('reunion-gifts', '团圆节礼（酒茶、熟食、鸡蛋、新衣）', 4_500, [
      '酒水',
      '茶叶',
      '熟食',
      '鸡蛋',
      '成衣',
    ]),
  ],
};

export const COUNTY_G2_MARKET_CALENDAR: MarketCalendarTerms = {
  version: MARKET_CALENDAR_VERSION,
  epochDate: '2025-01-01',
  marketTime: '10:00',
  festivalTime: '11:00',
  marketGoods: [
    good('大米'),
    good('面粉'),
    good('挂面'),
    good('蔬菜'),
    good('猪肉'),
    good('鸡蛋'),
    good('食用油'),
    good('豆腐'),
    good('熟食'),
    good('日用品'),
    good('成衣'),
    good('鞋'),
    good('日化用品'),
    good('药品'),
    good('五金件'),
  ],
  festivals: [SPRING_FESTIVAL, QINGMING, DRAGON_BOAT, MID_AUTUMN],
};
