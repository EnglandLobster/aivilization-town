/**
 * Deterministic formatting for the microscope. Pure functions only: the same document always
 * renders the same numbers and clock labels, and no call reaches for the browser's locale.
 */

/** The canonical simulation day used by the town's calendar (24 hours of simulated time). */
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;

function groupThousands(text: string): string {
  return text.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** `1234.5` → `1,234.5`; non-finite values render as an explicit dash, never as 0. */
export function formatNumber(value: number, digits = 0): string {
  if (!Number.isFinite(value)) return '—';
  const fixed = digits > 0 ? value.toFixed(digits) : String(Math.round(value));
  const negative = fixed.startsWith('-');
  const unsigned = negative ? fixed.slice(1) : fixed;
  const dot = unsigned.indexOf('.');
  const whole = dot === -1 ? unsigned : unsigned.slice(0, dot);
  const fraction = dot === -1 ? '' : unsigned.slice(dot);
  return `${negative ? '-' : ''}${groupThousands(whole)}${fraction}`;
}

/**
 * Money: the town records whole cents (`money-cents-v1`) and this is the display boundary, so an
 * amount is shown in yuan, whole yuan clean and two decimals otherwise.
 */
export function formatAmount(cents: number, currency = ''): string {
  if (!Number.isFinite(cents)) return '—';
  const value = cents / 100;
  const digits = Number.isInteger(value) ? 0 : 2;
  const amount = formatNumber(value, digits);
  return currency ? `${amount} ${currency}` : amount;
}

/** `25159867` cents → `251.6k` yuan; used where a chart label needs a short money magnitude. */
export function compactAmount(cents: number): string {
  if (!Number.isFinite(cents)) return '—';
  const value = cents / 100;
  const sign = value < 0 ? '-' : '';
  const magnitude = Math.abs(value);
  if (magnitude >= 1_000_000_000) return `${sign}${formatNumber(magnitude / 1_000_000_000, 1)}B`;
  if (magnitude >= 1_000_000) return `${sign}${formatNumber(magnitude / 1_000_000, 1)}M`;
  if (magnitude >= 1_000) return `${sign}${formatNumber(magnitude / 1_000, 1)}k`;
  return `${sign}${formatNumber(magnitude, magnitude < 10 && !Number.isInteger(magnitude) ? 1 : 0)}`;
}

/** A recorded fraction (0-1) as a percentage; `null` stays "no data", never 0. */
export function formatPercent(value: number | null, digits = 0): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return `${formatNumber(value * 100, digits)}%`;
}

/** A per-resident-day rate: `null` means the window had no resident-days. */
export function formatRate(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return formatNumber(value, value < 10 && !Number.isInteger(value) ? 2 : 1);
}

type SimClock = {
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly label: string;
  readonly short: string;
};

/** Format a simulation timestamp as a day + 24h clock, using the town's 86,400,000 ms day. */
export function simClock(ms: number): SimClock {
  const safe = Number.isFinite(ms) && ms > 0 ? ms : 0;
  const day = Math.floor(safe / DAY_MS);
  const hour = Math.floor((safe % DAY_MS) / HOUR_MS);
  const minute = Math.floor((safe % HOUR_MS) / MINUTE_MS);
  const short = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  return { day, hour, minute, label: `第 ${day + 1} 天 ${short}`, short };
}

/** A duration in simulated hours/minutes; used for activity spans. */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  if (ms < MINUTE_MS) return '<1 分';
  const totalMinutes = Math.round(ms / MINUTE_MS);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes} 分`;
  if (minutes === 0) return `${hours} 小时`;
  return `${hours} 小时 ${minutes} 分`;
}
