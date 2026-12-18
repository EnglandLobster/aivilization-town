import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
  writeSync,
  closeSync,
  readSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import type { OpenToolRequest } from '@aivilization/agent-runtime';
import type { ChatAssistantMessage, ChatCompletionClient } from '@aivilization/llm';
import {
  OpenSocietyJournal,
  OpenSocietyRuntime,
  digest,
  snapshotJson,
  wakeClassOf,
  type AssociativeRecallOverride,
  type MemoryArchitectureOverride,
  type OpenSocietyManifest,
  type SpontaneousRecallOverride,
  type ResidentTurn,
  type TownReference,
} from '@aivilization/worker';
import { createDossierResidentDriver } from './brainInput/dossierDriver';
import type { DossierBudget } from './brainInput/dossier';
import type { ResidentMemoryPolicy } from './memory/workingMemory';
import { readAssociativeTraces } from './memory/associativeRecall';
import { runResidentWake } from './opportunityRunner';
import type { TownConnection } from './townConnection';

export const REPLAY_BENCH_VERSION = 'replay-bench-v1';
export const REPLAY_BENCH_SNAPSHOT_VERSION = 'society-journal-snapshot-v2';
export const DEFAULT_REPLAY_SAMPLES = 300;
export const DEFAULT_REPLAY_SEED = 'replay-bench-v1';

export const REPLAY_IDENTITIES = [
  '镇长',
  '法官',
  '老板',
  '工人',
  '老人',
  '孩子',
  '外来工',
  '其他',
] as const;
export type ReplayIdentity = (typeof REPLAY_IDENTITIES)[number];

export const REPLAY_SCENARIOS = [
  'guardrail',
  'high-reject',
  'self-wait',
  'reply',
  'other',
] as const;
export type ReplayScenario = (typeof REPLAY_SCENARIOS)[number];

export type ArchiveWakeSample = {
  readonly turnId: string;
  readonly actorId: string;
  readonly traceFile: string;
  readonly day: number;
  readonly identity: ReplayIdentity;
  readonly scenario: ReplayScenario;
  readonly end: string;
  readonly steps: number;
  readonly rejects: number;
  readonly firstRequestTokens: number | null;
  readonly userChars: number;
  readonly promptVersion: string | null;
  readonly model: string | null;
};

export type ReplayBenchModel =
  | { readonly kind: 'stub' }
  | {
      readonly kind: 'real';
      readonly client: ChatCompletionClient;
      readonly model: string;
      readonly budget?: DossierBudget;
    };

export type ReplayBenchOptions = {
  readonly archiveRoot: string;
  readonly samples: number;
  readonly seed: string;
  readonly model: ReplayBenchModel;
  readonly timeoutMs?: number;
  readonly keepWork?: boolean;
  readonly onProgress?: (done: number, total: number, turnId: string) => void;
  readonly now?: () => number;
  /** The memory policy the new code runs with; old archives replay as memory-continuity-v1. */
  readonly memory?: ResidentMemoryPolicy;
  /** Memory P1: weave the associative switch/variant into the forked runtime without editing the archive manifest. */
  readonly associativeRecall?: AssociativeRecallOverride;
  /** Memory architecture phase 1: split graph/spontaneous overrides (in-memory only). */
  readonly experienceGraph?: boolean;
  readonly spontaneousRecall?: SpontaneousRecallOverride;
  /** Optional per-wake details for the on/off comparison command (not part of the report). */
  readonly onWake?: (details: ReplayWakeDetails) => void;
};

export type ReplayCapture = {
  readonly sequence: number;
  readonly hash: string;
  readonly start: number;
  readonly end: number;
  readonly indexSha256: string;
  readonly history: {
    readonly version: 'resident-history-store-v1';
    readonly count: number;
    readonly bytes: number;
    readonly indexSha256: string;
    readonly owners: readonly string[];
  };
  readonly commitLine: string;
  readonly snapshotSha256: string;
  readonly snapshotFile: string;
  readonly startedAt: number;
};

export type ReplayWakeResult = {
  readonly turnId: string;
  readonly actorId: string;
  readonly day: number;
  readonly identity: ReplayIdentity;
  readonly scenario: ReplayScenario;
  readonly oldEnd: string;
  readonly oldSteps: number;
  readonly oldRejects: number;
  readonly oldFirstRequestTokens: number | null;
  readonly oldUserChars: number;
  readonly oldPromptVersion: string | null;
  readonly oldFailures: readonly string[];
  readonly newEnd: string | null;
  readonly newSteps: number | null;
  readonly newRejects: number | null;
  readonly newFirstRequestTokens: number | null;
  readonly newUserChars: number | null;
  readonly newPromptVersion: string | null;
  readonly newFailures: readonly string[];
  readonly stubMessagesUsed: number | null;
  readonly stubExhausted: boolean;
  readonly error: string | null;
};

export type ReplayBenchResult = {
  readonly version: typeof REPLAY_BENCH_VERSION;
  readonly archiveRoot: string;
  readonly seed: string;
  readonly requestedSamples: number;
  readonly selectedSamples: number;
  readonly comparedSamples: number;
  readonly elapsedMs: number;
  readonly model: string;
  readonly modelBackend: 'stub' | 'real';
  readonly samples: readonly ReplayWakeResult[];
  readonly reportMarkdown: string;
};

const sha256Hex = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

const rankOf = (seed: string, key: string) => sha256Hex(`${seed}\n${key}`);

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const textOf = (value: unknown): string =>
  typeof value === 'string'
    ? value
    : typeof value === 'number' || typeof value === 'boolean'
      ? String(value)
      : '';

function firstLineOf(text: string): string {
  return /^【我是谁】[^\n]*\n([^\n]+)/mu.exec(text)?.[1] ?? text.split('\n')[0] ?? '';
}

function userMessageOf(trace: Record<string, unknown>): string {
  const messages = Array.isArray(trace.messages) ? trace.messages : [];
  for (const message of messages) {
    if (isObject(message) && message.role === 'user' && typeof message.content === 'string') {
      return message.content;
    }
  }
  return '';
}

type RoleActors = {
  readonly mayor: ReadonlySet<string>;
  readonly judge: ReadonlySet<string>;
  readonly boss: ReadonlySet<string>;
};

/** seats, offices and living firms in the archive's newest snapshot (for identity strata). */
function roleActorsOf(archiveRoot: string): RoleActors {
  const mayor = new Set<string>();
  const judge = new Set<string>();
  const boss = new Set<string>();
  const dir = join(archiveRoot, 'journal-snapshots');
  if (!existsSync(dir)) return { mayor, judge, boss };
  const files = readdirSync(dir)
    .filter((name) => /^\d{12}-[0-9a-f]{64}\.json$/u.test(name))
    .sort()
    .reverse();
  const file = files[0];
  if (file === undefined) return { mayor, judge, boss };
  try {
    const snapshot = JSON.parse(readFileSync(join(dir, file), 'utf8')) as {
      state?: { world?: Record<string, unknown> };
    };
    const world = snapshot.state?.world;
    if (!isObject(world)) return { mayor, judge, boss };
    const governance = isObject(world.publicGovernance) ? world.publicGovernance : undefined;
    const authority =
      governance && isObject(governance.authority) ? governance.authority : undefined;
    const offices = authority && isObject(authority.offices) ? authority.offices : undefined;
    const list = Array.isArray(offices?.offices) ? offices.offices : [];
    const seats = isObject(offices?.seats) ? offices.seats : {};
    for (const office of list) {
      if (!isObject(office)) continue;
      const id = textOf(office.id);
      const title = textOf(office.title);
      const actions = Array.isArray(office.actions) ? office.actions.map(textOf) : [];
      const seat = isObject(seats[id]) ? seats[id] : undefined;
      const holder = isObject(seat?.holder) ? seat.holder : undefined;
      const holderId = textOf(holder?.residentId);
      if (holderId === '') continue;
      if (title.includes('镇长') || id === 'mayor') mayor.add(holderId);
      if (title.includes('法官') || actions.includes('rule-case')) judge.add(holderId);
    }
    const enterprises = isObject(world.enterprises) ? world.enterprises : {};
    for (const enterprise of Object.values(enterprises)) {
      if (!isObject(enterprise)) continue;
      if (enterprise.status === 'closed') continue;
      const owner = textOf(enterprise.ownerAgentId);
      if (owner !== '') boss.add(owner);
    }
  } catch {
    // A damaged/absent snapshot only loses the role hint; strata still classify by brief and id.
  }
  return { mayor, judge, boss };
}

