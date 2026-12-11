/**
 * Operations metadata for the observer: the brain ledger.
 *
 * This is the second, independent source of the observation context (the first is world facts).
 * It answers "what did thinking cost" — wakes per simulated resident-day, requests, tokens, cache
 * hits — and never "what happened in the world". It reads the committed journal for wake reasons
 * and the driver's own `agent/<id>/<turn>.json` traces for usage; it writes nothing.
 *
 * A town with no traces is not a town that made zero requests. `available` and
 * `requestsMeasured` say which numbers exist; a missing number is `undefined`, not 0.
 *
 * `fragmentedStepShare` reuses the `brain-call-mix` request classification and is marked `[C]`:
 * it is a heuristic over tool names, not a recorded fact.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  forEachCommittedRecord,
  type OpenSocietyCommit,
  type OpenSocietyManifest,
} from '@aivilization/worker';

export const BRAIN_LEDGER_VERSION = 'brain-ledger-v1';

export type BrainLedger = {
  readonly version: typeof BRAIN_LEDGER_VERSION;
  readonly townId: string;
  readonly seed: string;
  readonly dayLengthMs: number;
  readonly window: { readonly from: number; readonly to: number };
  readonly simulationDays: number;
  readonly available: boolean;
  readonly reason?: string;
  readonly requestsMeasured: boolean;
  readonly residentDays: number;
  readonly wakes: {
    readonly total: number;
    readonly byReason: readonly { readonly reason: string; readonly count: number }[];
    readonly perResidentDay: number | null;
  };
  readonly requests: {
    readonly total: number;
    readonly rejected: number;
    readonly rejectionReasons: readonly { readonly reason: string; readonly count: number }[];
    readonly perResidentDay: number | null;
  };
  readonly byCategory: readonly {
    readonly category: 'resident' | 'visitor';
    readonly residentDays: number;
    readonly wakes: number;
    readonly requests: number;
    readonly measured: boolean;
    readonly reason?: string;
  }[];
  readonly perResident: readonly {
    readonly residentId: string;
    readonly category: 'resident' | 'visitor';
    readonly wakes: number;
    readonly requests: number;
    readonly byReason: Readonly<Record<string, number>>;
  }[];
  readonly tokens?: {
    readonly prompt: number;
    readonly completion: number;
    readonly cacheHit: number;
  };
  readonly fragmentedStepShare?: number;
  readonly heuristic: string;
  readonly sources: {
    readonly journalTurns: number;
    readonly traces: number;
    readonly usageCompletions: number;
    readonly observedRequests: number;
    readonly usageMismatches: readonly string[];
    readonly models: readonly string[];
    readonly drivers: readonly string[];
  };
};

type Bag = Record<string, number>;
type TraceUsage = {
  completions?: number;
  promptTokens?: number;
  cachedPromptTokens?: number;
  completionTokens?: number;
};
type Trace = {
  actorId: string;
  turnId: string;
  reason?: string;
  startedAt?: number;
  requests: number;
  usages: TraceUsage;
  rejected: number;
  rejectionReasons: Bag;
  hasDecision: boolean;
  decisionRequests: number;
  toolCallCount: number;
  model?: string;
  driver?: string;
  usageCompletions?: number;
};

const WAKE_PREFIX = (reason: string): string => {
  const trimmed = reason.trim();
  // An empty record is not a reason. It gets its own explicit bucket instead of stacking under
  // `unknown`, which used to absorb both missing records and the accumulated `conversation.json`.
  if (trimmed === '' || trimmed === 'unknown') return 'unrecorded-wake';
  return trimmed.split(':')[0]?.trim() || 'unrecorded-wake';
};

/**
 * A compact copy of the `brain-call-mix` decision vocabulary. It is deliberately narrow: this is
 * a labelled heuristic for one component, not a second definition of a resident's choice.
 */
