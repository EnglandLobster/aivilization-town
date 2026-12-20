/**
 * Ready-queue working-set locality for the free-mode resident runner.
 *
 * When several residents are due at the same instant and fewer model slots are free than there are
 * residents ready, the town's same-instant ordering alone walks the whole population and evicts
 * the KV prefix of the residents who just ran. This module only reorders that ready queue: a
 * bounded MRU hot cohort (residents whose wake just finished) goes first, with an explicit
 * fairness bound (deferral count and overdue lag), a frontier guarantee for the earliest due
 * opportunity (so the clock can always move), and a cap on consecutive hot picks so cold residents
 * rotate in. It never invents a wake, changes a scheduled instant, or commits anything: `off`
 * returns the base order unchanged, so the runner's existing behaviour is byte-for-byte identical.
 */
export type WakeLocalityMode = 'off' | 'mru';

export type WakeLocalityConfig = {
  readonly mode: WakeLocalityMode;
  /** Bound of the hot MRU cohort. */
  readonly hotCohortSize: number;
  /** Lookahead window beyond the frontier due time in which hot residents may run first (ms). */
  readonly hotWindowMs: number;
  /** A due resident deferred this many scheduling decisions becomes mandatory. */
  readonly maxDeferrals: number;
  /** A due resident overdue by this much simulated time becomes mandatory. */
  readonly fairnessLagMs: number;
  /** Optional hot picks before a non-hot resident is forced in; 0 disables the cap. */
  readonly maxConsecutiveHotSteps: number;
};

export type WakeLocalityReady = {
  readonly actorId: string;
  /** The instant the resident became due (or their next scheduled wake time). */
  readonly nextWakeAt: number;
};

export type WakeLocalityStats = {
  readonly mode: WakeLocalityMode;
  readonly hotCohortSize: number;
  readonly hotWindowMs: number;
  readonly maxDeferrals: number;
  readonly fairnessLagMs: number;
  readonly maxConsecutiveHotSteps: number;
  readonly dispatched: number;
  readonly hotCohortHits: number;
  readonly hotCohortHitRate: number;
  /** Largest deferral count reached by any ready resident in this scheduler. */
  readonly maxObservedDeferrals: number;
};

export const WAKE_LOCALITY_DEFAULTS = {
  hotCohortMultiplier: 1.5,
  hotWindowMs: 0,
  maxDeferrals: 2,
  fairnessLagMs: 30 * 60_000,
  maxConsecutiveHotSteps: 16,
} as const;

export type WakeLocalityConfigInput = {
  readonly mode: WakeLocalityMode;
  readonly concurrency: number;
  readonly hotCohortSize?: number;
  readonly hotWindowMs?: number;
  readonly maxDeferrals?: number;
  readonly fairnessLagMs?: number;
  readonly maxConsecutiveHotSteps?: number;
};

const positiveInt = (value: number, name: string): number => {
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(`invalid-wake-locality:${name}`);
  return value;
};
const nonNegativeInt = (value: number, name: string): number => {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`invalid-wake-locality:${name}`);
  return value;
};

export function wakeLocalityConfig(input: WakeLocalityConfigInput): WakeLocalityConfig {
  const concurrency = positiveInt(input.concurrency, 'concurrency');
  if (input.mode !== 'off' && input.mode !== 'mru') throw new Error('invalid-wake-locality:mode');
  return {
    mode: input.mode,
    hotCohortSize: positiveInt(
      input.hotCohortSize ??
        Math.max(1, Math.ceil(concurrency * WAKE_LOCALITY_DEFAULTS.hotCohortMultiplier)),
      'hotCohortSize',
    ),
    hotWindowMs: nonNegativeInt(
      input.hotWindowMs ?? WAKE_LOCALITY_DEFAULTS.hotWindowMs,
      'hotWindowMs',
    ),
    maxDeferrals: positiveInt(
      input.maxDeferrals ?? WAKE_LOCALITY_DEFAULTS.maxDeferrals,
      'maxDeferrals',
    ),
    fairnessLagMs: nonNegativeInt(
      input.fairnessLagMs ?? WAKE_LOCALITY_DEFAULTS.fairnessLagMs,
      'fairnessLagMs',
    ),
    maxConsecutiveHotSteps: nonNegativeInt(
      input.maxConsecutiveHotSteps ?? WAKE_LOCALITY_DEFAULTS.maxConsecutiveHotSteps,
      'maxConsecutiveHotSteps',
    ),
  };
}