export function classifyIdentity(input: {
  readonly actorId: string;
  readonly firstLine: string;
  readonly fullText: string;
  readonly roles: RoleActors;
}): ReplayIdentity {
  const { actorId, firstLine, fullText, roles } = input;
  if (roles.mayor.has(actorId)) return '镇长';
  if (roles.judge.has(actorId)) return '法官';
  if (actorId.startsWith('county-v3-migrants-') || fullText.includes('你是开镇后迁入这个镇的'))
    return '外来工';
  if (/（(?:婴幼儿|儿童|少年)）/u.test(firstLine)) return '孩子';
  if (firstLine.includes('（老年人）')) return '老人';
  if (roles.boss.has(actorId)) return '老板';
  if (
    firstLine.includes('private wage or own account') ||
    fullText.includes('受雇于') ||
    fullText.includes('你现在的职权：')
  ) {
    if (fullText.includes('你是') && /你是[^。\n]{0,18}(?:镇长|法官)/u.test(fullText) === false) {
      if (!firstLine.includes('public post')) return '工人';
    }
  }
  if (firstLine.includes('private wage or own account')) return '工人';
  return '其他';
}

export function scenarioOf(end: string, rejects: number): ReplayScenario {
  if (end === 'step-limit') return 'guardrail';
  if (rejects >= 4) return 'high-reject';
  if (end === 'waiting') return 'self-wait';
  if (end === 'reply') return 'reply';
  return 'other';
}

/** All recorded wakes of an archive copy, read from its turn traces (read-only). */
export function loadArchiveWakeSamples(archiveRoot: string): ArchiveWakeSample[] {
  const agentRoot = join(archiveRoot, 'agent');
  if (!existsSync(agentRoot)) throw new Error('archive-has-no-agent-directory');
  const roles = roleActorsOf(archiveRoot);
  const samples: ArchiveWakeSample[] = [];
  for (const entry of readdirSync(agentRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const actorId = entry.name;
    const actorDir = join(agentRoot, actorId);
    for (const file of readdirSync(actorDir)) {
      if (!/^turn-.*\.json$/u.test(file) || file.includes('-attempt-')) continue;
      let trace: Record<string, unknown>;
      try {
        trace = JSON.parse(readFileSync(join(actorDir, file), 'utf8')) as Record<string, unknown>;
      } catch {
        continue;
      }
      const turnId = typeof trace.turnId === 'string' ? trace.turnId : file.replace(/\.json$/u, '');
      const user = userMessageOf(trace);
      const firstLine = firstLineOf(user);
      const dayMatch = /今天是第 (\d+) 天/u.exec(firstLine) ?? /时间：Day (\d+)/u.exec(user);
      const day = dayMatch === null ? 1 : Number(dayMatch[1]);
      const messages = Array.isArray(trace.messages) ? trace.messages : [];
      let rejects = 0;
      for (const message of messages) {
        if (isObject(message) && message.role === 'tool' && message.ok === false) rejects++;
      }
      const steps = Array.isArray(trace.steps) ? trace.steps.length : 0;
      const requests = Array.isArray(trace.requests) ? trace.requests : [];
      const firstRequestTokens =
        typeof requests[0] === 'number' && Number.isFinite(requests[0]) ? requests[0] : null;
      const end = typeof trace.end === 'string' ? trace.end : 'other';
      const identity = classifyIdentity({
        actorId,
        firstLine,
        fullText: user,
        roles,
      });
      samples.push({
        turnId,
        actorId,
        traceFile: join(actorDir, file),
        day,
        identity,
        scenario: scenarioOf(end, rejects),
        end,
        steps,
        rejects,
        firstRequestTokens,
        userChars: user.length,
        promptVersion: typeof trace.promptVersion === 'string' ? trace.promptVersion : null,
        model: typeof trace.model === 'string' ? trace.model : null,
      });
    }
  }
  return samples;
}

/**
 * Deterministic stratified sample: minimum coverage per day, identity and wake scenario, then the
 * remainder by seeded rank over the whole pool. Same seed and archive -> same sample.
 */
export function selectReplaySamples(
  pool: readonly ArchiveWakeSample[],
  count: number,
  seed: string,
): ArchiveWakeSample[] {
  if (count <= 0 || pool.length === 0) return [];
  const target = Math.min(count, pool.length);
  const withRank = pool
    .map((sample) => ({ sample, rank: rankOf(seed, sample.turnId) }))
    .sort((a, b) =>
      a.rank === b.rank
        ? a.sample.turnId.localeCompare(b.sample.turnId)
        : a.rank.localeCompare(b.rank),
    );
  if (target < 12) return withRank.slice(0, target).map((entry) => entry.sample);
  const selected = new Map<string, ArchiveWakeSample>();
  const add = (sample: ArchiveWakeSample) => {
    if (selected.size >= target) return;
    selected.set(sample.turnId, sample);
  };
  const fillGroup = (
    groupOf: (sample: ArchiveWakeSample) => string,
    values: readonly string[],
    quota: number,
  ) => {
    for (const value of values) {
      let have = 0;
      for (const sample of selected.values()) if (groupOf(sample) === value) have++;
      let need = Math.max(0, quota - have);
      if (need === 0) continue;
      for (const entry of withRank) {
        if (need === 0 || selected.size >= target) break;
        if (selected.has(entry.sample.turnId)) continue;
        if (groupOf(entry.sample) !== value) continue;
        add(entry.sample);
        need--;
      }
    }
  };
  const identityQuota = Math.max(1, Math.min(10, Math.floor(target / 30)));
  const scenarioQuota = Math.max(1, Math.min(16, Math.floor(target / 20)));
  const dayQuota = Math.max(1, Math.min(12, Math.floor(target / 25)));
  fillGroup((s) => s.identity, REPLAY_IDENTITIES, identityQuota);
  fillGroup((s) => s.scenario, REPLAY_SCENARIOS, scenarioQuota);
  const days = [...new Set(pool.map((s) => String(s.day)))].sort((a, b) => Number(a) - Number(b));
  fillGroup((s) => String(s.day), days, dayQuota);
  for (const entry of withRank) {
    if (selected.size >= target) break;
    add(entry.sample);
  }
  return [...selected.values()];
}

export function createReplayScratch(archiveRoot: string, workRoot: string): string {
  const dir = join(workRoot, 'replay-town');
  mkdirSync(dir, { recursive: true });
  symlinkSync(join(archiveRoot, 'manifest.json'), join(dir, 'manifest.json'));
  const segmentRoot = join(archiveRoot, 'journal-segments');
  if (existsSync(segmentRoot)) {
    mkdirSync(join(dir, 'journal-segments'), { recursive: true });
    for (const name of readdirSync(segmentRoot)) {
      if (!name.endsWith('.jsonl')) continue;
      symlinkSync(join(segmentRoot, name), join(dir, 'journal-segments', name));
    }
  }
  const active = join(archiveRoot, 'journal.jsonl');
  if (existsSync(active)) symlinkSync(active, join(dir, 'journal.jsonl'));
  return dir;
}

const SNAPSHOT_DIRECTORY = 'journal-snapshots';

function copyPrefixSync(source: string, target: string, bytes: number): void {
  if (bytes <= 0) {
    writeFileSync(target, Buffer.alloc(0));
    return;
  }
  const inFd = openSync(source, 'r');
  const outFd = openSync(target, 'w', 0o600);
  const chunk = Buffer.allocUnsafe(4 * 1024 * 1024);
  let position = 0;
  try {
    while (position < bytes) {
      const want = Math.min(chunk.length, bytes - position);
      const read = readSync(inFd, chunk, 0, want, position);
      if (read === 0) throw new Error('archive-prefix-shorter-than-expected');
      let written = 0;
      while (written < read)
        written += writeSync(outFd, chunk, written, read - written, position + written);
      position += read;
    }
  } finally {
    closeSync(inFd);
    closeSync(outFd);
  }
}

export type MemoryCache = Map<string, readonly string[]>;

function memoryLinesOf(
  archiveRoot: string,
  actorId: string,
  cache: MemoryCache,
): readonly string[] {
  const hit = cache.get(actorId);
  if (hit !== undefined) return hit;
  const path = join(archiveRoot, 'agent', actorId, 'memory.jsonl');
  const lines = existsSync(path)
    ? readFileSync(path, 'utf8')
        .split('\n')
        .filter((line) => line.trim() !== '')
    : [];
  cache.set(actorId, lines);
  return lines;
}

export function memoryBeforeTurn(
  archiveRoot: string,
  actorId: string,
  turnId: string,
  startedAt: number,
  cache: MemoryCache,
): string[] {
  const lines = memoryLinesOf(archiveRoot, actorId, cache);
  const cut = lines.findIndex((line) => {
    try {
      const event = JSON.parse(line) as Record<string, unknown>;
      return event.turnId === turnId;
    } catch {
      return false;
    }
  });
  if (cut >= 0) return lines.slice(0, cut);
  return lines.filter((line) => {
    try {
      const event = JSON.parse(line) as Record<string, unknown>;
      return typeof event.at === 'number' && event.at < startedAt;
    } catch {
      return true;
    }
  });
}

export type OldTraceShape = {
  readonly user: string;
  readonly end: string;
  readonly promptVersion: string | null;
  readonly model: string | null;
  readonly requests: readonly number[];
  readonly steps: number;
  readonly rejectCount: number;
  readonly failures: readonly string[];
  readonly assistants: readonly ChatAssistantMessage[];
  readonly foldReply: string | null;
};

function errorCodeOfOutput(output: string): string {
  const trimmed = output.trim();
  if (trimmed === '') return 'empty';
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (isObject(parsed)) {
      if (typeof parsed.error === 'string' && parsed.error !== '') return parsed.error;
      if (isObject(parsed.data) && typeof parsed.data.error === 'string') return parsed.data.error;
      if (parsed.ok === false) return 'ok-false';
    }
  } catch {
    // Plain text town/guide output.
  }
  const head = trimmed.split('\n')[0] ?? trimmed;
  return head.replace(/^error:\s*/u, '').slice(0, 140);
}

