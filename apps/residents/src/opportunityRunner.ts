import type { OpenToolRequest, OpenToolResult } from '@aivilization/agent-runtime';
import {
  planResidentRound,
  postRoundAdvanceMs,
  residentSessionId,
  wakeClassOf,
} from '@aivilization/worker';
import type { OpenSocietyRuntime, ResidentTurn } from '@aivilization/worker';
import { isResidentPresent } from '@aivilization/world';
import { isLocalFault } from './durableFile';
import { inProcessConnection } from './residentRoutes';
import { createResidentDriver, type ResidentDriverConfig } from './residentDriver';
import {
  ResidentFailures,
  type IsolationReason,
  type ResidentIsolationPolicy,
} from './residentFailures';
import type { RequestRejection, ResidentDriver, ResidentWakeResult } from './residentWakeResult';
import type { TownConnection } from './townConnection';
import {
  paceAfter,
  WAKE_PACE,
  WakeBudget,
  type TownClock,
  type WakeClass,
  type WakePace,
} from './wakeBudget';
import {
  CalmHabitAutopilotTracker,
  executeCalmHabitAutopilot,
  type CalmHabitAutopilotConfig,
  type CalmHabitAutopilotMetrics,
} from './habitAutopilot';
import {
  WakeLocalityScheduler,
  type WakeLocalityConfig,
  type WakeLocalityStats,
} from './wakeLocality';
/**
 * Most wakes one runner keeps in flight: the bound of `run --concurrency`, experiments and the
 * society daemon alike. What the provider allows is a separate limit, the process's model gateway
 * (`gatewayFromEnvironment`: AIVILIZATION_LLM_MAX_CONCURRENCY and the rest).
 */
export const MAX_RESIDENT_CONCURRENCY = 1000;

export type ResidentDriverInput = {
  readonly actorId: string;
  readonly connection: TownConnection;
  readonly directory: string;
  readonly sessionId?: string;
  readonly sessionScope?: string;
  readonly task?: string;
};
export type ResidentDriverFactory = (input: ResidentDriverInput) => ResidentDriver;
export type { ResidentWakeResult } from './residentWakeResult';

export function residentDriverFactory(config: ResidentDriverConfig): ResidentDriverFactory {
  return (input) => createResidentDriver(config, input);
}

/**
 * One wake: the driver runs until it hands off, the town's clock can wait for it no longer, its time
 * is used up or `signal` aborts. The time (`WakeBudget`) counts from when the wake first holds a
 * model slot, never time spent waiting for one; it is also the wake's admission at the model
 * gateway (`wakeClass` for the first request, `continuation` after). A driver that throws is a provider
 * failure, except a local fault (`isLocalFault`: a full disk, an I/O error), which is thrown on;
 * `recover` may add what the caller observed of the session.
 */
export async function runResidentWake(input: {
  readonly driver: ResidentDriver;
  readonly actorId: string;
  readonly turnId: string;
  readonly context: unknown;
  readonly invoke: (request: OpenToolRequest) => Promise<OpenToolResult>;
  readonly timeoutMs: number;
  readonly wakeClass: WakeClass;
  readonly clock?: TownClock;
  readonly pace?: WakePace;
  readonly signal?: AbortSignal;
  readonly recover?: () => { readonly sessionId?: string };
}): Promise<ResidentWakeResult> {
  const budget = new WakeBudget({
    timeoutMs: input.timeoutMs,
    wakeClass: input.wakeClass,
    ...(input.clock === undefined ? {} : { clock: input.clock }),
    ...(input.pace === undefined ? {} : { pace: input.pace }),
    ...(input.signal === undefined ? {} : { parent: input.signal }),
  });
  try {
    return await input.driver.run({
      actorId: input.actorId,
      turnId: input.turnId,
      context: input.context,
      signal: budget.signal,
      budget,
      invoke: input.invoke,
    });
  } catch (error) {
    // A local fault (a full or failing disk) is not the provider's: retrying the wake would spin
    // on the same disk and could damage more files. It stops the runner.
    if (isLocalFault(error)) throw error;
    const reason = error instanceof Error ? error.message : 'driver-failed';
    return {
      ...input.recover?.(),
      status: 'provider-error',
      summary: reason,
      abortReason: reason,
      lastModelText: '',
    };
  } finally {
    budget.close();
  }
}

