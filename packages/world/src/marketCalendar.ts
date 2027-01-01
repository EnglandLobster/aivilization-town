/**
 * `market-calendar-v1` (gen2): the town's lunar calendar, market days, temporary stalls and the
 * festivals that move demand around their dates.
 *
 * The calendar is definition data, not a wall-clock date. `epochDate` names the Gregorian date of
 * town Day 1; every town day is one calendar day after it. The lunar month table is fixed data
 * (2024–2050, Chinese calendar) so a replay and a live run read the same lunar date and festival
 * day on every machine.
 *
 * What the mechanism gives residents is facts only:
 * - today's lunar date and whether today is a market day (e.g. 逢一、四、七);
 * - the map places where temporary stalls open on a market day and the stall fee (paid into the
 *   town treasury), plus the usual ordinary-day and market-day crowd from outlying villages;
 * - each festival's date, customary spending categories and the demand change around it
 *   (`beforeDemandBps` / `afterDemandBps`).
 *
 * A resident decides whether to open a stall, what to sell and at what price; the engine only
 * records the fee, the stall pass and what outside buyers actually bought from open counters.
 * Old towns without the clause have none of these facts and replay byte for byte.
 */
import { applyEnterpriseCommerceCash } from '@aivilization/enterprise';
import {
  assertMoneySupplyDelta,
  createMoneyTransfer,
  economicAccount,
  roundCents,
  type AccountingTransaction,
} from '@aivilization/economy';
import { createEventEnvelope, refusal, type RefusalReason } from '@aivilization/sim-core';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import type { TownDefinition } from './townDefinition';
import { townRuleValues } from './townRules';

export const MARKET_CALENDAR_VERSION = 'market-calendar-v1' as const;

const DAY_MS = 86_400_000;

export type MarketCalendarGood = {
  /** A commodity name from the definition's goods catalog. */
  readonly commodity: string;
  /** The most an outside buyer pays for one unit, in cents. */
  readonly maxUnitPriceCents: number;
};

export type MarketCalendarCategory = {
  readonly id: string;
  readonly label: string;
  /** Share of festival shoppers/spending assigned to this category, basis points (sum 10000). */
  readonly spendShareBps: number;
  readonly goods: readonly MarketCalendarGood[];
};

export type MarketCalendarFestival = {
  readonly id: string;
  readonly name: string;
  /** Exactly one of lunar or solar date fields is present. */
  readonly lunarMonth?: number;
  readonly lunarDay?: number;
  readonly solarMonth?: number;
  readonly solarDay?: number;
  /** Days before the festival day on which pre-festival demand applies. */
  readonly beforeDays: number;
  /** Days after the festival day on which post-festival demand applies. */
  readonly afterDays: number;
  /** Demand multiplier in the pre-festival window (basis points; 10000 = as usual). */
  readonly beforeDemandBps: number;
  /** Demand multiplier in the post-festival window. */
  readonly afterDemandBps: number;
  /** Outside shoppers per day before the multiplier is applied. */
  readonly baseDailyBuyers: number;
  /** Typical household spending on this festival, cents (a fact residents read, never a charge). */
  readonly typicalHouseholdSpendCents: number;
  readonly categories: readonly MarketCalendarCategory[];
};

export type MarketCalendarTerms = {
  readonly version: typeof MARKET_CALENDAR_VERSION;
  /** Gregorian date of town Day 1, `YYYY-MM-DD` (UTC calendar date). */
  readonly epochDate: string;
  /** Goods outside market-day buyers usually buy and the most they pay per unit. */
  readonly marketGoods: readonly MarketCalendarGood[];
  /** Town clock HH:MM at which market-day outside buyers shop. */
  readonly marketTime: string;
  /** Town clock HH:MM at which festival-window outside buyers shop. */
  readonly festivalTime: string;
  readonly festivals: readonly MarketCalendarFestival[];
};

/** Rule keys a market calendar reads from `gen2.townRules` (town-enacted settings). */
export const MARKET_RULE_KEYS = {
  days: 'market.days',
  stallFee: 'market.stallFee',
  places: 'market.places',
  usualCrowd: 'market.usualDayCrowd',
  crowdMultiplierBps: 'market.crowdMultiplierBps',
} as const;

/** Effective market settings: the calendar's own data plus current town-rule values. */
export type MarketCalendarSchedule = {
  readonly terms: MarketCalendarTerms;
  readonly rules: {
    /** What a market day's lunar date ends in: [1, 4, 7] is 逢一四七, nine days a month; 10 is 逢十. */
    readonly marketLunarDays: readonly number[];
    /** Map places where temporary stalls open on market days. */
    readonly marketPlaces: readonly string[];
    /** Temporary stall fee per market day, cents, paid to the town treasury. */
    readonly stallFeeCents: number;
    /** Outside buyers from outlying villages on an ordinary day. */
    readonly usualDayCrowd: number;
    /** Outside buyers on a market day = usualDayCrowd x crowdMultiplierBps / 10000. */
    readonly marketDayCrowd: number;
  };
};

