import type { WakeLimits } from './residentAgentWake';
import { RESIDENT_MEMORY_V2_VERSION, type ResidentMemoryPolicy } from './memory/workingMemory';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  createChatCompletionClient,
  createModelGateway,
  type ModelGatewayConfig,
  type ChatCompletionClient,
  type OpenAiCompatibleFetch,
  type ModelGateway,
} from '@aivilization/llm';
import {
  createResidentAgentDriver,
  type ResidentAgentDriverOptions,
  DEFAULT_COMPACT_TOKENS,
  DEFAULT_CONTEXT_WINDOW_TOKENS,
  DEFAULT_HARD_LIMIT_TOKENS,
  DEFAULT_TAIL_TOKENS,
  defaultSoftCompactLowTokens,
  defaultSoftCompactTokens,
  REASONING_ACROSS_WAKES,
  RESIDENT_AGENT_DRIVER_VERSION,
  RESIDENT_LLM_SESSION_SCOPES,
  softCompactLevel1Mode,
  type ReasoningAcrossWakes,
  type ResidentLlmSessionScope,
} from './residentAgent';
import { DEFAULT_TOOL_SOFT_COMPACT_CHARS } from './softCompaction';
import { RESIDENT_AGENT_PROMPT_VERSION } from './residentAgentPrompt';
import { resolveDebugFeedbackEnabled } from './residentFeedback';
import type { TownConnection } from './townConnection';
import type { ResidentDriver } from './residentWakeResult';
import {
  BRAIN_KINDS,
  BRAIN_PROVIDER_VERSION,
  createBrainClient,
  isBrainKind,
  parseStepsPerWake,
  type BrainConfig,
} from './brains';

/**
 * The native in-process tool loop against an OpenAI-compatible endpoint.
 * Resolved once, before any opportunity starts, so a missing endpoint or key fails up front.
 */
export const RESIDENT_DRIVERS = ['agent'] as const;
export type ResidentDriverKind = (typeof RESIDENT_DRIVERS)[number];
export type ResidentDriverConfig = {
  readonly kind: 'agent';
  readonly model: string;
  readonly client: ChatCompletionClient;
  /** Level-2 soft-compaction threshold in prompt tokens; the driver's default otherwise. */
  readonly compactTokens?: number;
  /** Level-3 hard limit in prompt tokens; the driver's default otherwise. */
  readonly hardLimitTokens?: number;
  /** Both as they are now, where `client` may go on on another backend within a wake. */
  readonly limitsNow?: () => WakeLimits;
  /** Model context window in tokens; the driver's default (1M) otherwise. */
  readonly contextWindowTokens?: number;
  /** Level-1 tool-result compaction watermark in prompt tokens; default 75% of compactTokens. */
  readonly softCompactTokens?: number;
  /** Level-1 batch-compaction low watermark; default 50% of softCompactTokens. */
  readonly softCompactLowTokens?: number;
  /** Near-verbatim conversation tail kept across an in-place compaction, in tokens. */
  readonly tailTokens?: number;
  /** Tool results longer than this many characters are softly compacted in place. */
  readonly toolSoftCompactChars?: number;
  /** Reasoning text of finished wakes: kept in the conversation (default) or dropped. */
  readonly reasoningAcrossWakes?: ReasoningAcrossWakes;
  /** Unified continuing conversation (`continuing-v1`). */
  readonly promptPolicy?: 'continuing-v1';
  /**
   * memory-continuity-v1 (default off): one memory per resident for both paths, plugged into
   * the unified compaction hook (`memory/compactionHook.ts`).
   */
  readonly memory?: ResidentMemoryPolicy;
  /** brain-providers-v2: a non-model brain behind the same client (no endpoint, no key). */
  readonly brain?: BrainConfig;
  /** The slot pool of its model server, shared by everybody in the process, for the record. */
  readonly gateway?: ModelGatewayConfig;
  /** Debug-phase local `feedback` tool override; defaults to env (`on`). */
  readonly debugFeedback?: boolean;
  /** Optional explicit `<townRoot>` for side-channel `feedback.jsonl`. */
  readonly townRoot?: string;
  /** Provider options every request carries (AIVILIZATION_LLM_EXTRA_BODY), for the record. */
  readonly extraBody?: Readonly<Record<string, unknown>>;
  /** Optional default `max_tokens` (AIVILIZATION_LLM_MAX_TOKENS), for the record. */
  readonly maxTokens?: number;
  /** Optional default `parallel_tool_calls` (AIVILIZATION_LLM_PARALLEL_TOOL_CALLS), for the record. */
  readonly parallelToolCalls?: boolean;
  /** Provider sticky session scope: `conversation` (default) or `resident`. */
  readonly sessionScope?: ResidentLlmSessionScope;
};