function failureCodeOf(message: Record<string, unknown>): string | undefined {
  if (message.role !== 'tool' || message.ok !== false) return undefined;
  const tool = textOf(message.tool) || 'unknown';
  const error = errorCodeOfOutput(textOf(message.output)).replace(/\s+/gu, ' ').trim();
  return `${tool}:${error}`;
}

export function readOldTrace(traceFile: string): OldTraceShape {
  const trace = JSON.parse(readFileSync(traceFile, 'utf8')) as Record<string, unknown>;
  const messages = Array.isArray(trace.messages) ? trace.messages : [];
  const user = userMessageOf(trace);
  const assistants: ChatAssistantMessage[] = [];
  let rejectCount = 0;
  const failures: string[] = [];
  for (const item of messages) {
    if (!isObject(item)) continue;
    if (item.role === 'assistant') {
      const calls = Array.isArray(item.toolCalls)
        ? item.toolCalls.filter(isObject).map((call) => ({
            id: textOf(call.id),
            name: textOf(call.name),
            arguments: textOf(call.arguments),
          }))
        : [];
      const content = typeof item.content === 'string' ? item.content : null;
      assistants.push({
        role: 'assistant',
        content,
        ...(calls.length > 0 ? { toolCalls: calls } : {}),
      });
    } else if (item.role === 'tool' && item.ok === false) {
      rejectCount++;
      const code = failureCodeOf(item);
      if (code !== undefined) failures.push(code);
    }
  }
  const requests = Array.isArray(trace.requests)
    ? trace.requests.filter((x): x is number => typeof x === 'number')
    : [];
  const memory = isObject(trace.memory) ? trace.memory : undefined;
  const fold = memory && isObject(memory.fold) ? memory.fold : undefined;
  return {
    user,
    end: typeof trace.end === 'string' ? trace.end : 'other',
    promptVersion: typeof trace.promptVersion === 'string' ? trace.promptVersion : null,
    model: typeof trace.model === 'string' ? trace.model : null,
    requests,
    steps: Array.isArray(trace.steps) ? trace.steps.length : 0,
    rejectCount,
    failures,
    assistants,
    foldReply: fold && typeof fold.reply === 'string' ? fold.reply : null,
  };
}

function stubClientFor(
  trace: OldTraceShape,
  model: string,
): {
  readonly client: ChatCompletionClient;
  readonly state: { used: number; exhausted: boolean };
} {
  const queue = [...trace.assistants];
  const state = { used: 0, exhausted: false };
  const client: ChatCompletionClient = {
    url: 'http://stub.invalid/v1/chat/completions',
    complete: (request) => {
      const isFold =
        request.toolChoice === 'none' &&
        request.messages.length === 2 &&
        request.messages.every((m) => m.role === 'system' || m.role === 'user') &&
        !request.messages.some((m) => m.role === 'assistant');
      if (isFold) {
        if (trace.foldReply !== null) {
          return Promise.resolve({
            model,
            message: { role: 'assistant', content: trace.foldReply },
            finishReason: 'stop',
            usage: { promptTokens: 0, cachedPromptTokens: 0, completionTokens: 0 },
            attempts: 1,
          });
        }
        return Promise.reject(new Error('stub-fold-no-reply'));
      }
      const next = queue.shift();
      if (next === undefined) {
        state.exhausted = true;
        return Promise.reject(new Error('stub-script-exhausted'));
      }
      state.used++;
      return Promise.resolve({
        model,
        message: next,
        finishReason: next.toolCalls?.length ? 'tool_calls' : 'stop',
        usage: { promptTokens: 0, cachedPromptTokens: 0, completionTokens: 0 },
        attempts: 1,
      });
    },
  };
  return { client, state };
}

export type NewTraceShape = {
  readonly end: string;
  readonly steps: number;
  readonly rejects: number;
  readonly failures: readonly string[];
  readonly firstRequestTokens: number | null;
  readonly userChars: number;
  readonly userMessage: string;
  readonly promptVersion: string | null;
  readonly promptSha256: string | null;
  readonly model: string | null;
  readonly assistants: readonly ChatAssistantMessage[];
};

export type ReplayPromptSummary = {
  readonly version: string | null;
  readonly sha256: string | null;
  readonly systemBytes: number | null;
  readonly toolsBytes: number | null;
  readonly totalBytes: number | null;
};

export type ReplayWakeDetails = {
  readonly sample: ArchiveWakeSample;
  readonly old: OldTraceShape;
  readonly newTrace: NewTraceShape;
  readonly context: Readonly<Record<string, unknown>>;
  readonly associativeTrace: Record<string, unknown> | null;
  /** Actual shared prompt/tool prefix bytes written to the trace directory. */
  readonly prompt: ReplayPromptSummary | null;
};

