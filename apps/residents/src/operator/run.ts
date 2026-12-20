import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  brainRoutingId,
  lastFinishedTurn,
  residentIds,
  type OpenSocietyRuntime,
} from '@aivilization/worker';
import { cityAppsVerificationTask, verifyCityAppsChain } from '../cityAppsVerification';
import { MAX_RUN_CONCURRENCY } from '../experiment';
import { preflightOpenCode } from '../openCodeExecutable';
import {
  brainRoutedDriverFactory,
  describeBrainRouting,
  resolveBrainRouting,
} from '../brainRouting';
import {
  resolveConsolidationMaxConcurrency,
  waitForPendingConsolidations,
} from '../memory/consolidationScheduler';
import { runMigrantLightSessions } from '../migrantSessions';
import {
  DEFAULT_PROVIDER_OUTAGE_POLICY,
  runResidentOpportunities,
  type OpportunityEvent,
} from '../opportunityRunner';
import {
  describeResidentDriver,
  residentDriverDirectory,
  resolveResidentDriver,
  withTownMemoryDefault,
} from '../residentDriver';
import { residentReport, verifyResidentChain, writeResidentReportJson } from '../report';
import { startResidentServer } from '../server';
import {
  calmHabitAutopilotSummary,
  resolveCalmHabitAutopilotConfig,
  type CalmHabitAutopilotMetrics,
} from '../habitAutopilot';
import {
  resolveWakeLocalityConfig,
  wakeLocalitySummary,
  type WakeLocalityStats,
} from '../wakeLocality';
import { integer, print, type OperatorCommand } from './command';
import type { OperatorValues } from './options';
import { openOperatorRuntime } from './runtime';

function verificationTask(runtime: OpenSocietyRuntime, actorId: string): string {
  if (lastFinishedTurn(runtime.state, actorId) !== undefined)
    return '链路验收模式（不是自然涌现研究）：这是再次唤醒。请查询实际地点/活动，检索自己的经历和认知，读取收到的消息或已知公共文档，依据真实证据更新一条自己的认知，并向另一位居民发送简短真实反馈。可继续自己想做的事，最后使用等待工具交接。不得声称没有工具证据的结果。';
  const others = residentIds(runtime.state).filter((id) => id !== actorId);
  return `链路验收模式（不是自然涌现研究）：请用真实工具验证完整链路。先自主发现所需能力并观察世界；检索个人经历；创建一条自己的目标或认识；查询已有公共信息空间，若没有合适空间可创建允许大家投稿的公共空间，并写一篇你自己的文档（内容由你决定）；通过消息告知一位居民 ${others.join(' / ')} 这份文档的位置；发起前往一个可达地点的真实移动并确认工具返回的行程状态；最后使用等待工具等待到达并留下摘要。已有消息可阅读、回应。具体想法、地点和文字由你决定。动作失败时根据实际错误修正，不伪造成功。`;
}