/** A JSON object from an environment variable; undefined when unset. */
const jsonObject = (value: string | undefined, name: string) => {
  if (value === undefined || value === '') return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error(`${name} must be a JSON object`);
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed))
    throw new Error(`${name} must be a JSON object`);
  return parsed as Readonly<Record<string, unknown>>;
};
const positive = (value: string | undefined, name: string) => {
  if (value === undefined || value === '') return undefined;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1)
    throw new Error(`${name} must be a positive integer`);
  return parsed;
};
const nonNegative = (value: string | undefined, name: string) => {
  if (value === undefined || value === '') return undefined;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0)
    throw new Error(`${name} must be a non-negative integer`);
  return parsed;
};
const optionalBoolean = (value: string | undefined, name: string): boolean | undefined => {
  if (value === undefined || value === '') return undefined;
  if (value === 'on' || value === 'true') return true;
  if (value === 'off' || value === 'false') return false;
  throw new Error(`${name} must be on, true, off or false`);
};
/**
 * Default resident configuration uses `resident-memory-v2` unconditionally.
 */
export function withTownMemoryDefault<T extends ResidentDriverConfig>(
  config: T,
  _manifest?: unknown,
  _env?: Readonly<Record<string, string | undefined>>,
): T {
  void _manifest;
  void _env;
  if (config.kind !== 'agent') return config;
  if (config.memory !== undefined) return config;
  return {
    ...config,
    memory: RESIDENT_MEMORY_V2_VERSION,
  };
}

/** The key, or the first thing in the file that holds it, so that no command line carries it. */
function apiKeyFrom(env: Readonly<Record<string, string | undefined>>): string | undefined {
  const file = env.AIVILIZATION_LLM_API_KEY_FILE || undefined;
  return env.AIVILIZATION_LLM_API_KEY || (file && readFileSync(file, 'utf8').trim());
}

