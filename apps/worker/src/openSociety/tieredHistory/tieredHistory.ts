/**
 * `tiered-history-v1`: a resident's own experiences folded by time, so a small model keeps its past
 * without a long raw list (the Agentopia 8B port's lesson: continuity written by the system, not
 * left to a small model's own notes).
 *
 * Pure folding and counting, never a choice of what mattered: each committed experience adds one
 * to its day's count of its kind, and to the day's tallies of the people and places it names. The
 * context shows the last days one by one, then weeks, then 30-day months, each with its counts and
 * the people and places named most often (ties by ID). Nothing is summarized in words, scored or
 * ranked by importance; the experiences themselves stay readable with `town memory search`.
 */
import type { OpenAgentTieredHistoryPolicy } from '@aivilization/agent-runtime';
import type { ResidentExperience } from '../types';

export type HistoryDay = {
  readonly counts: Readonly<Record<string, number>>;
  readonly people: Readonly<Record<string, number>>;
  readonly places: Readonly<Record<string, number>>;
};

export type TieredHistoryState = {
  readonly version: 'tiered-history-v1';
  readonly dayLengthMs: number;
  /** Days kept behind a resident's newest day (the policy's `monthDays`). */
  readonly horizonDays: number;
  /** Per resident, per day index (0 = Day 1). */
  readonly days: Readonly<Record<string, Readonly<Record<string, HistoryDay>>>>;
};

/** Names kept per day and kind of tally, by count then ID: the fold stays small. */
const KEPT = 12;

const top = (tally: Record<string, number>, keep: number) =>
  Object.fromEntries(
    Object.entries(tally)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'en'))
      .slice(0, keep),
  );

/** The fold after one commit's experiences; days older than the policy's horizon are dropped. */
export function foldTieredHistory(
  state: TieredHistoryState,
  experiences: readonly ResidentExperience[],
): TieredHistoryState {
  const kept = experiences.filter((entry) => !entry.canonicalSource && !entry.canonicalDocument);
  if (kept.length === 0) return state;
  const days: Record<string, Record<string, HistoryDay>> = { ...state.days };
  for (const experience of kept) {
    const day = String(Math.floor((experience.occurredAt ?? experience.at) / state.dayLengthMs));
    const own = { ...(days[experience.ownerId] ?? {}) };
    const current = own[day] ?? { counts: {}, people: {}, places: {} };
    const add = (tally: Readonly<Record<string, number>>, ids: readonly string[]) => {
      const next: Record<string, number> = { ...tally };
      for (const id of ids) next[id] = (next[id] ?? 0) + 1;
      return top(next, KEPT);
    };
    own[day] = {
      counts: { ...current.counts, [experience.kind]: (current.counts[experience.kind] ?? 0) + 1 },
      people: add(current.people, experience.people),
      places: add(current.places, experience.locationIds ?? []),
    };
    const newest = Math.max(...Object.keys(own).map(Number));
    for (const key of Object.keys(own))
      if (newest - Number(key) > state.horizonDays) delete own[key];
    days[experience.ownerId] = own;
  }
  return { ...state, days };
}

type Span = {
  readonly span: string;
  readonly counts: Readonly<Record<string, number>>;
  readonly people: readonly string[];
  readonly places: readonly string[];
};

/** The resident's history as day, week and month spans, newest first; empty spans are left out. */
export function tieredHistoryView(
  state: TieredHistoryState,
  actorId: string,
  now: number,
  policy: OpenAgentTieredHistoryPolicy,
  name: (id: string) => string,
) {
  const own = state.days[actorId] ?? {};
  const today = Math.floor(now / state.dayLengthMs);
  const merge = (from: number, to: number, label: string): Span | undefined => {
    const counts: Record<string, number> = {};
    const people: Record<string, number> = {};
    const places: Record<string, number> = {};
    let any = false;
    for (let day = from; day <= to; day++) {
      const entry = own[String(day)];
      if (entry === undefined) continue;
      any = true;
      for (const [kind, n] of Object.entries(entry.counts)) counts[kind] = (counts[kind] ?? 0) + n;
      for (const [id, n] of Object.entries(entry.people)) people[id] = (people[id] ?? 0) + n;
      for (const [id, n] of Object.entries(entry.places)) places[id] = (places[id] ?? 0) + n;
    }
    if (!any) return undefined;
    const tally = (record: Record<string, number>, label: (id: string) => string) =>
      Object.entries(top(record, policy.namesPerSpan)).map(([id, n]) => `${label(id)}×${n}`);
    return {
      span: label,
      counts,
      people: tally(people, (id) => `${name(id)}（${id}）`),
      places: tally(places, (id) => id),
    };
  };
  const dayLabel = (day: number) => `Day ${day + 1}`;
  const spans = (from: number, length: number, count: number) =>
    Array.from({ length: count }, (_, index) => {
      const to = from - index * length;
      const start = Math.max(0, to - length + 1);
      return to < 0 ? undefined : merge(start, to, `${dayLabel(start)}–${dayLabel(to)}`);
    }).filter((span): span is Span => span !== undefined);
  const recent = Array.from({ length: policy.recentDays }, (_, index) => today - index)
    .filter((day) => day >= 0)
    .map((day) => merge(day, day, dayLabel(day)))
    .filter((span): span is Span => span !== undefined);
  const weeksFrom = today - policy.recentDays;
  const weekCount = Math.max(0, Math.ceil((policy.weekDays - policy.recentDays) / 7));
  const monthsFrom = weeksFrom - weekCount * 7;
  const monthCount = Math.max(0, Math.ceil((policy.monthDays - policy.weekDays) / 30));
  return {
    version: 'tiered-history-v1' as const,
    days: recent,
    weeks: spans(weeksFrom, 7, weekCount),
    months: spans(monthsFrom, 30, monthCount),
    note: 'Counts of your own recorded experiences by kind for each span, and the people and places they name most (×times). The experiences themselves: town memory search.',
  };
}
