/**
 * What a run of residents is made of, for one town and for several alike: the model backends with
 * their bounds, how a run is stopped, and each town with its people's drivers. `run` lives one town
 * by it, `civ run` several at once; all their residents share the backends.
 */
import { readFileSync } from 'node:fs';
import type { OpenAiCompatibleFetch } from '@aivilization/llm';
import { backendEnvironment, openBackends, parseBackends, type BackendPlan } from '../backends';
import {
  CalmHabitAutopilotTracker,
  calmHabitAutopilotSummary,
  resolveCalmHabitAutopilotConfig,
} from '../habitAutopilot';
import {
  resolveConsolidationMaxConcurrency,
  waitForPendingConsolidations,
} from '../memory/consolidationScheduler';
import {
  DEFAULT_PROVIDER_OUTAGE_POLICY,
  residentDriverFactory,
  runResidentOpportunities,
  type OpportunityEvent,
  type OpportunityRunnerOptions,
  MAX_RESIDENT_CONCURRENCY,
} from '../opportunityRunner';
import { askOutsiders, modelAsks, populationLimitOf } from '../outsiders';
import {
  describeResidentDriver,
  residentDriverDirectory,
  resolveResidentDriver,
  withTownMemoryDefault,
} from '../residentDriver';
import { startResidentServer } from '../server';
import {
  resolveWakeLocalityConfig,
  WakeLocalityScheduler,
  wakeLocalitySummary,
} from '../wakeLocality';
import { integer, print } from './command';
import type { OperatorValues } from './options';
import { openOperatorRuntime } from './runtime';

/** The run's JSON lines; scripts and experiments read `status`, `simulationTime` and the ordinals. */
function printOpportunityEvent(
  event: OpportunityEvent,
  run: {
    readonly model: string;
    readonly concurrency: number;
    /** Of several towns, which. */
    readonly town?: string;
  },
) {
  const town = run.town === undefined ? {} : { town: run.town };
  switch (event.kind) {
    case 'started':
      print({
        ...town,
        opportunity: event.opportunity,
        actorId: event.actorId,
        turnId: event.turnId,
        model: run.model,
        concurrency: run.concurrency,
        due: event.due,
        simulationTime: event.simulationTime,
        status: 'running',
      });
      return;
    case 'finished':
      print({
        ...town,
        actorId: event.actorId,
        turnId: event.turnId,
        calls: event.calls,
        status: event.status,
        ...(event.requeued ? { requeued: true } : {}),
        ...(event.requestRejected === undefined ? {} : { requestRejected: event.requestRejected }),
        summary: event.summary,
      });
      return;
    case 'resident-isolated':
      print({
        ...town,
        status: 'resident-isolated',
        actorId: event.actorId,
        turnId: event.turnId,
        reason: event.reason,
      });
      return;
    case 'idle':
      print({ ...town, status: 'idle', simulationTime: event.simulationTime });
      return;
    case 'provider-unavailable':
      print({
        ...town,
        status: 'provider-unavailable',
        retryInMs: event.retryInMs,
        failedRounds: event.failedRounds,
      });
      return;
    case 'provider-outage':
      print({ status: 'provider-outage', since: event.since });
      return;
    case 'provider-rejected':
      print({ status: 'provider-rejected', error: event.error });
      return;
  }
}

/**
 * Continuous mode's end instant, from `--until-ms` (absolute) or `--hours` (from the town's clock),
 * or undefined; an end at or before now is refused rather than run as nothing.
 */
export function continuousUntil(
  values: Pick<OperatorValues, 'until-ms' | 'hours'>,
  now: number,
): number | undefined {
  const given = values['until-ms'] ?? values.hours;
  if (given === undefined) return undefined;
  if (values['until-ms'] !== undefined && values.hours !== undefined)
    throw new Error('until-ms-and-hours-conflict');
  const until =
    values['until-ms'] !== undefined
      ? integer(values['until-ms'], 1, Number.MAX_SAFE_INTEGER)
      : now + Math.round(Number(values.hours) * 3_600_000);
  if (values.hours !== undefined && !(Number(values.hours) > 0 && Number(values.hours) <= 24 * 365))
    throw new Error('hours-must-be-positive');
  if (until <= now) throw new Error('until-is-not-after-now');
  return until;
}