export function resolveResidentDriver(
  input: {
    readonly driver?: string | undefined;
    readonly model?: string | undefined;
    readonly endpoint?: string | undefined;
    /** brain-providers-v2: zi-u, zi-c or heuristic-v2 instead of a model (agent driver only). */
    readonly brain?: string | undefined;
    readonly brainSeed?: string | undefined;
    /** A mean acts per wake, or a JSON histogram (`[0, 12, 30]`); the brain's default otherwise. */
    readonly brainSteps?: string | undefined;
    /** Level-1 soft-compaction watermark; `0` disables level 1. Else AIVILIZATION_RESIDENT_SOFT_COMPACT_TOKENS. */
    readonly softCompactTokens?: string | undefined;
    /** Level-1 batch low watermark; else AIVILIZATION_RESIDENT_SOFT_COMPACT_LOW_TOKENS. */
    readonly softCompactLowTokens?: string | undefined;
    /** Sends the requests (the run's guard); the process's own fetch otherwise. */
    readonly fetch?: OpenAiCompatibleFetch | undefined;
  },
  env: Readonly<Record<string, string | undefined>> = process.env,
): ResidentDriverConfig {
  const kind = input.driver ?? 'agent';
  if (kind !== 'agent') throw new Error(`unknown driver ${kind}; expected agent`);
  const brainClient =
    input.brain === undefined
      ? undefined
      : (() => {
          if (!isBrainKind(input.brain))
            throw new Error(`unknown brain ${input.brain}; expected ${BRAIN_KINDS.join(', ')}`);
          if (input.endpoint !== undefined || input.model !== undefined)
            throw new Error('--brain replaces the model: no --endpoint or --model');
          const steps = parseStepsPerWake(input.brainSteps);
          const brain: BrainConfig = {
            kind: input.brain,
            seed: input.brainSeed ?? 'brain-v1',
            ...(steps === undefined ? {} : { stepsPerWake: steps }),
          };
          return createBrainClient(brain);
        })();
  if (
    brainClient === undefined &&
    (input.brainSeed !== undefined || input.brainSteps !== undefined)
  )
    throw new Error('--brain-seed and --brain-steps need --brain');
  const model =
    brainClient === undefined
      ? (input.model ?? env.AIVILIZATION_LLM_MODEL)
      : `brain:${brainClient.brain.kind}`;
  const endpoint = input.endpoint ?? (env.AIVILIZATION_LLM_ENDPOINT || undefined);
  const apiKey = apiKeyFrom(env);
  if (brainClient === undefined) {
    const missing = [
      model ? undefined : '--model (or AIVILIZATION_LLM_MODEL)',
      endpoint ? undefined : '--endpoint (or AIVILIZATION_LLM_ENDPOINT)',
      apiKey ? undefined : 'AIVILIZATION_LLM_API_KEY (or AIVILIZATION_LLM_API_KEY_FILE)',
    ].filter((item) => item !== undefined);
    if (missing.length > 0) throw new Error(`the agent driver needs ${missing.join(', ')}`);
  }
  const maxAttempts = positive(env.AIVILIZATION_LLM_MAX_ATTEMPTS, 'AIVILIZATION_LLM_MAX_ATTEMPTS');
  const timeoutMs = positive(env.AIVILIZATION_LLM_TIMEOUT_MS, 'AIVILIZATION_LLM_TIMEOUT_MS');
  const sessionHeader = env.AIVILIZATION_LLM_SESSION_HEADER || undefined;
  // A body field with the conversation's ID, for a server that keeps it on one slot by it.
  const sessionField = env.AIVILIZATION_LLM_SESSION_FIELD || undefined;
  if (sessionField !== undefined && !/^[a-z_][a-z0-9_]*$/.test(sessionField))
    throw new Error('AIVILIZATION_LLM_SESSION_FIELD must be a lower-case JSON field name');
  const sessionScope = env.AIVILIZATION_LLM_SESSION_SCOPE || undefined;
  if (
    sessionScope !== undefined &&
    !(RESIDENT_LLM_SESSION_SCOPES as readonly string[]).includes(sessionScope)
  )
    throw new Error(
      `AIVILIZATION_LLM_SESSION_SCOPE must be ${RESIDENT_LLM_SESSION_SCOPES.join(' or ')}`,
    );
  const maxTokens = positive(env.AIVILIZATION_LLM_MAX_TOKENS, 'AIVILIZATION_LLM_MAX_TOKENS');
  const parallelToolCalls = optionalBoolean(
    env.AIVILIZATION_LLM_PARALLEL_TOOL_CALLS,
    'AIVILIZATION_LLM_PARALLEL_TOOL_CALLS',
  );
  const extraBody = jsonObject(env.AIVILIZATION_LLM_EXTRA_BODY, 'AIVILIZATION_LLM_EXTRA_BODY');
  const maxBackpressureMs = positive(
    env.AIVILIZATION_LLM_MAX_BACKPRESSURE_MS,
    'AIVILIZATION_LLM_MAX_BACKPRESSURE_MS',
  );
  const compactTokens = positive(
    env.AIVILIZATION_RESIDENT_COMPACT_TOKENS,
    'AIVILIZATION_RESIDENT_COMPACT_TOKENS',
  );
  const hardLimitTokens = positive(
    env.AIVILIZATION_RESIDENT_HARD_LIMIT_TOKENS,
    'AIVILIZATION_RESIDENT_HARD_LIMIT_TOKENS',
  );
  const contextWindowTokens = positive(
    env.AIVILIZATION_RESIDENT_CONTEXT_WINDOW_TOKENS,
    'AIVILIZATION_RESIDENT_CONTEXT_WINDOW_TOKENS',
  );
  const softCompactTokens =
    input.softCompactTokens !== undefined
      ? nonNegative(input.softCompactTokens, '--soft-compact-tokens')
      : nonNegative(
          env.AIVILIZATION_RESIDENT_SOFT_COMPACT_TOKENS,
          'AIVILIZATION_RESIDENT_SOFT_COMPACT_TOKENS',
        );
  const softCompactLowTokens =
    input.softCompactLowTokens !== undefined
      ? nonNegative(input.softCompactLowTokens, '--soft-compact-low-tokens')
      : nonNegative(
          env.AIVILIZATION_RESIDENT_SOFT_COMPACT_LOW_TOKENS,
          'AIVILIZATION_RESIDENT_SOFT_COMPACT_LOW_TOKENS',
        );
  const tailTokens = positive(
    env.AIVILIZATION_RESIDENT_TAIL_TOKENS,
    'AIVILIZATION_RESIDENT_TAIL_TOKENS',
  );
  const toolSoftCompactChars = positive(
    env.AIVILIZATION_RESIDENT_TOOL_SOFT_COMPACT_CHARS,
    'AIVILIZATION_RESIDENT_TOOL_SOFT_COMPACT_CHARS',
  );
  const reasoning = env.AIVILIZATION_RESIDENT_REASONING_ACROSS_WAKES || 'keep';
  if (!(REASONING_ACROSS_WAKES as readonly string[]).includes(reasoning))
    throw new Error('AIVILIZATION_RESIDENT_REASONING_ACROSS_WAKES must be keep or drop');
  const memory: ResidentMemoryPolicy = RESIDENT_MEMORY_V2_VERSION;
  const effectiveCompact = compactTokens ?? DEFAULT_COMPACT_TOKENS;
  const effectiveHard = hardLimitTokens ?? DEFAULT_HARD_LIMIT_TOKENS;
  if (effectiveCompact >= effectiveHard)
    throw new Error(
      'AIVILIZATION_RESIDENT_COMPACT_TOKENS must be below AIVILIZATION_RESIDENT_HARD_LIMIT_TOKENS',
    );
  if (effectiveHard > (contextWindowTokens ?? DEFAULT_CONTEXT_WINDOW_TOKENS))
    throw new Error(
      'AIVILIZATION_RESIDENT_HARD_LIMIT_TOKENS must not exceed AIVILIZATION_RESIDENT_CONTEXT_WINDOW_TOKENS',
    );
  // softCompactTokens >= compactTokens is valid: level 1 then stays off until level 2, only
  // running as an emergency at hardLimitTokens. softCompactTokens === 0 disables level 1 and
  // still accepts an explicit low watermark as that emergency target.
  const effectiveSoft = softCompactTokens ?? defaultSoftCompactTokens(effectiveCompact);
  if (
    effectiveSoft > 0 &&
    softCompactLowTokens !== undefined &&
    softCompactLowTokens > effectiveSoft
  )
    throw new Error(
      'AIVILIZATION_RESIDENT_SOFT_COMPACT_LOW_TOKENS must not exceed AIVILIZATION_RESIDENT_SOFT_COMPACT_TOKENS',
    );
  const debugFeedback = resolveDebugFeedbackEnabled(undefined, env);
  const common = {
    kind: 'agent' as const,
    model: model!,
    debugFeedback,
    ...(compactTokens === undefined ? {} : { compactTokens }),
    ...(hardLimitTokens === undefined ? {} : { hardLimitTokens }),
    ...(contextWindowTokens === undefined ? {} : { contextWindowTokens }),
    ...(softCompactTokens === undefined ? {} : { softCompactTokens }),
    ...(softCompactLowTokens === undefined ? {} : { softCompactLowTokens }),
    ...(tailTokens === undefined ? {} : { tailTokens }),
    ...(toolSoftCompactChars === undefined ? {} : { toolSoftCompactChars }),
    ...(reasoning === 'drop' ? { reasoningAcrossWakes: 'drop' as const } : {}),
    memory,
    ...(extraBody === undefined ? {} : { extraBody }),
    ...(maxTokens === undefined ? {} : { maxTokens }),
    ...(parallelToolCalls === undefined ? {} : { parallelToolCalls }),
    ...(sessionScope === undefined
      ? {}
      : { sessionScope: sessionScope as ResidentLlmSessionScope }),
  };
  if (brainClient !== undefined)
    return { ...common, client: brainClient, brain: brainClient.brain };
  const gateway = gatewayFromEnvironment(env);
  return {
    ...common,
    gateway: gateway.config,
    client: createChatCompletionClient({
      endpoint: endpoint!,
      apiKey: apiKey!,
      ...(input.fetch === undefined ? {} : { fetch: input.fetch }),
      ...(maxAttempts === undefined ? {} : { maxAttempts }),
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
      ...(sessionHeader === undefined ? {} : { sessionHeader }),
      ...(sessionField === undefined ? {} : { sessionField }),
      ...(extraBody === undefined ? {} : { extraBody }),
      ...(maxTokens === undefined ? {} : { maxTokens }),
      ...(parallelToolCalls === undefined ? {} : { parallelToolCalls }),
      ...(maxBackpressureMs === undefined ? {} : { maxBackpressureMs }),
      gateway,
    }),
  };
}
/** The pool's defaults, for a self-hosted server of about 16 slots (Strata on one machine). */
export const DEFAULT_GATEWAY_MAX_CONCURRENCY = 16;
export const DEFAULT_GATEWAY_MIN_CONCURRENCY = 8;
/**
 * The model gateway (`model-gateway-v1`) every resident's driver in this process shares, from the
 * environment. Every number is a deployment parameter: a self-hosted high-throughput model is run
 * by setting them, never by changing code.
 * - AIVILIZATION_LLM_MAX_CONCURRENCY (default 16): requests in flight at most, the pool's ceiling;
 * - AIVILIZATION_LLM_MIN_CONCURRENCY (default 8, at most the ceiling): the pool shrinks towards
 *   it on 429/503 and grows back on success (set it equal to the ceiling for a fixed pool);
 * - AIVILIZATION_LLM_TARGET_LATENCY_MS: a slower answer also counts as load;
 * - AIVILIZATION_LLM_MAX_RPM: requests started per minute at most;
 * - AIVILIZATION_LLM_HEDGE_QUANTILE (e.g. 0.95) and AIVILIZATION_LLM_HEDGE_MIN_SAMPLES (default
 *   32): a request still running past that quantile of recent latencies is sent once more on a
 *   free slot (off unless set: a server with few slots gains nothing from it).
 */