const DECISION_CAPABILITIES = new Set([
  'messages.send',
  'world.trade',
  'world.give',
  'world.apply_job',
  'world.apply_exam',
  'offers.publish',
  'orders.create',
  'orders.pay',
  'orders.confirm',
  'orders.accept',
  'orders.review',
  'orders.reply',
  'files.create',
  'files.update',
  'files.delete',
  'records.append',
  'registers.create',
  'spaces.create',
  'production.create',
  'production.cancel',
  'stocks.create',
  'parcels.send',
  'governance.elect',
  'governance.vote',
  'governance.act',
  'governance.stand',
  'governance.close',
  'governance.execute',
  'governance.propose',
  'governance.withdraw_candidacy',
]);
const READ_OPERATIONS = new Set([
  'observe',
  'read',
  'list',
  'index',
  'status',
  'offices',
  'employment',
  'votes',
  'departures',
  'search',
  'cases',
  'products',
  'compare',
  'history',
  'registry',
  'storefront',
  'reviews',
  'settings',
  'rules',
  'market',
  'locations',
  'location',
  'enterprises',
  'sources',
  'schedules',
  'turns',
  'spaces',
  'housing',
  'preview',
  'inspect',
  'find',
  'summary',
]);
const READ_ONLY_TOOLS = new Set([
  'world.observe',
  'nearby.look',
  'messages.read',
  'orders.read',
  'offers.list',
  'governance.status',
  'governance.offices',
  'governance.read',
  'governance.list',
  'files.read',
  'files.index',
  'history.list',
  'memory.search',
  'memory.read',
  'cognition.list',
  'cognition.read',
  'schedule.wait',
  'schedule.remind',
]);

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}
function str(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}
function add(bag: Bag, key: string, amount = 1): void {
  bag[key] = (bag[key] ?? 0) + amount;
}
function round(value: number, digits = 6): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
function capabilityOf(name: string, args: unknown): string {
  const normalized = name.trim().replaceAll('-', '_');
  if (normalized === 'town') {
    const command = record(args)?.command;
    if (typeof command !== 'string') return '';
    const tokens = command.trim().split(/\s+/).filter(Boolean);
    if (tokens.length < 2) return '';
    const group = tokens[tokens.length - 2]!.toLowerCase();
    const action = tokens[tokens.length - 1]!.replaceAll('-', '_');
    const aliases: Record<string, string> = {
      business: 'world',
      life: 'world',
      travel: 'world',
      education: 'world',
      market: 'world',
      apps: 'cityApps',
      cityapps: 'cityApps',
    };
    return `${aliases[group] ?? group}.${action}`;
  }
  if (normalized.includes('.')) return normalized;
  return normalized.replace('_', '.');
}

function isDecision(name: string, args: unknown): boolean {
  const capability = capabilityOf(name, args);
  if (capability === '') return false;
  if (READ_ONLY_TOOLS.has(capability)) return false;
  if (DECISION_CAPABILITIES.has(capability)) return true;
  const group = capability.includes('.')
    ? capability.slice(0, capability.indexOf('.'))
    : capability;
  const action = capability.includes('.') ? capability.slice(capability.lastIndexOf('.') + 1) : '';
  if (
    group === 'nearby' ||
    group === 'follow' ||
    group === 'reviews' ||
    group === 'household' ||
    group === 'cityApps'
  )
    return !READ_OPERATIONS.has(action);
  return !READ_OPERATIONS.has(action);
}

