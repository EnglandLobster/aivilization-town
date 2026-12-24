/**
 * What a run of residents is made of, for one town and for several alike: the model backends with
 * their bounds, how a run is stopped, and each town with its people's drivers. `run` lives one town
 * by it, `civ run` several at once; all their residents share the backends.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { OpenAiCompatibleFetch } from '@aivilization/llm';
import { MAX_RUN_CONCURRENCY } from '../experiment';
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
} from '../opportunityRunner';
import { askOutsiders, modelAsks, populationLimitOf } from '../outsiders';
import { residentReport, writeResidentReportJson } from '../report';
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
    readonly mode: string;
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
        mode: run.mode,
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
 * or undefined. Free mode only; an end at or before now is refused rather than run as nothing.
 */
export function continuousUntil(
  values: Pick<OperatorValues, 'until-ms' | 'hours' | 'mode'>,
  now: number,
): number | undefined {
  const given = values['until-ms'] ?? values.hours;
  if (given === undefined) return undefined;
  if (values['until-ms'] !== undefined && values.hours !== undefined)
    throw new Error('until-ms-and-hours-conflict');
  if (values.mode !== 'free') throw new Error('until-is-only-for-free-mode');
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
            driver: values.driver,
            softCompactTokens: values['soft-compact-tokens'],
            softCompactLowTokens: values['soft-compact-low-tokens'],
            brain: values.brain,
            brainSeed: values['brain-seed'],
            brainSteps: values['brain-steps'],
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
        configure: configure({}, backendEnvironment(one)),
      }))
    : [
        {
          name: 'model',
          concurrency: integer(values.concurrency, 1, MAX_RUN_CONCURRENCY),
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
    onLowered: (backend, tokensPerMinute) =>
      print({ backend, status: 'backend-lowered', tokensPerMinute }),
  });
  const { config } = pool.backends[0]!;
  const concurrency = plans.reduce((sum, one) => sum + one.concurrency, 0);
  const consolidationMaxConcurrency = resolveConsolidationMaxConcurrency();
  const wakeLocality = resolveWakeLocalityConfig({
    flag: values['wake-locality'],
    env: process.env.AIVILIZATION_WAKE_LOCALITY,
    hotCohortSizeFlag: values['wake-locality-hot-cohort-size'],
    hotCohortSizeEnv: process.env.AIVILIZATION_WAKE_LOCALITY_HOT_COHORT_SIZE,
    hotWindowMsEnv: process.env.AIVILIZATION_WAKE_LOCALITY_HOT_WINDOW_MS,
    maxDeferralsEnv: process.env.AIVILIZATION_WAKE_LOCALITY_MAX_DEFERRALS,
    fairnessLagMsEnv: process.env.AIVILIZATION_WAKE_LOCALITY_FAIRNESS_LAG_MS,
    maxConsecutiveHotStepsEnv: process.env.AIVILIZATION_WAKE_LOCALITY_MAX_CONSECUTIVE_HOT,
    runMode: values.mode,
    concurrency,
  });
  const calmHabitAutopilot = resolveCalmHabitAutopilotConfig({
    flag: values['calm-autopilot'],
    env: process.env.AIVILIZATION_CALM_HABIT_AUTOPILOT,
    reviewHoursFlag: values['calm-autopilot-review-hours'],
    reviewHoursEnv: process.env.AIVILIZATION_CALM_HABIT_AUTOPILOT_REVIEW_HOURS,
    runMode: values.mode,
  });
  const wakeStepGuardrail =
    values['wake-steps'] === undefined ? undefined : integer(values['wake-steps'], 1, 10_000);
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
    ...(values.mode === 'free'
      ? {
          wakeLocality: wakeLocalitySummary(wakeLocality),
          calmAutopilot: calmHabitAutopilotSummary(calmHabitAutopilot),
          ...(consolidationMaxConcurrency === undefined ? {} : { consolidationMaxConcurrency }),
        }
      : {}),
  };
  return {
    values,
    pool,
    config,
    concurrency,
    wakeLocality,
    calmHabitAutopilot,
    wakeStepGuardrail,
    signal: controller.signal,
    drain: draining.signal,
    stopReason: () => stopReason,
    description,
    /** No longer listens for the signals that stop a run. */
    end: removeStop,
  };
}

