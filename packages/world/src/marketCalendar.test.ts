import { describe, expect, test } from 'vitest';
import {
  allocateBuyersByShare,
  festivalFactsOnDayIndex,
  isMarketDayIndex,
  lunarDateOnDayIndex,
  marketDayFactsAt,
  MARKET_CALENDAR_VERSION,
  solarDateOnDayIndex,
  type MarketCalendarTerms,
} from './marketCalendar';
import { outsiderFlowPresets, outsiderFlowVisits } from './outsiderFlow';
import {
  assertTownRuleSetForRules,
  assertTownRulesTerms,
  defaultTownRuleValues,
  TOWN_RULES_VERSION,
  TOWN_RULE_SET_VERSION,
  type TownRulesTerms,
} from './townRules';

const DAY = 86_400_000;

const TERMS: MarketCalendarTerms = {
  version: MARKET_CALENDAR_VERSION,
  epochDate: '2025-01-01',
  marketGoods: [{ commodity: '大米', maxUnitPriceCents: 700 }],
  marketTime: '10:00',
  festivalTime: '11:00',
  festivals: [
    {
      id: 'spring',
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
        {
          id: 'goods',
          label: '年货',
          spendShareBps: 10_000,
          goods: [{ commodity: '大米', maxUnitPriceCents: 700 }],
        },
      ],
    },
  ],
};

const SCHEDULE = {
  terms: TERMS,
  rules: {
    marketLunarDays: [1, 4, 7],
    marketPlaces: ['county-market'],
    stallFeeCents: 500,
    usualDayCrowd: 20,
    marketDayCrowd: 60,
  },
};

const dayOf = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return (Date.UTC(y!, m! - 1, d) - Date.UTC(2025, 0, 1)) / DAY;
};

describe('market-calendar-v1 lunar calendar', () => {
  test('town day 1 is 2025-01-01, lunar 2024 腊月初二', () => {
    expect(solarDateOnDayIndex(TERMS, 0)).toBe('2025-01-01');
    const lunar = lunarDateOnDayIndex(TERMS, 0);
    expect(lunar).toMatchObject({ year: 2024, month: 12, day: 2, text: '腊月初二' });
    expect(lunarDateOnDayIndex(TERMS, dayOf('2025-01-29'))).toMatchObject({
      year: 2025,
      month: 1,
      day: 1,
      text: '正月初一',
    });
    expect(lunarDateOnDayIndex(TERMS, dayOf('2025-07-25'))).toMatchObject({
      month: 6,
      day: 1,
      isLeapMonth: true,
      text: '闰六月初一',
    });
  });

  test('逢一四七 comes three times in each ten days of the lunar month', () => {
    expect(isMarketDayIndex(SCHEDULE, dayOf('2025-01-01'))).toBe(false); // 腊月初二
    expect(isMarketDayIndex(SCHEDULE, dayOf('2025-01-03'))).toBe(true); // 腊月初四
    expect(isMarketDayIndex(SCHEDULE, dayOf('2025-01-06'))).toBe(true); // 腊月初七
    expect(isMarketDayIndex(SCHEDULE, dayOf('2025-01-02'))).toBe(false); // 腊月初三
    expect(isMarketDayIndex(SCHEDULE, dayOf('2025-07-25'))).toBe(true); // 闰六月初一，仍按农历日号逢一
    const facts = marketDayFactsAt(SCHEDULE, dayOf('2025-01-02') * DAY, DAY);
    expect(facts?.isMarketDay).toBe(false);
    const month = Array.from({ length: 30 }, (_, i) => dayOf('2025-01-29') + i); // 正月, 30 days
    expect(month.flatMap((day, i) => (isMarketDayIndex(SCHEDULE, day) ? [i + 1] : []))).toEqual([
      1, 4, 7, 11, 14, 17, 21, 24, 27,
    ]);
    // In the days of the town, the soonest first.
    expect(facts?.nextMarketDays.map(({ dayNumber }) => dayNumber)).toEqual([3, 6, 10, 13]);
  });

  test('festival windows change demand before, on and after the day', () => {
    const before = festivalFactsOnDayIndex(TERMS, dayOf('2025-01-23')).active[0]; // 腊月廿三, 6 days before
    expect(before).toMatchObject({
      festivalId: 'spring',
      phase: 'before',
      daysUntil: 6,
      demandMultiplierBps: 25_000,
      shoppersPerDay: 20,
    });
    const day = festivalFactsOnDayIndex(TERMS, dayOf('2025-01-29')).active[0];
    expect(day).toMatchObject({ phase: 'day', daysUntil: 0, demandMultiplierBps: 25_000 });
    const after = festivalFactsOnDayIndex(TERMS, dayOf('2025-02-02')).active[0]; // 初五, 4 days after
    expect(after).toMatchObject({
      phase: 'after',
      dayOffset: -4,
      demandMultiplierBps: 12_000,
      shoppersPerDay: 10,
    });
    expect(festivalFactsOnDayIndex(TERMS, dayOf('2025-02-10')).active).toEqual([]);
  });

  test('allocates a buyer count across categories by spend share', () => {
    const split = allocateBuyersByShare(10, [
      { id: 'a', spendShareBps: 6_500 },
      { id: 'b', spendShareBps: 3_500 },
    ]);
    expect(split).toEqual([
      { id: 'a', buyers: 7 },
      { id: 'b', buyers: 3 },
    ]);
    expect(split.reduce((sum, entry) => sum + entry.buyers, 0)).toBe(10);
  });
});

