import { formatTownClock } from '@aivilization/society';
import type { OpenSocietyState } from './types';
import { endTimeText } from './units/humanUnits';

/**
 * resident-readable-time-v1: pure labels beside simulated milliseconds. The town calendar's
 * `dayLengthMs` is the only day length; nothing here assumes 24 simulated hours. Wave 2 attaches
 * these to the clock, action end/arrival times, reminders and body/routine/interrupt times.
 */
type TownClockFacts = {
  readonly nowMs: number;
  readonly dayLengthMs: number;
  /** `Day N · HH:MM`, N counting from 1. */
  readonly now: string;
  readonly day: number;
  readonly minuteOfDay: number;
};

/** A minimal view of the town policies: only the calendar's day length is read. */
type ReadableTimePolicies = {
  readonly calendar?: { readonly dayLengthMs: number };
};

/** The town clock now, or `undefined` when the town has no calendar (readable time is off). */
export function townClock(
  state: OpenSocietyState,
  policies: ReadableTimePolicies,
): TownClockFacts | undefined {
  const dayLengthMs = policies.calendar?.dayLengthMs;
  if (dayLengthMs === undefined) return;
  const nowMs = state.world.clock.now;
  const clock = formatTownClock(nowMs, dayLengthMs);
  return { nowMs, dayLengthMs, now: clock.label, day: clock.day, minuteOfDay: clock.minuteOfDay };
}

/** Fields that say when something is over. */
const ENDS: ReadonlySet<string> = new Set(['availableAt', 'arrivesAt', 'until']);

type Segment = { readonly key: string; readonly each: boolean };

function parsePath(path: string): Segment[] {
  const segments: Segment[] = [];
  for (const raw of path.split('.')) {
    const each = raw.endsWith('[]');
    segments.push({ key: each ? raw.slice(0, -2) : raw, each });
  }
  return segments;
}

function withLabelsAt(value: unknown, segments: readonly Segment[], dayLengthMs: number): unknown {
  if (segments.length === 0 || value === null || typeof value !== 'object') return value;
  const [head, ...rest] = segments;
  const source = value as Record<string, unknown>;
  if (head!.each) {
    const list = source[head!.key];
    if (!Array.isArray(list)) return value;
    return {
      ...source,
      [head!.key]: list.map((entry) => withLabelsAt(entry, rest, dayLengthMs)),
    };
  }
  if (rest.length === 0) {
    const at = source[head!.key];
    if (typeof at !== 'number' || !Number.isFinite(at)) return value;
    const label = ENDS.has(head!.key)
      ? endTimeText(at, dayLengthMs)
      : formatTownClock(at, dayLengthMs).label;
    return { ...source, [`${head!.key}Label`]: label };
  }
  const child = source[head!.key];
  const next = withLabelsAt(child, rest, dayLengthMs);
  return next === child ? value : { ...source, [head!.key]: next };
}

/**
 * Add readable `…Label` siblings beside the millisecond fields named by `paths` (`at`,
 * `action.endsAt`, `reminders[].at`). The original values are kept unchanged; non-numbers and
 * missing paths are left alone. Without a calendar the object is returned as is.
 */
export function withTimeLabels<T>(
  value: T,
  paths: readonly string[],
  dayLengthMs: number | undefined,
): T {
  if (dayLengthMs === undefined) return value;
  let next: unknown = value;
  for (const path of paths) next = withLabelsAt(next, parsePath(path), dayLengthMs);
  return next as T;
}

/** The data a time-shaped refusal carries in a readable-time town: the town clock now. */
export function readableRefusalData(nowMs: number, dayLengthMs: number): { readonly now: string } {
  return { now: formatTownClock(nowMs, dayLengthMs).label };
}