export function traceFiles(root: string): { path: string; actorDir: string }[] {
  const directory = join(root, 'agent');
  if (!existsSync(directory)) return [];
  const files: { path: string; actorDir: string }[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const actorDir = join(directory, entry.name);
    for (const name of readdirSync(actorDir)) {
      // Only per-wake traces are operations records. `conversation.json` is the accumulated
      // transcript: counting its assistant messages as requests double-counted every model call,
      // and counting it as one extra "wake" (reason missing) added the old 60 `unknown` entries
      // (one per resident). Attempt files are retries, not separate wakes.
      if (!name.endsWith('.json') || name.includes('-attempt-') || name === 'conversation.json')
        continue;
      files.push({ path: join(actorDir, name), actorDir: entry.name });
    }
  }
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

function parseTrace(
  path: string,
  actorDir: string,
  reasons: ReadonlyMap<string, string>,
  startedAts: ReadonlyMap<string, number>,
): Trace {
  const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  const actorId = str(raw.actorId) ?? actorDir;
  const turnId =
    str(raw.turnId) ??
    path
      .split('/')
      .pop()!
      .replace(/\.json$/, '');
  const messages = Array.isArray(raw.messages) ? raw.messages : [];
  const usage = record(raw.usage) ?? {};
  const requests: { calls: { name: string; args: unknown }[] }[] = [];
  const results = new Map<string, Record<string, unknown>>();
  for (const message of messages) {
    const entry = record(message);
    if (entry?.role === 'tool' && typeof entry.callId === 'string')
      results.set(entry.callId, entry);
  }
  for (const message of messages) {
    const entry = record(message);
    if (entry?.role !== 'assistant') continue;
    const calls = Array.isArray(entry.toolCalls) ? entry.toolCalls : [];
    requests.push({
      calls: calls.flatMap((call) => {
        const value = record(call);
        if (value === undefined) return [];
        const id = str(value.id);
        const result = id === undefined ? undefined : results.get(id);
        const name = str(result?.capability) ?? str(value.name) ?? '';
        const rawArgs = result?.arguments ?? value.arguments;
        let args: unknown = rawArgs;
        if (typeof rawArgs === 'string') {
          try {
            args = JSON.parse(rawArgs);
          } catch {
            args = {};
          }
        }
        return [{ name, args }];
      }),
    });
  }
  const completions = num(usage.completions);
  const observedRequests = requests.length;
  const rejectionReasons: Bag = {};
  const errorCode = str(raw.error);
  const status = str(raw.status);
  const rejected = errorCode !== undefined || status === 'provider-error' ? 1 : 0;
  if (rejected > 0) add(rejectionReasons, errorCode?.split(':')[0] ?? status ?? 'provider-error');
  const decisionRequests = requests.filter((request) =>
    request.calls.some((call) => isDecision(call.name, call.args)),
  ).length;
  const reason = reasons.get(`${actorId}|${turnId}`);
  const startedAt = startedAts.get(`${actorId}|${turnId}`);
  return {
    actorId,
    turnId,
    ...(reason === undefined ? {} : { reason }),
    ...(startedAt === undefined ? {} : { startedAt }),
    requests: observedRequests,
    usages: {
      ...(completions === undefined ? {} : { completions }),
      ...(num(usage.promptTokens) === undefined ? {} : { promptTokens: num(usage.promptTokens)! }),
      ...(num(usage.cachedPromptTokens) === undefined
        ? {}
        : { cachedPromptTokens: num(usage.cachedPromptTokens)! }),
      ...(num(usage.completionTokens) === undefined
        ? {}
        : { completionTokens: num(usage.completionTokens)! }),
    },
    rejected,
    rejectionReasons,
    hasDecision: decisionRequests > 0,
    decisionRequests,
    toolCallCount: requests.reduce((total, request) => total + request.calls.length, 0),
    ...(str(raw.model) === undefined ? {} : { model: str(raw.model)! }),
    ...(str(raw.driver) === undefined ? {} : { driver: str(raw.driver)! }),
    ...(completions === undefined ? {} : { usageCompletions: completions }),
  };
}

/**
 * Read one town's operations metadata. Read-only: the journal is read with
 * `forEachCommittedRecord`, traces as bytes.
 */
export function readBrainLedger(
  root: string,
  options: { readonly from?: number; readonly to?: number } = {},
): BrainLedger {
  const manifest = JSON.parse(
    readFileSync(join(root, 'manifest.json'), 'utf8'),
  ) as OpenSocietyManifest;
  const commits: OpenSocietyCommit[] = [];
  forEachCommittedRecord(root, (commit) => commits.push(commit));
  return brainLedgerOfCommits(root, manifest, commits, options);
}

/** The same ledger from a commit list the caller already replayed (the live observer's target). */
export function brainLedgerOfCommits(
  root: string,
  manifest: OpenSocietyManifest,
  commits: readonly OpenSocietyCommit[],
  options: { readonly from?: number; readonly to?: number } = {},
): BrainLedger {
  const dayLengthMs = manifest.rhythm?.dayLengthMs ?? 86_400_000;
  const reasonByTurn = new Map<string, string>();
  const startedByTurn = new Map<string, number>();
  const visitorIds = new Set<string>();
  let firstAt: number | undefined;
  let lastAt = 0;
  let journalTurns = 0;
  let actorCount = manifest.residents.length;
  for (const commit of commits) {
    let commitTime = commit.at;
    for (const event of commit.worldEvents ?? []) {
      const value = record(event);
      commitTime = Math.max(commitTime, num(value?.occurredAt) ?? 0);
      if (value?.type !== 'ResidentArrived') continue;
      const payload = record(value.payload);
      const agentId = str(payload?.agentId) ?? str(payload?.residentId);
      if (agentId !== undefined) {
        visitorIds.add(agentId);
        actorCount += 1;
      }
    }
    const turns = Array.isArray(commit.turns) ? commit.turns : [];
    for (const turnRaw of turns) {
      const turn = record(turnRaw);
      const id = str(turn?.id);
      const actorId = str(turn?.actorId);
      if (num(turn?.startedAt) !== undefined)
        commitTime = Math.max(commitTime, num(turn?.startedAt)!);
      if (id === undefined || actorId === undefined) continue;
      journalTurns += 1;
      const reason = str(turn?.reason) ?? 'unknown';
      reasonByTurn.set(`${actorId}|${id}`, reason);
      if (num(turn?.startedAt) !== undefined)
        startedByTurn.set(`${actorId}|${id}`, num(turn?.startedAt)!);
    }
    firstAt ??= commitTime;
    lastAt = Math.max(lastAt, commitTime);
  }
  const from = options.from ?? 0;
  const to = options.to ?? lastAt;
  const traces = traceFiles(root)
    .map((file) => parseTrace(file.path, file.actorDir, reasonByTurn, startedByTurn))
    .filter((trace) => {
      const at = trace.startedAt ?? 0;
      return at >= from && at <= to;
    });
  const window = { from, to };
  const simulationDays = dayLengthMs > 0 ? Math.max(0, (to - from) / dayLengthMs) : 0;
  const residents = new Set(manifest.residents.map((resident) => resident.id));
  const perResident = new Map<
    string,
    {
      residentId: string;
      category: 'resident' | 'visitor';
      wakes: number;
      requests: number;
      byReason: Bag;
    }
  >();
  const byReason: Bag = {};
  const rejectionReasons: Bag = {};
  let wakes = 0;
  let requests = 0;
  let observedRequests = 0;
  let usageCompletions = 0;
  let rejected = 0;
  let prompt = 0;
  let completion = 0;
  let cacheHit = 0;
  let decisionRequests = 0;
  const usageMismatches: string[] = [];
  const models = new Set<string>();
  const drivers = new Set<string>();
  for (const trace of traces) {
    const category = visitorIds.has(trace.actorId) ? 'visitor' : 'resident';
    const reason = WAKE_PREFIX(trace.reason ?? '');
    wakes += 1;
    add(byReason, reason);
    requests += trace.requests;
    observedRequests += trace.requests;
    usageCompletions += trace.usageCompletions ?? trace.requests;
    rejected += trace.rejected;
    for (const [key, value] of Object.entries(trace.rejectionReasons))
      add(rejectionReasons, key, value);
    prompt += trace.usages.promptTokens ?? 0;
    completion += trace.usages.completionTokens ?? 0;
    cacheHit += trace.usages.cachedPromptTokens ?? 0;
    decisionRequests += trace.decisionRequests;
    if (trace.usageCompletions !== undefined && trace.usageCompletions !== trace.requests)
      usageMismatches.push(`${trace.actorId}|${trace.turnId}`);
    if (trace.model !== undefined) models.add(trace.model);
    if (trace.driver !== undefined) drivers.add(trace.driver);
    const row = perResident.get(trace.actorId) ?? {
      residentId: trace.actorId,
      category,
      wakes: 0,
      requests: 0,
      byReason: {},
    };
    row.wakes += 1;
    row.requests += trace.requests;
    add(row.byReason, reason);
    perResident.set(trace.actorId, row);
  }
  const residentDays = actorCount * simulationDays;
  const available = traces.length > 0;
  const requestsMeasured = traces.length > 0;
  const measuredResidentDays = simulationDays * residents.size;
  const measuredVisitorDays = simulationDays * visitorIds.size;
  const residentRows = [...perResident.values()]
    .filter((row) => row.category === 'resident')
    .sort((a, b) => a.residentId.localeCompare(b.residentId));
  const visitorRows = [...perResident.values()]
    .filter((row) => row.category === 'visitor')
    .sort((a, b) => a.residentId.localeCompare(b.residentId));
  const ledger: BrainLedger = {
    version: BRAIN_LEDGER_VERSION,
    townId: manifest.simulationId,
    seed: manifest.seed,
    dayLengthMs,
    window,
    simulationDays: round(simulationDays),
    available,
    ...(available ? {} : { reason: 'no-agent-traces' }),
    requestsMeasured,
    residentDays: round(residentDays),
    wakes: {
      total: wakes,
      byReason: Object.entries(byReason)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([reason, count]) => ({ reason, count })),
      perResidentDay: residentDays > 0 ? round(wakes / residentDays) : null,
    },
    requests: {
      total: requests,
      rejected,
      rejectionReasons: Object.entries(rejectionReasons)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([reason, count]) => ({ reason, count })),
      perResidentDay: residentDays > 0 ? round(requests / residentDays) : null,
    },
    byCategory: [
      {
        category: 'resident',
        residentDays: round(measuredResidentDays),
        wakes: residentRows.reduce((total, row) => total + row.wakes, 0),
        requests: residentRows.reduce((total, row) => total + row.requests, 0),
        measured: available,
      },
      {
        category: 'visitor',
        residentDays: round(measuredVisitorDays),
        wakes: visitorRows.reduce((total, row) => total + row.wakes, 0),
        requests: visitorRows.reduce((total, row) => total + row.requests, 0),
        measured: visitorRows.length > 0,
        ...(visitorRows.length > 0 ? {} : { reason: 'no-visitors-in-window' }),
      },
    ],
    perResident: [...perResident.values()]
      .sort((a, b) => a.residentId.localeCompare(b.residentId))
      .map((row) => ({
        residentId: row.residentId,
        category: row.category,
        wakes: row.wakes,
        requests: row.requests,
        byReason: Object.fromEntries(
          Object.entries(row.byReason).sort(([a], [b]) => a.localeCompare(b)),
        ),
      })),
    ...(requestsMeasured
      ? {
          tokens: { prompt, completion, cacheHit },
        }
      : {}),
    ...(requestsMeasured && requests > 0
      ? { fragmentedStepShare: round(1 - decisionRequests / requests) }
      : {}),
    heuristic: 'brain-call-mix-v2 [C]',
    sources: {
      journalTurns,
      traces: traces.length,
      usageCompletions,
      observedRequests,
      usageMismatches,
      models: [...models].sort(),
      drivers: [...drivers].sort(),
    },
  };
  return ledger;
}