/**
 * The failure classification every runner shares. With `handBack`, a provider failure before the
 * resident made any call hands the turn back: the resident keeps their wake time and reason and
 * the same opportunity is retried (the runtime checks the call count). A failure after calls were
 * made, or any failure without `handBack`, finishes the turn as a provider error. `notAsked`: their
 * habit ran for them, so what was said to them meanwhile is still unread.
 */
export function finishResidentWake(
  runtime: OpenSocietyRuntime,
  actorId: string,
  result: Pick<ResidentWakeResult, 'status' | 'summary' | 'sessionId' | 'loopStopped' | 'goesOn'>,
  handBack: boolean,
  notAsked = false,
): ResidentTurn {
  return runtime.finishTurn(actorId, {
    status: result.status,
    summary: result.summary,
    ...(result.sessionId === undefined ? {} : { sessionId: result.sessionId }),
    ...(result.loopStopped === undefined ? {} : { loopStopped: result.loopStopped }),
    ...(handBack && result.status === 'provider-error' ? { requeue: true as const } : {}),
    ...(notAsked ? { notAsked: true as const } : {}),
    ...(result.goesOn === undefined ? {} : { goesOn: result.goesOn }),
  });
}

export type ProviderOutagePolicy = {
  /** First wall-clock wait after everyone started has failed; doubles per failed retry. */
  readonly backoffBaseMs: number;
  readonly maxBackoffMs: number;
  /** Give up once the provider has been failing this long. */
  readonly maxOutageMs: number;
};
export const DEFAULT_PROVIDER_OUTAGE_POLICY: ProviderOutagePolicy = {
  backoffBaseMs: 60_000,
  maxBackoffMs: 900_000,
  maxOutageMs: 180 * 60_000,
};

/** Wall-clock outage bookkeeping: when it began, and how long to wait before the next probe. */
export class ProviderOutage {
  private since: number | undefined;
  private retries = 0;
  constructor(
    private readonly policy: ProviderOutagePolicy,
    private readonly now: () => number = Date.now,
  ) {}
  /** A wake ended without a provider failure (or after calls reached the town). */
  succeeded() {
    this.since = undefined;
    this.retries = 0;
  }
  failed() {
    this.since ??= this.now();
  }
  /** Everyone started has failed: wait and retry, or give up after the outage limit. */
  next():
    | { readonly kind: 'retry'; readonly waitMs: number; readonly failedRounds: number }
    | { readonly kind: 'give-up'; readonly since: number } {
    const since = (this.since ??= this.now());
    if (this.now() - since >= this.policy.maxOutageMs) return { kind: 'give-up', since };
    const waitMs = Math.min(
      this.policy.backoffBaseMs * 2 ** this.retries++,
      this.policy.maxBackoffMs,
    );
    return { kind: 'retry', waitMs, failedRounds: this.retries };
  }
}

export type OpportunityFailurePolicy =
  /** Hand back provider failures before any call; back off while everyone fails; give up. */
  | { readonly kind: 'hand-back'; readonly outage: ProviderOutagePolicy }
  /** The first provider failure finishes its turn and ends the run once running wakes end. */
  | { readonly kind: 'stop' };

export type OpportunityEvent =
  | {
      readonly kind: 'started';
      /** Ordinal of the opportunity in this run, from 1. */
      readonly opportunity: number;
      readonly actorId: string;
      readonly turnId: string;
      /** Residents who were due (and not running) when this one was chosen. */
      readonly due: number;
      readonly simulationTime: number;
    }
  | {
      readonly kind: 'finished';
      readonly opportunity: number;
      readonly actorId: string;
      readonly turnId: string;
      readonly calls: number;
      /** What the driver reported. */
      readonly status: ResidentWakeResult['status'];
      readonly requeued: boolean;
      /** The town's clock went on before they were done: they go on at the next instant. */
      readonly goesOn?: true;
      readonly summary: string;
      /** The provider refused what this resident sent; their conversation was closed. */
      readonly requestRejected?: RequestRejection;
      /** True when this turn executed a resident's calm habit with 0 LLM requests. */
      readonly autopilot?: true;
    }
  | {
      /**
       * The resident's failures were their own (see `ResidentFailures`): their opportunity was
       * finished instead of handed back, so they wake again a whole interval later.
       */
      readonly kind: 'resident-isolated';
      readonly actorId: string;
      readonly turnId: string;
      readonly reason: IsolationReason;
    }
  | { readonly kind: 'idle'; readonly simulationTime: number }
  | {
      readonly kind: 'provider-unavailable';
      readonly retryInMs: number;
      readonly failedRounds: number;
    }
  | { readonly kind: 'provider-outage'; readonly since: string }
  /** The provider refused a request itself; `error` is its answer. Retrying cannot succeed. */
  | { readonly kind: 'provider-rejected'; readonly error: string };