describe('outsider-flow-v1 and town-rules-v1 generic capabilities', () => {
  test('road passers-by, seasonal visitors, market-day crowd and extra visits share one flow', () => {
    const definition = {
      gen2: {
        passersBy: {
          version: 'passers-by-v1',
          meals: [
            {
              at: '12:00',
              diners: 5,
              visitors: true,
              menu: [{ commodity: '大米', maxUnitPrice: 700 }],
            },
          ],
        },
      },
      w2: {
        visitors: [
          {
            id: 'v1',
            arrivesAt: 0,
            leavesAt: 2 * DAY,
          },
        ],
      },
    } as never;
    const extra = {
      id: 'online:sf1',
      source: 'online-buyers' as const,
      at: 13 * 60 * 60_000,
      dayIndex: 0,
      account: 'external:passers-by',
      demands: [{ buyers: 2, wants: [{ commodity: '大米', maxUnitPriceCents: 700 }] }],
    };
    const visits = outsiderFlowVisits({
      definition,
      schedule: SCHEDULE,
      from: -1,
      to: 4 * DAY,
      dayMs: DAY,
      extra: [extra],
    });
    expect(
      visits.some((visit) => visit.source === 'road-passers-by' && visit.at === 12 * 60 * 60_000),
    ).toBe(true);
    expect(visits.find((visit) => visit.id === extra.id)).toEqual(extra);
    // Day 3 is lunar 腊月初四: the market-day preset carries the town-rule crowd and places.
    const market = visits.find((visit) => visit.source === 'market-day');
    expect(market).toMatchObject({
      dayIndex: 2,
      marketDay: true,
      placeIds: ['county-market'],
      demands: [{ buyers: 60 }],
    });
    expect(outsiderFlowPresets(definition, SCHEDULE)).toMatchObject([
      { source: 'road-passers-by', configured: true },
      { source: 'seasonal-visitors', configured: true },
      { source: 'market-day', configured: true },
      { source: 'festival-window', configured: true },
      { source: 'port-export', configured: false },
      { source: 'online-buyers', configured: false },
    ]);
  });

  test('town rule entries validate bounds and the complete values map', () => {
    const rules: TownRulesTerms = {
      version: TOWN_RULES_VERSION,
      rules: [
        {
          key: 'market.days',
          label: '集日',
          description: '农历逢几赶集',
          kind: 'integer-list',
          defaultValue: [1, 4, 7],
          bounds: { min: 1, max: 30, minItems: 1, maxItems: 7 },
          changeBy: 'mayor',
        },
        {
          key: 'market.stallFee',
          label: '摊位费',
          description: '每天摊位费',
          kind: 'cents',
          defaultValue: 500,
          bounds: { min: 0, max: 100_000 },
          changeBy: 'mayor',
        },
        {
          key: 'leisure.stakes',
          label: '牌局输赢规则',
          description: '带输赢牌局规矩',
          kind: 'record',
          defaultValue: { mode: 'capped', maxStakeCents: 500 },
          bounds: { keys: ['mode', 'maxStakeCents'] },
          changeBy: 'mayor',
        },
      ],
    };
    expect(() => assertTownRulesTerms(rules)).not.toThrow();
    const values = defaultTownRuleValues(rules);
    const wrong = (detail: string): unknown =>
      expect.objectContaining({
        refused: expect.objectContaining({
          code: 'invalid-town-rule-value',
          facts: expect.objectContaining({ detail }) as unknown,
        }) as unknown,
      });
    expect(() =>
      assertTownRuleSetForRules({ version: TOWN_RULE_SET_VERSION, values }, rules),
    ).not.toThrow();
    expect(() =>
      assertTownRuleSetForRules(
        { version: TOWN_RULE_SET_VERSION, values: { ...values, 'market.days': [0] } },
        rules,
      ),
    ).toThrow(wrong('item-min'));
    expect(() =>
      assertTownRuleSetForRules(
        { version: TOWN_RULE_SET_VERSION, values: { 'market.days': [1] } },
        rules,
      ),
    ).toThrow(/missing-rule/u);
    expect(() =>
      assertTownRuleSetForRules(
        {
          version: TOWN_RULE_SET_VERSION,
          values: { ...values, 'leisure.stakes': { mode: 'capped', maxStakeCents: 500, extra: 1 } },
        },
        rules,
      ),
    ).toThrow(wrong('record-unknown-key'));
    expect(() =>
      assertTownRuleSetForRules(
        {
          version: TOWN_RULE_SET_VERSION,
          values: { ...values, 'leisure.stakes': { mode: null } as never },
        },
        rules,
      ),
    ).toThrow(/invalid-town-rule-set:value:leisure\.stakes/u);
    const cloned = defaultTownRuleValues(rules);
    (cloned['market.days'] as number[]).push(9);
    expect(defaultTownRuleValues(rules)['market.days'] as number[]).toEqual([1, 4, 7]);
  });
});