export function readNewTrace(traceFile: string): NewTraceShape {
  const trace = JSON.parse(readFileSync(traceFile, 'utf8')) as Record<string, unknown>;
  const messages: unknown[] = Array.isArray(trace.messages) ? trace.messages : [];
  let rejects = 0;
  const failures: string[] = [];
  const assistants: ChatAssistantMessage[] = [];
  for (const item of messages) {
    if (!isObject(item)) continue;
    if (item.role === 'assistant') {
      const calls = Array.isArray(item.toolCalls)
        ? item.toolCalls.filter(isObject).map((call) => ({
            id: textOf(call.id),
            name: textOf(call.name),
            arguments: textOf(call.arguments),
          }))
        : [];
      const content = typeof item.content === 'string' ? item.content : null;
      assistants.push({
        role: 'assistant',
        content,
        ...(calls.length > 0 ? { toolCalls: calls } : {}),
      });
      continue;
    }
    if (item.role !== 'tool' || item.ok !== false) continue;
    rejects++;
    const code = failureCodeOf(item);
    if (code !== undefined) failures.push(code);
  }
  const second = messages[1];
  const user =
    isObject(second) && second.role === 'user' && typeof second.content === 'string'
      ? second.content
      : '';
  const requests = Array.isArray(trace.requests) ? trace.requests : [];
  return {
    end: typeof trace.end === 'string' ? trace.end : 'other',
    steps: Array.isArray(trace.steps) ? trace.steps.length : 0,
    rejects,
    failures,
    firstRequestTokens:
      typeof requests[0] === 'number' && Number.isFinite(requests[0]) ? requests[0] : null,
    userChars: user.length,
    userMessage: user,
    promptVersion: typeof trace.promptVersion === 'string' ? trace.promptVersion : null,
    promptSha256: typeof trace.promptSha256 === 'string' ? trace.promptSha256 : null,
    model: typeof trace.model === 'string' ? trace.model : null,
    assistants,
  };
}

function readPromptSummary(
  directory: string,
  traceFile: string,
  fresh: NewTraceShape,
): ReplayPromptSummary | null {
  const sha256 = fresh.promptSha256;
  if (sha256 === null) return null;
  // writeResidentAgentTrace stores the static prompt and tools once per hash beside the
  // residents' directories (`agent/system-prompt-<sha>.txt`, `agent/tools-<sha>.json`).
  const promptDir = dirname(directory);
  const systemFile = join(promptDir, `system-prompt-${sha256.slice(0, 16)}.txt`);
  const toolsFile = join(promptDir, `tools-${sha256.slice(0, 16)}.json`);
  if (!existsSync(systemFile) || !existsSync(toolsFile)) {
    // Fall back to the trace's own shared prefix digest metadata when files were cleaned up.
    try {
      const trace = JSON.parse(readFileSync(traceFile, 'utf8')) as Record<string, unknown>;
      const shared = isObject(trace.sharedPrefix) ? trace.sharedPrefix : undefined;
      return {
        version: fresh.promptVersion,
        sha256: typeof shared?.sha256 === 'string' ? shared.sha256 : sha256,
        systemBytes: null,
        toolsBytes: null,
        totalBytes: null,
      };
    } catch {
      return null;
    }
  }
  const systemBytes = statSync(systemFile).size;
  const toolsBytes = statSync(toolsFile).size;
  return {
    version: fresh.promptVersion,
    sha256,
    systemBytes,
    toolsBytes,
    totalBytes: systemBytes + toolsBytes,
  };
}

function copyRangeSync(source: string, target: string, start: number, bytes: number): void {
  const inFd = openSync(source, 'r');
  const outFd = openSync(target, 'w', 0o600);
  const chunk = Buffer.allocUnsafe(4 * 1024 * 1024);
  let position = 0;
  try {
    while (position < bytes) {
      const want = Math.min(chunk.length, bytes - position);
      const read = readSync(inFd, chunk, 0, want, start + position);
      if (read === 0) throw new Error('archive-range-shorter-than-expected');
      let written = 0;
      while (written < read)
        written += writeSync(outFd, chunk, written, read - written, position + written);
      position += read;
    }
  } finally {
    closeSync(inFd);
    closeSync(outFd);
  }
}

/**
 * Make the archive journal prefix up to `sequence` visible in a fork without copying whole sealed
 * segments: earlier sealed segments are symlinked (immutable, read-only) and the one segment that
 * contains the target commit is copied only up to `end` bytes into the active journal. The byte
 * offsets in `journal-index.bin` stay identical, so snapshot restore and historical request
 * lookups read the same commits.
 */
function materializeJournalPrefix(input: {
  readonly archiveRoot: string;
  readonly forkRoot: string;
  readonly sequence: number;
  readonly end: number;
}): void {
  const { archiveRoot, forkRoot, sequence, end } = input;
  const segmentRoot = join(archiveRoot, 'journal-segments');
  mkdirSync(join(forkRoot, 'journal-segments'), { recursive: true });
  let activeStart = 0;
  let boundaryPath: string | undefined;
  if (existsSync(segmentRoot)) {
    const segments = readdirSync(segmentRoot)
      .map((name) => {
        const match = /^(\d{12})-(\d{12})\.jsonl$/u.exec(name);
        if (match === null) throw new Error('archive-invalid-journal-segment-name');
        return {
          name,
          first: Number(match[1]),
          last: Number(match[2]),
          path: join(segmentRoot, name),
        };
      })
      .sort((a, b) => a.first - b.first);
    for (const segment of segments) {
      if (segment.last <= sequence) {
        symlinkSync(segment.path, join(forkRoot, 'journal-segments', segment.name));
        activeStart += statSync(segment.path).size;
        continue;
      }
      if (segment.first <= sequence) boundaryPath = segment.path;
      break;
    }
  }
  const activePath = join(forkRoot, 'journal.jsonl');
  if (boundaryPath === undefined) boundaryPath = join(archiveRoot, 'journal.jsonl');
  const bytes = end - activeStart;
  if (bytes < 0) throw new Error('replay-capture-end-before-active-start');
  if (existsSync(boundaryPath)) copyRangeSync(boundaryPath, activePath, 0, bytes);
  else writeFileSync(activePath, Buffer.alloc(0));
}

