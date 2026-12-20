import { RESIDENT_MEMORY_POLICIES, type ResidentMemoryPolicy } from './memory/workingMemory';
import { join } from 'node:path';
import {
  createChatCompletionClient,
  backpressureCoolingMs,
  createEndpointRouter,
  createModelGateway,
  type EndpointRouter,
  type ModelGatewayConfig,
  type RoutedEndpoint,
  type ChatCompletionClient,
  type ModelGateway,
} from '@aivilization/llm';
import { createOpenCodeResidentDriver } from './openCode';
import {
  createResidentAgentDriver,
  resolveBackendCompactionLimits,
  validateBackendCompactionTier,
  type BackendCompactionTier,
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
export { resolveBackendCompactionLimits, type BackendCompactionTier };
import { DEFAULT_TOOL_SOFT_COMPACT_CHARS } from './softCompaction';
import {
  RESIDENT_AGENT_PROMPT_VERSION,
  RESIDENT_AGENT_PROMPT_VERSION_AI_NATIVE,
} from './residentAgentPrompt';
import {
  AI_NATIVE_TOOL_SET,
  RESIDENT_TOOL_SET_ENV,
  resolveResidentToolSet,
  type ResidentToolSet,
} from './residentAgentToolsAiNative';
import { resolveDebugFeedbackEnabled } from './residentFeedback';
import { DEFAULT_DOSSIER_BUDGET, type DossierBudget } from './brainInput/dossier';
import {
  createDossierResidentDriver,
  RESIDENT_PROMPT_POLICIES,
  type ResidentPromptPolicy,
} from './brainInput/dossierDriver';
import { RESIDENT_DOSSIER_PROMPT_VERSION } from './brainInput/dossierPrompt';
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
 * Which program plays the residents. `agent` (default) is the native in-process tool loop against
 * an OpenAI-compatible endpoint; `opencode` is the OpenCode CLI driver, kept for comparison.
 * Resolved once, before any opportunity starts, so a missing endpoint or key fails up front.
 */
export const RESIDENT_DRIVERS = ['agent', 'opencode'] as const;
export type ResidentDriverKind = (typeof RESIDENT_DRIVERS)[number];
export const DEFAULT_OPENCODE_MODEL = 'opencode-go/deepseek-v4.1-flash';
export type ResidentDriverConfig =
  | {
      readonly kind: 'agent';
      readonly model: string;
      readonly client: ChatCompletionClient;
      /** Deliver the town reference (default on); off only to compare runs without it. */
      readonly townReference?: boolean;
      /** Level-2 soft-compaction threshold in prompt tokens; the driver's default otherwise. */
      readonly compactTokens?: number;
      /** Level-3 hard limit in prompt tokens; the driver's default otherwise. */
      readonly hardLimitTokens?: number;
      /** Model context window in tokens; the driver's default (1M) otherwise. */
      readonly contextWindowTokens?: number;
      /**
       * Optional per-backend compaction thresholds (AIVILIZATION_RESIDENT_BACKEND_COMPACTION)
       * keyed by `x-strata-backend` (or `model:<responseModel>` fallback when header is absent).
       */
      readonly backendCompaction?: Readonly<Record<string, BackendCompactionTier>>;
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
      /**
       * What a wake reads: the unified continuing conversation with in-place soft compaction
       * (`continuing-v1`, default for every model tier) or `dossier-v1`, kept only as a
       * historical-compatibility mode for old archives (`replay-bench` / `fork-at`).
       */
      readonly promptPolicy?: ResidentPromptPolicy;
      /** The historical dossier mode's budget; ignored by the unified path. */
      readonly dossierBudget?: DossierBudget;
      /**
       * memory-continuity-v1 (default off): one memory per resident for both paths, plugged into
       * the unified compaction hook (`memory/compactionHook.ts`).
       */
      readonly memory?: ResidentMemoryPolicy;
      /** brain-providers-v1: a non-model brain behind the same client (no endpoint, no key). */
      readonly brain?: BrainConfig;
      /**
       * The model servers and each one's gateway (its slot pool, shared by every town and seed in
       * the process), for the record.
       */
      readonly endpoints?: readonly {
        readonly host: string;
        readonly gateway: ModelGatewayConfig;
        readonly weight?: number;
      }[];
      /** Resident tool surface (`ai-native` | `gen2` | legacy default). */
      readonly toolSet?: ResidentToolSet;
      /** Debug-phase local `feedback` tool override (`ai-native`); defaults to env (`on`). */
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
    }
  | { readonly kind: 'opencode'; readonly model: string; readonly executable?: string };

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
 * Parses `AIVILIZATION_RESIDENT_BACKEND_COMPACTION`, a JSON object mapping `x-strata-backend`
 * IDs (or `model:<responseModel>`) to `{ compactTokens, hardLimitTokens, contextWindowTokens }`.
 */
function backendCompactionFrom(
  env: Readonly<Record<string, string | undefined>>,
): Readonly<Record<string, BackendCompactionTier>> | undefined {
  const name = 'AIVILIZATION_RESIDENT_BACKEND_COMPACTION';
  const raw = jsonObject(env[name], name);
  if (raw === undefined) return undefined;
  const result: Record<string, BackendCompactionTier> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!key.trim() || key !== key.trim())
      throw new Error(`${name} keys must be non-empty trimmed backend IDs`);
    if (value === null || typeof value !== 'object' || Array.isArray(value))
      throw new Error(`${name}[${key}] must be an object`);
    const { compactTokens, hardLimitTokens, contextWindowTokens, ...rest } = value as Record<
      string,
      unknown
    >;
    if (Object.keys(rest).length > 0)
      throw new Error(`${name}[${key}] has unexpected keys: ${Object.keys(rest).join(', ')}`);
    if (
      typeof compactTokens !== 'number' ||
      typeof hardLimitTokens !== 'number' ||
      typeof contextWindowTokens !== 'number'
    )
      throw new Error(
        `${name}[${key}] must define numeric compactTokens, hardLimitTokens and contextWindowTokens`,
      );
    const tier: BackendCompactionTier = {
      compactTokens,
      hardLimitTokens,
      contextWindowTokens,
    };
    validateBackendCompactionTier(tier, `${name}[${key}]`);
    result[key] = tier;
  }
  return result;
}
/**
 * A generation-2 town's default memory is chosen by its founding switch: `resident-memory-v2`
 * towns default to `resident-memory-v2`; older generation-2 towns keep `memory-continuity-v1`
 * (wiring audit P2-6: a county-g2 town run with the defaults had no memory across wakes).
 * `AIVILIZATION_RESIDENT_MEMORY=off` leaves it out. Other towns keep the run setting as given.
 */