export type OpportunityRunResult = {
  readonly status:
    | 'idle'
    | 'limit-reached'
    /** The clock reached `untilMs`; every wake due before it ran. */
    | 'until-reached'
    | 'stopped'
    | 'provider-error'
    | 'provider-outage'
    | 'provider-rejected';
  /** Turns begun in this run, handed-back ones included. */
  readonly started: number;
  /** Opportunities in which a resident acted: finished turns that were not handed back. */
  readonly acted: number;
  /** Locality counters when `wakeLocality` enabled MRU ready-queue ordering; absent when off. */
  readonly wakeLocality?: WakeLocalityStats;
  /** Calm-period habit autopilot metrics when enabled; absent when off. */
  readonly calmAutopilot?: CalmHabitAutopilotMetrics;
};

export type OpportunityRunnerOptions = {
  readonly runtime: OpenSocietyRuntime;
  /** The resident's driver evidence directory. */
  readonly directory: (actorId: string) => string;
  readonly createDriver: ResidentDriverFactory;
  /**
   * Where a resident's wake would think, and how many wakes that place takes at once; absent: one
   * place, `concurrency` wide. A wake waits for its own place, never for another's.
   */
  readonly placeOf?: (actorId: string) => { readonly name: string; readonly concurrency: number };
  /** Wakes running at once (at least 1). */
  readonly concurrency: number;
  readonly timeoutMs: number;
  /** How long the town's clock waits for one resident (default `WAKE_PACE`). */
  readonly pace?: WakePace;
  readonly failure: OpportunityFailurePolicy;
  /** A task given to the resident's driver for this wake (verification modes only). */
  readonly task?: (actorId: string) => string | undefined;
  /** Stops new wakes and aborts running ones; their turns are finished before the run returns. */
  readonly signal?: AbortSignal;
  /** Stops new wakes and lets the running ones finish; the run then ends as `stopped`. */
  readonly drain?: AbortSignal;
  readonly onEvent?: (event: OpportunityEvent) => void;
  /** Wall-clock wait between outage probes (tests replace it). */
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly now?: () => number;
  /** When one resident's failures stop being retried (`hand-back` only); defaults otherwise. */
  readonly isolation?: Partial<ResidentIsolationPolicy>;
  /**
   * Called once each time the clock crosses into a new simulated day (the day's index), before
   * anyone acts on it. Absent: nothing runs.
   */
  readonly onNewDay?: (day: number) => Promise<void>;
  /** Called after each step of the clock: people outside are asked here whether they come. */
  readonly onTimePassed?: () => Promise<void>;
  /**
   * Ready-queue working-set locality (`wakeLocality.ts`): `off` keeps the same-instant order
   * byte-for-byte; `mru` prefers the bounded hot cohort under fairness bounds. Absent: off.
   */
  readonly wakeLocality?: WakeLocalityConfig;
  /** Reuse one scheduler across successive runs of a town (for example `civ run` epochs). */
  readonly wakeLocalityScheduler?: WakeLocalityScheduler;
  /**
   * Calm-period `habit` zero-LLM autopilot vs. life-inflection LLM wakeup (`habitAutopilot.ts`).
   * Absent or `mode: 'off'` keeps existing full-LLM wake behavior unchanged.
   */
  readonly calmHabitAutopilot?: CalmHabitAutopilotConfig;
  /** Reuse one tracker across successive runs of a town (for example `civ run` epochs). */
  readonly calmHabitAutopilotTracker?: CalmHabitAutopilotTracker;
};

/** How far one stretch of a run goes; without a bound until idle or stopped. */
export type OpportunityBound = {
  /** Turns to begin, or opportunities in which someone acts. */
  readonly limit?: { readonly turns: number } | { readonly acted: number };
  /**
   * Continuous mode: run every wake that falls due before this simulated instant (scheduled wakes,
   * messages and reply wakes alike), moving the clock only between them, and stop when the clock
   * reaches it. The clock never moves past it.
   */
  readonly untilMs?: number;
};

