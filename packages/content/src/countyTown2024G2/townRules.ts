/**
 * `town-rules-v1` entries for `county-town-2024-g2`: market day, stall fee, stall places and the
 * outlying-villages crowd base/multiplier. They are generic town-rule entries, so the mayor changes
 * them through the ordinary `set-town-rule` act and feature code reads the current value through
 * `marketCalendarScheduleOf`; other lines can add their own entries (gambling limits, parcel fees)
 * to the same table without a new action type.
 */
import type { TownRulesTerms } from '@aivilization/world';
import { TOWN_RULES_VERSION } from '@aivilization/world';
import { COUNTY_G2_ACTIVITIES_TERMS } from './leisure';

export const COUNTY_G2_TOWN_RULES: TownRulesTerms = {
  version: TOWN_RULES_VERSION,
  rules: [
    {
      key: 'market.days',
      label: '集日（农历逢几）',
      description: '农历每月哪几天赶集；例：[1,4,7] 表示逢一、四、七。',
      kind: 'integer-list',
      defaultValue: [1, 4, 7],
      bounds: { min: 1, max: 30, minItems: 1, maxItems: 7 },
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
        maxItems: 6,
        options: ['county-market', 'county-supermarket', 'county-restaurant', 'county-gate'],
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

    {
      key: 'leisure.stakes',
      label: '牌局输赢规则',
      description:
        '带输赢牌局的规矩：mode 为 allowed（不限额）、capped（每人每局最多输 maxStakeCents 分）或 banned（禁止带输赢牌局）。',
      kind: 'record',
      defaultValue: {
        mode: COUNTY_G2_ACTIVITIES_TERMS.game.initialRules.mode,
        maxStakeCents: COUNTY_G2_ACTIVITIES_TERMS.game.initialRules.maxStakeCents,
      },
      bounds: { keys: ['mode', 'maxStakeCents'] },
      changeBy: 'mayor',
    },
  ],
};
