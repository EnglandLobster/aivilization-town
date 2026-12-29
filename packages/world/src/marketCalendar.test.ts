import { describe, expect, test } from 'vitest';
import {
  lunarDateOnDayIndex,
  MARKET_CALENDAR_VERSION,
  solarDateOnDayIndex,
  type MarketCalendarTerms,
} from './marketCalendar';
import { outsiderFlowVisits } from './outsiderFlow';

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
  });
});
