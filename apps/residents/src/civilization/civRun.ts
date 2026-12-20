/**
 * `civ run --root CIV_DIR --hours H [--mode clock|free …]` (W5.F, RFC W5 §4 纪元循环, D1–D4).
 *
 * Opens every member town (one writer each: the coordinator) and the ledger, resumes from the
 * ledger's last checkpoint and runs whole one-epoch steps until the civilization clock has moved H
 * hours. Each town is an `openSocietyTownHandle`: the coordinator only advances its clock, hands it
 * its mail and reads its committed outbox (CA4).
 *
 * - `--mode clock` (deterministic, no model): towns advance with no resident wakes; cadences,
 *   bodies, envelopes and the ledger run exactly as under residents.
 * - `--mode free` (the resident driver of `run`): within each epoch every wake due before the
 *   epoch's end runs in that town (continuous free mode, which stops there and never beyond), with
 *   `--concurrency` per town; the towns run their epoch at the same time and share the process's
 *   model gateway, one slot pool for all of them (`AIVILIZATION_LLM_MAX_CONCURRENCY`).
 *
 * One JSON line per epoch; a refused delivery, an overrun or a CV1–CV3 failure stops the run with
 * the ledger at its last good checkpoint.
 */
import { join } from 'node:path';
import {
  civilizationPaths,
  civLedgerGenesisHash,
  openCivLedger,
  openSocietyTownHandle,
  readCivilizationManifest,
  recoverCivCoordinator,
  runCivEpoch,
  type CivTownDrive,
  type CivTownHandle,
  type OpenSocietyRuntime,
} from '@aivilization/worker';
import { MAX_RUN_CONCURRENCY } from '../experiment';
import { DEFAULT_PROVIDER_OUTAGE_POLICY, runResidentOpportunities } from '../opportunityRunner';
import {
  describeResidentDriver,
  residentDriverDirectory,
  resolveResidentDriver,
  withTownMemoryDefault,
  type ResidentDriverConfig,
} from '../residentDriver';
import { brainRoutedDriverFactory } from '../brainRouting';
import {
  CalmHabitAutopilotTracker,
  calmHabitAutopilotSummary,
  resolveCalmHabitAutopilotConfig,
  type CalmHabitAutopilotConfig,
  type CalmHabitAutopilotMetrics,
} from '../habitAutopilot';
import {
  resolveWakeLocalityConfig,
  WakeLocalityScheduler,
  wakeLocalitySummary,
  type WakeLocalityConfig,
  type WakeLocalityStats,
} from '../wakeLocality';
import { resolveConsolidationMaxConcurrency } from '../memory/consolidationScheduler';
import { startResidentServer } from '../server';
import { integer, print } from '../operator/command';
import { openOperatorRuntime } from '../operator/runtime';
import type { CivSubcommand } from './civCli';
import { journeyOfEnvelope, migrationHandoff } from './migrationHandoff';