const MAX_ADVANCE_MS = 86_400_000;

export function sleepUnlessAborted(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });
}
const yieldToEventLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

/**
 * A rolling pool: up to `concurrency` wakes run at once and when one finishes the next due
 * resident starts at once, in the town's same-instant order. The planner is told who is running,
 * so a running resident is never started twice and on the wake grid nobody gets a second
 * opportunity at one instant. The clock stands still while it waits for anybody awake, for each as
 * long as `WakePace` says; whoever it could not wait for is asked again where it has come to. Every
 * capability call commits through the runtime, in arrival order.
 *
 * A town without the wake grid (historical) is run in rounds as before: up to `concurrency`
 * residents start together, the next round starts when all have finished, and the policy's
 * cadence is charged after each round. Without the grid nothing else stops a resident from acting
 * twice at one instant.
 *
 * Failures (`hand-back`): a handed-back wake pauses new starts; the next wake that ends without
 * a hand-back resumes them. If every wake in flight ends handed back, the run waits in wall-clock
 * time with exponential backoff and retries the same opportunities, giving up after the outage
 * limit. With concurrency 1 this is: fail, wait, retry. A resident whose wakes keep failing while
 * others' succeed, or whose requests the provider keeps refusing, is isolated instead of retried
 * for ever (`ResidentFailures`); a refusal of one resident's request closes their conversation
 * and pauses nobody. A refusal about access (a wrong key, a missing setting), or of the first
 * request of new conversations for several residents in a row, cannot succeed later: the turn is
 * handed back as usual, no new wake starts, and the run ends as `provider-rejected` with the
 * provider's answer.
 */
export async function runResidentOpportunities({
  untilMs,
  limit,
  ...options
}: OpportunityRunnerOptions & OpportunityBound): Promise<OpportunityRunResult> {
  return residentOpportunities(options).run({
    ...(untilMs === undefined ? {} : { untilMs }),
    ...(limit === undefined ? {} : { limit }),
  });
}

/**
 * The same pool, lived in stretches: `run` takes the clock to `untilMs` and, with `keepRunning`,
 * returns there while the town waits for nobody, though requests may still be out; the next stretch
 * counts them. Whoever left the town is waited for: their files travel after them. Who ends
 * after such a stretch waits for the rest with `settled`.
 */
