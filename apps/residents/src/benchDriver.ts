import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildAuthorizedFactProjection,
  lookupAuthorizedFactDetail,
  type OpenSocietyRuntime,
} from '@aivilization/worker';
import { estimateRequestTokens } from './softCompaction';
import {
  RESIDENT_AGENT_PROMPT_SHA256,
  RESIDENT_AGENT_SYSTEM_PROMPT_G2,
} from './residentAgentPrompt';
import { MEMORY_SHADOW_VERSION } from './memory/shadowRecall';
import type { ChatMessage } from '@aivilization/llm';
import { AI_NATIVE_TOOL_SET, resolveResidentToolSet } from './residentAgentToolsAiNative';
import { resolveDebugFeedbackEnabled } from './residentFeedback';
import {
  createResidentDriver,
  describeResidentDriver,
  type ResidentDriverConfig,
} from './residentDriver';
import {
  RESIDENT_CONVERSATION_VERSION,
  saveResidentConversation,
  residentConversationPath,
} from './residentConversation';
import { RESIDENT_MEMORY_POLICIES, type ResidentMemoryPolicy } from './memory/workingMemory';
import { RESIDENT_PROMPT_POLICIES, type ResidentPromptPolicy } from './brainInput/dossierDriver';

export function counterfactualRunOptions({
  runtime,
  actorId,
}: {
  runtime: OpenSocietyRuntime;
  actorId: string;
}): Omit<Parameters<typeof createResidentDriver>[1], 'directory'> {
  return {
    connection: { endpoint: 'in-process://bench', token: actorId + '-bench-token' },
    invoke: (request) => Promise.resolve(runtime.invoke(actorId, request)),
    loadTownReference: () => Promise.resolve(runtime.townReference()),
    loadMemoryShadowProjection: () => {
      const { state, manifest } = runtime;
      return Promise.resolve({
        version: MEMORY_SHADOW_VERSION,
        townId: manifest.simulationId,
        simTime: state.world.clock.now,
        revision: state.revision,
        projection: buildAuthorizedFactProjection(state, manifest, actorId),
      });
    },
    loadMemoryShadowDetail: (_, originalRef) =>
      Promise.resolve(
        lookupAuthorizedFactDetail({
          state: runtime.state,
          manifest: runtime.manifest,
          viewerId: actorId,
          originalRef,
        }) ?? null,
      ),
  };
}