export function parseWakeLocalityMode(
  value: string | undefined,
  fallback: WakeLocalityMode,
): WakeLocalityMode {
  if (value === undefined || value.trim() === '') return fallback;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'off' || normalized === 'mru') return normalized;
  throw new Error('invalid-wake-locality');
}

/** Positive whole-number hot cohort bound from a CLI/env string; absent/empty means derive default. */
export function parseWakeLocalityHotCohortSize(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === '') return undefined;
  const parsed = Number(value.trim());
  if (!Number.isSafeInteger(parsed) || parsed < 1)
    throw new Error('invalid-wake-locality:hotCohortSize');
  return parsed;
}

/** Non-negative whole-number ms lookahead hot window from a CLI/env string; absent/empty means default 0. */
export function parseWakeLocalityHotWindowMs(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === '') return undefined;
  const parsed = Number(value.trim());
  if (!Number.isSafeInteger(parsed) || parsed < 0)
    throw new Error('invalid-wake-locality:hotWindowMs');
  return parsed;
}

/** Positive whole-number deferral cap from a CLI/env string; absent/empty means default. */
export function parseWakeLocalityMaxDeferrals(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === '') return undefined;
  const parsed = Number(value.trim());
  if (!Number.isSafeInteger(parsed) || parsed < 1)
    throw new Error('invalid-wake-locality:maxDeferrals');
  return parsed;
}

/** Non-negative whole-number ms fairness lag from a CLI/env string; absent/empty means default. */
export function parseWakeLocalityFairnessLagMs(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === '') return undefined;
  const parsed = Number(value.trim());
  if (!Number.isSafeInteger(parsed) || parsed < 0)
    throw new Error('invalid-wake-locality:fairnessLagMs');
  return parsed;
}

/** Non-negative whole-number consecutive hot picks cap from env; absent/empty means default, 0 disables. */
export function parseWakeLocalityMaxConsecutiveHotSteps(
  value: string | undefined,
): number | undefined {
  if (value === undefined || value.trim() === '') return undefined;
  const parsed = Number(value.trim());
  if (!Number.isSafeInteger(parsed) || parsed < 0)
    throw new Error('invalid-wake-locality:maxConsecutiveHotSteps');
  return parsed;
}

/**
 * CLI flag wins over `AIVILIZATION_WAKE_LOCALITY`; absent defaults to `mru` only in free mode.
 * `--wake-locality-hot-cohort-size` wins over
 * `AIVILIZATION_WAKE_LOCALITY_HOT_COHORT_SIZE`; absent derives `ceil(concurrency * 1.5)`.
 * `AIVILIZATION_WAKE_LOCALITY_HOT_WINDOW_MS`, `AIVILIZATION_WAKE_LOCALITY_MAX_DEFERRALS`,
 * `AIVILIZATION_WAKE_LOCALITY_FAIRNESS_LAG_MS`, and
 * `AIVILIZATION_WAKE_LOCALITY_MAX_CONSECUTIVE_HOT` tune the lookahead hot window and fairness bounds.
 */