/** The run's JSON lines; scripts and experiments read `status`, `simulationTime` and the ordinals. */
function printOpportunityEvent(
  event: OpportunityEvent,
  run: { readonly model: string; readonly concurrency: number; readonly mode: string },
) {
  switch (event.kind) {
    case 'started':
      print({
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
        status: 'resident-isolated',
        actorId: event.actorId,
        turnId: event.turnId,
        reason: event.reason,
      });
      return;
    case 'idle':
      print({ status: 'idle', simulationTime: event.simulationTime });
      return;
    case 'provider-unavailable':
      print({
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

/** `run` — drives residents' wakes (free, verification or apps-verification). */
export const runCommand: OperatorCommand = {
  name: 'run',
  help: [
    '  run     --root DIR --turns 4 --mode free|verification|apps-verification [--driver agent|opencode] [--model MODEL] [--concurrency N]',
    '          --driver agent (default): the native resident agent calls an OpenAI-compatible endpoint in this process;',
    '          needs --model or AIVILIZATION_LLM_MODEL, --endpoint URL or AIVILIZATION_LLM_ENDPOINT, and AIVILIZATION_LLM_API_KEY',
    '          (optional AIVILIZATION_LLM_MAX_ATTEMPTS, AIVILIZATION_LLM_TIMEOUT_MS, AIVILIZATION_LLM_MAX_TOKENS, AIVILIZATION_LLM_PARALLEL_TOOL_CALLS=on|off, AIVILIZATION_LLM_SESSION_SCOPE=conversation|resident, AIVILIZATION_RESIDENT_BATCH_CUE=on|off, AIVILIZATION_CONSOLIDATION_MAX_CONCURRENCY=N, and the model gateway: AIVILIZATION_LLM_MAX_CONCURRENCY, _MIN_CONCURRENCY, _TARGET_LATENCY_MS, _MAX_RPM, _HEDGE_QUANTILE, _HEDGE_MIN_SAMPLES, one slot pool for every resident, town and seed in the process, and AIVILIZATION_LLM_SESSION_HEADER for a gateway that wants a session header such as x-opencode-session); each resident keeps one continuing',
    '          conversation (agent/<id>/conversation.json); a wake adds only the time, why, and what changed.',
    '          Unified three-level soft compaction (one path for every model tier, tuned only by parameters):',
    '          1) below AIVILIZATION_RESIDENT_SOFT_COMPACT_TOKENS (default 75% of compactTokens; or',
    '          --soft-compact-tokens N) requests only append; reaching it batch-shortens older bulky tool results',
    '          in place down to AIVILIZATION_RESIDENT_SOFT_COMPACT_LOW_TOKENS (default 50% of the soft watermark,',
    '          or --soft-compact-low-tokens N; results over ..._TOOL_SOFT_COMPACT_CHARS, default 260), so the',
    '          byte prefix stays cacheable between batches; --soft-compact-tokens 0 (or env 0) disables level 1',
    '          completely until level 2, and softCompactTokens >= compactTokens keeps level 1 off until level 2',
    '          (only the hard-limit emergency may shorten history);',
    '          2) at AIVILIZATION_RESIDENT_COMPACT_TOKENS (default 160000) the resident writes a notebook note,',
    '          flushes memory/handoff, earlier turns are folded, the newest turns within ..._TAIL_TOKENS (default 12000)',
    '          stay nearly verbatim and the SAME conversation continues from refreshed memory and town context;',
    '          3) AIVILIZATION_RESIDENT_HARD_LIMIT_TOKENS (default 220000) closes the wake safely and compacts in place,',
    '          with provider overflow/reopening as the fallback; ..._CONTEXT_WINDOW_TOKENS (default 1000000) bounds all',
    '          thresholds (e.g. a 128k deployment sets context 128000, compact 80000, hard 110000);',
    '          optional AIVILIZATION_RESIDENT_BACKEND_COMPACTION (JSON object keyed by x-strata-backend or model:<name>)',
    '          overrides compactTokens/hardLimitTokens/contextWindowTokens dynamically per serving backend;',
    '          AIVILIZATION_RESIDENT_REASONING_ACROSS_WAKES=keep|drop (default keep): drop leaves the reasoning text of finished',
    '          wakes out of the saved conversation',
    '          AIVILIZATION_RESIDENT_PROMPT_POLICY=continuing-v1|dossier-v1 (default continuing-v1): dossier-v1 is kept ONLY as',
    '          a historical-compatibility mode for old archives (lr32 etc.) replayed by replay-bench/fork-at: it gives every',
    '          wake a bounded dossier instead of a conversation: one shared prefix for every resident, then',
    '          the dossier and the wake as plain text; the cold first request within AIVILIZATION_RESIDENT_COLD_TOKENS',
    '          (default 8000), later requests only append, up to ..._REQUEST_TOKENS (default 16000); also',
    '          ..._DOSSIER_TOKENS 2600, ..._WAKE_TOKENS 1500, ..._TOOL_RESULT_CHARS 3000,',
    '          ..._REFERENCE index|full (default index: the town reference as a topic index). New towns and the default',
    '          driver always use the unified continuing conversation path;',
    '          AIVILIZATION_RESIDENT_WAKE_STEPS=N (default 40, or the town policy maxCallsPerTurn): one wake step',
    '          guardrail for adult, child and reply wakes; also records at founding with init --wake-steps N',
    '          [--wake-steps N] (default manifest policy maxCallsPerTurn = 40; or AIVILIZATION_RESIDENT_WAKE_STEPS=N):',
    '          one wake step guardrail shared by adult, child and reply wakes; init --wake-steps records it',
    '          [--timeout MS] (default 180000) aborts a wake; a step that ends past 80% of it closes the wake with a handoff',
    "          [--town-reference on|off] (or AIVILIZATION_TOWN_REFERENCE; default on): lead each conversation with the town's",
    '          stable facts (town-reference-v1); off only to compare runs without it',
    '          --driver opencode: one OpenCode process per resident slot (about 550 MB each) [--opencode EXECUTABLE]',
    `          free mode: --concurrency N (default 1, at most ${MAX_RUN_CONCURRENCY}): up to N residents due at the same simulated`,
    '          time act at once; when one finishes the next due resident starts (on the wake grid; a town without it runs in',
    '          rounds of N); the clock moves only when nobody is running and nobody is due, except in a gen2 town',
    '          (wake-window-v1): there it moves while wakes run, at most the lookahead past the oldest running wake',
    '          free mode: [--target-opportunities N (run until the town has N opportunities in which a resident acted; resumable)]',
    '          free mode, continuous: [--until-ms T | --hours H] every wake that falls due before simulated instant T (or H hours',
    '          from now) runs, scheduled, message and reply wakes alike; the clock moves only between them and stops at T;',
    '          --turns is not applied (--target-opportunities still is)',
    '          free mode: [--wake-locality mru|off] (or AIVILIZATION_WAKE_LOCALITY; default mru in free mode, off',
    '          elsewhere): ready-queue working-set locality reorders residents due at one instant to prefer the',
    '          bounded hot cohort (default ceil(concurrency*1.5); --wake-locality-hot-cohort-size N or',
    '          AIVILIZATION_WAKE_LOCALITY_HOT_COHORT_SIZE overrides it; _HOT_WINDOW_MS, _MAX_DEFERRALS,',
    '          _FAIRNESS_LAG_MS, _MAX_CONSECUTIVE_HOT tune lookahead pinning and fairness) with frontier,',
    '          deferral and overdue fairness bounds; off keeps the town same-instant order exactly as before',
    '          free mode: [--calm-autopilot on|off] (or AIVILIZATION_CALM_HABIT_AUTOPILOT; default on in free',
    '          mode, off elsewhere): runs a resident own active habit (eat/buy/sleep/commute-work) with 0 LLM',
    '          calls when zero life-inflection signals hold and wakes the full LLM brain immediately on any',
    '          inflection, refusal or daily review window [--calm-autopilot-review-hours 24]',
    '          free mode: a provider failure before any call hands the opportunity back and is retried after a wait',
    '          (--outage-backoff-ms 60000, doubling up to 15 minutes); gives up after --max-outage-minutes 180',
    '          verification modes: one resident at a time; the first provider failure ends the run',
    '          SIGINT/SIGTERM: running wakes are aborted, their turns finished (or handed back), the report written',
    '          [--brain-tiers FILE] (heterogeneous-brain-v1 towns): {"version":"brain-ledger-v2","models":{"A":..,"B":..,"C":..}}',
    '          routes each wake to its tier\'s model (optional "promptPolicies":{"C":"dossier-v1"} per tier);',
    '          [--brain-routing uniform] one model for every tier (wake rules unchanged)',
    '          [--brain zi-u|zi-c|heuristic-v1 [--brain-seed S] [--brain-steps MEAN|JSON_HISTOGRAM]] (brain-providers-v1, agent',
    '          driver, no model or network): zero-intelligence acts drawn from the capability catalog (zi-c: within the cash,',
    '          refused acts redrawn) or four myopic rules; acts per wake default to a geometric draw with mean 4.66',
  ],
  async run({ root, values }) {
    // Resolved before the town is opened or anyone's opportunity is taken.
    const resolved = resolveResidentDriver({
      driver: values.driver,
      model: values.model,
      endpoint: values.endpoint,
      opencode: values.opencode,
      townReference: values['town-reference'],
      softCompactTokens: values['soft-compact-tokens'],
      softCompactLowTokens: values['soft-compact-low-tokens'],
      toolSet: values['tool-set'],
      brain: values.brain,
      brainSeed: values['brain-seed'],
      brainSteps: values['brain-steps'],
    });
    const concurrencyBeforeRun = integer(values.concurrency, 1, MAX_RUN_CONCURRENCY);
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
      concurrency: concurrencyBeforeRun,
    });
    const calmHabitAutopilot = resolveCalmHabitAutopilotConfig({
      flag: values['calm-autopilot'],
      env: process.env.AIVILIZATION_CALM_HABIT_AUTOPILOT,
      reviewHoursFlag: values['calm-autopilot-review-hours'],
      reviewHoursEnv: process.env.AIVILIZATION_CALM_HABIT_AUTOPILOT_REVIEW_HOURS,
      runMode: values.mode,
    });
    // heterogeneous-brain-v1: a model per tier is a run setting, resolved before the town opens.
    const routing = resolveBrainRouting({
      brainTiers: values['brain-tiers'],
      brainRouting: values['brain-routing'],
      model: resolved.model,
    });
    const wakeStepGuardrail =
      values['wake-steps'] === undefined ? undefined : integer(values['wake-steps'], 1, 10_000);
    const controller = new AbortController();
    const stop = () => controller.abort('run-stopped');
    const removeStop = () => {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
    };
    // Registered before the town opens: a stop during startup leaves the journal consistent and
    // the run starts no wake or model request.
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    let opened: ReturnType<typeof openOperatorRuntime>;
    try {
      opened = openOperatorRuntime(
        root,
        undefined,
        wakeStepGuardrail === undefined ? undefined : { wakeStepGuardrail },
      );
    } catch (error) {
      removeStop();
      throw error;
    }
    const { runtime, credentials } = opened;
    // A generation-2 town runs with memory-continuity-v1 unless the run says otherwise.
    const config = withTownMemoryDefault(resolved, runtime.manifest);
    print({
      ...describeResidentDriver(config),
      ...(config.kind === 'opencode' ? { opencode: preflightOpenCode(config.executable) } : {}),
      ...(routing === undefined ? {} : { brainRouting: describeBrainRouting(routing) }),
      ...(values.mode === 'free'
        ? {
            wakeLocality: wakeLocalitySummary(wakeLocality),
            calmAutopilot: calmHabitAutopilotSummary(calmHabitAutopilot),
            ...(consolidationMaxConcurrency === undefined ? {} : { consolidationMaxConcurrency }),
          }
        : {}),
    });
    if (routing !== undefined) {
      if (runtime.manifest.policy.brainTiers === undefined && !routing.uniform) {
        runtime.close();
        removeStop();
        throw new Error('--brain-tiers needs a town founded with heterogeneous-brain-v1');
      }
      // The run's own record (AC7), beside the report; never town data.
      writeFileSync(
        join(root, 'brain-routing.json'),
        `${JSON.stringify(describeBrainRouting(routing), null, 2)}\n`,
        { mode: 0o600 },
      );
    }
    const server = await startResidentServer(runtime, credentials).catch((error: unknown) => {
      runtime.close();
      removeStop();
      throw error;
    });
    let wakeLocalityStats: WakeLocalityStats | undefined;
    let calmAutopilotStats: CalmHabitAutopilotMetrics | undefined;
    try {
      const turnCount = integer(values.turns, 1, 1000);
      const timeout = integer(values.timeout, 1000, 600_000);
      const concurrency = concurrencyBeforeRun;
      if (concurrency > 1 && values.mode !== 'free')
        throw new Error('concurrency-is-only-for-free-mode');
      if (values['target-opportunities'] !== undefined && values.mode !== 'free')
        throw new Error('target-opportunities-is-only-for-free-mode');
      const untilMs = continuousUntil(values, runtime.state.world.clock.now);
      const outcome = await runResidentOpportunities({
        runtime,
        endpoint: server.url,
        token: (actorId) => credentials.issue(actorId),
        directory: (actorId) => residentDriverDirectory(root, config.kind, actorId),
        createDriver: brainRoutedDriverFactory(config, routing, runtime),
        concurrency,
        ...(untilMs === undefined ? {} : { untilMs }),
        // Continuous mode runs to its instant; a town-wide target or --turns still bounds a run.
        ...(values['target-opportunities'] !== undefined
          ? {
              limit: {
                // A town-wide target: resuming with the same target does nothing more.
                acted: Math.max(
                  0,
                  integer(values['target-opportunities'], 1, 1_000_000) -
                    runtime.state.actedOpportunities,
                ),
              },
            }
          : untilMs === undefined
            ? { limit: { turns: turnCount } }
            : {}),
        timeoutMs: timeout,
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
        ...(values.mode === 'verification'
          ? {
              task: (actorId: string) => verificationTask(runtime, actorId),
              advanceToPendingArrival: true,
            }
          : {}),
        ...(values.mode === 'apps-verification'
          ? { task: (actorId: string) => cityAppsVerificationTask(runtime, actorId) }
          : {}),
        ...(wakeLocality.mode === 'mru' ? { wakeLocality } : {}),
        ...(calmHabitAutopilot.mode === 'on' ? { calmHabitAutopilot } : {}),
        signal: controller.signal,
        // W4 §7: a migrant's light session runs once a simulated day on the tier-C model.
        ...(config.kind === 'agent' && runtime.townDefinition.w3?.migrantLabor !== undefined
          ? {
              onNewDay: async (day: number) => {
                const outcomes = await runMigrantLightSessions({
                  runtime,
                  client: config.client,
                  model: routing?.models.C ?? config.model,
                  ...(routing === undefined ? {} : { routingId: brainRoutingId(routing) }),
                  day,
                  signal: controller.signal,
                  memory: config.memory ?? null,
                  ...(config.promptPolicy === undefined
                    ? {}
                    : { promptPolicy: config.promptPolicy }),
                  ...(config.toolSet === undefined ? {} : { toolSet: config.toolSet }),
                });
                if (outcomes.length > 0) print({ migrantSessions: day, outcomes });
              },
            }
          : {}),
        onEvent: (event) =>
          printOpportunityEvent(event, {
            model: config.model,
            concurrency,
            mode: values.mode,
          }),
      });
      wakeLocalityStats = outcome.wakeLocality;
      calmAutopilotStats = outcome.calmAutopilot;
      if (outcome.status === 'stopped') print({ status: 'stopped' });
      if (outcome.status === 'until-reached')
        print({ status: 'until-reached', simulationTime: runtime.state.world.clock.now });
      if (
        outcome.status === 'provider-error' ||
        outcome.status === 'provider-outage' ||
        outcome.status === 'provider-rejected'
      )
        process.exitCode = 1;
    } finally {
      removeStop();
      try {
        await server.close();
        // A stopped run aborts background consolidations through the same signal; wait for them
        // to settle before the report and runtime close.
        await waitForPendingConsolidations();
        mkdirSync(root, { recursive: true, mode: 0o700 });
        const report = residentReport(runtime);
        if (values.mode === 'verification' || values.mode === 'apps-verification') {
          const verification =
            values.mode === 'verification'
              ? verifyResidentChain(runtime)
              : verifyCityAppsChain(runtime);
          writeFileSync(join(root, 'verification.json'), JSON.stringify(verification, null, 2), {
            mode: 0o600,
          });
          print(verification);
          if (!verification.passed) process.exitCode = 1;
        }
        writeResidentReportJson(
          join(root, 'report.json'),
          calmAutopilotStats === undefined
            ? report
            : { ...report, calmAutopilot: calmAutopilotStats },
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
          ...(wakeLocalityStats === undefined ? {} : { wakeLocality: wakeLocalityStats }),
          ...(calmAutopilotStats === undefined ? {} : { calmAutopilot: calmAutopilotStats }),
        });
      } finally {
        runtime.close();
      }
    }
  },
};
