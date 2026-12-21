import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import {
  OPEN_CAPABILITY_CATALOG_VERSION,
  RESIDENT_SKILL_VERSION,
  isTownProfile,
  type OpenSocietyManifest,
} from '@aivilization/worker';
import { RESIDENT_AGENT_PROMPT_VERSION_AI_NATIVE } from './residentAgentPrompt';
import {
  describeResidentDriver,
  residentDriverDirectory,
  resolveResidentDriver,
  type ResidentDriverConfig,
} from './residentDriver';
import {
  DEFAULT_PROVIDER_OUTAGE_POLICY,
  MAX_RESIDENT_CONCURRENCY,
  runResidentOpportunities,
} from './opportunityRunner';
import { brainRoutedDriverFactory } from './brainRouting';
import { resolveWakeLocalityConfig, wakeLocalitySummary } from './wakeLocality';
import { residentReport, writeResidentReportJson } from './report';
import { startResidentServer } from './server';
import { openOperatorRuntime } from './operator/runtime';

/**
 * A free-run experiment: arms (towns, or seeds of one town) that run at once in this process with
 * the same model and settings until each reaches a target number of acted opportunities. All arms
 * share the process's model gateway, one slot pool (`AIVILIZATION_LLM_MAX_CONCURRENCY`), so a pool
 * a single small town cannot fill is filled by the arms together. Settings that change what is
 * being compared are pinned into each town on the first run; only the target and the outage limit
 * may change later (to extend a run). Every start records which engine build ran.
 */
const EXPERIMENT_VERSION = 'open-society-experiment-v1';
/**
 * Parallel resident slots in one run (with OpenCode, each is a process of about 550 MB): the
 * runner's bound on wakes in flight (`MAX_RESIDENT_CONCURRENCY`).
 */
export const MAX_RUN_CONCURRENCY = MAX_RESIDENT_CONCURRENCY;
type ExperimentArm = {
  readonly name: string;
  readonly root: string;
  readonly profile: string;
  readonly count: number;
  readonly initialization: 'settled' | 'newcomers';
};
type ExperimentDefinition = {
  readonly version: typeof EXPERIMENT_VERSION;
  readonly name: string;
  readonly model: string;
  /** Default `agent`; its endpoint and key come from `endpoint` or the environment. */
  readonly driver?: 'agent' | 'opencode';
  readonly endpoint?: string;
  readonly opencode?: string;
  readonly timeoutMs: number;
  readonly concurrency: number;
  readonly targetOpportunities: number;
  readonly maxOutageMinutes: number;
  readonly arms: readonly ExperimentArm[];
};

function fail(field: string): never {
  throw new Error(`invalid-experiment:${field}`);
}
function int(value: unknown, field: string, min: number, max: number): number {
  if (!Number.isSafeInteger(value) || (value as number) < min || (value as number) > max)
    fail(field);
  return value as number;
}
function text(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 500) fail(field);
  return value;
}
export function parseExperiment(value: unknown): ExperimentDefinition {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) fail('object');
  const v = value as Record<string, unknown>;
  const known = [
    'version',
    'name',
    'model',
    'driver',
    'endpoint',
    'opencode',
    'timeoutMs',
    'concurrency',
    'targetOpportunities',
    'maxOutageMinutes',
    'arms',
  ];
  for (const key of Object.keys(v)) if (!known.includes(key)) fail(key);
  if (v.version !== EXPERIMENT_VERSION) fail('version');
  if (!Array.isArray(v.arms) || v.arms.length < 1 || v.arms.length > 8) fail('arms');
  const arms = v.arms.map((arm: unknown, i): ExperimentArm => {
    if (arm === null || typeof arm !== 'object') fail(`arms[${i}]`);
    const a = arm as Record<string, unknown>;
    for (const key of Object.keys(a))
      if (!['name', 'root', 'profile', 'count', 'initialization'].includes(key))
        fail(`arms[${i}].${key}`);
    if (!isTownProfile(a.profile)) fail(`arms[${i}].profile`);
    if (a.initialization !== 'settled' && a.initialization !== 'newcomers')
      fail(`arms[${i}].initialization`);
    return {
      name: text(a.name, `arms[${i}].name`),
      root: text(a.root, `arms[${i}].root`),
      profile: a.profile,
      count: int(a.count, `arms[${i}].count`, 1, 50),
      initialization: a.initialization,
    };
  });
  if (new Set(arms.map((a) => resolve(a.root))).size !== arms.length) fail('arms.root-duplicate');
  if (new Set(arms.map((a) => a.name)).size !== arms.length) fail('arms.name-duplicate');
  if (v.driver !== undefined && v.driver !== 'agent' && v.driver !== 'opencode') fail('driver');
  const driver = v.driver ?? 'agent';
  if (v.opencode !== undefined && driver !== 'opencode') fail('opencode-requires-driver-opencode');
  if (v.endpoint !== undefined && driver !== 'agent') fail('endpoint-requires-driver-agent');
  return {
    version: EXPERIMENT_VERSION,
    name: text(v.name, 'name'),
    model: text(v.model, 'model'),
    driver,
    ...(v.endpoint === undefined ? {} : { endpoint: text(v.endpoint, 'endpoint') }),
    ...(v.opencode === undefined ? {} : { opencode: text(v.opencode, 'opencode') }),
    timeoutMs: int(v.timeoutMs, 'timeoutMs', 1000, 600_000),
    concurrency: int(v.concurrency, 'concurrency', 1, MAX_RUN_CONCURRENCY),
    targetOpportunities: int(v.targetOpportunities, 'targetOpportunities', 1, 1_000_000),
    maxOutageMinutes: int(v.maxOutageMinutes, 'maxOutageMinutes', 0, 10_080),
    arms,
  };
}