export function withTownMemoryDefault<T extends ResidentDriverConfig>(
  config: T,
  manifest: {
    readonly enabledG2Features?: readonly string[];
    readonly toolSet?: string;
  },
  env: Readonly<Record<string, string | undefined>> = process.env,
): T {
  if (config.kind !== 'agent') return config;
  const resolvedToolSet =
    config.toolSet !== undefined
      ? config.toolSet
      : manifest.toolSet === AI_NATIVE_TOOL_SET
        ? AI_NATIVE_TOOL_SET
        : undefined;
  const needToolSet = config.toolSet === undefined && resolvedToolSet !== undefined;
  const features = manifest.enabledG2Features ?? [];
  const needMemory =
    config.memory === undefined &&
    env.AIVILIZATION_RESIDENT_MEMORY !== 'off' &&
    features.length > 0;
  if (!needToolSet && !needMemory) return config;
  return {
    ...config,
    ...(needToolSet ? { toolSet: resolvedToolSet } : {}),
    ...(needMemory
      ? {
          memory: features.includes('resident-memory-v2')
            ? 'resident-memory-v2'
            : 'memory-continuity-v1',
        }
      : {}),
  };
}

export function resolveResidentDriver(
  input: {
    readonly driver?: string | undefined;
    readonly model?: string | undefined;
    readonly endpoint?: string | undefined;
    /** OpenCode executable; only with the opencode driver. */
    readonly opencode?: string | undefined;
    /** on (default) or off; only with the agent driver. Else AIVILIZATION_TOWN_REFERENCE. */
    readonly townReference?: string | undefined;
    /** brain-providers-v1: zi-u, zi-c or heuristic-v1 instead of a model (agent driver only). */
    readonly brain?: string | undefined;
    readonly brainSeed?: string | undefined;
    /** A mean acts per wake, or a JSON histogram (`[0, 12, 30]`); the brain's default otherwise. */
    readonly brainSteps?: string | undefined;
    /** Level-1 soft-compaction watermark; `0` disables level 1. Else AIVILIZATION_RESIDENT_SOFT_COMPACT_TOKENS. */
    readonly softCompactTokens?: string | undefined;
    /** Level-1 batch low watermark; else AIVILIZATION_RESIDENT_SOFT_COMPACT_LOW_TOKENS. */
    readonly softCompactLowTokens?: string | undefined;
    /** Resident tool surface: ai-native or gen2. Else AIVILIZATION_RESIDENT_TOOL_SET. */
    readonly toolSet?: string | undefined;
  },
  env: Readonly<Record<string, string | undefined>> = process.env,
): ResidentDriverConfig {
  const kind = input.driver ?? 'agent';
  if (kind === 'opencode') {
    if (input.endpoint !== undefined) throw new Error('--endpoint is only for --driver agent');
    if (input.townReference !== undefined)
      throw new Error('--town-reference is only for --driver agent');
    return {
      kind,
      model: input.model ?? DEFAULT_OPENCODE_MODEL,
      ...(input.opencode === undefined ? {} : { executable: input.opencode }),
    };
  }
  if (kind !== 'agent') throw new Error(`unknown driver ${kind}; expected agent or opencode`);
  if (input.opencode !== undefined) throw new Error('--opencode requires --driver opencode');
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
  const endpoints = brainClient === undefined ? endpointsFromEnvironment(input.endpoint, env) : [];
  const apiKey = env.AIVILIZATION_LLM_API_KEY;
  if (brainClient === undefined) {
    const missing = [
      model ? undefined : '--model (or AIVILIZATION_LLM_MODEL)',
      endpoints.length > 0
        ? undefined
        : '--endpoint (or AIVILIZATION_LLM_ENDPOINT, or AIVILIZATION_LLM_ENDPOINTS)',
      apiKey ? undefined : 'AIVILIZATION_LLM_API_KEY',
    ].filter((item) => item !== undefined);
    if (missing.length > 0)
      throw new Error(`the agent driver needs ${missing.join(', ')}; or choose --driver opencode`);
  }
  const reference = input.townReference ?? env.AIVILIZATION_TOWN_REFERENCE ?? 'on';
  if (reference !== 'on' && reference !== 'off')
    throw new Error('--town-reference (or AIVILIZATION_TOWN_REFERENCE) must be on or off');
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
  const backendCompaction = backendCompactionFrom(env);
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
  const promptPolicy = env.AIVILIZATION_RESIDENT_PROMPT_POLICY || 'continuing-v1';
  if (!(RESIDENT_PROMPT_POLICIES as readonly string[]).includes(promptPolicy))
    throw new Error('AIVILIZATION_RESIDENT_PROMPT_POLICY must be continuing-v1 or dossier-v1');
  const dossierBudget = dossierBudgetFrom(env);
  // `off` keeps a generation-2 town's run without the memory it has by default.
  const memory =
    env.AIVILIZATION_RESIDENT_MEMORY === 'off'
      ? undefined
      : env.AIVILIZATION_RESIDENT_MEMORY || undefined;
  if (memory !== undefined && !(RESIDENT_MEMORY_POLICIES as readonly string[]).includes(memory))
    throw new Error(
      `AIVILIZATION_RESIDENT_MEMORY must be ${RESIDENT_MEMORY_POLICIES.join(' or ')}`,
    );
  if (dossierBudget !== undefined && promptPolicy !== 'dossier-v1')
    throw new Error('AIVILIZATION_RESIDENT_REQUEST_TOKENS and the like need dossier-v1');
  if (
    (contextWindowTokens !== undefined ||
      backendCompaction !== undefined ||
      softCompactTokens !== undefined ||
      softCompactLowTokens !== undefined ||
      tailTokens !== undefined ||
      toolSoftCompactChars !== undefined) &&
    promptPolicy === 'dossier-v1'
  )
    throw new Error(
      'AIVILIZATION_RESIDENT_CONTEXT_WINDOW_TOKENS and the like need continuing-v1 (dossier-v1 is historical compatibility)',
    );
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
  const rawToolSet = input.toolSet ?? env[RESIDENT_TOOL_SET_ENV];
  if (
    rawToolSet !== undefined &&
    rawToolSet !== '' &&
    rawToolSet !== 'ai-native' &&
    rawToolSet !== 'gen2'
  )
    throw new Error(`--tool-set (or ${RESIDENT_TOOL_SET_ENV}) must be ai-native or gen2`);
  const toolSet = resolveResidentToolSet(rawToolSet === '' ? undefined : rawToolSet, env);
  const debugFeedback =
    toolSet === AI_NATIVE_TOOL_SET ? resolveDebugFeedbackEnabled(undefined, env) : undefined;
  const common = {
    kind: 'agent' as const,
    model: model!,
    ...(toolSet === undefined ? {} : { toolSet }),
    ...(debugFeedback === undefined ? {} : { debugFeedback }),
    ...(reference === 'off' ? { townReference: false } : {}),
    ...(compactTokens === undefined ? {} : { compactTokens }),
    ...(hardLimitTokens === undefined ? {} : { hardLimitTokens }),
    ...(contextWindowTokens === undefined ? {} : { contextWindowTokens }),
    ...(backendCompaction === undefined ? {} : { backendCompaction }),
    ...(softCompactTokens === undefined ? {} : { softCompactTokens }),
    ...(softCompactLowTokens === undefined ? {} : { softCompactLowTokens }),
    ...(tailTokens === undefined ? {} : { tailTokens }),
    ...(toolSoftCompactChars === undefined ? {} : { toolSoftCompactChars }),
    ...(reasoning === 'drop' ? { reasoningAcrossWakes: 'drop' as const } : {}),
    ...(promptPolicy === 'dossier-v1' ? { promptPolicy: 'dossier-v1' as const } : {}),
    ...(dossierBudget === undefined ? {} : { dossierBudget }),
    ...(memory === undefined ? {} : { memory: memory as ResidentMemoryPolicy }),
    ...(extraBody === undefined ? {} : { extraBody }),
    ...(maxTokens === undefined ? {} : { maxTokens }),
    ...(parallelToolCalls === undefined ? {} : { parallelToolCalls }),
    ...(sessionScope === undefined
      ? {}
      : { sessionScope: sessionScope as ResidentLlmSessionScope }),
  };
  if (brainClient !== undefined)
    return { ...common, client: brainClient, brain: brainClient.brain };
  return {
    ...common,
    ...(() => {
      // One client and one gateway (its own slots and AIMD) per server; a conversation stays on
      // one server, and new wakes leave a server that is full or failing (model-endpoints-v1).
      const routing: { router?: EndpointRouter } = {};
      const routed = endpoints.map((entry, index): RoutedEndpoint => {
        const gateway = gatewayFromEnvironment(env, entry.maxConcurrent);
        return {
          gateway,
          ...(entry.weight === undefined ? {} : { weight: entry.weight }),
          client: createChatCompletionClient({
            endpoint: entry.endpoint,
            apiKey: apiKey!,
            ...(maxAttempts === undefined ? {} : { maxAttempts }),
            ...(timeoutMs === undefined ? {} : { timeoutMs }),
            ...(sessionHeader === undefined ? {} : { sessionHeader }),
            ...(sessionField === undefined ? {} : { sessionField }),
            ...(extraBody === undefined ? {} : { extraBody }),
            ...(maxTokens === undefined ? {} : { maxTokens }),
            ...(parallelToolCalls === undefined ? {} : { parallelToolCalls }),
            ...(maxBackpressureMs === undefined ? {} : { maxBackpressureMs }),
            onBackpressure: (retryAfterMs) =>
              routing.router?.cool(index, backpressureCoolingMs(retryAfterMs)),
            gateway,
          }),
        };
      });
      const router = (routing.router = createEndpointRouter(routed));
      return {
        endpoints: routed.map((entry) => ({
          host: new URL(entry.client.url).host,
          gateway: entry.gateway.config,
          ...(entry.weight === undefined ? {} : { weight: entry.weight }),
        })),
        client: routed.length === 1 ? routed[0]!.client : router.client,
      };
    })(),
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
  /** This server's own ceiling (an `AIVILIZATION_LLM_ENDPOINTS` entry's `maxConcurrent`). */
  ceiling?: number,
): ModelGateway {
  const requestsPerMinute = positive(env.AIVILIZATION_LLM_MAX_RPM, 'AIVILIZATION_LLM_MAX_RPM');
  const maxConcurrent =
    ceiling ??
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
/**
 * The model servers: `--endpoint` or AIVILIZATION_LLM_ENDPOINT (one), or AIVILIZATION_LLM_ENDPOINTS,
 * a JSON array of `{"endpoint": URL, "maxConcurrent"?: slots, "weight"?: share}` (several; each
 * gets its own gateway with that ceiling, default AIVILIZATION_LLM_MAX_CONCURRENCY or 16, and a
 * share of conversations by `weight`, default its ceiling). Every server serves the same model
 * with the same key.
 */
export function endpointsFromEnvironment(
  endpoint: string | undefined,
  env: Readonly<Record<string, string | undefined>>,
): { readonly endpoint: string; readonly maxConcurrent?: number; readonly weight?: number }[] {
  const list = env.AIVILIZATION_LLM_ENDPOINTS || undefined;
  if (list === undefined) {
    const one = endpoint ?? env.AIVILIZATION_LLM_ENDPOINT;
    return one ? [{ endpoint: one }] : [];
  }
  if (endpoint !== undefined)
    throw new Error('--endpoint and AIVILIZATION_LLM_ENDPOINTS exclude each other');
  let parsed: unknown;
  try {
    parsed = JSON.parse(list);
  } catch {
    parsed = undefined;
  }
  const fail = () =>
    new Error(
      'AIVILIZATION_LLM_ENDPOINTS must be a JSON array of {"endpoint": URL, "maxConcurrent"?: N, "weight"?: W}',
    );
  if (!Array.isArray(parsed) || parsed.length === 0) throw fail();
  return parsed.map((entry: unknown) => {
    if (entry === null || typeof entry !== 'object') throw fail();
    const { endpoint: url, maxConcurrent, weight, ...rest } = entry as Record<string, unknown>;
    if (typeof url !== 'string' || Object.keys(rest).length > 0) throw fail();
    if (
      maxConcurrent !== undefined &&
      (typeof maxConcurrent !== 'number' ||
        !Number.isSafeInteger(maxConcurrent) ||
        maxConcurrent < 1)
    )
      throw fail();
    if (weight !== undefined && !(typeof weight === 'number' && weight > 0)) throw fail();
    return {
      endpoint: url,
      ...(maxConcurrent === undefined ? {} : { maxConcurrent: maxConcurrent }),
      ...(weight === undefined ? {} : { weight: weight }),
    };
  });
}
/**
 * The dossier tier's budget from the environment, when any of it is set: the cold first request
 * (AIVILIZATION_RESIDENT_COLD_TOKENS), any request (..._REQUEST_TOKENS), the most the dossier and
 * the wake may take (..._DOSSIER_TOKENS, ..._WAKE_TOKENS), one tool result's characters
 * (..._TOOL_RESULT_CHARS) and the reference's form (..._REFERENCE index|full). Unset parts keep
 * their defaults. The wake step guardrail is not a dossier budget: AIVILIZATION_RESIDENT_WAKE_STEPS
 * (default 40) is read by the town runtime and carried to the driver in `context.budget`.
 */
function dossierBudgetFrom(env: Readonly<Record<string, string | undefined>>) {
  const read = (name: string) =>
    positive(env[`AIVILIZATION_RESIDENT_${name}`], `AIVILIZATION_RESIDENT_${name}`);
  const parts = {
    coldTokens: read('COLD_TOKENS'),
    requestTokens: read('REQUEST_TOKENS'),
    dossierTokens: read('DOSSIER_TOKENS'),
    wakeTokens: read('WAKE_TOKENS'),
    toolResultChars: read('TOOL_RESULT_CHARS'),
  };
  const reference = env.AIVILIZATION_RESIDENT_REFERENCE || undefined;
  if (reference !== undefined && reference !== 'index' && reference !== 'full')
    throw new Error('AIVILIZATION_RESIDENT_REFERENCE must be index or full');
  if (reference === undefined && Object.values(parts).every((value) => value === undefined))
    return undefined;
  const budget: DossierBudget = {
    coldTokens: parts.coldTokens ?? DEFAULT_DOSSIER_BUDGET.coldTokens,
    requestTokens: parts.requestTokens ?? DEFAULT_DOSSIER_BUDGET.requestTokens,
    dossierTokens: parts.dossierTokens ?? DEFAULT_DOSSIER_BUDGET.dossierTokens,
    wakeTokens: parts.wakeTokens ?? DEFAULT_DOSSIER_BUDGET.wakeTokens,
    toolResultChars: parts.toolResultChars ?? DEFAULT_DOSSIER_BUDGET.toolResultChars,
    reference: reference ?? DEFAULT_DOSSIER_BUDGET.reference,
  };
  if (budget.coldTokens > budget.requestTokens)
    throw new Error('AIVILIZATION_RESIDENT_COLD_TOKENS must not exceed ..._REQUEST_TOKENS');
  return budget;
}
/** Evidence directory of one resident under a town root: `agent/<id>` or `opencode/<id>`. */
export function residentDriverDirectory(root: string, kind: ResidentDriverKind, actorId: string) {
  return join(root, kind, actorId);
}
/** What a run, the daemon or a civilization run prints and records about the driver (no secrets). */
export function describeResidentDriver(config: ResidentDriverConfig) {
  if (config.kind !== 'agent') return { driver: config.kind, model: config.model };
  const compactTokens = config.compactTokens ?? DEFAULT_COMPACT_TOKENS;
  const softCompactTokens = config.softCompactTokens ?? defaultSoftCompactTokens(compactTokens);
  const softCompactLowTokens =
    config.softCompactLowTokens ?? defaultSoftCompactLowTokens(softCompactTokens);
  return {
    driver: config.kind,
    model: config.model,
    endpointHost: new URL(config.client.url).host,
    driverVersion: RESIDENT_AGENT_DRIVER_VERSION,
    promptVersion:
      config.toolSet === AI_NATIVE_TOOL_SET
        ? RESIDENT_AGENT_PROMPT_VERSION_AI_NATIVE
        : RESIDENT_AGENT_PROMPT_VERSION,
    ...(config.toolSet === undefined ? {} : { toolSet: config.toolSet }),
    ...(config.toolSet === AI_NATIVE_TOOL_SET
      ? { debugFeedback: config.debugFeedback ?? resolveDebugFeedbackEnabled() }
      : {}),
    townReference: config.townReference === false ? 'off' : 'on',
    compactTokens,
    hardLimitTokens: config.hardLimitTokens ?? DEFAULT_HARD_LIMIT_TOKENS,
    contextWindowTokens: config.contextWindowTokens ?? DEFAULT_CONTEXT_WINDOW_TOKENS,
    ...(config.backendCompaction === undefined
      ? {}
      : { backendCompaction: config.backendCompaction }),
    softCompactTokens,
    softCompactLowTokens,
    softCompactL1: softCompactLevel1Mode(softCompactTokens, compactTokens),
    tailTokens: config.tailTokens ?? DEFAULT_TAIL_TOKENS,
    toolSoftCompactChars: config.toolSoftCompactChars ?? DEFAULT_TOOL_SOFT_COMPACT_CHARS,
    reasoningAcrossWakes: config.reasoningAcrossWakes ?? 'keep',
    promptPolicy: config.promptPolicy ?? 'continuing-v1',
    ...(config.promptPolicy === 'dossier-v1'
      ? {
          dossierPromptVersion: RESIDENT_DOSSIER_PROMPT_VERSION,
          dossierBudget: config.dossierBudget ?? DEFAULT_DOSSIER_BUDGET,
        }
      : {}),
    ...(config.memory === undefined ? {} : { memory: config.memory }),
    ...(config.brain === undefined
      ? {}
      : { brain: { version: BRAIN_PROVIDER_VERSION, ...config.brain } }),
    ...(config.endpoints === undefined ? {} : { endpoints: config.endpoints }),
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
    'invoke' | 'loadTownReference' | 'loadMemoryShadowProjection' | 'loadMemoryShadowDetail'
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
    ...(input.loadTownReference && { loadTownReference: input.loadTownReference }),
    ...(input.loadMemoryShadowProjection && {
      loadMemoryShadowProjection: input.loadMemoryShadowProjection,
    }),
    ...(input.loadMemoryShadowDetail && { loadMemoryShadowDetail: input.loadMemoryShadowDetail }),
  };
  const task = input.task === undefined ? {} : { task: input.task };
  if (config.kind === 'agent' && config.promptPolicy === 'dossier-v1')
    // Each wake reads a bounded dossier; nothing of a wake continues into the next.
    return createDossierResidentDriver({
      connection: input.connection,
      client: config.client,
      ...ports,
      model: config.model,
      directory: input.directory,
      ...(config.dossierBudget === undefined ? {} : { budget: config.dossierBudget }),
      ...(config.memory === undefined ? {} : { memory: config.memory }),
      ...(config.toolSet === undefined ? {} : { toolSet: config.toolSet }),
      ...(config.debugFeedback === undefined ? {} : { debugFeedback: config.debugFeedback }),
      ...(config.townRoot === undefined ? {} : { townRoot: config.townRoot }),
      ...(config.sessionScope === undefined ? {} : { sessionScope: config.sessionScope }),
      ...task,
    });
  if (config.kind === 'agent')
    // The resident's conversation continues from its file in `directory`; provider session IDs
    // are per conversation by default, or sticky per resident when `sessionScope` is `resident`.
    return createResidentAgentDriver({
      connection: input.connection,
      client: config.client,
      ...ports,
      model: config.model,
      directory: input.directory,
      ...(config.toolSet === undefined ? {} : { toolSet: config.toolSet }),
      ...(config.debugFeedback === undefined ? {} : { debugFeedback: config.debugFeedback }),
      ...(config.townRoot === undefined ? {} : { townRoot: config.townRoot }),
      ...(config.sessionScope === undefined ? {} : { sessionScope: config.sessionScope }),
      ...(config.townReference === false ? { townReference: false } : {}),
      ...(config.compactTokens === undefined ? {} : { compactTokens: config.compactTokens }),
      ...(config.hardLimitTokens === undefined ? {} : { hardLimitTokens: config.hardLimitTokens }),
      ...(config.contextWindowTokens === undefined
        ? {}
        : { contextWindowTokens: config.contextWindowTokens }),
      ...(config.backendCompaction === undefined
        ? {}
        : { backendCompaction: config.backendCompaction }),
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
  return createOpenCodeResidentDriver({
    connection: input.connection,
    model: config.model,
    directory: input.directory,
    ...(config.executable === undefined ? {} : { executable: config.executable }),
    ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
    ...(input.sessionScope === undefined ? {} : { sessionScope: input.sessionScope }),
    ...task,
  });
}