/** Resolve a market schedule from the definition and the current committed town rules. */
export function marketCalendarScheduleOf(
  definition: Pick<TownDefinition, 'gen2'> | undefined,
  world?: Pick<WorldProjection, 'publicGovernance' | 'townRules'>,
): MarketCalendarSchedule | undefined {
  const terms = definition?.gen2?.marketCalendar;
  const rulesTerms = definition?.gen2?.townRules;
  if (terms === undefined || rulesTerms === undefined) return undefined;
  const values = townRuleValues(rulesTerms, world);
  const lunarDays = values[MARKET_RULE_KEYS.days];
  const stallFee = values[MARKET_RULE_KEYS.stallFee];
  const places = values[MARKET_RULE_KEYS.places];
  const usual = values[MARKET_RULE_KEYS.usualCrowd];
  const multiplier = values[MARKET_RULE_KEYS.crowdMultiplierBps];
  if (
    !Array.isArray(lunarDays) ||
    !(lunarDays as readonly unknown[]).every((n) => Number.isSafeInteger(n)) ||
    !Number.isSafeInteger(stallFee) ||
    !Array.isArray(places) ||
    !(places as readonly unknown[]).every((p) => typeof p === 'string') ||
    !Number.isSafeInteger(usual) ||
    !Number.isSafeInteger(multiplier)
  )
    return undefined;
  const usualDayCrowd = usual as number;
  const marketDayCrowd = Math.round((usualDayCrowd * (multiplier as number)) / 10_000);
  return {
    terms,
    rules: {
      marketLunarDays: [...(lunarDays as readonly number[])],
      marketPlaces: [...(places as readonly string[])],
      stallFeeCents: stallFee as number,
      usualDayCrowd,
      marketDayCrowd,
    },
  };
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 120;
const isPositiveInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const isNonNegativeInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const isCents = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const TIME_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/u;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/u;

/** Days since 1970-01-01 for a proleptic Gregorian civil date (no wall clock, pure arithmetic). */
function daysFromCivil(year: number, month: number, day: number): number {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

function civilFromDays(days: number): {
  readonly year: number;
  readonly month: number;
  readonly day: number;
} {
  const z = days + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor(
    (doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365,
  );
  const y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp + (mp < 10 ? 3 : -9);
  return { year: m <= 2 ? y + 1 : y, month: m, day: d };
}

function parseIsoDate(text: string): number | undefined {
  const match = DATE_RE.exec(text);
  if (match === null) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;
  const ord = daysFromCivil(year, month, day);
  const check = civilFromDays(ord);
  return check.year === year && check.month === month && check.day === day ? ord : undefined;
}

function isoDate(ordinal: number): string {
  const { year, month, day } = civilFromDays(ordinal);
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Fixed Chinese lunar month table for lunar years 2024–2050 (`L` marks a leap month). */
const LUNAR_MONTHS: Readonly<Record<number, readonly string[]>> = {
  2024: [
    '1:29',
    '2:30',
    '3:29',
    '4:29',
    '5:30',
    '6:29',
    '7:30',
    '8:30',
    '9:29',
    '10:30',
    '11:30',
    '12:29',
  ],
  2025: [
    '1:30',
    '2:29',
    '3:30',
    '4:29',
    '5:29',
    '6:30',
    'L6:29',
    '7:30',
    '8:29',
    '9:30',
    '10:30',
    '11:30',
    '12:29',
  ],
  2026: [
    '1:30',
    '2:29',
    '3:30',
    '4:29',
    '5:29',
    '6:30',
    '7:29',
    '8:29',
    '9:30',
    '10:30',
    '11:30',
    '12:30',
  ],
  2027: [
    '1:29',
    '2:30',
    '3:29',
    '4:30',
    '5:29',
    '6:29',
    '7:30',
    '8:29',
    '9:29',
    '10:30',
    '11:30',
    '12:29',
  ],
  2028: [
    '1:30',
    '2:30',
    '3:30',
    '4:29',
    '5:30',
    'L5:29',
    '6:29',
    '7:30',
    '8:29',
    '9:29',
    '10:30',
    '11:30',
    '12:29',
  ],
  2029: [
    '1:30',
    '2:30',
    '3:29',
    '4:30',
    '5:29',
    '6:30',
    '7:29',
    '8:30',
    '9:29',
    '10:29',
    '11:30',
    '12:29',
  ],
  2030: [
    '1:30',
    '2:30',
    '3:29',
    '4:30',
    '5:30',
    '6:29',
    '7:30',
    '8:29',
    '9:30',
    '10:29',
    '11:30',
    '12:29',
  ],
  2031: [
    '1:29',
    '2:30',
    '3:30',
    'L3:29',
    '4:30',
    '5:29',
    '6:30',
    '7:30',
    '8:29',
    '9:30',
    '10:29',
    '11:30',
    '12:29',
  ],
  2032: [
    '1:30',
    '2:29',
    '3:29',
    '4:30',
    '5:29',
    '6:30',
    '7:30',
    '8:29',
    '9:30',
    '10:30',
    '11:29',
    '12:30',
  ],
  2033: [
    '1:29',
    '2:30',
    '3:29',
    '4:29',
    '5:30',
    '6:29',
    '7:30',
    '8:29',
    '9:30',
    '10:30',
    '11:30',
    'L11:29',
    '12:30',
  ],
  2034: [
    '1:29',
    '2:30',
    '3:29',
    '4:29',
    '5:30',
    '6:29',
    '7:30',
    '8:29',
    '9:30',
    '10:30',
    '11:29',
    '12:30',
  ],
  2035: [
    '1:30',
    '2:29',
    '3:30',
    '4:29',
    '5:29',
    '6:30',
    '7:29',
    '8:29',
    '9:30',
    '10:30',
    '11:29',
    '12:30',
  ],
  2036: [
    '1:30',
    '2:30',
    '3:29',
    '4:30',
    '5:29',
    '6:29',
    'L6:30',
    '7:29',
    '8:29',
    '9:30',
    '10:29',
    '11:30',
    '12:30',
  ],
  2037: [
    '1:30',
    '2:30',
    '3:29',
    '4:30',
    '5:29',
    '6:29',
    '7:30',
    '8:29',
    '9:29',
    '10:30',
    '11:29',
    '12:30',
  ],
  2038: [
    '1:30',
    '2:30',
    '3:29',
    '4:30',
    '5:29',
    '6:30',
    '7:29',
    '8:30',
    '9:29',
    '10:29',
    '11:30',
    '12:29',
  ],
  2039: [
    '1:30',
    '2:30',
    '3:29',
    '4:30',
    '5:30',
    'L5:29',
    '6:30',
    '7:29',
    '8:30',
    '9:29',
    '10:30',
    '11:29',
    '12:29',
  ],
  2040: [
    '1:30',
    '2:29',
    '3:30',
    '4:30',
    '5:29',
    '6:30',
    '7:29',
    '8:30',
    '9:30',
    '10:29',
    '11:30',
    '12:29',
  ],
  2041: [
    '1:29',
    '2:30',
    '3:29',
    '4:30',
    '5:29',
    '6:30',
    '7:30',
    '8:29',
    '9:30',
    '10:30',
    '11:29',
    '12:30',
  ],
  2042: [
    '1:29',
    '2:30',
    'L2:29',
    '3:29',
    '4:30',
    '5:29',
    '6:30',
    '7:29',
    '8:30',
    '9:30',
    '10:29',
    '11:30',
    '12:30',
  ],
  2043: [
    '1:29',
    '2:30',
    '3:29',
    '4:29',
    '5:30',
    '6:29',
    '7:29',
    '8:30',
    '9:30',
    '10:29',
    '11:30',
    '12:30',
  ],
  2044: [
    '1:30',
    '2:29',
    '3:30',
    '4:29',
    '5:29',
    '6:30',
    '7:29',
    'L7:29',
    '8:30',
    '9:29',
    '10:30',
    '11:30',
    '12:30',
  ],
  2045: [
    '1:30',
    '2:29',
    '3:30',
    '4:29',
    '5:29',
    '6:30',
    '7:29',
    '8:29',
    '9:30',
    '10:29',
    '11:30',
    '12:30',
  ],
  2046: [
    '1:30',
    '2:29',
    '3:30',
    '4:29',
    '5:30',
    '6:29',
    '7:30',
    '8:29',
    '9:29',
    '10:30',
    '11:29',
    '12:30',
  ],
  2047: [
    '1:30',
    '2:29',
    '3:30',
    '4:30',
    '5:29',
    'L5:30',
    '6:29',
    '7:30',
    '8:29',
    '9:29',
    '10:30',
    '11:29',
    '12:30',
  ],
  2048: [
    '1:29',
    '2:30',
    '3:30',
    '4:29',
    '5:30',
    '6:30',
    '7:29',
    '8:30',
    '9:29',
    '10:29',
    '11:30',
    '12:29',
  ],
  2049: [
    '1:30',
    '2:29',
    '3:30',
    '4:29',
    '5:30',
    '6:30',
    '7:29',
    '8:30',
    '9:30',
    '10:29',
    '11:30',
    '12:29',
  ],
  2050: [
    '1:29',
    '2:30',
    '3:29',
    'L3:30',
    '4:29',
    '5:30',
    '6:29',
    '7:30',
    '8:30',
    '9:29',
    '10:30',
    '11:30',
    '12:29',
  ],
};

const LUNAR_NEW_YEAR = new Map<number, number>([
  [2024, daysFromCivil(2024, 2, 10)],
  [2025, daysFromCivil(2025, 1, 29)],
  [2026, daysFromCivil(2026, 2, 17)],
  [2027, daysFromCivil(2027, 2, 7)],
  [2028, daysFromCivil(2028, 1, 26)],
  [2029, daysFromCivil(2029, 2, 13)],
  [2030, daysFromCivil(2030, 2, 2)],
  [2031, daysFromCivil(2031, 1, 23)],
  [2032, daysFromCivil(2032, 2, 11)],
  [2033, daysFromCivil(2033, 1, 31)],
  [2034, daysFromCivil(2034, 2, 19)],
  [2035, daysFromCivil(2035, 2, 8)],
  [2036, daysFromCivil(2036, 1, 28)],
  [2037, daysFromCivil(2037, 2, 15)],
  [2038, daysFromCivil(2038, 2, 4)],
  [2039, daysFromCivil(2039, 1, 24)],
  [2040, daysFromCivil(2040, 2, 12)],
  [2041, daysFromCivil(2041, 2, 1)],
  [2042, daysFromCivil(2042, 1, 22)],
  [2043, daysFromCivil(2043, 2, 10)],
  [2044, daysFromCivil(2044, 1, 30)],
  [2045, daysFromCivil(2045, 2, 17)],
  [2046, daysFromCivil(2046, 2, 6)],
  [2047, daysFromCivil(2047, 1, 26)],
  [2048, daysFromCivil(2048, 2, 14)],
  [2049, daysFromCivil(2049, 2, 2)],
  [2050, daysFromCivil(2050, 1, 23)],
]);

const MONTH_LABELS = [
  '',
  '正月',
  '二月',
  '三月',
  '四月',
  '五月',
  '六月',
  '七月',
  '八月',
  '九月',
  '十月',
  '冬月',
  '腊月',
] as const;
const DAY_DIGITS = ['十', '一', '二', '三', '四', '五', '六', '七', '八', '九'] as const;

export function lunarDayLabel(day: number): string {
  if (day === 10) return '初十';
  if (day === 20) return '二十';
  if (day === 30) return '三十';
  const tens = Math.floor(day / 10);
  const unit = day % 10;
  if (tens === 0) return `初${DAY_DIGITS[unit]}`;
  if (tens === 1) return `十${DAY_DIGITS[unit]}`;
  if (tens === 2) return `廿${DAY_DIGITS[unit]}`;
  return `三${DAY_DIGITS[unit]}`;
}

export type LunarDate = {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly isLeapMonth: boolean;
  readonly monthLabel: string;
  readonly dayLabel: string;
  /** e.g. `腊月初二` or `闰六月初一`. */
  readonly text: string;
};

type LunarMonth = { readonly month: number; readonly days: number; readonly isLeapMonth: boolean };
const LUNAR_YEARS: ReadonlyMap<number, readonly LunarMonth[]> = new Map(
  Object.entries(LUNAR_MONTHS).map(([year, months]) => [
    Number(year),
    months.map((entry) => {
      const isLeapMonth = entry.startsWith('L');
      const [month, days] = (isLeapMonth ? entry.slice(1) : entry).split(':').map(Number);
      return { month: month!, days: days!, isLeapMonth };
    }),
  ]),
);

/** Lunar date for a Gregorian ordinal day, or `undefined` outside the fixed 2024–2050 table. */
export function lunarDateOfOrdinal(ordinal: number): LunarDate | undefined {
  let year: number | undefined;
  for (const [candidate, start] of LUNAR_NEW_YEAR) {
    if (candidate < 2050 && ordinal >= start && ordinal < LUNAR_NEW_YEAR.get(candidate + 1)!) {
      year = candidate;
      break;
    }
    if (candidate === 2050 && ordinal >= start) {
      year = candidate;
      break;
    }
  }
  if (year === undefined) return undefined;
  let remaining = ordinal - LUNAR_NEW_YEAR.get(year)!;
  for (const { month, days, isLeapMonth } of LUNAR_YEARS.get(year) ?? []) {
    if (remaining < days) {
      const day = remaining + 1;
      const monthLabel = MONTH_LABELS[month] ?? `${month}月`;
      const dayLabel = lunarDayLabel(day);
      return {
        year,
        month,
        day,
        isLeapMonth,
        monthLabel,
        dayLabel,
        text: `${isLeapMonth ? '闰' : ''}${monthLabel}${dayLabel}`,
      };
    }
    remaining -= days;
  }
  return undefined;
}

/** The lunar date of a town day index (day 0 is town Day 1). */
export function lunarDateOnDayIndex(
  terms: Pick<MarketCalendarTerms, 'epochDate'>,
  dayIndex: number,
): LunarDate | undefined {
  const epoch = parseIsoDate(terms.epochDate);
  if (epoch === undefined) return undefined;
  return lunarDateOfOrdinal(epoch + dayIndex);
}

/** The Gregorian solar date (`YYYY-MM-DD`) of a town day index. */
export function solarDateOnDayIndex(
  terms: Pick<MarketCalendarTerms, 'epochDate'>,
  dayIndex: number,
): string | undefined {
  const epoch = parseIsoDate(terms.epochDate);
  return epoch === undefined ? undefined : isoDate(epoch + dayIndex);
}

/** Whether a town day index is a market day under the terms' lunar days. */
export function isMarketDayIndex(
  schedule: Pick<MarketCalendarSchedule, 'terms' | 'rules'>,
  dayIndex: number,
): boolean {
  const lunar = lunarDateOnDayIndex(schedule.terms, dayIndex);
  return (
    lunar !== undefined &&
    schedule.rules.marketLunarDays.some((day) => (lunar.day - day) % 10 === 0)
  );
}

/** Occurrence ordinal of one festival in a lunar/solar year. */
function festivalOrdinalInYear(festival: MarketCalendarFestival, year: number): number | undefined {
  if (festival.lunarMonth !== undefined && festival.lunarDay !== undefined) {
    const start = LUNAR_NEW_YEAR.get(year);
    const months = LUNAR_YEARS.get(year);
    if (start === undefined || months === undefined) return undefined;
    let offset = 0;
    for (const { month, days, isLeapMonth } of months) {
      // A leap month still advances the lunar year's offset, even though festivals name the
      // ordinary month rather than the leap one.
      if (!isLeapMonth && month === festival.lunarMonth) {
        if (festival.lunarDay < 1 || festival.lunarDay > days) return undefined;
        return start + offset + festival.lunarDay - 1;
      }
      offset += days;
    }
    return undefined;
  }
  if (festival.solarMonth !== undefined && festival.solarDay !== undefined) {
    const ord = daysFromCivil(year, festival.solarMonth, festival.solarDay);
    const check = civilFromDays(ord);
    return check.year === year &&
      check.month === festival.solarMonth &&
      check.day === festival.solarDay
      ? ord
      : undefined;
  }
  return undefined;
}

export type FestivalPhase = 'before' | 'day' | 'after' | 'upcoming';

export type FestivalDemandState = {
  readonly festivalId: string;
  readonly name: string;
  readonly phase: FestivalPhase;
  readonly dateSolar: string;
  readonly dateLunar: string;
  readonly daysUntil: number;
  /** Festival ordinal minus today: positive before the festival, 0 on the day, negative after. */
  readonly dayOffset: number;
  readonly demandMultiplierBps: number;
  readonly shoppersPerDay: number;
  readonly typicalHouseholdSpendCents: number;
  readonly categories: readonly {
    readonly id: string;
    readonly label: string;
    readonly spendShareBps: number;
    readonly goods: readonly string[];
  }[];
};

export type FestivalCalendarFacts = {
  readonly active: readonly FestivalDemandState[];
  readonly next: FestivalDemandState | undefined;
};

/** Festival demand windows around `dayIndex`: currently active ones and the next upcoming one. */
export function festivalFactsOnDayIndex(
  terms: Pick<MarketCalendarTerms, 'epochDate' | 'festivals'>,
  dayIndex: number,
): FestivalCalendarFacts {
  const epoch = parseIsoDate(terms.epochDate);
  if (epoch === undefined) return { active: [], next: undefined };
  const today = epoch + dayIndex;
  const active: FestivalDemandState[] = [];
  let next: FestivalDemandState | undefined;
  const categoryView = (festival: MarketCalendarFestival) =>
    festival.categories.map((category) => ({
      id: category.id,
      label: category.label,
      spendShareBps: category.spendShareBps,
      goods: category.goods.map((good) => good.commodity),
    }));
  for (const festival of terms.festivals) {
    let foundActive: FestivalDemandState | undefined;
    let nextCandidate: FestivalDemandState | undefined;
    for (let year = 2024; year <= 2050; year += 1) {
      const occ = festivalOrdinalInYear(festival, year);
      if (occ === undefined) continue;
      const diff = occ - today;
      const inBefore = diff >= 0 && diff <= festival.beforeDays;
      const inAfter = diff < 0 && -diff <= festival.afterDays;
      if (inBefore || inAfter) {
        const phase: FestivalPhase = diff > 0 ? 'before' : diff === 0 ? 'day' : 'after';
        const multiplier = phase === 'after' ? festival.afterDemandBps : festival.beforeDemandBps;
        const state: FestivalDemandState = {
          festivalId: festival.id,
          name: festival.name,
          phase,
          dateSolar: isoDate(occ),
          dateLunar: lunarDateOfOrdinal(occ)?.text ?? '',
          daysUntil: Math.max(0, diff),
          dayOffset: diff,
          demandMultiplierBps: multiplier,
          shoppersPerDay: Math.round((festival.baseDailyBuyers * multiplier) / 10_000),
          typicalHouseholdSpendCents: festival.typicalHouseholdSpendCents,
          categories: categoryView(festival),
        };
        if (foundActive === undefined || Math.abs(diff) < Math.abs(foundActive.dayOffset)) {
          foundActive = state;
        }
      }
      if (diff > 0 && !inBefore) {
        const upcoming: FestivalDemandState = {
          festivalId: festival.id,
          name: festival.name,
          phase: 'upcoming',
          dateSolar: isoDate(occ),
          dateLunar: lunarDateOfOrdinal(occ)?.text ?? '',
          daysUntil: diff,
          dayOffset: diff,
          demandMultiplierBps: 10_000,
          shoppersPerDay: 0,
          typicalHouseholdSpendCents: festival.typicalHouseholdSpendCents,
          categories: categoryView(festival),
        };
        if (nextCandidate === undefined || diff < nextCandidate.daysUntil) nextCandidate = upcoming;
      }
      if (diff < -400 && nextCandidate !== undefined) break;
    }
    if (foundActive !== undefined) active.push(foundActive);
    if (
      nextCandidate !== undefined &&
      (next === undefined || nextCandidate.daysUntil < next.daysUntil)
    )
      next = nextCandidate;
  }
  active.sort(
    (a, b) =>
      Math.abs(a.dayOffset) - Math.abs(b.dayOffset) ||
      a.festivalId.localeCompare(b.festivalId, 'en'),
  );
  return { active, next };
}

const MARKET_DAYS_AHEAD = 4;

/** The next few market days after a town day index, the soonest first. */
function marketDaysAfter(
  schedule: MarketCalendarSchedule,
  dayIndex: number,
): MarketDayFacts['nextMarketDays'] {
  const next: MarketDayFacts['nextMarketDays'][number][] = [];
  // Any day of the ten comes round within a lunar month and ten days.
  for (let offset = 1; offset <= 40 && next.length < MARKET_DAYS_AHEAD; offset += 1) {
    const lunar = lunarDateOnDayIndex(schedule.terms, dayIndex + offset);
    if (lunar === undefined || !isMarketDayIndex(schedule, dayIndex + offset)) continue;
    next.push({
      dayIndex: dayIndex + offset,
      dayNumber: dayIndex + offset + 1,
      lunarText: lunar.text,
      daysUntil: offset,
    });
  }
  return next;
}

export type MarketDayFacts = {
  readonly dayIndex: number;
  readonly dayNumber: number;
  readonly solarDate: string;
  readonly lunar: LunarDate;
  readonly lunarText: string;
  readonly isMarketDay: boolean;
  /** The next few after today, the soonest first. */
  readonly nextMarketDays: readonly {
    readonly dayIndex: number;
    readonly dayNumber: number;
    readonly lunarText: string;
    readonly daysUntil: number;
  }[];
  readonly marketPlaces: readonly string[];
  readonly stallFeeCents: number;
  readonly usualDayCrowd: number;
  readonly marketDayCrowd: number;
  readonly festival: FestivalCalendarFacts;
};

/** Today's lunar/market/festival facts for a town clock instant. */
export function marketDayFactsAt(
  schedule: MarketCalendarSchedule,
  atMs: number,
  dayLengthMs: number,
): MarketDayFacts | undefined {
  const terms = schedule.terms;
  if (!Number.isFinite(atMs) || atMs < 0 || !(dayLengthMs > 0)) return undefined;
  const dayIndex = Math.floor(atMs / dayLengthMs);
  const solarDate = solarDateOnDayIndex(terms, dayIndex);
  const lunar = lunarDateOnDayIndex(terms, dayIndex);
  if (solarDate === undefined || lunar === undefined) return undefined;
  const isMarketDay = isMarketDayIndex(schedule, dayIndex);
  return {
    dayIndex,
    dayNumber: dayIndex + 1,
    solarDate,
    lunar,
    lunarText: lunar.text,
    isMarketDay,
    nextMarketDays: marketDaysAfter(schedule, dayIndex),
    marketPlaces: schedule.rules.marketPlaces,
    stallFeeCents: schedule.rules.stallFeeCents,
    usualDayCrowd: schedule.rules.usualDayCrowd,
    marketDayCrowd: schedule.rules.marketDayCrowd,
    festival: festivalFactsOnDayIndex(terms, dayIndex),
  };
}

/** Milliseconds into a town day for an HH:MM town-clock time (fraction of the town day). */
export function townClockMinuteAt(
  at: string,
  dayIndex: number,
  dayLengthMs: number = DAY_MS,
): number | undefined {
  if (!TIME_RE.test(at)) return undefined;
  const minute = Number(at.slice(0, 2)) * 60 + Number(at.slice(3, 5));
  return dayIndex * dayLengthMs + Math.round((minute / 1440) * dayLengthMs);
}

/** Deterministic category allocation of `buyers` across spend shares (largest remainder). */
export function allocateBuyersByShare(
  buyers: number,
  shares: readonly { readonly id: string; readonly spendShareBps: number }[],
): readonly { readonly id: string; readonly buyers: number }[] {
  if (!(buyers > 0) || shares.length === 0) return [];
  const total = shares.reduce((sum, share) => sum + share.spendShareBps, 0);
  if (!(total > 0)) return [];
  const raw = shares.map((share) => ({
    id: share.id,
    exact: (buyers * share.spendShareBps) / total,
    buyers: Math.floor((buyers * share.spendShareBps) / total),
    share: share.spendShareBps,
  }));
  let left = buyers - raw.reduce((sum, entry) => sum + entry.buyers, 0);
  const byRemainder = [...raw].sort(
    (a, b) =>
      b.exact - Math.floor(b.exact) - (a.exact - Math.floor(a.exact)) ||
      b.share - a.share ||
      a.id.localeCompare(b.id, 'en'),
  );
  for (const entry of byRemainder) {
    if (left <= 0) break;
    entry.buyers += 1;
    left -= 1;
  }
  return raw.map((entry) => ({ id: entry.id, buyers: entry.buyers }));
}

export function marketCalendarGoods(terms: MarketCalendarTerms | undefined): string[] {
  if (terms === undefined) return [];
  return [
    ...new Set([
      ...terms.marketGoods.map((good) => good.commodity),
      ...terms.festivals.flatMap((festival) =>
        festival.categories.flatMap((category) => category.goods.map((good) => good.commodity)),
      ),
    ]),
  ];
}

export function assertMarketCalendarTerms(
  terms: MarketCalendarTerms,
  goodNames?: ReadonlySet<string>,
): void {
  const fail = (detail: string): never => {
    throw Error(`market-calendar:${detail}`);
  };
  if (!isRecord(terms)) fail('shape');
  if (terms.version !== MARKET_CALENDAR_VERSION) fail('version');
  if (parseIsoDate(terms.epochDate) === undefined) fail('epoch-date');
  const epoch = parseIsoDate(terms.epochDate)!;
  if (!TIME_RE.test(terms.marketTime)) fail('market-time');
  if (!TIME_RE.test(terms.festivalTime)) fail('festival-time');
  const checkGoods = (goods: readonly MarketCalendarGood[], path: string) => {
    if (!Array.isArray(goods) || goods.length === 0) fail(`${path}:goods`);
    const seen = new Set<string>();
    for (const good of goods) {
      if (!isName(good.commodity)) fail(`${path}:commodity`);
      if (seen.has(good.commodity)) fail(`${path}:duplicate:${good.commodity}`);
      seen.add(good.commodity);
      if (!isPositiveInt(good.maxUnitPriceCents)) fail(`${path}:max-unit-price:${good.commodity}`);
      if (goodNames !== undefined && !goodNames.has(good.commodity))
        fail(`${path}:unknown-good:${good.commodity}`);
    }
  };
  checkGoods(terms.marketGoods, 'market');
  if (!Array.isArray(terms.festivals) || terms.festivals.length === 0) fail('festivals');
  const festivalIds = new Set<string>();
  for (const festival of terms.festivals) {
    if (!isName(festival.id)) fail('festival-id');
    if (festivalIds.has(festival.id)) fail(`festival-duplicate:${festival.id}`);
    festivalIds.add(festival.id);
    if (!isName(festival.name)) fail(`festival-name:${festival.id}`);
    const lunar = festival.lunarMonth !== undefined || festival.lunarDay !== undefined;
    const solar = festival.solarMonth !== undefined || festival.solarDay !== undefined;
    if (lunar === solar) fail(`festival-date-kind:${festival.id}`);
    if (lunar) {
      if (!isPositiveInt(festival.lunarMonth) || festival.lunarMonth > 12)
        fail(`festival-lunar-month:${festival.id}`);
      if (!isPositiveInt(festival.lunarDay) || festival.lunarDay > 30)
        fail(`festival-lunar-day:${festival.id}`);
      // Every year of the fixed table must be able to place this festival.
      for (let year = 2024; year <= 2050; year += 1)
        if (festivalOrdinalInYear(festival, year) === undefined)
          fail(`festival-lunar-date-invalid:${festival.id}:${year}`);
    } else {
      if (!isPositiveInt(festival.solarMonth) || festival.solarMonth > 12)
        fail(`festival-solar-month:${festival.id}`);
      if (!isPositiveInt(festival.solarDay) || festival.solarDay > 31)
        fail(`festival-solar-day:${festival.id}`);
    }
    if (!isNonNegativeInt(festival.beforeDays)) fail(`festival-before-days:${festival.id}`);
    if (!isNonNegativeInt(festival.afterDays)) fail(`festival-after-days:${festival.id}`);
    if (!isPositiveInt(festival.beforeDemandBps)) fail(`festival-before-demand:${festival.id}`);
    if (!isPositiveInt(festival.afterDemandBps)) fail(`festival-after-demand:${festival.id}`);
    if (!isNonNegativeInt(festival.baseDailyBuyers)) fail(`festival-buyers:${festival.id}`);
    if (!isCents(festival.typicalHouseholdSpendCents)) fail(`festival-spend:${festival.id}`);
    if (!Array.isArray(festival.categories) || festival.categories.length === 0)
      fail(`festival-categories:${festival.id}`);
    let shareSum = 0;
    const categoryIds = new Set<string>();
    for (const category of festival.categories) {
      if (!isName(category.id)) fail(`festival-category-id:${festival.id}`);
      if (categoryIds.has(category.id)) fail(`festival-category-duplicate:${category.id}`);
      categoryIds.add(category.id);
      if (!isName(category.label)) fail(`festival-category-label:${category.id}`);
      if (!isPositiveInt(category.spendShareBps)) fail(`festival-category-share:${category.id}`);
      shareSum += category.spendShareBps;
      checkGoods(category.goods, `festival:${festival.id}:${category.id}`);
    }
    if (shareSum !== 10_000) fail(`festival-category-shares:${festival.id}:${shareSum}`);
  }
  // The table must cover the idle range a definition claims.
  if (epoch + 365 * 20 > daysFromCivil(2050, 12, 31)) fail('epoch-range');
}

// ---------------------------------------------------------------------------------------------
// Market stalls and market/festival crowd records (projection sidecar)
// ---------------------------------------------------------------------------------------------

export const MARKET_STALL_EVENT_VERSION = 'market-stall-v1' as const;

export type MarketStallRecord = {
  readonly stallId: string;
  readonly sellerId: string;
  /** The firm that paid the fee; absent: the seller did. */
  readonly asEnterpriseId?: string;
  readonly placeId: string;
  readonly dayIndex: number;
  readonly openedAt: number;
  readonly validUntil: number;
  readonly feeCents: number;
  readonly transaction?: AccountingTransaction;
};

export type MarketCrowdRecord = {
  readonly dayIndex: number;
  readonly at: number;
  readonly channel: 'market-day' | 'festival';
  readonly expectedBuyers: number;
  readonly servedQuantity: number;
  readonly festivalId?: string;
  readonly demandMultiplierBps?: number;
};

export type MarketDayState = {
  readonly stalls: Readonly<Record<string, MarketStallRecord>>;
  readonly crowd: readonly MarketCrowdRecord[];
};

export type MarketStallOpenedPayload = {
  readonly policyVersion: typeof MARKET_STALL_EVENT_VERSION;
  readonly stall: MarketStallRecord;
};

export function readMarketDayState(projection: object): MarketDayState | undefined {
  return (projection as { readonly marketDay?: MarketDayState }).marketDay;
}

export function hasActiveMarketStall(
  projection: object,
  sellerId: string,
  placeId: string,
  at: number,
): boolean {
  const state = readMarketDayState(projection);
  if (state === undefined) return false;
  return Object.values(state.stalls).some(
    (stall) =>
      stall.sellerId === sellerId &&
      stall.placeId === placeId &&
      stall.openedAt <= at &&
      at < stall.validUntil,
  );
}

/** The stalls a market day carries over: past-day records are pruned from the sidecar. */
export function withMarketStall(projection: object, stall: MarketStallRecord): object {
  const state = readMarketDayState(projection);
  const stalls = Object.fromEntries(
    Object.entries(state?.stalls ?? {}).filter(
      ([, existing]) => existing.validUntil > stall.openedAt,
    ),
  );
  return {
    ...(projection as Record<string, unknown>),
    marketDay: {
      stalls: { ...stalls, [stall.stallId]: stall },
      crowd: state?.crowd ?? [],
    },
  };
}

/** Append one market/festival crowd fact, keeping the sidecar bounded to the last 7 town days. */
export function recordMarketCrowd(projection: object, record: MarketCrowdRecord): object {
  const state = readMarketDayState(projection);
  const crowd = [
    ...(state?.crowd ?? []).filter((entry) => entry.dayIndex > record.dayIndex - 7),
    record,
  ];
  return {
    ...(projection as Record<string, unknown>),
    marketDay: {
      stalls: state?.stalls ?? {},
      crowd,
    },
  };
}

/** Today's and yesterday's market-day/festival outside-buyer figures from committed facts. */
export function marketCrowdAt(
  projection: object,
  dayIndex: number,
): {
  readonly today: {
    readonly marketDayExpected: number;
    readonly marketDayServed: number;
    readonly festivalExpected: number;
    readonly festivalServed: number;
  };
  readonly yesterday: {
    readonly marketDayExpected: number;
    readonly marketDayServed: number;
    readonly festivalExpected: number;
    readonly festivalServed: number;
  };
} {
  const crowd = readMarketDayState(projection)?.crowd ?? [];
  const read = (day: number) => {
    const entries = crowd.filter((entry) => entry.dayIndex === day);
    const sum = (
      channel: MarketCrowdRecord['channel'],
      field: 'expectedBuyers' | 'servedQuantity',
    ) =>
      entries
        .filter((entry) => entry.channel === channel)
        .reduce((total, entry) => total + entry[field], 0);
    return {
      marketDayExpected: sum('market-day', 'expectedBuyers'),
      marketDayServed: sum('market-day', 'servedQuantity'),
      festivalExpected: sum('festival', 'expectedBuyers'),
      festivalServed: sum('festival', 'servedQuantity'),
    };
  };
  return { today: read(dayIndex), yesterday: read(dayIndex - 1) };
}

/** The next town midnight after `atMs` (for a one-market-day stall pass). */
export function nextTownMidnight(atMs: number, dayLengthMs: number = DAY_MS): number {
  const dayIndex = Math.floor(atMs / dayLengthMs);
  return (dayIndex + 1) * dayLengthMs;
}

export type MarketStallPlan =
  | {
      readonly accepted: true;
      readonly event: Extract<WorldEvent, { readonly type: 'MarketStallOpened' }>;
    }
  | { readonly accepted: false; readonly reason: RefusalReason };

/**
 * Open one temporary stall at a market place on a market day: the seller is standing there, has no
 * already-active stall there, and pays the town's stall fee into the treasury (a balanced transfer,
 * money supply unchanged). What to sell and at what price is the seller's own later offer.
 */
export function planMarketStallOpen(input: {
  readonly projection: object & {
    readonly clock: { readonly now: number };
    readonly agents: Readonly<
      Record<string, { readonly balance: number; readonly locationId: string | null }>
    >;
    readonly treasury?: number;
  };
  readonly schedule: MarketCalendarSchedule;
  readonly actorId: string;
  /** The firm whose stall it is: it pays the fee. That they may act for it is checked before. */
  readonly firm?: { readonly enterpriseId: string; readonly balance: number };
  readonly placeId: string;
  readonly dayIndex: number;
  readonly atMs: number;
  readonly dayLengthMs: number;
  readonly requestId: string;
  readonly simulationId: string;
  readonly nextSequence: number;
}): MarketStallPlan {
  const { projection: w, schedule } = input;
  const rules = schedule.rules;
  // The day first: nobody is sent to the market on a day it is not held.
  if (!isMarketDayIndex(schedule, input.dayIndex))
    return {
      accepted: false,
      reason: refusal('market:not-a-market-day', {
        next: marketDaysAfter(schedule, input.dayIndex).map(({ dayNumber }) => dayNumber),
      }),
    };
  if (!rules.marketPlaces.includes(input.placeId))
    return {
      accepted: false,
      reason: refusal('market:not-a-market-place', { placeIds: rules.marketPlaces }),
    };
  const agent = w.agents[input.actorId];
  if (agent === undefined) return { accepted: false, reason: 'market:unknown-resident' };
  if (agent.locationId !== input.placeId)
    return { accepted: false, reason: refusal('market:not-at-place', { placeId: input.placeId }) };
  if (hasActiveMarketStall(w, input.actorId, input.placeId, input.atMs))
    return { accepted: false, reason: refusal('market:stall-already-open') };
  const feeCents = roundCents(rules.stallFeeCents);
  const { firm } = input;
  if ((firm ?? agent).balance < feeCents)
    return { accepted: false, reason: refusal('market:insufficient-funds') };
  const validUntil = nextTownMidnight(input.atMs, input.dayLengthMs);
  if (!(validUntil > input.atMs))
    return { accepted: false, reason: refusal('market:stall-window') };
  if (feeCents > 0 && w.treasury === undefined)
    return { accepted: false, reason: 'market:treasury-missing' };
  const transaction =
    feeCents > 0
      ? createMoneyTransfer({
          transactionId: `${input.requestId}:market-stall-fee`,
          reason: 'market-stall-fee',
          from:
            firm === undefined
              ? economicAccount('agent', input.actorId)
              : economicAccount('enterprise', firm.enterpriseId),
          to: economicAccount('treasury', 'public-treasury'),
          amount: feeCents,
        })
      : undefined;
  const stall: MarketStallRecord = {
    stallId: input.requestId,
    sellerId: input.actorId,
    ...(firm === undefined ? {} : { asEnterpriseId: firm.enterpriseId }),
    placeId: input.placeId,
    dayIndex: input.dayIndex,
    openedAt: input.atMs,
    validUntil,
    feeCents,
    ...(transaction === undefined ? {} : { transaction }),
  };
  // eslint-disable-next-line no-restricted-syntax -- validated MarketStallOpened envelope boundary.
  const event = createEventEnvelope({
    id: `${input.requestId}:market-stall`,
    simulationId: input.simulationId,
    commandId: input.requestId,
    type: 'MarketStallOpened',
    occurredAt: input.atMs,
    sequence: input.nextSequence,
    payload: { policyVersion: MARKET_STALL_EVENT_VERSION, stall },
  }) as unknown as Extract<WorldEvent, { readonly type: 'MarketStallOpened' }>;
  return { accepted: true, event };
}

/** Applies `MarketStallOpened`: re-checks the treasury transfer on the pre-state and adds the pass. */
export function applyMarketDayEvent(
  w: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (event.type !== 'MarketStallOpened') return undefined;
  const projection = w;
  const p = event.payload;
  const stall = p.stall;
  if (p.policyVersion !== MARKET_STALL_EVENT_VERSION) throw Error('market-stall-policy-mismatch');
  if (
    stall.openedAt !== event.occurredAt ||
    stall.openedAt !== projection.clock.now ||
    !Number.isSafeInteger(stall.dayIndex) ||
    stall.dayIndex < 0 ||
    !Number.isSafeInteger(stall.validUntil) ||
    stall.validUntil <= stall.openedAt ||
    !isCents(stall.feeCents)
  )
    throw Error('market-stall-proof-mismatch');
  const agent = projection.agents[stall.sellerId];
  const firm =
    stall.asEnterpriseId === undefined ? undefined : projection.enterprises[stall.asEnterpriseId];
  const payer = stall.asEnterpriseId === undefined ? agent : firm;
  if (agent === undefined || payer === undefined || payer.balance < stall.feeCents)
    throw Error('market-stall-balance-mismatch');
  if (stall.feeCents > 0) {
    if (stall.transaction === undefined || projection.treasury === undefined)
      throw Error('market-stall-transaction-missing');
    assertMoneySupplyDelta({ transaction: stall.transaction, moneySupplyDelta: 0 });
    const [debit, credit] = stall.transaction.entries;
    if (
      stall.transaction.entries.length !== 2 ||
      debit?.account.accountId !==
        (firm === undefined ? `agent:${stall.sellerId}` : `enterprise:${firm.enterpriseId}`) ||
      debit.amount !== -stall.feeCents ||
      credit?.account.accountId !== 'treasury:public-treasury' ||
      credit.amount !== stall.feeCents
    )
      throw Error('market-stall-fee-proof-mismatch');
  } else if (stall.transaction !== undefined) {
    throw Error('market-stall-zero-fee-transaction');
  }
  const state = readMarketDayState(projection);
  if (state?.stalls[stall.stallId] !== undefined) throw Error('market-stall-duplicate');
  const paidProjection: object = {
    ...projection,
    ...(firm === undefined
      ? {
          agents: {
            ...projection.agents,
            [stall.sellerId]: { ...agent, balance: agent.balance - stall.feeCents },
          },
        }
      : {
          enterprises: {
            ...projection.enterprises,
            [firm.enterpriseId]: applyEnterpriseCommerceCash(firm, -stall.feeCents, 'running'),
          },
        }),
    ...(stall.feeCents > 0 ? { treasury: (projection.treasury ?? 0) + stall.feeCents } : {}),
  };
  return withMarketStall(paidProjection, stall) as WorldProjection;
}