export type ResidentRun = ReturnType<typeof beginResidentRun>;

/** Backends, options and stop signals, settled before a town is opened. `root` keeps the backends' books. */
export function beginResidentRun(root: string, values: OperatorValues) {
  const controller = new AbortController();
  const draining = new AbortController();
  let stopReason: string | undefined;
  const drain = (reason: string) => {
    stopReason ??= reason;
    draining.abort(reason);
  };
  const abort = (reason: string) => {
    stopReason = reason;
    controller.abort(reason);
  };
  const {
    AIVILIZATION_LLM_BACKENDS: backendsFile,
    AIVILIZATION_LLM_MAX_TOTAL_TOKENS: totalTokens,
    AIVILIZATION_LLM_SERVED_MODEL: served,
  } = process.env;
  const several = Boolean(backendsFile) && values.brain === undefined;
  if (several && (values.endpoint !== undefined || values.model !== undefined))
    throw new Error('AIVILIZATION_LLM_BACKENDS names the endpoints and models');
  const configure =
    (
      one: { readonly model?: string | undefined; readonly endpoint?: string | undefined },
      env = {},
    ) =>
    (fetch: OpenAiCompatibleFetch | undefined) =>
      withTownMemoryDefault(
        resolveResidentDriver(
          {
            ...one,
            brain: values.brain,
            fetch,
          },
          { ...process.env, ...env },
        ),
      );
  // Resolved before the town is opened or anyone's opportunity is taken.
  const plans: readonly BackendPlan[] = several
    ? parseBackends(JSON.parse(readFileSync(backendsFile!, 'utf8'))).map((one) => ({
        name: one.name,
        concurrency: one.concurrency,
        share: one.share,
        maxTotalTokens: one.maxTotalTokens,
        ...(one.tokensPerMinute === undefined ? {} : { tokensPerMinute: one.tokensPerMinute }),
        servedModel: one.machines ?? one.model,
        ...(one.sessionHeader === undefined ? {} : { sessionHeader: one.sessionHeader }),
        configure: configure({}, backendEnvironment(one)),
      }))
    : [
        {
          name: 'model',
          concurrency: integer(values.concurrency, 1, MAX_RESIDENT_CONCURRENCY),
          share: 1,
          ...(values.brain !== undefined || !totalTokens
            ? {}
            : { maxTotalTokens: integer(totalTokens, 1, Number.MAX_SAFE_INTEGER) }),
          ...(values.brain !== undefined || !served ? {} : { servedModel: served }),
          configure: configure({ model: values.model, endpoint: values.endpoint }),
        },
      ];
  const pool = openBackends({
    root,
    plans,
    drain,
    stop: (reason) => {
      process.exitCode = 1;
      abort(reason);
    },
    onStopped: (backend, reason) => print({ backend, status: 'backend-stopped', reason }),
    onRefusal: (backend, refusal) => print({ backend, status: 'backend-refused', refusal }),
    onAway: (backend, isAway) =>
      print({ backend, status: isAway ? 'backend-away' : 'backend-back' }),
    onLowered: (backend, tokensPerMinute) =>
      print({ backend, status: 'backend-lowered', tokensPerMinute }),
  });
  const { config } = pool.backends[0]!;
  const concurrency = plans.reduce((sum, one) => sum + one.concurrency, 0);
  const consolidationMaxConcurrency = resolveConsolidationMaxConcurrency();
  const wakeLocality = resolveWakeLocalityConfig({
    env: process.env.AIVILIZATION_WAKE_LOCALITY,
    hotCohortSizeEnv: process.env.AIVILIZATION_WAKE_LOCALITY_HOT_COHORT_SIZE,
    hotWindowMsEnv: process.env.AIVILIZATION_WAKE_LOCALITY_HOT_WINDOW_MS,
    maxDeferralsEnv: process.env.AIVILIZATION_WAKE_LOCALITY_MAX_DEFERRALS,
    fairnessLagMsEnv: process.env.AIVILIZATION_WAKE_LOCALITY_FAIRNESS_LAG_MS,
    maxConsecutiveHotStepsEnv: process.env.AIVILIZATION_WAKE_LOCALITY_MAX_CONSECUTIVE_HOT,
    runMode: 'free',
    concurrency,
  });
  const calmHabitAutopilot = resolveCalmHabitAutopilotConfig({
    env: process.env.AIVILIZATION_CALM_HABIT_AUTOPILOT,
    reviewHoursEnv: process.env.AIVILIZATION_CALM_HABIT_AUTOPILOT_REVIEW_HOURS,
    runMode: 'free',
  });
  const stop = () => (draining.signal.aborted ? abort('run-stopped') : drain('stop-signal'));
  const removeStop = () => {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  };
  // Registered before the town opens: a stop during startup leaves the journal consistent and
  // the run starts no wake or model request.
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  const description = {
    ...(plans.length === 1
      ? describeResidentDriver(config)
      : {
          backends: pool.backends.map((one) => ({
            name: one.name,
            ...describeResidentDriver(one.config),
          })),
        }),
    wakeLocality: wakeLocalitySummary(wakeLocality),
    calmAutopilot: calmHabitAutopilotSummary(calmHabitAutopilot),
    ...(consolidationMaxConcurrency === undefined ? {} : { consolidationMaxConcurrency }),
  };
  return {
    values,
    pool,
    config,
    concurrency,
    wakeLocality,
    calmHabitAutopilot,
    signal: controller.signal,
    drain: draining.signal,
    stopReason: () => stopReason,
    description,
    /** No longer listens for the signals that stop a run. */
    end: removeStop,
  };
}