export function materializeForkTown(input: {
  readonly archiveRoot: string;
  readonly forkRoot: string;
  readonly sample: ArchiveWakeSample;
  readonly capture: ReplayCapture;
  readonly memoryLines: readonly string[];
}): void {
  const { archiveRoot, forkRoot, sample, capture, memoryLines } = input;
  symlinkSync(join(archiveRoot, 'manifest.json'), join(forkRoot, 'manifest.json'));

  const compressed = readFileSync(capture.snapshotFile);
  const raw = gunzipSync(compressed);
  if (sha256Hex(raw) !== capture.snapshotSha256) throw new Error('replay-snapshot-digest-mismatch');
  const snapshotDir = join(forkRoot, SNAPSHOT_DIRECTORY);
  mkdirSync(snapshotDir, { recursive: true });
  const pad = String(capture.sequence).padStart(12, '0');
  writeFileSync(join(snapshotDir, `${pad}-${capture.snapshotSha256}.json`), raw, { mode: 0o600 });

  const journalIndex = readFileSync(join(archiveRoot, 'journal-index.bin')).subarray(
    0,
    capture.sequence * 48,
  );
  if (sha256Hex(journalIndex) !== capture.indexSha256)
    throw new Error('archive-journal-index-does-not-match-captured-checkpoint');
  copyPrefixSync(
    join(archiveRoot, 'journal-index.bin'),
    join(forkRoot, 'journal-index.bin'),
    capture.sequence * 48,
  );
  const historyPath = join(archiveRoot, 'resident-history.jsonl');
  const historyIndexPath = join(archiveRoot, 'resident-history-index.bin');
  if (capture.history.count > 0) {
    if (!existsSync(historyPath) || !existsSync(historyIndexPath))
      throw new Error('archive-history-missing-for-snapshot');
    const indexRaw = readFileSync(historyIndexPath);
    const indexPrefix = indexRaw.subarray(0, capture.history.count * 32);
    if (sha256Hex(indexPrefix) !== capture.history.indexSha256)
      throw new Error('archive-history-index-does-not-match-captured-checkpoint');
    copyPrefixSync(historyPath, join(forkRoot, 'resident-history.jsonl'), capture.history.bytes);
    copyPrefixSync(
      historyIndexPath,
      join(forkRoot, 'resident-history-index.bin'),
      capture.history.count * 32,
    );
  }
  materializeJournalPrefix({
    archiveRoot,
    forkRoot,
    sequence: capture.sequence,
    end: capture.end,
  });

  const agentDir = join(forkRoot, 'agent', sample.actorId);
  mkdirSync(agentDir, { recursive: true });
  if (memoryLines.length > 0)
    writeFileSync(join(agentDir, 'memory.jsonl'), `${memoryLines.join('\n')}\n`, { mode: 0o600 });
}

export function counterfactualRunOptions(input: {
  readonly runtime: OpenSocietyRuntime;
  readonly actorId: string;
}): {
  readonly connection: TownConnection;
  readonly invoke: (request: OpenToolRequest, connection: TownConnection) => Promise<unknown>;
  readonly loadTownReference: () => Promise<TownReference>;
} {
  return {
    connection: { endpoint: 'in-process://replay-bench', token: `${input.actorId}-replay-token` },
    invoke: (request) => Promise.resolve(input.runtime.invoke(input.actorId, request)),
    loadTownReference: () => Promise.resolve(input.runtime.townReference()),
  };
}

async function replayOneWake(input: {
  readonly archiveRoot: string;
  readonly workRoot: string;
  readonly sample: ArchiveWakeSample;
  readonly capture: ReplayCapture;
  readonly model: ReplayBenchModel;
  readonly timeoutMs: number;
  readonly memoryCache: MemoryCache;
  readonly memory: ResidentMemoryPolicy;
  readonly associativeRecall?: AssociativeRecallOverride;
  readonly experienceGraph?: boolean;
  readonly spontaneousRecall?: SpontaneousRecallOverride;
  readonly onWake?: (details: ReplayWakeDetails) => void;
}): Promise<ReplayWakeResult> {
  const {
    archiveRoot,
    workRoot,
    sample,
    capture,
    model,
    timeoutMs,
    memoryCache,
    memory,
    associativeRecall,
    experienceGraph,
    spontaneousRecall,
    onWake,
  } = input;
  const old = readOldTrace(sample.traceFile);
  const base: ReplayWakeResult = {
    turnId: sample.turnId,
    actorId: sample.actorId,
    day: sample.day,
    identity: sample.identity,
    scenario: sample.scenario,
    oldEnd: old.end,
    oldSteps: old.steps,
    oldRejects: old.rejectCount,
    oldFirstRequestTokens: old.requests[0] ?? sample.firstRequestTokens,
    oldUserChars: sample.userChars,
    oldPromptVersion: old.promptVersion,
    oldFailures: old.failures,
    newEnd: null,
    newSteps: null,
    newRejects: null,
    newFirstRequestTokens: null,
    newUserChars: null,
    newPromptVersion: null,
    newFailures: [],
    stubMessagesUsed: null,
    stubExhausted: false,
    error: null,
  };
  const forkRoot = mkdtempSync(join(workRoot, 'wake-'));
  const tw0 = Date.now();
  try {
    const memoryLines = memoryBeforeTurn(
      archiveRoot,
      sample.actorId,
      sample.turnId,
      capture.startedAt,
      memoryCache,
    );
    materializeForkTown({
      archiveRoot,
      forkRoot,
      sample,
      capture,
      memoryLines,
    });
    const tw1 = Date.now();
    let runtime: OpenSocietyRuntime;
    try {
      const memoryOverride: MemoryArchitectureOverride | undefined =
        associativeRecall === undefined &&
        experienceGraph === undefined &&
        spontaneousRecall === undefined
          ? undefined
          : {
              ...(associativeRecall === undefined ? {} : { associativeRecall }),
              ...(experienceGraph === undefined ? {} : { experienceGraph }),
              ...(spontaneousRecall === undefined ? {} : { spontaneousRecall }),
            };
      runtime =
        memoryOverride === undefined
          ? new OpenSocietyRuntime(forkRoot)
          : new OpenSocietyRuntime(forkRoot, undefined, undefined, memoryOverride);
    } catch (error) {
      return {
        ...base,
        error: `open-fork-failed:${error instanceof Error ? error.message : String(error)}`,
      };
    }
    const tw2 = Date.now();
    try {
      const actorId = sample.actorId;
      const turn = runtime.state.turns[sample.turnId];
      const options = counterfactualRunOptions({ runtime, actorId });
      const directory = join(forkRoot, 'agent', actorId);
      const stub =
        model.kind === 'stub' ? stubClientFor(old, old.model ?? 'stub-model') : undefined;
      const client = stub?.client ?? (model.kind === 'real' ? model.client : undefined);
      if (client === undefined) throw new Error('replay-model-missing-client');
      const modelName =
        model.kind === 'real' ? model.model : (old.model ?? sample.model ?? 'stub-model');
      const budget = model.kind === 'real' ? model.budget : undefined;
      const driver = createDossierResidentDriver({
        connection: options.connection,
        client,
        model: modelName,
        directory,
        ...(budget === undefined ? {} : { budget }),
        invoke: options.invoke,
        loadTownReference: options.loadTownReference,
        memory,
      });
      const wakeContext = runtime.context(actorId);
      const outcome = await runResidentWake({
        driver,
        actorId,
        turnId: sample.turnId,
        context: wakeContext,
        timeoutMs,
        wakeClass: wakeClassOf(
          turn ??
            ({
              id: sample.turnId,
              actorId,
              reason: 'free-activity',
              startedAt: capture.startedAt,
            } as Pick<ResidentTurn, 'reason' | 'replyWake'>),
        ),
        invoke: (request) => Promise.resolve(runtime.invoke(actorId, request)),
      });
      const traceFile = join(directory, `${sample.turnId}.json`);
      if (!existsSync(traceFile)) {
        return {
          ...base,
          stubMessagesUsed: stub?.state.used ?? null,
          stubExhausted: stub?.state.exhausted ?? false,
          error: `new-trace-missing:${outcome.status}:${outcome.summary.slice(0, 120)}`,
        };
      }
      const fresh = readNewTrace(traceFile);
      if (onWake !== undefined) {
        const traces = readAssociativeTraces(directory);
        onWake({
          sample,
          old,
          newTrace: fresh,
          context: wakeContext,
          associativeTrace: traces[traces.length - 1] ?? null,
          prompt: readPromptSummary(directory, traceFile, fresh),
        });
      }
      if (process.env.REPLAY_BENCH_TIMING === '1')
        process.stderr.write(
          `wake ${sample.turnId} materialize=${tw1 - tw0}ms open=${tw2 - tw1}ms run=${Date.now() - tw2}ms\n`,
        );
      return {
        ...base,
        newEnd: fresh.end,
        newSteps: fresh.steps,
        newRejects: fresh.rejects,
        newFirstRequestTokens: fresh.firstRequestTokens,
        newUserChars: fresh.userChars,
        newPromptVersion: fresh.promptVersion,
        newFailures: fresh.failures,
        stubMessagesUsed: stub?.state.used ?? null,
        stubExhausted: stub?.state.exhausted ?? false,
      };
    } finally {
      runtime.close();
    }
  } finally {
    rmSync(forkRoot, { recursive: true, force: true });
  }
}