export function residentOpportunities(options: OpportunityRunnerOptions) {
  const { runtime, failure, signal } = options;
  if (
    !Number.isSafeInteger(options.concurrency) ||
    options.concurrency < 1 ||
    options.concurrency > MAX_RESIDENT_CONCURRENCY
  )
    throw Error('invalid-runner-concurrency');
  const rolling = runtime.manifest.policy.wakeGrid !== undefined;
  const outage =
    failure.kind === 'hand-back' ? new ProviderOutage(failure.outage, options.now) : undefined;
  const failures = new ResidentFailures(options.isolation);
  const sleep = options.sleep ?? sleepUnlessAborted;
  const emit = (event: OpportunityEvent) => options.onEvent?.(event);
  // Aborts running wakes when the run fails; the caller's signal aborts them on stop.
  const failed = new AbortController();
  const wakeSignal =
    signal === undefined ? failed.signal : AbortSignal.any([signal, failed.signal]);
  const inFlight = new Map<string, Promise<void>>();
  /** Those of them the town's clock waits for. */
  const waitedFor = new Set<string>();
  /** How often in a row somebody's answer came when the clock had gone on. */
  const tooLate = new Map<string, number>();
  /** The clock waits for one fewer since the town was last planned; `rings` wakes who waits for that. */
  let released = false;
  let rings = () => {};
  /** Where the wakes in flight think. */
  const thinksAt = new Map<string, string>();
  const locality =
    options.wakeLocalityScheduler ??
    (options.wakeLocality?.mode === 'mru'
      ? new WakeLocalityScheduler(options.wakeLocality)
      : undefined);
  const autopilot =
    options.calmHabitAutopilotTracker ??
    (options.calmHabitAutopilot?.mode === 'on'
      ? new CalmHabitAutopilotTracker(options.calmHabitAutopilot)
      : undefined);
  /** What bounds the stretch being run. */
  let untilMs: number | undefined;
  let limit: OpportunityBound['limit'];
  let started = 0;
  let acted = 0;
  let paused = false;
  let providerError = false;
  // Set when the provider refused a request itself: no new wake starts and the run ends.
  let rejected: string | undefined;
  let fatal: { readonly error: unknown } | undefined;
  let finishedSinceDrain = false;
  const stopped = () => signal?.aborted === true || options.drain?.aborted === true;
  const stopping = AbortSignal.any([signal, options.drain].filter((one) => one !== undefined));
  const result = (status: OpportunityRunResult['status']): OpportunityRunResult => ({
    status,
    started,
    acted,
    ...(locality === undefined ? {} : { wakeLocality: locality.stats() }),
    ...(autopilot === undefined ? {} : { calmAutopilot: autopilot.metrics() }),
  });
  const slots = () => {
    let free = options.concurrency - inFlight.size;
    if (limit !== undefined)
      free = Math.min(
        free,
        'turns' in limit ? limit.turns - started : limit.acted - acted - inFlight.size,
      );
    return free;
  };
  /** Who of those due starts now: from each place as many as it has slots for, `free` in all. */
  const starting = (due: readonly string[], free: number): string[] => {
    const now = runtime.state.world.clock.now;
    const pick = (actorIds: readonly string[], limit: number) =>
      locality === undefined
        ? actorIds.slice(0, limit)
        : locality.rank(
            actorIds.map((actorId) => ({
              actorId,
              nextWakeAt: runtime.state.residents[actorId]?.nextWakeAt ?? now,
            })),
            now,
            limit,
          );
    const { placeOf } = options;
    if (placeOf === undefined) return pick(due, free);
    const places = new Map<string, { slots: number; readonly due: string[] }>();
    for (const actorId of due) {
      const { name, concurrency } = placeOf(actorId);
      const place = places.get(name) ?? {
        slots: concurrency - [...thinksAt.values()].filter((at) => at === name).length,
        due: [],
      };
      place.due.push(actorId);
      places.set(name, place);
    }
    return [...places.values()]
      .flatMap((place) => pick(place.due, Math.max(0, Math.min(free, place.slots))))
      .slice(0, free);
  };
  const dayOf = (at: number) => Math.floor(at / MAX_ADVANCE_MS);
  let lastDay = dayOf(runtime.state.world.clock.now);
  const untilReached = () => untilMs !== undefined && runtime.state.world.clock.now >= untilMs;
  const advance = async (deltaMs: number) => {
    const bounded =
      untilMs === undefined ? deltaMs : Math.min(deltaMs, untilMs - runtime.state.world.clock.now);
    if (bounded <= 0) return;
    const advanced = runtime.advanceTime(
      Math.min(bounded, MAX_ADVANCE_MS),
      `runner-advance-${runtime.state.revision}`,
    );
    if (!advanced.ok) throw Error(advanced.error ?? 'runner-clock-refused');
    const day = dayOf(runtime.state.world.clock.now);
    if (day !== lastDay) {
      lastDay = day;
      await options.onNewDay?.(day);
    }
    await options.onTimePassed?.();
    // Let the town's HTTP server and stop handlers run between advances.
    await yieldToEventLoop();
  };
  const start = (actorId: string, due: number) => {
    const turnStartedAt = runtime.state.world.clock.now;
    const autopilotDecision =
      autopilot === undefined
        ? undefined
        : autopilot.evaluate({
            state: runtime.state,
            manifest: runtime.manifest,
            actorId,
            now: turnStartedAt,
            wakeReason: runtime.state.residents[actorId]?.wakeReason,
          });
    if (options.placeOf !== undefined) thinksAt.set(actorId, options.placeOf(actorId).name);
    const sessionId = residentSessionId(runtime.state, actorId);
    const turn = runtime.beginTurn(actorId);
    const opportunity = ++started;
    const task = options.task?.(actorId);
    emit({
      kind: 'started',
      opportunity,
      actorId,
      turnId: turn.id,
      due,
      simulationTime: turnStartedAt,
    });
    const wake = (async () => {
      let ranAutopilot = false;
      let fallbackFromAutopilot = false;
      let outcome: ResidentWakeResult | undefined;

      if (autopilotDecision?.kind === 'autopilot') {
        const autoRun = await executeCalmHabitAutopilot({
          decision: autopilotDecision,
          invoke: (request) => Promise.resolve(runtime.invoke(actorId, request)),
          requestIdPrefix: `auto-${turn.id}`,
        });
        if (autoRun.ok) {
          ranAutopilot = true;
          outcome = { status: 'completed', summary: autoRun.summary };
        } else {
          // Seamless fallback: a refused/failed habit step wakes the full LLM brain immediately.
          fallbackFromAutopilot = true;
        }
      }

      if (outcome === undefined) {
        const driver = options.createDriver({
          actorId,
          connection: inProcessConnection(runtime, actorId),
          directory: options.directory(actorId),
          ...(sessionId === undefined ? {} : { sessionId }),
          ...(task === undefined ? {} : { task }),
        });
        const context = runtime.context(actorId);
        outcome = await runResidentWake({
          driver,
          actorId,
          turnId: turn.id,
          context,
          timeoutMs: options.timeoutMs,
          wakeClass: wakeClassOf(turn),
          clock: {
            standsStill: () => runtime.state.world.clock.now === turn.startedAt,
            waits: (waits) => {
              if (waits) waitedFor.add(actorId);
              else if (waitedFor.delete(actorId)) {
                released = true;
                rings();
              }
            },
          },
          pace: paceAfter(options.pace ?? WAKE_PACE, tooLate.get(actorId) ?? 0),
          signal: wakeSignal,
          invoke: (request) => Promise.resolve(runtime.invoke(actorId, request)),
        });
      }

      if (outcome.goesOn === undefined || runtime.state.world.clock.now === turnStartedAt)
        tooLate.delete(actorId);
      else
        tooLate.set(actorId, 1 + (outcome.goesOn === 'unheard' ? (tooLate.get(actorId) ?? 0) : 0));
      // An access refusal stops the run below; the turn is handed back as usual.
      const isolated =
        ranAutopilot || outage === undefined || outcome.rejected !== undefined
          ? undefined
          : failures.isolation(actorId, outcome, { at: runtime.state.world.clock.now });
      const finished = finishResidentWake(
        runtime,
        actorId,
        outcome,
        !ranAutopilot && outage !== undefined && isolated === undefined,
        ranAutopilot,
      );
      const goesOn = outcome.goesOn !== undefined;
      // Handed back because the provider failed; an answer that came too late is no failure.
      const requeued = finished.requeued === true && !goesOn;
      finishedSinceDrain = true;
      if (finished.requeued !== true) {
        acted++;
        if (autopilot !== undefined) {
          if (ranAutopilot) autopilot.recordAutopilotTurn(actorId);
          else
            autopilot.recordLlmWake(
              actorId,
              turnStartedAt,
              autopilotDecision?.kind === 'wake-llm'
                ? autopilotDecision.reasons
                : ['wake-reason-event'],
              fallbackFromAutopilot,
              autopilotDecision?.kind === 'wake-llm' ? autopilotDecision.openBallotIds : undefined,
            );
        }
      }
      emit({
        kind: 'finished',
        opportunity,
        actorId,
        turnId: finished.id,
        calls: finished.calls,
        status: outcome.status,
        requeued,
        ...(goesOn ? { goesOn: true as const } : {}),
        summary: outcome.summary,
        ...(ranAutopilot ? { autopilot: true as const } : {}),
        ...(outcome.requestRejected === undefined
          ? {}
          : { requestRejected: outcome.requestRejected }),
      });
      if (isolated !== undefined)
        emit({ kind: 'resident-isolated', actorId, turnId: finished.id, reason: isolated });
      const verdict = failures.finished(actorId, outcome, {
        requeued,
        isolated: isolated !== undefined,
        population: Object.keys(runtime.state.residents).length,
        at: runtime.state.world.clock.now,
      });
      if (isolated !== undefined) {
        // The failures were this resident's; others' wakes go on.
        paused = false;
      } else if (requeued && outcome.requestRejected !== undefined) {
        // A refusal of what one resident sent is not an outage: their retry opens a new
        // conversation at once, and nobody else waits.
      } else if (requeued && options.placeOf?.(actorId).name !== thinksAt.get(actorId)) {
        // Their place stopped and they have another: they are woken there at once.
      } else if (
        requeued &&
        failures.answersOthers(actorId, { at: runtime.state.world.clock.now })
      ) {
        // The provider answers others: this failure is the resident's, retried at once until
        // they are isolated, and nobody waits.
      } else if (requeued) {
        outage?.failed();
        paused = true;
      } else {
        outage?.succeeded();
        paused = false;
      }
      if (failure.kind === 'stop' && outcome.status === 'provider-error') providerError = true;
      if (outcome.status === 'provider-error' && outcome.rejected !== undefined)
        rejected ??= outcome.rejected;
      if (verdict.stop !== undefined) rejected ??= verdict.stop;
    })()
      .catch((error: unknown) => {
        // The turn stays running if finishing it failed; the next start resumes it.
        fatal ??= { error };
      })
      .finally(() => {
        locality?.finished(actorId);
        inFlight.delete(actorId);
        waitedFor.delete(actorId);
        thinksAt.delete(actorId);
      });
    inFlight.set(actorId, wake);
    waitedFor.add(actorId);
  };

  /** The clock is where the stretch ends and nobody who left the town is still awake in it. */
  const mayLeaveRunning = () =>
    untilReached() &&
    !stopped() &&
    !providerError &&
    rejected === undefined &&
    [...inFlight.keys()].every((actorId) => isResidentPresent(runtime.state.world, actorId));

  const live = async (keepRunning: boolean): Promise<OpportunityRunResult> => {
    for (;;) {
      released = false;
      if (fatal !== undefined) throw fatal.error;
      if (keepRunning && mayLeaveRunning()) return result('until-reached');
      if (inFlight.size === 0) {
        // Nobody is running: the only point where a round's cadence or the clock may move.
        if (finishedSinceDrain && !stopped() && !providerError && rejected === undefined) {
          const deltaMs = postRoundAdvanceMs(runtime.manifest.policy) ?? 0;
          if (deltaMs > 0) await advance(deltaMs);
        }
        finishedSinceDrain = false;
        if (stopped()) return result('stopped');
        if (rejected !== undefined) {
          emit({ kind: 'provider-rejected', error: rejected });
          return result('provider-rejected');
        }
        if (providerError) return result('provider-error');
        if (paused) {
          const next = outage!.next();
          if (next.kind === 'give-up') {
            emit({ kind: 'provider-outage', since: new Date(next.since).toISOString() });
            return result('provider-outage');
          }
          emit({
            kind: 'provider-unavailable',
            retryInMs: next.waitMs,
            failedRounds: next.failedRounds,
          });
          await sleep(next.waitMs, stopping);
          paused = false;
          continue;
        }
        if (slots() <= 0) return result('limit-reached');
        if (untilReached()) return result('until-reached');
      }
      if (
        !stopped() &&
        !providerError &&
        rejected === undefined &&
        !paused &&
        !untilReached() &&
        (rolling || inFlight.size === 0)
      ) {
        const free = slots();
        if (free > 0) {
          const plan = planResidentRound(
            runtime.state,
            runtime.manifest.policy,
            Number.MAX_SAFE_INTEGER,
            new Set(inFlight.keys()),
            waitedFor,
          );
          if (plan.kind === 'round') {
            const actorIds = starting(plan.actorIds, free);
            // A batch of due residents runs as separate turns, each committing a journal entry and
            // building its context synchronously. Yield between starts so a pending stop signal is
            // handled before the next wake, and never begin another turn once the run stopped.
            for (const actorId of actorIds) {
              await yieldToEventLoop();
              if (stopped()) break;
              start(actorId, plan.due);
            }
          } else if (plan.kind === 'advance') {
            await advance(plan.deltaMs);
            continue;
          } else if (plan.kind === 'idle') {
            emit({ kind: 'idle', simulationTime: runtime.state.world.clock.now });
            return result('idle');
          } else if (untilMs !== undefined && waitedFor.size === 0) {
            // Nobody is due before the end of the stretch, and the clock waits for nobody.
            await advance(untilMs - runtime.state.world.clock.now);
            continue;
          }
        }
      }
      if (inFlight.size > 0 && !released) {
        const release = new Promise<void>((resolve) => {
          rings = resolve;
        });
        await Promise.race([...inFlight.values(), release]);
      }
    }
  };
  const settled = async () => {
    await Promise.allSettled(inFlight.values());
  };
  return {
    run: async (bound: OpportunityBound & { readonly keepRunning?: boolean }) => {
      ({ untilMs, limit } = bound);
      try {
        return await live(bound.keepRunning === true);
      } catch (error) {
        failed.abort('runner-failed');
        await settled();
        throw error;
      }
    },
    settled,
  };
}
