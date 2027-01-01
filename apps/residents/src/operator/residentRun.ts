import { OpenSocietyRuntime } from '@aivilization/worker';
/**
 * What a run of residents is made of, for one town and for several alike: the model they think by
 * with its bounds, how a run is stopped, and each town with its people's drivers. `run` lives one town
 * by it, `civ run` several at once; all their residents think through the one entry.
 */
import {
  CalmHabitAutopilotTracker,
  calmHabitAutopilotSummary,
  resolveCalmHabitAutopilotConfig,
} from '../habitAutopilot';
import { openModelEntry, parseMachines } from '../modelEntry';
import {
  resolveConsolidationMaxConcurrency,
  waitForPendingConsolidations,
} from '../memory/consolidationScheduler';
import {
  DEFAULT_PROVIDER_OUTAGE_POLICY,
  residentDriverFactory,
  residentOpportunities,
  type OpportunityEvent,
} from '../opportunityRunner';
import { askOutsiders, modelAsks, populationLimitOf } from '../outsiders';
import {
  concurrencyFrom,
  describeResidentDriver,
  residentDriverDirectory,
  resolveResidentDriver,
} from '../residentDriver';
import { integer, print } from './command';
import type { OperatorValues } from './options';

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

/** The model, options and stop signals, settled before a town is opened. `root` keeps what it used. */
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
    AIVILIZATION_LLM_MAX_TOTAL_TOKENS: totalTokens,
    AIVILIZATION_LLM_MACHINES: machines,
    AIVILIZATION_LLM_SESSION_HEADER: sessionHeader,
  } = process.env;
  const concurrency = concurrencyFrom(process.env);
  // Resolved before the town is opened or anyone's opportunity is taken.
  const model = openModelEntry({
    root,
    concurrency,
    ...(totalTokens ? { maxTotalTokens: integer(totalTokens, 1, Number.MAX_SAFE_INTEGER) } : {}),
    ...(machines ? { machines: parseMachines(machines) } : {}),
    ...(sessionHeader ? { sessionHeader } : {}),
    configure: (fetch) =>
      resolveResidentDriver({
        model: values.model,
        endpoint: values.endpoint,
        brain: values.brain,
        fetch,
      }),
    drain,
    stop: (reason) => {
      process.exitCode = 1;
      abort(reason);
    },
    onWait: (wait) => print({ status: 'request-waits', ...wait }),
  });
  const consolidationMaxConcurrency = resolveConsolidationMaxConcurrency();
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
    ...describeResidentDriver(model.config),
    concurrency,
    calmAutopilot: calmHabitAutopilotSummary(calmHabitAutopilot),
    ...(consolidationMaxConcurrency === undefined ? {} : { consolidationMaxConcurrency }),
  };
  return {
    values,
    model,
    concurrency,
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
export function openRunTown(run: ResidentRun, root: string, town?: string) {
  const { values, model, concurrency, signal } = run;
  const { config } = model;
  const runtime = new OpenSocietyRuntime(root);
  // One of each for all the hours this run lives in the town.
  const autopilot =
    run.calmHabitAutopilot.mode === 'on'
      ? new CalmHabitAutopilotTracker(run.calmHabitAutopilot)
      : undefined;
  const askWhoeverIsOutside = async () => {
    const outsiders = await askOutsiders({
      runtime,
      populationLimit: populationLimitOf(
        runtime,
        values['population-limit'] === undefined
          ? undefined
          : integer(values['population-limit'], 1, 100_000),
      ),
      ask: modelAsks(runtime, model.questions.client, config.model, { signal }),
      signal,
    });
    if (outsiders.length > 0) print({ ...(town === undefined ? {} : { town }), outsiders });
  };
  const wakes = residentOpportunities({
    runtime,
    directory: (actorId) => residentDriverDirectory(root, config.kind, actorId),
    createDriver: residentDriverFactory(config),
    concurrency,
    timeoutMs: integer(values.timeout, 1000, 600_000),
    failure: { kind: 'hand-back', outage: DEFAULT_PROVIDER_OUTAGE_POLICY },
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
  });
  return {
    runtime,
    /** Every wake that is due before the instant given; `keepRunning`: wakes may outlast it. */
    live: wakes.run,
    close: async () => {
      try {
        await wakes.settled();
        // A stopped run aborts background consolidations through the same signal; wait for them
        // to settle before the runtime closes.
        await waitForPendingConsolidations();
        model.save();
        print({
          ...(autopilot === undefined ? {} : { calmAutopilot: autopilot.metrics() }),
          modelUse: model.usage(),
        });
      } finally {
        runtime.close();
      }
    },
  };
}
