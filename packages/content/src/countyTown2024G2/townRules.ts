/**
 * `town-rules-v1` entries for `county-town-2024-g2`: market day, stall fee, stall places and the
 * outlying-villages crowd base/multiplier. They are generic town-rule entries, so the mayor changes
 * them through the ordinary `set-town-rule` act and feature code reads the current value through
 * `marketCalendarScheduleOf`; other lines can add their own entries (gambling limits, parcel fees)
 * to the same table without a new action type.
 */
import type { TownRulesTerms } from '@aivilization/world';
import { TOWN_ASKS, TOWN_RULES_VERSION } from '@aivilization/world';

import { COUNTY_LAND_RESERVE } from './base/w3/clauses/land';

/** Neighbouring towns hold their markets on different days, so that who trades can go to each. */
const MARKET_DAYS: readonly (readonly number[])[] = [
  [1, 4, 7],
  [2, 5, 8],
  [3, 6, 9],
];

/** The rules a town opens with; `place` says which of the county's towns it is, `busHeadway` how often its buses run. */
export const townRulesOf = (place: number, busHeadway: number): TownRulesTerms => ({
  version: TOWN_RULES_VERSION,
  rules: [
    {
      key: 'land.releasedLots',
      label: '已放出的预备公地（块）',
      description: '镇上还没开发的公地按次序放出多少块；放出的挂牌让居民申请或购买。',
      kind: 'integer',
      defaultValue: 0,
      bounds: { min: 0, max: COUNTY_LAND_RESERVE.length },
      changeBy: 'mayor',
    },
    {
      key: TOWN_ASKS,
      label: '公家的地和铺面按行情的百分之几收',
      description:
        '挂牌的公地、镇上的空铺和到期续约的铺面，都按当时行情乘这个数收；已经签了的约不变。100 就是照行情。',
      kind: 'integer',
      defaultValue: 100,
      bounds: { min: 50, max: 200 },
      changeBy: 'mayor',
    },
    {
      key: 'growth.zones',
      label: '普通住户能盖哪几片（依次是住家的街、临街铺面、作坊那片，最后一项是都先停）',
      description: '列出来的才准普通住户和开发商盖新楼。居民自己的地不受影响。',
      kind: 'text-list',
      defaultValue: ['home', 'shop', 'work'],
      bounds: { minItems: 1, maxItems: 3, options: ['home', 'shop', 'work', 'none'] },
      changeBy: 'mayor',
    },
    {
      key: 'growth.roads',
      label: '新路先往哪边修（依次是就近、东、南、西、北、给最挤的街分流）',
      description: '老街快盖满时，路头先往哪边接。',
      kind: 'enum',
      defaultValue: 'any',
      bounds: { options: ['any', 'east', 'south', 'west', 'north', 'crowded'] },
      changeBy: 'mayor',
    },
    {
      key: 'bus.headway',
      label: '班车几分钟一班',
      description:
        '两条班车线都按这个间隔从早六点到晚九点对开。每开一趟镇财政出 3 元，车票收进镇财政；镇上没钱就停开。',
      kind: 'integer',
      defaultValue: busHeadway,
      bounds: { min: 5, max: 120 },
      changeBy: 'mayor',
    },
    {
      key: 'market.days',
      label: '集日（农历逢几）',
      description:
        '农历日子的末位是几就赶集，每旬都算；例：[1,4,7] 是逢一四七：初一、初四、初七、十一、十四、十七、廿一、廿四、廿七。10 表示逢十。',
      kind: 'integer-list',
      defaultValue: MARKET_DAYS[place % MARKET_DAYS.length]!,
      bounds: { min: 1, max: 10, minItems: 1, maxItems: 7 },
      changeBy: 'mayor',
    },
    {
      key: 'market.stallFee',
      label: '集市摊位费（分/天）',
      description: '集日在集市一带摆临时摊位每天交的摊位费，进镇国库。',
      kind: 'cents',
      defaultValue: 500,
      bounds: { min: 0, max: 100_000 },
      changeBy: 'mayor',
    },
    {
      key: 'market.places',
      label: '摆摊地点',
      description: '集日开放临时摊位的场所 ID 列表。',
      kind: 'text-list',
      defaultValue: ['county-market'],
      bounds: {
        minItems: 1,
        maxItems: 2,
        options: ['county-market', 'county-gate'],
      },
      changeBy: 'mayor',
    },
    {
      key: 'market.usualDayCrowd',
      label: '平日四乡来客（人/天）',
      description: '平常日子从四乡进镇买东西的外地买家数。',
      kind: 'integer',
      defaultValue: 20,
      bounds: { min: 0, max: 500 },
      changeBy: 'mayor',
    },
    {
      key: 'market.crowdMultiplierBps',
      label: '集日人流倍数（万分比）',
      description: '集日外地买家是平日的多少倍；30000 即 3 倍。',
      kind: 'integer',
      defaultValue: 30_000,
      bounds: { min: 10_000, max: 100_000 },
      changeBy: 'mayor',
    },
  ],
});
