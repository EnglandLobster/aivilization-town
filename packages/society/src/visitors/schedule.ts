/**
 * `visitors-v1` seasonal arrival schedule (Track V, RFC §4 D10).
 *
 * A visitor does not decide to exist: the definition gives an external seasonal calendar and the
 * same seed produces the same visits byte for byte. The generator takes the seed and the calendar
 * as arguments, reads no clock and draws no runtime randomness, so a replay regenerates the exact
 * arrivals. A season only says how many passer-by arrive, for how long and when; where they go,
 * what they eat and whether they review is the visitor's own judgement (never matched here).
 */

export const VISITOR_CALENDAR_VERSION = 'visitor-calendar-v1' as const;
export type VisitorCalendarVersion = typeof VISITOR_CALENDAR_VERSION;

/** One season's external arrival rate. Days are whole simulation days from the town epoch. */
export type VisitorSeasonRule = {
  readonly seasonId: string;
  /** First day (inclusive) the rule applies to. */
  readonly firstDay: number;
  /** Last day (inclusive) the rule applies to. */
  readonly lastDay: number;
  /** Whole arrivals per day; zero is a quiet season. */
  readonly dailyArrivals: number;
  /** Whole days a visitor stays; the departure is `stayDays` days after the arrival. */
  readonly stayDays: number;
  /** Minute of the simulation day the first arrival lands at; jitter stays inside the same day. */
  readonly arrivalMinuteOfDay: number;
};

export type SeasonalVisitorCalendar = {
  readonly version: VisitorCalendarVersion;
  readonly dayLengthMs: number;
  readonly rules: readonly VisitorSeasonRule[];
};

export type PlannedVisitorVisit = {
  readonly visitorId: string;
  readonly seasonId: string;
  readonly arrivesAt: number;
  readonly leavesAt: number;
};

const DAY_MS_DEFAULT = 86_400_000;
const MINUTE_MS = 60_000;

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isDay = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** FNV-1a over stable text; a small, pure, auditable draw (no `Math.random`). */
function hash(text: string): number {
  let value = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 0x01000193);
  }
  return value >>> 0;
}

/** Deterministic jitter in `[0, 30)` minutes from the seed and the visit's stable key. */
function jitterMinutes(seed: string, key: string): number {
  return hash(`${seed}:${key}`) % 30;
}

/** Throws `invalid-visitor-calendar:<detail>`. */
export function assertSeasonalVisitorCalendar(calendar: SeasonalVisitorCalendar): void {
  if (calendar === null || typeof calendar !== 'object' || Array.isArray(calendar))
    throw new Error('invalid-visitor-calendar:shape');
  if (calendar.version !== VISITOR_CALENDAR_VERSION)
    throw new Error(`invalid-visitor-calendar:version:${String(calendar.version)}`);
  if (!isDay(calendar.dayLengthMs) || calendar.dayLengthMs === 0)
    throw new Error('invalid-visitor-calendar:day-length');
  const rules: readonly VisitorSeasonRule[] = calendar.rules;
  if (!Array.isArray(rules)) throw new Error('invalid-visitor-calendar:rules');
  const seasons = new Set<string>();
  for (const rule of calendar.rules) {
    if (rule === null || typeof rule !== 'object') throw new Error('invalid-visitor-calendar:rule');
    if (!isName(rule.seasonId) || seasons.has(rule.seasonId))
      throw new Error(`invalid-visitor-calendar:season:${String(rule.seasonId)}`);
    seasons.add(rule.seasonId);
    if (!isDay(rule.firstDay) || !isDay(rule.lastDay) || rule.lastDay < rule.firstDay)
      throw new Error(`invalid-visitor-calendar:window:${rule.seasonId}`);
    if (!isDay(rule.dailyArrivals))
      throw new Error(`invalid-visitor-calendar:arrivals:${rule.seasonId}`);
    if (!isDay(rule.stayDays) || rule.stayDays === 0)
      throw new Error(`invalid-visitor-calendar:stay:${rule.seasonId}`);
    if (!isDay(rule.arrivalMinuteOfDay) || rule.arrivalMinuteOfDay >= 1_440)
      throw new Error(`invalid-visitor-calendar:minute:${rule.seasonId}`);
  }
}

/**
 * The visits the calendar produces in the whole-day window `[fromDay, toDay]`, ascending by arrival
 * and then id. Two calls with the same seed and calendar are equal; a different seed moves the
 * stable jitter but never the count, the season or the stay length.
 */
export function planSeasonVisits(input: {
  readonly calendar: SeasonalVisitorCalendar;
  readonly seed: string;
  readonly fromDay: number;
  readonly toDay: number;
  readonly idPrefix?: string;
}): readonly PlannedVisitorVisit[] {
  assertSeasonalVisitorCalendar(input.calendar);
  if (typeof input.seed !== 'string' || input.seed.length === 0)
    throw new Error('invalid-visitor-calendar:seed');
  if (!isDay(input.fromDay) || !isDay(input.toDay) || input.toDay < input.fromDay)
    throw new Error('invalid-visitor-calendar:range');
  const dayMs = input.calendar.dayLengthMs;
  const prefix = input.idPrefix ?? 'visitor';
  const visits: PlannedVisitorVisit[] = [];
  let ordinal = 0;
  for (const rule of input.calendar.rules) {
    for (let day = Math.max(rule.firstDay, input.fromDay); day <= rule.lastDay; day += 1) {
      if (day > input.toDay) break;
      for (let slot = 0; slot < rule.dailyArrivals; slot += 1) {
        const id = `${prefix}-${String(ordinal).padStart(4, '0')}`;
        const key = `${rule.seasonId}:${day}:${slot}`;
        const arrivesAt =
          day * dayMs +
          rule.arrivalMinuteOfDay * MINUTE_MS +
          jitterMinutes(input.seed, key) * MINUTE_MS;
        visits.push({
          visitorId: id,
          seasonId: rule.seasonId,
          arrivesAt,
          leavesAt: arrivesAt + rule.stayDays * dayMs,
        });
        ordinal += 1;
      }
    }
  }
  visits.sort((left, right) =>
    left.arrivesAt === right.arrivesAt
      ? left.visitorId.localeCompare(right.visitorId)
      : left.arrivesAt - right.arrivesAt,
  );
  return visits;
}

/** The default calendar used by the county-v2 policy; values are definition data, not mechanism. */
export const DEFAULT_VISITOR_CALENDAR: SeasonalVisitorCalendar = {
  version: VISITOR_CALENDAR_VERSION,
  dayLengthMs: DAY_MS_DEFAULT,
  rules: [
    {
      seasonId: 'spring-market',
      firstDay: 0,
      lastDay: 30,
      dailyArrivals: 1,
      stayDays: 2,
      arrivalMinuteOfDay: 8 * 60,
    },
  ],
};