export function resolveWakeLocalityConfig(input: {
  readonly flag?: string | undefined;
  readonly env?: string | undefined;
  readonly hotCohortSizeFlag?: string | undefined;
  readonly hotCohortSizeEnv?: string | undefined;
  readonly hotWindowMsEnv?: string | undefined;
  readonly maxDeferralsEnv?: string | undefined;
  readonly fairnessLagMsEnv?: string | undefined;
  readonly maxConsecutiveHotStepsEnv?: string | undefined;
  readonly runMode: string;
  readonly concurrency: number;
  readonly hotCohortSize?: number;
  readonly hotWindowMs?: number;
  readonly maxDeferrals?: number;
  readonly fairnessLagMs?: number;
  readonly maxConsecutiveHotSteps?: number;
}): WakeLocalityConfig {
  const fallback: WakeLocalityMode = input.runMode === 'free' ? 'mru' : 'off';
  const given = input.flag !== undefined ? input.flag : input.env;
  const mode = parseWakeLocalityMode(given, fallback);
  const hotCohortSize =
    input.hotCohortSize ??
    parseWakeLocalityHotCohortSize(
      input.hotCohortSizeFlag !== undefined ? input.hotCohortSizeFlag : input.hotCohortSizeEnv,
    );
  const hotWindowMs = input.hotWindowMs ?? parseWakeLocalityHotWindowMs(input.hotWindowMsEnv);
  const maxDeferrals = input.maxDeferrals ?? parseWakeLocalityMaxDeferrals(input.maxDeferralsEnv);
  const fairnessLagMs =
    input.fairnessLagMs ?? parseWakeLocalityFairnessLagMs(input.fairnessLagMsEnv);
  const maxConsecutiveHotSteps =
    input.maxConsecutiveHotSteps ??
    parseWakeLocalityMaxConsecutiveHotSteps(input.maxConsecutiveHotStepsEnv);
  return wakeLocalityConfig({
    mode,
    concurrency: input.concurrency,
    ...(hotCohortSize === undefined ? {} : { hotCohortSize }),
    ...(hotWindowMs === undefined ? {} : { hotWindowMs }),
    ...(maxDeferrals === undefined ? {} : { maxDeferrals }),
    ...(fairnessLagMs === undefined ? {} : { fairnessLagMs }),
    ...(maxConsecutiveHotSteps === undefined ? {} : { maxConsecutiveHotSteps }),
  });
}

/** The config fields recorded in logs/summaries (no mutable counters). */
export function wakeLocalitySummary(
  config: WakeLocalityConfig,
): Omit<
  WakeLocalityStats,
  'dispatched' | 'hotCohortHits' | 'hotCohortHitRate' | 'maxObservedDeferrals'
> {
  return {
    mode: config.mode,
    hotCohortSize: config.hotCohortSize,
    hotWindowMs: config.hotWindowMs,
    maxDeferrals: config.maxDeferrals,
    fairnessLagMs: config.fairnessLagMs,
    maxConsecutiveHotSteps: config.maxConsecutiveHotSteps,
  };
}

/**
 * Deterministic ready-queue ranker. `rank` selects up to `limit` actor ids from `ready` (which the
 * planner already filtered for holding and ordered by the town's same-instant port):
 * - the earliest due instant among the remaining ready residents is the frontier; it is served
 *   before any later-due resident,
 * - within the frontier, residents past the fairness bound (`maxDeferrals` or `fairnessLagMs`) are
 *   mandatory,
 * - otherwise hot-cohort residents go first (most recently finished first), with at most
 *   `maxConsecutiveHotSteps` optional hot picks before the longest-waiting non-hot resident is
 *   forced in (0 = no cap),
 * - unselected ready residents accrue a deferral; selected ones reset theirs.
 * Selected residents enter the hot cohort (touch); call `finished` when their wake commits so the
 * most recently completed resident is the hottest (their KV prefix is the freshest).
 */
export class WakeLocalityScheduler {
  private readonly hot: string[] = [];
  private readonly deferrals = new Map<string, number>();
  private hotConsecutive = 0;
  private dispatched = 0;
  private hotHits = 0;
  private maxObservedDeferrals = 0;

  constructor(readonly config: WakeLocalityConfig) {
    positiveInt(config.hotCohortSize, 'hotCohortSize');
    nonNegativeInt(config.hotWindowMs, 'hotWindowMs');
    positiveInt(config.maxDeferrals, 'maxDeferrals');
    nonNegativeInt(config.fairnessLagMs, 'fairnessLagMs');
    nonNegativeInt(config.maxConsecutiveHotSteps, 'maxConsecutiveHotSteps');
  }

