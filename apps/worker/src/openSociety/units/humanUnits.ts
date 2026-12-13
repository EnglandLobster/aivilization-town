/**
 * `human-units-v1` (gen2): the one boundary port where residents read and write money, rates,
 * durations and times. Inside, every domain keeps its own unit (money in whole cents everywhere,
 * `money-cents-v1`; rates in basis points, times and durations in simulated milliseconds); a
 * resident sees and writes 元 with two decimals, %, hours and days, and "第 N 天 HH:MM". The money
 * parameters of the typed tools are read in 元 for every town by `residentMoney.ts`.
 */
import { yuanForDisplay } from '@aivilization/economy';
import { formatTownClock, parseTownClock } from '@aivilization/society';

const YUAN = /^\s*[¥￥]?\s*(\d+(?:\.\d{1,2})?)\s*(?:元|块|yuan|CNY)?\s*$/iu;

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

/** Integer cents from 500, "500", "500元", "¥12.5"; undefined for anything else or ≤ 0. */
export function readCents(value: unknown): number | undefined {
  const yuan =
    typeof value === 'number'
      ? value
      : typeof value === 'string'
        ? Number(YUAN.exec(value)?.[1]) || productYuan(value)
        : NaN;
  if (!Number.isFinite(yuan) || yuan <= 0) return undefined;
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
  const label = formatTownClock(Math.max(0, atMs), dayLengthMs);
  const hhmm = label.label.slice(label.label.indexOf('·') + 2);
  return `第 ${label.day} 天 ${hhmm}`;
}

/** "45 分钟", "6 小时", "3 天" (a day is the town calendar's day). */
export function durationText(ms: number, dayLengthMs: number): string {
  const hour = dayLengthMs / 24;
  if (ms >= dayLengthMs && ms % dayLengthMs === 0) return `${ms / dayLengthMs} 天`;
  if (ms >= hour) return `${Number((ms / hour).toFixed(1))} 小时`;
  return `${Math.max(1, Math.round(ms / (hour / 60)))} 分钟`;
}

const RELATIVE = /^\s*(\d+(?:\.\d+)?)\s*(分钟|小时|天|minutes?|hours?|days?)\s*(?:后|later)?\s*$/iu;
const DAY_CN = /^\s*第\s*(\d+)\s*天\s*(\d{1,2}):(\d{2})\s*$/u;
const DAY_ONLY = /^\s*(?:第\s*(\d+)\s*天|day\s*(\d+))\s*$/iu;
const NAMED_DAY = /^\s*(今天|明天|后天|today|tomorrow)\s*(\d{1,2}):(\d{2})\s*$/iu;

/**
 * A time a resident wrote: "第 3 天 18:00", "第 90 天", "Day 3 18:00", "18:00" (the next time it
 * comes round), "明天 18:00", "3 天后", "2 小时后", or simulated milliseconds. Undefined otherwise.
 */
export function readTime(value: unknown, nowMs: number, dayLengthMs: number): number | undefined {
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
          : dayLengthMs / 1440;
    const at = nowMs + Math.round(n * scale);
    return Number.isSafeInteger(at) ? at : undefined;
  }
  const cn = DAY_CN.exec(text);
  if (cn) return parseTownClock(`Day ${cn[1]} ${cn[2]}:${cn[3]}`, dayLengthMs, nowMs)?.atMs;
  const dayOnly = DAY_ONLY.exec(text);
  if (dayOnly) {
    const dayNumber = dayOnly[1] ?? dayOnly[2];
    return parseTownClock(`Day ${dayNumber} 18:00`, dayLengthMs, nowMs)?.atMs;
  }
  const named = NAMED_DAY.exec(text);
  if (named) {
    const word = named[1]!.toLowerCase();
    const offset = word === '今天' || word === 'today' ? 0 : word === '后天' ? 2 : 1;
    const day = Math.floor(nowMs / dayLengthMs) + 1 + offset;
    return parseTownClock(`Day ${day} ${named[2]}:${named[3]}`, dayLengthMs, nowMs)?.atMs;
  }
  return parseTownClock(text, dayLengthMs, nowMs)?.atMs;
}

/** A positive quantity from 2, "2", "2 碗", "1.5斤". */
export function readQuantity(value: unknown): number | undefined {
  const n =
    typeof value === 'number'
      ? value
      : typeof value === 'string'
        ? Number(/^\s*(\d+(?:\.\d+)?)/u.exec(value)?.[1])
        : NaN;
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
 * does not read stays as written, for the capability to refuse in its own words.
 */
export function readableInputs(
  args: Readonly<Record<string, unknown>>,
  nowMs: number,
  dayLengthMs: number,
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
    const at = readTime(text, nowMs, dayLengthMs);
    if (at !== undefined) set(target, at, field);
  }
  if (typeof args.validUntil === 'string' && !/^\d+$/u.test(args.validUntil.trim())) {
    const at = readTime(args.validUntil, nowMs, dayLengthMs);
    if (at !== undefined) set('validUntil', at);
  }
  return out ?? args;
}