export function gatewayFromEnvironment(
  env: Readonly<Record<string, string | undefined>>,
): ModelGateway {
  const requestsPerMinute = positive(env.AIVILIZATION_LLM_MAX_RPM, 'AIVILIZATION_LLM_MAX_RPM');
  const maxConcurrent =
    positive(env.AIVILIZATION_LLM_MAX_CONCURRENCY, 'AIVILIZATION_LLM_MAX_CONCURRENCY') ??
    DEFAULT_GATEWAY_MAX_CONCURRENCY;
  const minConcurrent =
    positive(env.AIVILIZATION_LLM_MIN_CONCURRENCY, 'AIVILIZATION_LLM_MIN_CONCURRENCY') ??
    Math.min(DEFAULT_GATEWAY_MIN_CONCURRENCY, maxConcurrent);
  if (minConcurrent > maxConcurrent)
    throw new Error(
      'AIVILIZATION_LLM_MIN_CONCURRENCY must not exceed AIVILIZATION_LLM_MAX_CONCURRENCY',
    );
  const targetLatencyMs = positive(
    env.AIVILIZATION_LLM_TARGET_LATENCY_MS,
    'AIVILIZATION_LLM_TARGET_LATENCY_MS',
  );
  const quantileText = env.AIVILIZATION_LLM_HEDGE_QUANTILE || undefined;
  const quantile = quantileText === undefined ? undefined : Number(quantileText);
  if (quantile !== undefined && !(quantile > 0 && quantile < 1))
    throw new Error('AIVILIZATION_LLM_HEDGE_QUANTILE must be between 0 and 1, e.g. 0.95');
  const minSamples =
    positive(env.AIVILIZATION_LLM_HEDGE_MIN_SAMPLES, 'AIVILIZATION_LLM_HEDGE_MIN_SAMPLES') ?? 32;
  return createModelGateway({
    ...(requestsPerMinute === undefined ? {} : { requestsPerMinute }),
    maxConcurrent,
    adaptive: {
      minConcurrent,
      ...(targetLatencyMs === undefined ? {} : { targetLatencyMs }),
    },
    ...(quantile === undefined ? {} : { hedge: { quantile, minSamples } }),
  });
}
/** Evidence directory of one resident under a town root: `agent/<id>`. */
export function residentDriverDirectory(root: string, kind: ResidentDriverKind, actorId: string) {
  return join(root, kind, actorId);
}
/** What a run, the daemon or a civilization run prints and records about the driver (no secrets). */
export function describeResidentDriver(config: ResidentDriverConfig) {
  const compactTokens = config.compactTokens ?? DEFAULT_COMPACT_TOKENS;
  const softCompactTokens = config.softCompactTokens ?? defaultSoftCompactTokens(compactTokens);
  const softCompactLowTokens =
    config.softCompactLowTokens ?? defaultSoftCompactLowTokens(softCompactTokens);
  return {
    driver: config.kind,
    model: config.model,
    endpointHost: new URL(config.client.url).host,
    driverVersion: RESIDENT_AGENT_DRIVER_VERSION,
    promptVersion: RESIDENT_AGENT_PROMPT_VERSION,
    debugFeedback: config.debugFeedback ?? resolveDebugFeedbackEnabled(),
    compactTokens,
    hardLimitTokens: config.hardLimitTokens ?? DEFAULT_HARD_LIMIT_TOKENS,
    contextWindowTokens: config.contextWindowTokens ?? DEFAULT_CONTEXT_WINDOW_TOKENS,
    softCompactTokens,
    softCompactLowTokens,
    softCompactL1: softCompactLevel1Mode(softCompactTokens, compactTokens),
    tailTokens: config.tailTokens ?? DEFAULT_TAIL_TOKENS,
    toolSoftCompactChars: config.toolSoftCompactChars ?? DEFAULT_TOOL_SOFT_COMPACT_CHARS,
    reasoningAcrossWakes: config.reasoningAcrossWakes ?? 'keep',
    promptPolicy: 'continuing-v1' as const,
    ...(config.memory === undefined ? {} : { memory: config.memory }),
    ...(config.brain === undefined
      ? {}
      : { brain: { version: BRAIN_PROVIDER_VERSION, ...config.brain } }),
    ...(config.gateway === undefined ? {} : { gateway: config.gateway }),
    ...(config.extraBody === undefined ? {} : { extraBody: config.extraBody }),
    ...(config.maxTokens === undefined ? {} : { maxTokens: config.maxTokens }),
    ...(config.parallelToolCalls === undefined
      ? {}
      : { parallelToolCalls: config.parallelToolCalls }),
    ...(config.sessionScope === undefined ? {} : { sessionScope: config.sessionScope }),
  };
}
export function createResidentDriver(
  config: ResidentDriverConfig,
  input: Pick<
    ResidentAgentDriverOptions,
    'invoke' | 'loadMemoryShadowProjection' | 'loadMemoryShadowDetail'
  > & {
    readonly connection: TownConnection;

    readonly directory: string;
    readonly sessionId?: string;
    readonly sessionScope?: string;
    readonly task?: string;
  },
): ResidentDriver {
  const ports = {
    ...(input.invoke && { invoke: input.invoke }),
    ...(input.loadMemoryShadowProjection && {
      loadMemoryShadowProjection: input.loadMemoryShadowProjection,
    }),
    ...(input.loadMemoryShadowDetail && { loadMemoryShadowDetail: input.loadMemoryShadowDetail }),
  };
  const task = input.task === undefined ? {} : { task: input.task };
  // The resident's conversation continues from its file in `directory`; provider session IDs
  // are per conversation by default, or sticky per resident when `sessionScope` is `resident`.
  return createResidentAgentDriver({
    connection: input.connection,
    client: config.client,
    ...ports,
    model: config.model,
    directory: input.directory,
    ...(config.debugFeedback === undefined ? {} : { debugFeedback: config.debugFeedback }),
    ...(config.townRoot === undefined ? {} : { townRoot: config.townRoot }),
    ...(config.sessionScope === undefined ? {} : { sessionScope: config.sessionScope }),
    ...(config.compactTokens === undefined ? {} : { compactTokens: config.compactTokens }),
    ...(config.hardLimitTokens === undefined ? {} : { hardLimitTokens: config.hardLimitTokens }),
    ...(config.limitsNow === undefined ? {} : { limitsNow: config.limitsNow }),
    ...(config.contextWindowTokens === undefined
      ? {}
      : { contextWindowTokens: config.contextWindowTokens }),
    ...(config.softCompactTokens === undefined
      ? {}
      : { softCompactTokens: config.softCompactTokens }),
    ...(config.softCompactLowTokens === undefined
      ? {}
      : { softCompactLowTokens: config.softCompactLowTokens }),
    ...(config.tailTokens === undefined ? {} : { tailTokens: config.tailTokens }),
    ...(config.toolSoftCompactChars === undefined
      ? {}
      : { toolSoftCompactChars: config.toolSoftCompactChars }),
    ...(config.reasoningAcrossWakes === undefined
      ? {}
      : { reasoningAcrossWakes: config.reasoningAcrossWakes }),
    ...(config.memory === undefined ? {} : { memory: config.memory }),
    ...task,
  });
}