  /** Select up to `limit` ready residents and update cohort/deferral accounting. */
  rank(ready: readonly WakeLocalityReady[], now: number, limit: number): string[] {
    if (!Number.isSafeInteger(limit) || limit < 0) throw new Error('invalid-wake-locality:limit');
    // Dedupe while preserving the caller's base order.
    const seen = new Set<string>();
    const entries: WakeLocalityReady[] = [];
    for (const entry of ready) {
      if (seen.has(entry.actorId)) continue;
      seen.add(entry.actorId);
      entries.push(entry);
    }
    const take = Math.min(limit, entries.length);
    if (take === 0) return [];
    if (this.config.mode === 'off') return entries.slice(0, take).map((entry) => entry.actorId);

    const baseIndex = new Map<string, number>();
    entries.forEach((entry, index) => baseIndex.set(entry.actorId, index));
    const hotRank = new Map<string, number>();
    this.hot.forEach((actorId, index) => hotRank.set(actorId, index));
    const remaining = new Set(entries.map((entry) => entry.actorId));
    const selected: string[] = [];
    let hits = 0;

    const byDueThenBase = (a: WakeLocalityReady, b: WakeLocalityReady) =>
      a.nextWakeAt - b.nextWakeAt || baseIndex.get(a.actorId)! - baseIndex.get(b.actorId)!;

    while (selected.length < take && remaining.size > 0) {
      const alive = entries.filter((entry) => remaining.has(entry.actorId));
      // Frontier: earliest due among what is still ready.
      let frontierDue = Infinity;
      for (const entry of alive) if (entry.nextWakeAt < frontierDue) frontierDue = entry.nextWakeAt;
      const frontierPool = alive.filter((entry) => entry.nextWakeAt === frontierDue);
      const mandatory = alive
        .filter((entry) => {
          if (entry.nextWakeAt === frontierDue) {
            const deferred = this.deferrals.get(entry.actorId) ?? 0;
            return (
              deferred >= this.config.maxDeferrals ||
              now - entry.nextWakeAt >= this.config.fairnessLagMs
            );
          }
          return this.config.hotWindowMs > 0 && now - entry.nextWakeAt >= this.config.fairnessLagMs;
        })
        .sort(byDueThenBase);
      const windowPool =
        this.config.hotWindowMs > 0
          ? alive.filter((entry) => entry.nextWakeAt <= frontierDue + this.config.hotWindowMs)
          : frontierPool;
      const hotCandidates = windowPool.filter((entry) => hotRank.has(entry.actorId));
      const coldPool = frontierPool.filter((entry) => !hotRank.has(entry.actorId));
      let pick: WakeLocalityReady;
      if (mandatory.length > 0) {
        pick = mandatory[0]!;
      } else if (hotCandidates.length === 0) {
        pick = coldPool[0]!;
        this.hotConsecutive = 0;
      } else if (
        coldPool.length > 0 &&
        this.config.maxConsecutiveHotSteps > 0 &&
        this.hotConsecutive >= this.config.maxConsecutiveHotSteps
      ) {
        // Let the longest-waiting (base order) non-hot resident in.
        pick = coldPool[0]!;
        this.hotConsecutive = 0;
      } else {
        pick = [...hotCandidates].sort(
          (a, b) =>
            a.nextWakeAt - b.nextWakeAt ||
            hotRank.get(a.actorId)! - hotRank.get(b.actorId)! ||
            baseIndex.get(a.actorId)! - baseIndex.get(b.actorId)!,
        )[0]!;
        this.hotConsecutive += 1;
      }
      selected.push(pick.actorId);
      remaining.delete(pick.actorId);
      if (hotRank.has(pick.actorId)) hits += 1;
      this.deferrals.delete(pick.actorId);
    }

    for (const entry of entries) {
      if (selected.includes(entry.actorId)) continue;
      const next = (this.deferrals.get(entry.actorId) ?? 0) + 1;
      this.deferrals.set(entry.actorId, next);
      if (next > this.maxObservedDeferrals) this.maxObservedDeferrals = next;
    }
    this.dispatched += selected.length;
    this.hotHits += hits;
    for (const actorId of selected) this.touch(actorId);
    return selected;
  }

  /** A resident's wake committed: move them to the front of the hot cohort. */
  finished(actorId: string): void {
    if (this.config.mode === 'off') return;
    this.touch(actorId);
  }

  hotActors(): readonly string[] {
    return [...this.hot];
  }

  stats(): WakeLocalityStats {
    return {
      ...wakeLocalitySummary(this.config),
      dispatched: this.dispatched,
      hotCohortHits: this.hotHits,
      hotCohortHitRate: this.dispatched === 0 ? 0 : this.hotHits / this.dispatched,
      maxObservedDeferrals: this.maxObservedDeferrals,
    };
  }

  private touch(actorId: string): void {
    const at = this.hot.indexOf(actorId);
    if (at >= 0) this.hot.splice(at, 1);
    this.hot.unshift(actorId);
    if (this.hot.length > this.config.hotCohortSize) this.hot.length = this.config.hotCohortSize;
  }
}