export const civRun: CivSubcommand = async ({ root, values }) => {
  if (values.hours === undefined) throw new Error('civ-run-needs-hours');
  const hours = Number(values.hours);
  if (!(hours > 0 && hours <= 24 * 365)) throw new Error('hours-must-be-positive');
  const mode = values.mode;
  if (mode !== 'clock' && mode !== 'free') throw new Error('civ-run-mode-is-clock-or-free');
  const civ = readCivilizationManifest(root);
  const paths = civilizationPaths(root);
  const ledger = openCivLedger({
    genesisHash: civLedgerGenesisHash(civ.definitionDigest),
    path: paths.ledger,
  });
  const townIds = Object.keys(civ.towns).sort();
  const resolvedConfig =
    mode === 'free'
      ? resolveResidentDriver({
          driver: values.driver,
          model: values.model,
          endpoint: values.endpoint,
          opencode: values.opencode,
          townReference: values['town-reference'],
          brain: values.brain,
          brainSeed: values['brain-seed'],
          brainSteps: values['brain-steps'],
          softCompactTokens: values['soft-compact-tokens'],
          softCompactLowTokens: values['soft-compact-low-tokens'],
          toolSet: values['tool-set'],
        })
      : undefined;
  const concurrency = integer(values.concurrency, 1, MAX_RUN_CONCURRENCY);
  const consolidationMaxConcurrency = resolveConsolidationMaxConcurrency();
  const wakeLocality: WakeLocalityConfig = resolveWakeLocalityConfig({
    flag: values['wake-locality'],
    env: process.env.AIVILIZATION_WAKE_LOCALITY,
    hotCohortSizeFlag: values['wake-locality-hot-cohort-size'],
    hotCohortSizeEnv: process.env.AIVILIZATION_WAKE_LOCALITY_HOT_COHORT_SIZE,
    hotWindowMsEnv: process.env.AIVILIZATION_WAKE_LOCALITY_HOT_WINDOW_MS,
    maxDeferralsEnv: process.env.AIVILIZATION_WAKE_LOCALITY_MAX_DEFERRALS,
    fairnessLagMsEnv: process.env.AIVILIZATION_WAKE_LOCALITY_FAIRNESS_LAG_MS,
    maxConsecutiveHotStepsEnv: process.env.AIVILIZATION_WAKE_LOCALITY_MAX_CONSECUTIVE_HOT,
    runMode: mode,
    concurrency,
  });
  const calmHabitAutopilot: CalmHabitAutopilotConfig = resolveCalmHabitAutopilotConfig({
    flag: values['calm-autopilot'],
    env: process.env.AIVILIZATION_CALM_HABIT_AUTOPILOT,
    reviewHoursFlag: values['calm-autopilot-review-hours'],
    reviewHoursEnv: process.env.AIVILIZATION_CALM_HABIT_AUTOPILOT_REVIEW_HOURS,
    runMode: mode,
  });
  const timeout = integer(values.timeout, 1000, 600_000);
  const controller = new AbortController();
  const stop = () => controller.abort('civ-run-stopped');
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  const opened: { runtime: OpenSocietyRuntime; close: () => Promise<void> }[] = [];
  const wakeSchedulers = new Map<string, WakeLocalityScheduler>();
  const autopilotTrackers = new Map<string, CalmHabitAutopilotTracker>();
  let describedConfig: ResidentDriverConfig | undefined;
  const townRootOf = (townId: string) => join(root, civ.towns[townId] ?? `towns/${townId}`);
  try {
    const handles: CivTownHandle[] = [];
    for (const townId of townIds) {
      const townRoot = townRootOf(townId);
      const { runtime, credentials } = openOperatorRuntime(townRoot);
      // A person this town admitted brings their driver directory along (migrationHandoff.ts).
      const onReceived = (envelope: Parameters<typeof journeyOfEnvelope>[0]) => {
        const journey = journeyOfEnvelope(envelope);
        if (journey === undefined) return;
        const [commit] = runtime.journal.readCommits(runtime.state.revision, 1);
        const arrived = (commit?.worldEvents ?? []).some(
          (event) => event.type === 'ResidentArrivedFromTown',
        );
        if (!arrived) return;
        print(
          migrationHandoff({
            journey,
            fromRoot: townRootOf(journey.fromTown),
            toRoot: townRoot,
          }),
        );
      };
      if (resolvedConfig === undefined) {
        opened.push({ runtime, close: () => Promise.resolve() });
        handles.push(openSocietyTownHandle({ townId, runtime, onReceived }));
        continue;
      }
      // A generation-2 town runs with its manifest's memory policy unless the run says otherwise.
      const config = withTownMemoryDefault(resolvedConfig, runtime.manifest);
      describedConfig ??= config;
      const server = await startResidentServer(runtime, credentials);
      opened.push({ runtime, close: () => server.close() });
      const scheduler =
        wakeLocality.mode === 'mru' ? new WakeLocalityScheduler(wakeLocality) : undefined;
      if (scheduler !== undefined) wakeSchedulers.set(townId, scheduler);
      const autopilotTracker =
        calmHabitAutopilot.mode === 'on'
          ? new CalmHabitAutopilotTracker(calmHabitAutopilot)
          : undefined;
      if (autopilotTracker !== undefined) autopilotTrackers.set(townId, autopilotTracker);
      const drive: CivTownDrive = async (town, untilMs) => {
        const outcome = await runResidentOpportunities({
          runtime: town,
          endpoint: server.url,
          token: (actorId) => credentials.issue(actorId),
          directory: (actorId) => residentDriverDirectory(townRoot, config.kind, actorId),
          createDriver: brainRoutedDriverFactory(config, undefined, town),
          concurrency,
          untilMs,
          timeoutMs: timeout,
          failure: {
            kind: 'hand-back',
            outage: {
              ...DEFAULT_PROVIDER_OUTAGE_POLICY,
              backoffBaseMs: integer(values['outage-backoff-ms'], 1, 900_000),
              maxOutageMs: integer(values['max-outage-minutes'], 0, 10_080) * 60_000,
            },
          },
          ...(scheduler === undefined ? {} : { wakeLocalityScheduler: scheduler }),
          ...(autopilotTracker === undefined
            ? {}
            : { calmHabitAutopilotTracker: autopilotTracker }),
          signal: controller.signal,
        });
        if (outcome.status !== 'until-reached' && outcome.status !== 'idle')
          throw new Error(`civ:town-run-${outcome.status}:${townId}`);
      };
      handles.push(openSocietyTownHandle({ townId, runtime, drive, onReceived }));
    }
    if (mode === 'free')
      print({
        ...(describedConfig === undefined
          ? {}
          : { driver: describeResidentDriver(describedConfig) }),
        wakeLocality: wakeLocalitySummary(wakeLocality),
        ...(consolidationMaxConcurrency === undefined ? {} : { consolidationMaxConcurrency }),
        calmAutopilot: calmHabitAutopilotSummary(calmHabitAutopilot),
        towns: townIds,
      });
    let state = recoverCivCoordinator(ledger.records(), townIds);
    const clock = { startsAt: civ.foundedAt, epochMs: civ.epochMs };
    const until = civ.foundedAt + state.epoch * civ.epochMs + Math.round(hours * 3_600_000);
    while (clock.startsAt + (state.epoch + 1) * clock.epochMs <= until) {
      if (controller.signal.aborted) {
        print({ status: 'stopped', epoch: state.epoch });
        break;
      }
      const step = await runCivEpoch({ clock, towns: handles, ledger, state });
      state = step.state;
      print({
        ...step.result,
        head: ledger.head(),
        custody: step.checkpoint.custody,
        towns: step.checkpoint.towns,
      });
    }
    print({ status: 'until-reached', epoch: state.epoch, head: ledger.head() });
    if (wakeSchedulers.size > 0) {
      const stats: Record<string, WakeLocalityStats> = {};
      for (const [townId, scheduler] of wakeSchedulers) stats[townId] = scheduler.stats();
      print({ wakeLocality: { config: wakeLocalitySummary(wakeLocality), towns: stats } });
    }
    if (autopilotTrackers.size > 0) {
      const towns: Record<string, CalmHabitAutopilotMetrics> = {};
      for (const [townId, tracker] of autopilotTrackers) towns[townId] = tracker.metrics();
      print({
        calmAutopilot: { config: calmHabitAutopilotSummary(calmHabitAutopilot), towns },
      });
    }
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    for (const town of opened) {
      try {
        await town.close();
      } finally {
        town.runtime.close();
      }
    }
  }
};
