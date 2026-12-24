/**
 * `human-units-v1` (gen2): the one boundary port where residents read and write money, rates,
 * durations and times. Inside, every domain keeps its own unit (money in whole cents everywhere,
 * `money-cents-v1`; rates in basis points, times and durations in simulated milliseconds); a
 * resident sees and writes 元 with two decimals, %, hours and days, and "第 N 天 HH:MM". The money
 * parameters of the typed tools are read in 元 for every town by `residentMoney.ts`.
 */
import { yuanForDisplay } from '@aivilization/economy';
import { formatTownClock, parseTownClock } from '@aivilization/society';

const YUAN =
  /^\s*[¥￥]?\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)\s*(?:元|块|元钱|人民币|yuan|CNY)?\s*(?:整)?\s*$/iu;

/** A simple Chinese numeral (一 … 九千九百九十九), e.g. 三, 十五, 一百二十, 两千五. */
const CN_DIGITS: Readonly<Record<string, number>> = {
  零: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};
function chineseNumber(text: string): number | undefined {
  if (!/^[零一二两三四五六七八九十百千]+$/u.test(text)) return undefined;
  let total = 0;
  let section = 0;
  let digit = 0;
  for (const ch of text) {
    const d = CN_DIGITS[ch];
    if (d !== undefined) {
      digit = d;
      continue;
    }
    const unit = ch === '十' ? 10 : ch === '百' ? 100 : 1000;
    if (unit === 10 && section === 0 && digit === 0) digit = 1;
    section += (digit === 0 ? 1 : digit) * unit;
    digit = 0;
  }
  total += section + digit;
  return total > 0 ? total : undefined;
}
/**
 * A rate times a count, as people write a wage or a bill: "18 元/小时 × 8 小时", "每小时 18 元 ×
 * 8", "18*8 元", "15 元 x 3 份". Exactly two numbers around one ×, x, * or 乘; NaN otherwise.
 */
const PRODUCT =
  /^[^\d×x*乘]*?(\d+(?:\.\d{1,2})?)[^\d×x*乘]*[×x*乘][^\d×x*乘]*?(\d+(?:\.\d+)?)[^\d×x*乘]*$/iu;
function productYuan(value: string): number {
  const m = PRODUCT.exec(value.trim());
  if (m === null) return NaN;
  return Math.round(Number(m[1]) * Number(m[2]) * 100) / 100;
}

/** Integer cents from 500, "500", "500元", "¥12.5", "1,200 元", "五百元"; ≤ 0 or unreadable: undefined. */
export function readCents(value: unknown): number | undefined {
  const text = typeof value === 'string' ? value.trim() : '';
  const chinese =
    /^(?:[¥￥]\s*)?([零一二两三四五六七八九十百千]+)\s*(?:元|块|元钱|人民币)?\s*(?:整)?$/u.exec(
      text,
    );
  const yuan =
    typeof value === 'number'
      ? value
      : chinese !== null
        ? chineseNumber(chinese[1]!)
        : typeof value === 'string'
          ? Number(YUAN.exec(value)?.[1]?.replace(/,/gu, '')) || productYuan(value)
          : NaN;
  if (!Number.isFinite(yuan) || yuan === undefined || yuan <= 0) return undefined;
  const cents = Math.round(yuan * 100);
  return Number.isSafeInteger(cents) && Math.abs(cents - yuan * 100) < 1e-6 ? cents : undefined;
}

/** "500 元", "12.50 元" from cents (the definition's currency name, 元 by default). */
export function yuanText(cents: number, currency = '元'): string {
  const yuan = yuanForDisplay(cents);
  return `${cents % 100 === 0 ? String(yuan) : yuan.toFixed(2)} ${currency}`;
}

/** "1.5%" from basis points. */
export function percentText(bps: number): string {
  return `${Number((bps / 100).toFixed(2))}%`;
}

/** "第 3 天 18:00". */
export function timeText(atMs: number, dayLengthMs: number): string {
  return formatTownClock(Math.max(0, atMs), dayLengthMs).label;
}

/**
 * When something is over, to the minute: the first minute by which it is. A making that ends at
 * 07:15:57 read as over at 07:15, and its maker came to look 57 seconds too early (town-1).
 */
export function endTimeText(atMs: number, dayLengthMs: number): string {
  const minute = dayLengthMs / 1_440;
  return timeText(Math.ceil(atMs / minute) * minute, dayLengthMs);
}

const RELATIVE =
  /^\s*(\d+(?:\.\d+)?)\s*(分钟|小时|天|周|个?星期|个月|minutes?|hours?|days?)\s*(?:后|later)?\s*$/iu;