/** One town of a run: its runtime, its people's wakes, and the report it closes with. */
export async function openRunTown(run: ResidentRun, root: string, town?: string) {
  const { values, pool, config, concurrency, signal } = run;
  const { runtime, credentials } = openOperatorRuntime(
    root,
    undefined,
    run.wakeStepGuardrail === undefined ? undefined : { wakeStepGuardrail: run.wakeStepGuardrail },
  );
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
    live: (
      options: Pick<
        OpportunityRunnerOptions,
        'untilMs' | 'limit' | 'task' | 'advanceToPendingArrival'
      >,
    ) =>
      runResidentOpportunities({
        runtime,
        endpoint: server.url,
        token: (actorId) => credentials.issue(actorId),
        directory: (actorId) => residentDriverDirectory(root, config.kind, actorId),
        createDriver: (input) => residentDriverFactory(pool.configOf(input.actorId))(input),
        placeOf: pool.of,
        concurrency,
        timeoutMs: integer(values.timeout, 1000, 600_000),
        // Verification modes stop at the first provider failure, for inspection.
        failure:
          values.mode === 'free'
            ? {
                kind: 'hand-back',
                outage: {
                  ...DEFAULT_PROVIDER_OUTAGE_POLICY,
                  backoffBaseMs: integer(values['outage-backoff-ms'], 1, 900_000),
                  maxOutageMs: integer(values['max-outage-minutes'], 0, 10_080) * 60_000,
                },
              }
            : { kind: 'stop' },
        ...(locality === undefined ? {} : { wakeLocalityScheduler: locality }),
        ...(autopilot === undefined ? {} : { calmHabitAutopilotTracker: autopilot }),
        signal,
        drain: run.drain,
        ...(config.kind === 'agent' ? { onTimePassed: askWhoeverIsOutside } : {}),
        onEvent: (event) =>
          printOpportunityEvent(event, {
            model: config.model,
            concurrency,
            mode: values.mode,
            ...(town === undefined ? {} : { town }),
          }),
        ...options,
      }),
    close: async () => {
      try {
        await server.close();
        // A stopped run aborts background consolidations through the same signal; wait for them
        // to settle before the report and runtime close.
        await waitForPendingConsolidations();
        mkdirSync(root, { recursive: true, mode: 0o700 });
        const report = residentReport(runtime);
        const calmAutopilot = autopilot?.metrics();
        writeResidentReportJson(
          join(root, 'report.json'),
          calmAutopilot === undefined ? report : { ...report, calmAutopilot },
          { mode: 0o600 },
        );
        writeFileSync(
          join(root, 'report.md'),
          `# Resident experiment\n\nMode: ${values.mode}\n\nModel: ${config.model} (driver ${config.kind})\n\nSimulation time: ${report.simulationTime}\n\nJournal commits: ${report.revision}\n\n` +
            report.turns
              .map(
                (turn) =>
                  `## ${turn.actorId} / ${turn.id}\n\n${turn.status}; ${turn.calls} capability calls.\n\n${turn.summary}\n`,
              )
              .join('\n') +
            `\nDetailed authority evidence: report.json and journal.jsonl. Provider evidence: ${config.kind}/<resident>/<turn>.json. Verification mode is prompted integration testing, not evidence of spontaneous emergence.\n`,
          { mode: 0o600 },
        );
        print({
          report: join(root, 'report.json'),
          observerCommand: `pnpm residents serve --root ${root}`,
          ...(locality === undefined ? {} : { wakeLocality: locality.stats() }),
          ...(calmAutopilot === undefined ? {} : { calmAutopilot }),
          modelUse: pool.usage(),
        });
      } finally {
        runtime.close();
      }
    },
  };
}