function mean(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1]! + sorted[middle]!) / 2 : sorted[middle]!;
}

function fmtNumber(value: number | null, digits = 2): string {
  if (value === null) return '—';
  const fixed = value.toFixed(digits);
  return fixed.includes('.') ? fixed.replace(/0+$/u, '').replace(/\.$/u, '') : fixed;
}

function shareText(count: number, total: number): string {
  if (total === 0) return '—';
  return `${count}（${((count / total) * 100).toFixed(1)}%）`;
}

function escapeCell(text: string): string {
  return text.replace(/\|/gu, '\\|').replace(/\n/gu, ' ');
}

function aggregateFailures(
  samples: readonly ReplayWakeResult[],
  side: 'old' | 'new',
): Map<string, number> {
  const map = new Map<string, number>();
  for (const sample of samples) {
    const list = side === 'old' ? sample.oldFailures : sample.newFailures;
    for (const code of list) map.set(code, (map.get(code) ?? 0) + 1);
  }
  return map;
}

function countBy<T extends string>(
  samples: readonly ReplayWakeResult[],
  keyOf: (sample: ReplayWakeResult) => T,
  order: readonly T[],
): string {
  const counts = new Map<T, number>();
  for (const sample of samples) counts.set(keyOf(sample), (counts.get(keyOf(sample)) ?? 0) + 1);
  return order
    .filter((key) => (counts.get(key) ?? 0) > 0)
    .map((key) => `${key} ${counts.get(key)}`)
    .join('、');
}