const DAY_CN = /^\s*第\s*(\d+)\s*天\s*(\d{1,2})[:：](\d{2})\s*$/u;
const DAY_ONLY = /^\s*(?:第\s*(\d+)\s*天|day\s*(\d+))\s*$/iu;
const DAY_PERIOD =
  /^\s*(第\s*\d+\s*天|day\s*\d+|今天|今晚|今早|明天|明早|明晚|后天|today|tomorrow|tonight)(?:\s*(上午|早上|清晨|中午|下午|傍晚|晚上))?\s*(\d{1,2})[:：点](\d{2})?\s*(?:分)?/iu;

/** Read a clock written with a Chinese day and period word (明天 8:00, 今晚 20:00, 下午 13:30). */
function namedTime(text: string, nowMs: number, dayLengthMs: number): number | undefined {
  const m = DAY_PERIOD.exec(text);
  if (m === null) return undefined;
  const dayWord = m[1]!.replace(/\s+/gu, '').toLowerCase();
  const period = m[2] ?? '';
  let hour = Number(m[3]);
  const minute = Number(m[4] ?? '0');
  if (period === '下午' || period === '傍晚' || period === '晚上' || dayWord.endsWith('晚')) {
    if (hour < 12) hour += 12;
  } else if (period === '中午' && hour < 11) hour += 12;
  if (!Number.isFinite(hour) || hour > 23 || minute > 59) return undefined;
  const hhmm = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  const todayDay = Math.floor(nowMs / dayLengthMs) + 1;
  let day: number;
  if (dayWord.startsWith('day')) day = Number(dayWord.slice(3));
  else if (dayWord.startsWith('第')) day = Number(/\d+/u.exec(dayWord)?.[0] ?? '1');
  else if (
    dayWord === '今天' ||
    dayWord === '今晚' ||
    dayWord === '今早' ||
    dayWord === 'today' ||
    dayWord === 'tonight'
  )
    day = todayDay;
  else if (dayWord === '明天' || dayWord === '明早' || dayWord === '明晚' || dayWord === 'tomorrow')
    day = todayDay + 1;
  else if (dayWord === '后天') day = todayDay + 2;
  else return undefined;
  const at = parseTownClock(`第 ${day} 天 ${hhmm}`, dayLengthMs, nowMs);
  if (at !== undefined && at.atMs >= nowMs) return at.atMs;
  // A bare "今晚/今天 HH:MM" earlier than now means the next occurrence of that clock time.
  if (
    dayWord === '今天' ||
    dayWord === '今晚' ||
    dayWord === '今早' ||
    dayWord === 'today' ||
    dayWord === 'tonight'
  ) {
    const next = parseTownClock(hhmm, dayLengthMs, nowMs);
    return next?.atMs;
  }
  return at?.atMs;
}

/**
 * A time a resident wrote: "第 3 天 18:00", "第 90 天", "Day 3 18:00", "18:00" (the next time it
 * comes round), "明天 18:00", "明天下午 3:00", "今晚 20:00", "下午 1:30", "3 天后", "2 小时后",
 * trailing words after the clock are ignored ("明天 8:00 处理…"), or simulated milliseconds.
 * Undefined otherwise. A clock time is the next one after `clockFrom`, a length of time runs from
 * `nowMs`.
 */