/** One town of a run: its runtime, its people's wakes, and what it says as it closes. */
export async function openRunTown(run: ResidentRun, root: string, town?: string) {
  const { values, pool, config, concurrency, signal } = run;
  const { runtime, credentials } = openOperatorRuntime(root);
  const server = await startResidentServer(runtime, credentials).catch((error: unknown) => {
    runtime.close();
    throw error;
  });
  // One of each for all the hours this run lives in the town.
  const locality =
    run.wakeLocality.mode === 'mru' ? new WakeLocalityScheduler(run.wakeLocality) : undefined;
  const autopilot =
    run.calmHabitAutopilot.mode === 'on'
      ? new CalmHabitAutopilotTracker(run.calmHabitAutopilot)
      : undefined;
  const askWhoeverIsOutside = async () => {
    const asked = pool.any();
    const outsiders = await askOutsiders({
      runtime,
      populationLimit: populationLimitOf(
        runtime,
        values['population-limit'] === undefined
          ? undefined
          : integer(values['population-limit'], 1, 100_000),
      ),
      ask: modelAsks(runtime, asked.client, asked.model, { signal }),
      signal,
    });
    if (outsiders.length > 0) print({ ...(town === undefined ? {} : { town }), outsiders });
  };
  return {
    runtime,
    /** Every wake that is due, to the bound given. */
    live: (options: Pick<OpportunityRunnerOptions, 'untilMs' | 'limit'>) =>
      runResidentOpportunities({
        runtime,
        endpoint: server.url,
        token: (actorId) => credentials.issue(actorId),
        directory: (actorId) => residentDriverDirectory(root, config.kind, actorId),
        createDriver: (input) => residentDriverFactory(pool.configOf(input.actorId))(input),
        placeOf: pool.of,
        concurrency,
        timeoutMs: integer(values.timeout, 1000, 600_000),
        failure: { kind: 'hand-back', outage: DEFAULT_PROVIDER_OUTAGE_POLICY },
        ...(locality === undefined ? {} : { wakeLocalityScheduler: locality }),
        ...(autopilot === undefined ? {} : { calmHabitAutopilotTracker: autopilot }),
        signal,
        drain: run.drain,
        ...(config.kind === 'agent' ? { onTimePassed: askWhoeverIsOutside } : {}),
        onEvent: (event) =>
          printOpportunityEvent(event, {
            model: config.model,
            concurrency,
            ...(town === undefined ? {} : { town }),
          }),
        ...options,
      }),
    close: async () => {
      try {
        await server.close();
        // A stopped run aborts background consolidations through the same signal; wait for them
        // to settle before the runtime closes.
        await waitForPendingConsolidations();
        print({
          ...(locality === undefined ? {} : { wakeLocality: locality.stats() }),
          ...(autopilot === undefined ? {} : { calmAutopilot: autopilot.metrics() }),
          modelUse: pool.usage(),
        });
      } finally {
        runtime.close();
      }
    },
  };
}