type Agent = Extract<ResidentDriverConfig, { kind: 'agent' }>;
export type BenchOptions = {
  readonly promptPolicy?: string;
  readonly runConfig?: string;
  readonly memory?: ResidentMemoryPolicy;
  readonly toolSet?: string;
};
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
const sequence = (file: string) => Number(/^turn-(\d+)-/u.exec(file)?.[1]);
type Trace = {
  turnId?: string;
  simulationTime?: number;
  budget?: Agent['dossierBudget'];
  promptPolicy?: string;
  promptVersion?: string;
  promptSha256?: string;
  toolSet?: string;
  driverVersion?: string;
  model?: string;
  townReference?: unknown;
  memory?: { policy?: string; episode?: number };
  conversation?: {
    id: string;
    kept: boolean;
    startIndex: number;
    sizeTokens: number;
    compactNext: boolean;
    droppedMessages?: number;
    opened?: string | null;
    compaction?: { tailMessages: number; afterTokens: number };
  };
  messages?: Array<ChatMessage & { output?: string; callId?: string }>;
};
const readTrace = (file: string): Trace => JSON.parse(readFileSync(file, 'utf8')) as Trace;
function archivedPrefix(root: string, t: Trace) {
  const key = t.promptSha256?.slice(0, 16);
  if (!key || !/^[a-f0-9]{16}$/u.test(key)) return;
  const system = join(root, 'agent', `system-prompt-${key}.txt`);
  const tools = join(root, 'agent', `tools-${key}.json`);
  if (!existsSync(system) || !existsSync(tools)) return;
  return { system: readFileSync(system, 'utf8'), tools: readFileSync(tools, 'utf8') };
}
const sections = (s: string) =>
  [...s.matchAll(/^(?:【[^】\n]{1,60}】|#{1,4} [^\n]{1,64}$)/gmu)].map((m) => m[0]);
const shape = (system: string, tools: string, user: string) => ({
  system: digest(system),
  tools: digest(tools),
  brief: sections(user),
});
type Shape = ReturnType<typeof shape>;
export type BenchCheck = {
  policy: ResidentPromptPolicy;
  memory: ResidentMemoryPolicy;
  source: string;
  history: string;
  opened: string | null;
  config: ReturnType<typeof describeResidentDriver>;
  archived: Shape | null;
  first: Shape | null;
  firstTokens: number | null;
  differences: string[];
};
export function renderChecks(checks: readonly BenchCheck[]) {
  return [
    '居民驱动 ' + [...new Set(checks.map((c) => c.policy + ' / ' + c.memory))].join(', '),
    '',
    '## 与真跑的一致性核对',
    '',
    ...checks.map(
      (c) =>
        `- ${c.source} · ${c.history} · ${c.opened ?? '接续'} · ${c.differences.join('、') || '三项一致'} · 系统/工具/简报（档案 → 首请求） ${JSON.stringify(c.archived)} → ${JSON.stringify(c.first)}`,
    ),
    '',
  ];
}
const thresholds = [
  'compactTokens',
  'hardLimitTokens',
  'contextWindowTokens',
  'softCompactTokens',
  'softCompactLowTokens',
  'tailTokens',
  'toolSoftCompactChars',
] as const;
export function benchConfig(options: BenchOptions, root: string, t: Trace = {}) {
  const file = options.runConfig ?? join(root, 'run.json');
  // Only copy known policy settings. A saved run must never select a transport or client.
  type SavedRun = Partial<Omit<Agent, 'townReference'>> & {
    townReference?: boolean | 'on' | 'off';
  };
  type Description = SavedRun & { driver?: SavedRun | string };
  const raw: Description =
    options.runConfig !== undefined || existsSync(file)
      ? (JSON.parse(readFileSync(file, 'utf8')) as Description)
      : {};
  const run = typeof raw.driver === 'object' ? raw.driver : raw;
  const config = { ...t.conversation, ...run };
  const memory = (options.memory ??
    run.memory ??
    t.memory?.policy ??
    'resident-memory-v2') as ResidentMemoryPolicy;
  const policy = (options.promptPolicy ??
    run.promptPolicy ??
    t.promptPolicy ??
    (t.promptVersion?.includes('dossier')
      ? 'dossier-v1'
      : 'continuing-v1')) as ResidentPromptPolicy;
  if (!RESIDENT_PROMPT_POLICIES.includes(policy) || !RESIDENT_MEMORY_POLICIES.includes(memory))
    throw new Error('invalid-archive-driver-policy');
  const limits: Partial<Record<(typeof thresholds)[number], number>> = {};
  for (const key of thresholds) {
    const n = config[key];
    if (n === undefined) continue;
    if (!Number.isSafeInteger(n) || n < (key.startsWith('softCompact') ? 0 : 1))
      throw new Error('invalid-archive-limit-' + key);
    limits[key] = n;
  }
  const dossierBudget = run.dossierBudget ?? t.budget;
  const reasoning = config.reasoningAcrossWakes;
  if (reasoning !== undefined && reasoning !== 'keep' && reasoning !== 'drop')
    throw new Error('invalid-reasoning-setting');
  const toolSet = resolveResidentToolSet(options.toolSet ?? run.toolSet ?? t.toolSet);
  const debugFeedback =
    toolSet === AI_NATIVE_TOOL_SET
      ? (run.debugFeedback ?? resolveDebugFeedbackEnabled())
      : undefined;
  return {
    memory,
    promptPolicy: policy,
    ...(toolSet === undefined ? {} : { toolSet }),
    ...(debugFeedback === undefined ? {} : { debugFeedback }),
    ...limits,
    ...(reasoning === undefined ? {} : { reasoningAcrossWakes: reasoning }),
    townReference: (run.townReference ?? t.townReference) !== 'off' && run.townReference !== false,
    ...(dossierBudget ? { dossierBudget } : {}),
  };
}

// Old archives only retained the latest full conversation. Never carry that file backwards.
// Restore whole completed wakes from the same conversation, stopping at a compaction boundary.
function restore(directory: string, root: string, prior: string[], atTip: boolean, gen2: boolean) {
  const file = residentConversationPath(directory);
  if (atTip && existsSync(file)) return '档尾会话';
  rmSync(file, { force: true });
  const last = prior.at(-1);
  if (!last) return '首次醒来';
  const t = readTrace(last);
  const c = t.conversation;
  const prefix = archivedPrefix(root, t);
  if (!c || !prefix || !t.driverVersion || !t.promptSha256 || !t.model) return '无可恢复会话';
  let count = 0;
  let next: number | undefined;
  let tailRemaining: number | undefined;
  const messages: ChatMessage[] = [];
  for (const path of [...prior].reverse()) {
    const trace = readTrace(path);
    const part = trace.conversation;
    if (!part || part.id !== c.id) break;
    if (!part.kept) continue;
    const all = trace.messages ?? [];
    const kept = all.slice(0, all.length - (part.droppedMessages ?? 0));
    if (part.compaction && tailRemaining === undefined)
      tailRemaining = part.compaction.tailMessages;
    if (tailRemaining !== undefined) {
      // A partial wake can start with a tool result whose call was discarded.
      if (kept.length > tailRemaining) break;
      tailRemaining -= kept.length;
    } else if (next !== undefined && part.startIndex + kept.length !== next) break;
    next = part.startIndex;
    messages.unshift(
      ...kept
        .map(
          (m): ChatMessage =>
            m.role === 'tool' && m.callId
              ? { role: 'tool', toolCallId: m.callId, content: m.output ?? '' }
              : m,
        )
        .filter((m) => m.role !== 'system'),
    );
    count++;
    if (next === 0) break;
  }
  if (next !== 0) {
    // The refreshed opening wasn't historically logged. Preserve the original identity
    // from this conversation only, never a newer opening from the end of the archive.
    const opener = prior.find((path) =>
      path.endsWith('/' + c.id.replace(/^conversation-/u, '') + '.json'),
    );
    const opening = opener && readTrace(opener).messages?.find((m) => m.role === 'user');
    if (!opening) return '缺历史开场，重新开启';
    messages.unshift(opening);
  }
  if (!messages.length) return '无可恢复消息';
  // Before G2 traces got their own digest the archive labelled G2 conversations
  // with the generation-one prompt. Mirror the live driver's key migration.
  const system =
    gen2 && t.promptSha256 === RESIDENT_AGENT_PROMPT_SHA256
      ? RESIDENT_AGENT_SYSTEM_PROMPT_G2
      : prefix.system;
  saveResidentConversation(directory, {
    version: RESIDENT_CONVERSATION_VERSION,
    id: c.id,
    driverVersion: t.driverVersion,
    promptSha256: t.promptSha256,
    model: t.model,
    townReference: t.townReference === 'off' ? 'off' : 'on',
    messages: [{ role: 'system', content: system }, ...messages],
    lastContext: {},
    lastReference: null,
    wakes: count,
    sizeTokens: c.compaction?.afterTokens ?? c.sizeTokens,
    compactNext: c.compactNext,
    memoryThrough: t.memory?.episode ?? 0,
  });
  return '轨迹近似重建 ' + count + ' 醒（缺推理、压缩及上下文快照）';
}

export function benchDriver(
  options: BenchOptions,
  root: string,
  actor: string,
  turnId: string,
  at: number,
  agent: Pick<Agent, 'model' | 'client' | 'dossierBudget'>,
  ports: Parameters<typeof createResidentDriver>[1] & { gen2?: boolean },
  sample?: string,
) {
  const dir = join(root, 'agent', actor);
  const paths = existsSync(dir)
    ? readdirSync(dir)
        .filter(
          (f) => Number.isFinite(sequence(f)) && f.endsWith('.json') && !f.includes('-attempt-'),
        )
        .sort((a, b) => sequence(a) - sequence(b))
    : [];
  const before = paths.filter((f) =>
    sample ? sequence(f) < sequence(turnId) : existsSync(join(ports.directory, f)),
  );
  const prior = before.map((f) => join(dir, f));
  const next = paths[before.length];
  const last = prior.at(-1);
  const t = sample ? readTrace(sample) : last ? readTrace(last) : undefined;
  const matches = (trace?: Trace) =>
    trace?.simulationTime === at ||
    trace?.messages?.some(
      (m) =>
        m.role === 'user' &&
        /simulationTime\s+(\d+)[）)]/u.exec(m.content ?? '')?.[1] === String(at),
    );
  const source = sample || matches(t) ? t : next ? readTrace(join(dir, next)) : undefined;
  const cfg = benchConfig(options, root, t ?? source);
  const history =
    cfg.promptPolicy === 'dossier-v1'
      ? '独立简报'
      : restore(
          ports.directory,
          root,
          prior,
          !sample && before.length === paths.length,
          ports.gen2 === true,
        );
  // A stub changes transport only. Switching the model key would discard saved reasoning.
  const config: Agent = {
    kind: 'agent',
    ...agent,
    ...cfg,
    ...(agent.model === 'stub' && t?.model ? { model: t.model } : {}),
  };
  let first: Shape | null = null;
  let firstTokens: number | null = null;
  const driver = createResidentDriver(
    {
      ...config,
      client: {
        url: agent.client.url,
        complete(request) {
          if (!first) {
            const system = request.messages.find((m) => m.role === 'system')?.content ?? '';
            const user = request.messages.filter((m) => m.role === 'user').at(-1)?.content ?? '';
            first = shape(system, JSON.stringify(request.tools), user);
            firstTokens = estimateRequestTokens(request.messages, request.tools);
          }
          return agent.client.complete(request);
        },
      },
    },
    ports,
  );
  function check(): BenchCheck {
    const differences: string[] = [];
    const user = source?.messages?.find((m) => m.role === 'user')?.content ?? '';
    const same = sample !== undefined || matches(source);
    const prefix = source && same ? archivedPrefix(root, source) : undefined;
    const archived = prefix ? shape(prefix.system, prefix.tools, user) : null;
    if (ports.gen2 && source?.promptSha256 === RESIDENT_AGENT_PROMPT_SHA256)
      differences.push('旧二代轨迹引用一代静态文件，不能证明实际请求字节');
    if (!same) differences.push('无同居民同时刻轨迹');
    else if (!archived) differences.push('缺归档前缀');
    if (!first) differences.push('未发请求');
    else if (!first.brief.length) differences.push('无可识别简报标题');
    if (first && archived)
      for (const key of ['system', 'tools', 'brief'] as const)
        if (JSON.stringify(first[key]) !== JSON.stringify(archived[key])) differences.push(key);
    const missing = thresholds.filter((k) => cfg[k] === undefined);
    if (cfg.promptPolicy === 'continuing-v1' && missing.length)
      differences.push('沿用驱动默认 ' + missing.join(','));
    const file = join(ports.directory, turnId + '.json');
    return {
      source: sample ? turnId : actor + '@' + at + (same ? ' / ' + source?.turnId : ''),
      history,
      opened: existsSync(file) ? (readTrace(file).conversation?.opened ?? null) : '无轨迹',
      policy: cfg.promptPolicy,
      memory: cfg.memory,
      config: describeResidentDriver(config),
      archived,
      first,
      firstTokens,
      differences,
    };
  }
  return { driver, check };
}