export function readTime(
  value: unknown,
  nowMs: number,
  dayLengthMs: number,
  clockFrom = nowMs,
): number | undefined {
  if (typeof value === 'number')
    return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  if (/^\d+$/u.test(text)) return Number(text);
  const relative = RELATIVE.exec(text);
  if (relative) {
    const n = Number(relative[1]);
    const unit = relative[2]!.toLowerCase();
    const scale =
      unit.startsWith('天') || unit.startsWith('day')
        ? dayLengthMs
        : unit.startsWith('小时') || unit.startsWith('hour')
          ? dayLengthMs / 24
          : unit === '个月'
            ? dayLengthMs * 30
            : unit === '周' || unit.endsWith('星期')
              ? dayLengthMs * 7
              : dayLengthMs / 1440;
    const at = nowMs + Math.round(n * scale);
    return Number.isSafeInteger(at) ? at : undefined;
  }
  const cn = DAY_CN.exec(text);
  if (cn) return parseTownClock(`第 ${cn[1]} 天 ${cn[2]}:${cn[3]}`, dayLengthMs, clockFrom)?.atMs;
  const dayOnly = DAY_ONLY.exec(text);
  if (dayOnly) {
    const dayNumber = dayOnly[1] ?? dayOnly[2];
    return parseTownClock(`第 ${dayNumber} 天 18:00`, dayLengthMs, clockFrom)?.atMs;
  }
  const named = namedTime(text, clockFrom, dayLengthMs);
  if (named !== undefined) return named;
  // A bare Chinese afternoon/evening clock: "下午 1:30" or "晚上 8:00".
  const periodOnly =
    /^\s*(上午|早上|清晨|中午|下午|傍晚|晚上)\s*(\d{1,2})[:：点](\d{2})?\s*(?:分)?/u.exec(text);
  if (periodOnly !== null) {
    let hour = Number(periodOnly[2]);
    if (['下午', '傍晚', '晚上'].includes(periodOnly[1]!) && hour < 12) hour += 12;
    if (periodOnly[1] === '中午' && hour < 11) hour += 12;
    const minute = Number(periodOnly[3] ?? '0');
    if (hour <= 23 && minute <= 59)
      return parseTownClock(
        `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
        dayLengthMs,
        clockFrom,
      )?.atMs;
  }
  // Leading clock with a trailing reminder ("明天 8:00 处理…"), then exact parse.
  const leading = /^\s*(\d{1,2}[:：]\d{2})\b/u.exec(text)?.[1];
  if (leading !== undefined) {
    const at = parseTownClock(leading.replace('：', ':'), dayLengthMs, clockFrom)?.atMs;
    if (at !== undefined) return at;
  }
  return parseTownClock(text, dayLengthMs, clockFrom)?.atMs;
}

/** A positive quantity from 2, "2", "2 碗", "1.5斤", "三份"; undefined when not positive. */
export function readQuantity(value: unknown): number | undefined {
  let n: number;
  if (typeof value === 'number') n = value;
  else if (typeof value === 'string') {
    const text = value.trim();
    const numeric = /^\s*(\d+(?:\.\d+)?)/u.exec(text)?.[1];
    const chinese = /^\s*([零一二两三四五六七八九十百千]+)/u.exec(text)?.[1];
    n =
      numeric !== undefined
        ? Number(numeric)
        : chinese !== undefined
          ? (chineseNumber(chinese) ?? NaN)
          : NaN;
  } else n = NaN;
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/**
 * A tool result as a resident reads it: every `…Cents` field becomes a yuan text under the name
 * without the suffix, every `…Bps` a percent, and every instant field (`at`, `…At`, `until`, `due`)
 * gains a `…Text` reading. Arrays and nested objects are walked; nothing else changes.
 */
export function humanize(value: unknown, dayLengthMs: number, currency = '元'): unknown {
  if (Array.isArray(value)) return value.map((entry) => humanize(entry, dayLengthMs, currency));
  if (value === null || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (typeof entry === 'number' && key.endsWith('Cents') && key.length > 5) {
      out[key.slice(0, -5)] = yuanText(entry, currency);
      continue;
    }
    if (typeof entry === 'number' && key.endsWith('Bps') && key.length > 3) {
      out[key.slice(0, -3)] = percentText(entry);
      continue;
    }
    out[key] = humanize(entry, dayLengthMs, currency);
    if (
      typeof entry === 'number' &&
      Number.isSafeInteger(entry) &&
      entry >= 0 &&
      (key === 'at' || key === 'until' || key === 'due' || /[a-z]At$/u.test(key))
    )
      out[`${key}Text`] = timeText(entry, dayLengthMs);
  }
  return out;
}

/**
 * The input side of the port: town-time fields a resident wrote in any readable form ("明天 9:00",
 * "3 天后", "第 3 天 18:00") become the simulated milliseconds the capability takes. `untilTime`
 * and `atTime` become `until` and `at`; a readable `validUntil` becomes its number. Anything that
 * does not read stays as written, for the capability to refuse in its own words. `clockFrom` is the
 * instant from which `untilTime` and `atTime` name the next such clock time.
 */
export function readableInputs(
  args: Readonly<Record<string, unknown>>,
  nowMs: number,
  dayLengthMs: number,
  clockFrom = nowMs,
): Readonly<Record<string, unknown>> {
  let out: Record<string, unknown> | undefined;
  const set = (key: string, value: unknown, drop?: string) => {
    out ??= { ...args };
    if (drop !== undefined) delete out[drop];
    out[key] = value;
  };
  for (const [field, target] of [
    ['untilTime', 'until'],
    ['atTime', 'at'],
  ] as const) {
    const text = args[field];
    if (typeof text !== 'string' || args[target] !== undefined) continue;
    const at = readTime(text, nowMs, dayLengthMs, clockFrom);
    if (at !== undefined) set(target, at, field);
  }
  if (typeof args.validUntil === 'string' && !/^\d+$/u.test(args.validUntil.trim())) {
    const at = readTime(args.validUntil, nowMs, dayLengthMs);
    if (at !== undefined) set('validUntil', at);
  }
  return out ?? args;
}