export function renderReplayBenchReport(result: Omit<ReplayBenchResult, 'reportMarkdown'>): string {
  const compared = result.samples.filter(
    (sample) => sample.error === null && sample.newEnd !== null,
  );
  const lines: string[] = [];
  lines.push(`# 真实情景回放台报告（${result.version}）`);
  lines.push('');
  lines.push(
    `档案：\`${result.archiveRoot}\`；抽样种子：\`${result.seed}\`；抽中 ${result.selectedSamples}/${result.requestedSamples} 个醒来；完成对比 ${compared.length} 个；模型：${result.model}；耗时 ${(result.elapsedMs / 1000).toFixed(1)} 秒。`,
  );
  lines.push('');
  lines.push(
    result.modelBackend === 'real'
      ? '> 口径：真模型在新代码分叉出来的世界副本上，按当前简报、菜单和工具表对每个醒来重新决策；每一步都是本次真模型的新回答，旧档案只提供醒来起点和旧结果作对照。它检验“真模型看过新代码后会不会被拒/步数/收尾/提示词长度怎么变”。'
      : '> 口径：桩模型固定回放旧档案里模型每步的原始回答（同一串工具调用），在新代码分叉出来的世界副本上重新执行；它检验“同样回答在新代码下会不会被拒/步数/收尾/提示词长度怎么变”，不代表新模型看过新简报后会改选什么。',
  );
  lines.push('');
  lines.push('## 怎么看');
  lines.push(
    '- “步数”是模型完成次数（step）的个数；“被拒”是工具结果 `ok=false` 的次数；“自己收尾”是 `end=waiting`（用 `wait` 交班）；“用满护栏”是 `end=step-limit`（撞到 40 步/调用护栏）。',
  );
  lines.push(
    '- 提示词长度用首请求估算 token（含系统词、工具表、城镇参考、简报与菜单）；同时给出旧/新给模型看的用户消息字符数。',
  );
  lines.push('- “变好/变坏”按被拒次数差（旧−新）排序，其次看步数差；负的被拒差表示新代码更差。');
  lines.push('');
  lines.push('## 总体对比（旧代码 → 当前代码）');
  lines.push('');
  lines.push('| 指标 | 旧档案 | 当前代码 | 变化 |');
  lines.push('|---|---:|---:|---:|');
  const oldSteps = compared.map((s) => s.oldSteps);
  const newSteps = compared.map((s) => s.newSteps ?? 0);
  const oldRejects = compared.map((s) => s.oldRejects);
  const newRejects = compared.map((s) => s.newRejects ?? 0);
  const oldTokens = compared
    .map((s) => s.oldFirstRequestTokens)
    .filter((v): v is number => v !== null);
  const newTokens = compared
    .map((s) => s.newFirstRequestTokens)
    .filter((v): v is number => v !== null);
  const oldChars = compared.map((s) => s.oldUserChars);
  const newChars = compared.map((s) => s.newUserChars ?? 0);
  const oldWait = compared.filter((s) => s.oldEnd === 'waiting').length;
  const newWait = compared.filter((s) => s.newEnd === 'waiting').length;
  const oldGuard = compared.filter((s) => s.oldEnd === 'step-limit').length;
  const newGuard = compared.filter((s) => s.newEnd === 'step-limit').length;
  const oldReply = compared.filter((s) => s.oldEnd === 'reply').length;
  const newReply = compared.filter((s) => s.newEnd === 'reply').length;
  const delta = (oldValue: number | null, newValue: number | null, digits = 2) =>
    oldValue === null || newValue === null
      ? '—'
      : `${newValue - oldValue >= 0 ? '+' : ''}${fmtNumber(newValue - oldValue, digits)}`;
  lines.push(
    `| 平均步数 | ${fmtNumber(mean(oldSteps))} | ${fmtNumber(mean(newSteps))} | ${delta(mean(oldSteps), mean(newSteps))} |`,
  );
  lines.push(
    `| 中位步数 | ${fmtNumber(median(oldSteps))} | ${fmtNumber(median(newSteps))} | ${delta(median(oldSteps), median(newSteps))} |`,
  );
  lines.push(
    `| 平均被拒/醒来 | ${fmtNumber(mean(oldRejects))} | ${fmtNumber(mean(newRejects))} | ${delta(mean(oldRejects), mean(newRejects))} |`,
  );
  lines.push(
    `| 中位被拒/醒来 | ${fmtNumber(median(oldRejects))} | ${fmtNumber(median(newRejects))} | ${delta(median(oldRejects), median(newRejects))} |`,
  );
  lines.push(
    `| 自己用 wait 收尾 | ${shareText(oldWait, compared.length)} | ${shareText(newWait, compared.length)} | ${newWait - oldWait >= 0 ? '+' : ''}${newWait - oldWait} |`,
  );
  lines.push(
    `| 用满护栏 step-limit | ${shareText(oldGuard, compared.length)} | ${shareText(newGuard, compared.length)} | ${newGuard - oldGuard >= 0 ? '+' : ''}${newGuard - oldGuard} |`,
  );
  lines.push(
    `| 直接回复 reply | ${shareText(oldReply, compared.length)} | ${shareText(newReply, compared.length)} | ${newReply - oldReply >= 0 ? '+' : ''}${newReply - oldReply} |`,
  );
  lines.push(
    `| 首请求估算 token 均值 | ${fmtNumber(mean(oldTokens), 0)} | ${fmtNumber(mean(newTokens), 0)} | ${delta(mean(oldTokens), mean(newTokens), 0)} |`,
  );
  lines.push(
    `| 首请求估算 token 中位 | ${fmtNumber(median(oldTokens), 0)} | ${fmtNumber(median(newTokens), 0)} | ${delta(median(oldTokens), median(newTokens), 0)} |`,
  );
  lines.push(
    `| 用户消息字符数均值 | ${fmtNumber(mean(oldChars), 0)} | ${fmtNumber(mean(newChars), 0)} | ${delta(mean(oldChars), mean(newChars), 0)} |`,
  );
  const versionList = (values: readonly (string | null)[]) => {
    const counts = new Map<string, number>();
    for (const value of values) {
      if (value !== null) counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    return (
      [...counts.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([value, count]) => `${value} ×${count}`)
        .join('、') || '—'
    );
  };
  lines.push('');
  lines.push(
    `- 提示词版本：旧 ${versionList(compared.map((s) => s.oldPromptVersion))} → 新 ${versionList(compared.map((s) => s.newPromptVersion))}`,
  );
  lines.push('');
  lines.push('## 样本覆盖');
  lines.push('');
  lines.push(
    `- 按天：${countBy(compared, (s) => String(s.day), ['1', '2', '3', '4', '5', '6', '7'])}`,
  );
  lines.push(`- 按身份：${countBy(compared, (s) => s.identity, REPLAY_IDENTITIES)}`);
  lines.push(`- 按情景：${countBy(compared, (s) => s.scenario, REPLAY_SCENARIOS)}`);
  const exhausted = result.samples.filter((s) => s.stubExhausted).length;
  if (exhausted > 0)
    lines.push(
      `- 桩模型回答用完后仍被要求继续的醒来：${exhausted} 个（新代码让它多走了旧档没有的步）。`,
    );
  const missingCapture = result.samples.filter(
    (s) => s.error?.startsWith('missing-capture') === true,
  ).length;
  const errored = result.samples.filter(
    (s) => s.error !== null && !s.error.startsWith('missing-capture'),
  );
  if (missingCapture > 0 || errored.length > 0) {
    lines.push(
      `- 未能完成：${missingCapture} 个找不到醒来起点提交，${errored.length} 个执行报错。`,
    );
    for (const sample of errored.slice(0, 10))
      lines.push(`  - ${sample.actorId} ${sample.turnId}：${sample.error ?? ''}`);
  }
  lines.push('');
  lines.push('## 被拒类别（旧 → 新，按旧次数排序前 20）');
  lines.push('');
  const oldAgg = aggregateFailures(compared, 'old');
  const newAgg = aggregateFailures(compared, 'new');
  const keys = [...new Set([...oldAgg.keys(), ...newAgg.keys()])];
  keys.sort((a, b) => {
    const d =
      (newAgg.get(b) ?? 0) - (oldAgg.get(b) ?? 0) - ((newAgg.get(a) ?? 0) - (oldAgg.get(a) ?? 0));
    if (d !== 0) return d;
    return (oldAgg.get(b) ?? 0) - (oldAgg.get(a) ?? 0);
  });
  lines.push('| 工具:错误 | 旧次数 | 新次数 | 变化 |');
  lines.push('|---|---:|---:|---:|');
  for (const key of keys.slice(0, 20)) {
    const before = oldAgg.get(key) ?? 0;
    const after = newAgg.get(key) ?? 0;
    lines.push(
      `| ${escapeCell(key)} | ${before} | ${after} | ${after - before >= 0 ? '+' : ''}${after - before} |`,
    );
  }
  const targetPatterns = [
    'goods-not-handed-over',
    'routine-overlap',
    'routine-spec-incomplete',
    'routine-limit',
    'not-enough-money',
    'counter-restock-above-max-shelf',
    'factory-inputs-missing',
    'public-proposal-revision-conflict',
    'candidate-not-standing',
    'unknown-guide-page',
    'unknown-command',
    'unknown-operation',
    'no area, group or operation named',
    'handle-not-here',
    'not-addressed-to-you',
    'public-proposal-not-found',
    'public-office',
    'claim-required',
    'remedy-1',
    'not-the-respondent',
    'direct-message-no-contact',
    'recipient-not-here',
    'in-transit',
    'unknown-place',
    'missing-argument',
  ];
  lines.push('');
  lines.push('## 与近三批修复相关的失败项（旧 → 新）');
  lines.push('');
  lines.push('| 关键词 | 旧次数 | 新次数 | 变化 |');
  lines.push('|---|---:|---:|---:|');
  for (const pattern of targetPatterns) {
    let before = 0;
    let after = 0;
    for (const [key, count] of oldAgg) if (key.includes(pattern)) before += count;
    for (const [key, count] of newAgg) if (key.includes(pattern)) after += count;
    if (before === 0 && after === 0) continue;
    lines.push(
      `| ${escapeCell(pattern)} | ${before} | ${after} | ${after - before >= 0 ? '+' : ''}${after - before} |`,
    );
  }
  const scored = compared
    .map((sample) => ({
      sample,
      rejectDelta: sample.oldRejects - (sample.newRejects ?? 0),
      stepDelta: sample.oldSteps - (sample.newSteps ?? 0),
      endGain:
        (sample.oldEnd === 'step-limit' && sample.newEnd !== 'step-limit' ? 2 : 0) +
        (sample.newEnd === 'waiting' && sample.oldEnd !== 'waiting' ? 1 : 0) -
        (sample.oldEnd === 'waiting' && sample.newEnd !== 'waiting' ? 1 : 0),
    }))
    .sort((a, b) => {
      const scoreA = a.rejectDelta * 10 + a.endGain * 3 + a.stepDelta;
      const scoreB = b.rejectDelta * 10 + b.endGain * 3 + b.stepDelta;
      return scoreB - scoreA || a.sample.turnId.localeCompare(b.sample.turnId);
    });
  const describeSample = (sample: ReplayWakeResult): string =>
    `${sample.actorId}（第${sample.day}天/${sample.identity}）：被拒 ${sample.oldRejects}→${sample.newRejects ?? '—'}，步数 ${sample.oldSteps}→${sample.newSteps ?? '—'}，结束 ${sample.oldEnd}→${sample.newEnd ?? '—'}`;
  const improved = scored.filter(
    (entry) =>
      entry.rejectDelta > 0 ||
      entry.endGain > 0 ||
      (entry.rejectDelta === 0 && entry.stepDelta > 0),
  );
  const worsened = [...scored]
    .reverse()
    .filter(
      (entry) =>
        entry.rejectDelta < 0 ||
        entry.endGain < 0 ||
        (entry.rejectDelta === 0 && entry.stepDelta < 0),
    );
  lines.push('');
  lines.push('## 变好最多的具体情景');
  lines.push('');
  if (improved.length === 0) lines.push('（没有变好的醒来）');
  for (const entry of improved.slice(0, 10)) {
    const before = entry.sample.oldFailures.slice(0, 3).join('；') || '无';
    const after = entry.sample.newFailures.slice(0, 3).join('；') || '无';
    lines.push(`- ${describeSample(entry.sample)}；旧失败：${before}；新失败：${after}`);
  }
  lines.push('');
  lines.push('## 变坏最多的具体情景');
  lines.push('');
  if (worsened.length === 0) lines.push('（没有变坏的醒来）');
  for (const entry of worsened.slice(0, 10)) {
    const before = entry.sample.oldFailures.slice(0, 3).join('；') || '无';
    const after = entry.sample.newFailures.slice(0, 3).join('；') || '无';
    lines.push(`- ${describeSample(entry.sample)}；旧失败：${before}；新失败：${after}`);
  }
  lines.push('');
  lines.push('## 限制');
  lines.push('');
  if (result.modelBackend === 'real') {
    lines.push(
      '- 真模型每个醒来重新决策，受模型采样随机性、网关负载和当时上下文影响；同一醒来的结果不保证逐次复现，被拒/步数变化不是确定性因果归因。',
    );
    lines.push(
      '- 只读取档案复制件，不碰运行单元；真模型模式在临时世界副本上按同一套 `AIVILIZATION_LLM_*` 环境变量与网关池重新请求模型，不改变运行中的镇。',
    );
  } else {
    lines.push(
      '- 桩模型只回放旧回答，不根据新简报/新菜单改变下一句话。旧菜单上被隐藏的动作，如果旧回答仍拿旧句柄去 `do`，在当前代码里会得到 `handle-not-here`；真实模型看过新菜单后通常不会再点这个旧句柄，所以桩模型的被拒次数是“同回答”口径，不是新真跑预测。',
    );
    lines.push(
      '- 只读取档案复制件，不碰运行单元；本地不调真模型。真模型模式用同一套 `AIVILIZATION_LLM_*` 环境变量与网关池，由监工在快卡上跑。',
    );
  }
  lines.push('- 记忆截断按醒来起点前的 `memory.jsonl` 最后一条事件切齐；历史库用档案原本的前缀。');
  return `${lines.join('\n')}\n`;
}

/**
 * Run the real-scenario replay bench against a copied archive: sample wakes, replay the archive
 * once to capture each wake's start, fork each into a temporary town, re-render the brief/menu with
 * current code and run the wake with the chosen model interface. Read-only on the archive.
 */
export async function runReplayBench(options: ReplayBenchOptions): Promise<ReplayBenchResult> {
  const started = (options.now ?? Date.now)();
  const archiveRoot = options.archiveRoot;
  if (!existsSync(join(archiveRoot, 'manifest.json'))) throw new Error('archive-is-not-a-town');
  const t0 = Date.now();
  const pool = loadArchiveWakeSamples(archiveRoot);
  const tPool = Date.now();
  const selected = selectReplaySamples(pool, options.samples, options.seed);
  const selectedByTurn = new Map(selected.map((sample) => [sample.turnId, sample]));
  const workRoot = mkdtempSync(join(tmpdir(), 'aivilization-replay-bench-'));
  const captureDir = join(workRoot, 'captures');
  mkdirSync(captureDir, { recursive: true });
  const manifest = JSON.parse(
    readFileSync(join(archiveRoot, 'manifest.json'), 'utf8'),
  ) as OpenSocietyManifest;
  const manifestHash = digest(manifest);
  const captures = new Map<string, ReplayCapture>();
  const replayDir = createReplayScratch(archiveRoot, workRoot);
  let journal: OpenSocietyJournal | undefined;
  try {
    journal = new OpenSocietyJournal(replayDir, undefined, {
      snapshotBytes: Number.MAX_SAFE_INTEGER,
      onReplayCommit: (replay) => {
        const turns = replay.commit.turns ?? [];
        for (const turn of turns) {
          if (turn.status !== 'running') continue;
          const sample = selectedByTurn.get(turn.id);
          if (sample === undefined || captures.has(turn.id)) continue;
          const snapshot = {
            version: REPLAY_BENCH_SNAPSHOT_VERSION,
            manifestHash,
            sequence: replay.commit.sequence,
            hash: replay.commit.hash,
            end: replay.end,
            indexSha256: replay.indexSha256,
            history: replay.history.checkpoint(),
            state: replay.state,
          };
          const raw = Buffer.from(snapshotJson(snapshot));
          const snapshotSha256 = sha256Hex(raw);
          const snapshotFile = join(captureDir, `${turn.id}.json.gz`);
          writeFileSync(snapshotFile, gzipSync(raw, { level: 1 }), { mode: 0o600 });
          captures.set(turn.id, {
            sequence: replay.commit.sequence,
            hash: replay.commit.hash,
            start: replay.start,
            end: replay.end,
            indexSha256: replay.indexSha256,
            history: snapshot.history,
            commitLine: replay.line.toString('utf8'),
            snapshotSha256,
            snapshotFile,
            startedAt: turn.startedAt,
          });
        }
      },
    });
  } finally {
    journal?.close();
    rmSync(replayDir, { recursive: true, force: true });
  }

  const tReplay = Date.now();
  const memoryCache: MemoryCache = new Map();
  const results: ReplayWakeResult[] = [];
  const timeoutMs = options.timeoutMs ?? 180_000;
  let processed = 0;
  for (const sample of selected) {
    processed++;
    const capture = captures.get(sample.turnId);
    if (capture === undefined) {
      const old = readOldTrace(sample.traceFile);
      results.push({
        turnId: sample.turnId,
        actorId: sample.actorId,
        day: sample.day,
        identity: sample.identity,
        scenario: sample.scenario,
        oldEnd: old.end,
        oldSteps: old.steps,
        oldRejects: old.rejectCount,
        oldFirstRequestTokens: old.requests[0] ?? sample.firstRequestTokens,
        oldUserChars: sample.userChars,
        oldPromptVersion: old.promptVersion,
        oldFailures: old.failures,
        newEnd: null,
        newSteps: null,
        newRejects: null,
        newFirstRequestTokens: null,
        newUserChars: null,
        newPromptVersion: null,
        newFailures: [],
        stubMessagesUsed: null,
        stubExhausted: false,
        error: 'missing-capture:archive-turn-started-commit-not-found',
      });
      options.onProgress?.(processed, selected.length, sample.turnId);
      continue;
    }
    try {
      const outcome = await replayOneWake({
        archiveRoot,
        workRoot,
        sample,
        capture,
        model: options.model,
        timeoutMs,
        memoryCache,
        memory: options.memory ?? 'memory-continuity-v1',
        ...(options.associativeRecall === undefined
          ? {}
          : { associativeRecall: options.associativeRecall }),
        ...(options.experienceGraph === undefined
          ? {}
          : { experienceGraph: options.experienceGraph }),
        ...(options.spontaneousRecall === undefined
          ? {}
          : { spontaneousRecall: options.spontaneousRecall }),
        ...(options.onWake === undefined ? {} : { onWake: options.onWake }),
      });
      results.push(outcome);
    } catch (error) {
      const old = readOldTrace(sample.traceFile);
      results.push({
        turnId: sample.turnId,
        actorId: sample.actorId,
        day: sample.day,
        identity: sample.identity,
        scenario: sample.scenario,
        oldEnd: old.end,
        oldSteps: old.steps,
        oldRejects: old.rejectCount,
        oldFirstRequestTokens: old.requests[0] ?? sample.firstRequestTokens,
        oldUserChars: sample.userChars,
        oldPromptVersion: old.promptVersion,
        oldFailures: old.failures,
        newEnd: null,
        newSteps: null,
        newRejects: null,
        newFirstRequestTokens: null,
        newUserChars: null,
        newPromptVersion: null,
        newFailures: [],
        stubMessagesUsed: null,
        stubExhausted: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    options.onProgress?.(processed, selected.length, sample.turnId);
  }
  const tDone = Date.now();
  if (process.env.REPLAY_BENCH_TIMING === '1')
    process.stderr.write(
      `timing pool=${tPool - t0}ms select=${tReplay - tPool}ms replay+work=${tDone - tReplay}ms\n`,
    );
  if (options.keepWork !== true) rmSync(workRoot, { recursive: true, force: true });
  const elapsedMs = (options.now ?? Date.now)() - started;
  const comparedSamples = results.filter((r) => r.error === null && r.newEnd !== null).length;
  const modelBackend: ReplayBenchResult['modelBackend'] =
    options.model.kind === 'stub' ? 'stub' : 'real';
  const modelLabel =
    options.model.kind === 'stub' ? '桩模型（回放旧档原始回答）' : `真模型 ${options.model.model}`;
  const partial: Omit<ReplayBenchResult, 'reportMarkdown'> = {
    version: REPLAY_BENCH_VERSION,
    archiveRoot,
    seed: options.seed,
    requestedSamples: options.samples,
    selectedSamples: selected.length,
    comparedSamples,
    elapsedMs,
    model: modelLabel,
    modelBackend,
    samples: results,
  };
  const reportMarkdown = renderReplayBenchReport(partial);
  return { ...partial, reportMarkdown };
}