/**
 * What may not change once an arm has run: everything except the target and outage limit. The
 * agent driver also pins its prompt version, so a changed prompt cannot extend an arm silently;
 * OpenCode arms keep the pin shape they had before drivers were selectable.
 */
function pinned(definition: ExperimentDefinition, arm: ExperimentArm) {
  return {
    version: definition.version,
    name: definition.name,
    model: definition.model,
    ...(definition.driver === 'opencode'
      ? {}
      : { driver: 'agent', promptVersion: RESIDENT_AGENT_PROMPT_VERSION_AI_NATIVE }),
    opencode: definition.opencode ?? null,
    timeoutMs: definition.timeoutMs,
    concurrency: definition.concurrency,
    arm,
  };
}
/** JSON with sorted keys, so the pin does not depend on property order. */
function sortedJson(value: unknown): string {
  return JSON.stringify(
    value,
    (_key, v: unknown) =>
      v !== null && typeof v === 'object' && !Array.isArray(v)
        ? Object.fromEntries(
            Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)),
          )
        : v,
    2,
  );
}
function fileDigest(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** Prepare every arm (init, check, pin) before any of them starts running. */
function prepareExperiment(definition: ExperimentDefinition, cli: string) {
  const require = createRequire(import.meta.url);
  // Fails before any arm is touched when the agent's endpoint, key or model is missing.
  const driver = resolveResidentDriver({
    driver: definition.driver,
    model: definition.model,
    endpoint: definition.endpoint,
    opencode: definition.opencode,
  });
  const engine = {
    catalog: OPEN_CAPABILITY_CATALOG_VERSION,
    skill: RESIDENT_SKILL_VERSION,
    residentsCli: fileDigest(cli),
    worker: fileDigest(require.resolve('@aivilization/worker')),
    driver: describeResidentDriver(driver),
  };
  let wakeGrid: string | undefined;
  const prepared = definition.arms.map((arm) => {
    const root = resolve(arm.root);
    if (!existsSync(join(root, 'manifest.json'))) {
      const init = spawnSync(
        process.execPath,
        [
          cli,
          'init',
          '--root',
          root,
          '--count',
          String(arm.count),
          '--initialization',
          arm.initialization,
          '--profile',
          arm.profile,
        ],
        { encoding: 'utf8' },
      );
      if (init.status !== 0)
        throw new Error(`experiment-arm-init-failed:${arm.name}:${init.stderr}`);
    }
    const manifest = JSON.parse(
      readFileSync(join(root, 'manifest.json'), 'utf8'),
    ) as OpenSocietyManifest;
    if (
      manifest.provenance.runProfile !== arm.profile ||
      manifest.residents.length !== arm.count ||
      manifest.initialization !== arm.initialization
    )
      throw new Error(`experiment-arm-town-mismatch:${arm.name}`);
    // Arms scheduled differently (wake grid, wake window, same-instant order) are not comparable
    // (see planResidentRound).
    const grid = JSON.stringify([
      manifest.policy.wakeGrid ?? null,
      manifest.policy.wakeWindow ?? null,
      manifest.policy.scheduleOrder ?? null,
    ]);
    if ((wakeGrid ??= grid) !== grid)
      throw new Error(`experiment-arm-wake-grid-mismatch:${arm.name}`);
    const pinPath = join(root, 'experiment.json');
    const pin = `${sortedJson(pinned(definition, arm))}\n`;
    if (!existsSync(pinPath)) writeFileSync(pinPath, pin, { flag: 'wx', mode: 0o600 });
    else if (readFileSync(pinPath, 'utf8') !== pin)
      throw new Error(`experiment-arm-settings-changed:${arm.name}`);
    return { arm, root, engine };
  });
  return { driver, arms: prepared };
}

/**
 * Run every prepared arm at once, in this process, to the target; resolves with each arm's exit
 * code (0, or 1 after a provider failure or an error). Each arm writes its run's JSON lines to
 * `run.log` and its report to `report.json` in its own directory; `onLine` hears when each starts
 * and finishes.
 */
export async function runExperiment(
  definition: ExperimentDefinition,
  cli: string,
  onLine: (line: unknown) => void,
  signal?: AbortSignal,
): Promise<{ readonly arm: string; readonly exitCode: number | null }[]> {
  const { driver, arms } = prepareExperiment(definition, cli);
  return Promise.all(
    arms.map(async ({ arm, root, engine }) => {
      appendFileSync(
        join(root, 'experiment-runs.jsonl'),
        `${JSON.stringify({
          startedAt: new Date().toISOString(),
          experiment: definition.name,
          targetOpportunities: definition.targetOpportunities,
          maxOutageMinutes: definition.maxOutageMinutes,
          engine,
        })}\n`,
        { mode: 0o600 },
      );
      onLine({ arm: arm.name, root, status: 'started' });
      const exitCode = await runArm(definition, driver, root, signal).catch((error: unknown) => {
        appendFileSync(
          join(root, 'run.log'),
          `${JSON.stringify({ status: 'failed', error: error instanceof Error ? error.message : String(error) })}\n`,
          { mode: 0o600 },
        );
        return 1;
      });
      onLine({ arm: arm.name, status: 'finished', exitCode });
      return { arm: arm.name, exitCode };
    }),
  );
}

/** One arm in free mode to the experiment's target; the exit code `run` would end with. */
async function runArm(
  definition: ExperimentDefinition,
  driver: ResidentDriverConfig,
  root: string,
  signal: AbortSignal | undefined,
): Promise<number> {
  const log = (line: unknown) =>
    appendFileSync(join(root, 'run.log'), `${JSON.stringify(line)}\n`, { mode: 0o600 });
  const wakeLocality = resolveWakeLocalityConfig({
    env: process.env.AIVILIZATION_WAKE_LOCALITY,
    hotCohortSizeEnv: process.env.AIVILIZATION_WAKE_LOCALITY_HOT_COHORT_SIZE,
    hotWindowMsEnv: process.env.AIVILIZATION_WAKE_LOCALITY_HOT_WINDOW_MS,
    maxDeferralsEnv: process.env.AIVILIZATION_WAKE_LOCALITY_MAX_DEFERRALS,
    fairnessLagMsEnv: process.env.AIVILIZATION_WAKE_LOCALITY_FAIRNESS_LAG_MS,
    maxConsecutiveHotStepsEnv: process.env.AIVILIZATION_WAKE_LOCALITY_MAX_CONSECUTIVE_HOT,
    runMode: 'free',
    concurrency: definition.concurrency,
  });
  const { runtime, credentials } = openOperatorRuntime(root);
  try {
    const server = await startResidentServer(runtime, credentials);
    try {
      log({
        ...describeResidentDriver(driver),
        mode: 'free',
        concurrency: definition.concurrency,
        wakeLocality: wakeLocalitySummary(wakeLocality),
      });
      const outcome = await runResidentOpportunities({
        runtime,
        endpoint: server.url,
        token: (actorId) => credentials.issue(actorId),
        directory: (actorId) => residentDriverDirectory(root, driver.kind, actorId),
        createDriver: brainRoutedDriverFactory(driver, undefined, runtime),
        concurrency: definition.concurrency,
        limit: {
          acted: Math.max(0, definition.targetOpportunities - runtime.state.actedOpportunities),
        },
        timeoutMs: definition.timeoutMs,
        ...(wakeLocality.mode === 'mru' ? { wakeLocality } : {}),
        failure: {
          kind: 'hand-back',
          outage: {
            ...DEFAULT_PROVIDER_OUTAGE_POLICY,
            maxOutageMs: definition.maxOutageMinutes * 60_000,
          },
        },
        ...(signal === undefined ? {} : { signal }),
        onEvent: log,
      });
      log({
        status: outcome.status,
        started: outcome.started,
        acted: outcome.acted,
        ...(outcome.wakeLocality === undefined ? {} : { wakeLocality: outcome.wakeLocality }),
      });
      return outcome.status === 'provider-error' ||
        outcome.status === 'provider-outage' ||
        outcome.status === 'provider-rejected'
        ? 1
        : 0;
    } finally {
      await server.close();
      writeResidentReportJson(join(root, 'report.json'), residentReport(runtime), {
        mode: 0o600,
      });
    }
  } finally {
    runtime.close();
  }
}
