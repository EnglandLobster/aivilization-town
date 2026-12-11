import { join } from 'node:path';
import {
  createChatCompletionClient,
  createRequestLimiter,
  type ChatCompletionClient,
  type RequestLimits,
} from '@aivilization/llm';
import { createOpenCodeResidentDriver } from './openCode';
import {
  createResidentAgentDriver,
  DEFAULT_COMPACT_TOKENS,
  DEFAULT_HARD_LIMIT_TOKENS,
  REASONING_ACROSS_WAKES,
  RESIDENT_AGENT_DRIVER_VERSION,
  type ReasoningAcrossWakes,
} from './residentAgent';
import { RESIDENT_AGENT_PROMPT_VERSION } from './residentAgentPrompt';
import type { TownConnection } from './townConnection';
import type { ResidentDriver } from './residentWakeResult';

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
      /** Conversation compaction threshold in prompt tokens; the driver's default otherwise. */
      readonly compactTokens?: number;
      /** A single wake reaching this many prompt tokens is closed; the driver's default otherwise. */
      readonly hardLimitTokens?: number;
      /** Reasoning text of finished wakes: kept in the conversation (default) or dropped. */
      readonly reasoningAcrossWakes?: ReasoningAcrossWakes;
      /** A later wake on the same simulated day leads with the compact status (default off). */
      readonly slimSameDay?: boolean;
      /** The client's limits on requests per minute and in flight, when set (for the record). */
      readonly requestLimits?: RequestLimits;
    }
  | { readonly kind: 'opencode'; readonly model: string; readonly executable?: string };

const positive = (value: string | undefined, name: string) => {
  if (value === undefined || value === '') return undefined;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1)
    throw new Error(`${name} must be a positive integer`);
  return parsed;
};
export function resolveResidentDriver(
  input: {
    readonly driver?: string | undefined;
    readonly model?: string | undefined;
    readonly endpoint?: string | undefined;
    /** OpenCode executable; only with the opencode driver. */
    readonly opencode?: string | undefined;
    /** on (default) or off; only with the agent driver. Else AIVILIZATION_TOWN_REFERENCE. */
    readonly townReference?: string | undefined;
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
  const model = input.model ?? env.AIVILIZATION_LLM_MODEL;
  const endpoint = input.endpoint ?? env.AIVILIZATION_LLM_ENDPOINT;
  const apiKey = env.AIVILIZATION_LLM_API_KEY;
  const missing = [
    model ? undefined : '--model (or AIVILIZATION_LLM_MODEL)',
    endpoint ? undefined : '--endpoint (or AIVILIZATION_LLM_ENDPOINT)',
    apiKey ? undefined : 'AIVILIZATION_LLM_API_KEY',
  ].filter((item) => item !== undefined);
  if (missing.length > 0)
    throw new Error(`the agent driver needs ${missing.join(', ')}; or choose --driver opencode`);
  const reference = input.townReference ?? env.AIVILIZATION_TOWN_REFERENCE ?? 'on';
  if (reference !== 'on' && reference !== 'off')
    throw new Error('--town-reference (or AIVILIZATION_TOWN_REFERENCE) must be on or off');
  const maxAttempts = positive(env.AIVILIZATION_LLM_MAX_ATTEMPTS, 'AIVILIZATION_LLM_MAX_ATTEMPTS');
  const timeoutMs = positive(env.AIVILIZATION_LLM_TIMEOUT_MS, 'AIVILIZATION_LLM_TIMEOUT_MS');
  const sessionHeader = env.AIVILIZATION_LLM_SESSION_HEADER || undefined;
  // One limiter for the client every resident's driver shares: requests per minute and in flight
  // across the whole run, below what the provider allows the key.
  const requestsPerMinute = positive(env.AIVILIZATION_LLM_MAX_RPM, 'AIVILIZATION_LLM_MAX_RPM');
  const maxConcurrent = positive(
    env.AIVILIZATION_LLM_MAX_CONCURRENCY,
    'AIVILIZATION_LLM_MAX_CONCURRENCY',
  );
  const requestLimits: RequestLimits | undefined =
    requestsPerMinute === undefined && maxConcurrent === undefined
      ? undefined
      : {
          ...(requestsPerMinute === undefined ? {} : { requestsPerMinute }),
          ...(maxConcurrent === undefined ? {} : { maxConcurrent }),
        };
  const compactTokens = positive(
    env.AIVILIZATION_RESIDENT_COMPACT_TOKENS,
    'AIVILIZATION_RESIDENT_COMPACT_TOKENS',
  );
  const hardLimitTokens = positive(
    env.AIVILIZATION_RESIDENT_HARD_LIMIT_TOKENS,
    'AIVILIZATION_RESIDENT_HARD_LIMIT_TOKENS',
  );
  const reasoning = env.AIVILIZATION_RESIDENT_REASONING_ACROSS_WAKES || 'keep';
  if (!(REASONING_ACROSS_WAKES as readonly string[]).includes(reasoning))
    throw new Error('AIVILIZATION_RESIDENT_REASONING_ACROSS_WAKES must be keep or drop');
  const slim = env.AIVILIZATION_RESIDENT_SLIM_SAME_DAY || 'off';
  if (slim !== 'on' && slim !== 'off')
    throw new Error('AIVILIZATION_RESIDENT_SLIM_SAME_DAY must be on or off');
  if ((compactTokens ?? DEFAULT_COMPACT_TOKENS) >= (hardLimitTokens ?? DEFAULT_HARD_LIMIT_TOKENS))
    throw new Error(
      'AIVILIZATION_RESIDENT_COMPACT_TOKENS must be below AIVILIZATION_RESIDENT_HARD_LIMIT_TOKENS',
    );
  return {
    kind,
    model: model!,
    ...(reference === 'off' ? { townReference: false } : {}),
    ...(compactTokens === undefined ? {} : { compactTokens }),
    ...(hardLimitTokens === undefined ? {} : { hardLimitTokens }),
    ...(reasoning === 'drop' ? { reasoningAcrossWakes: 'drop' as const } : {}),
    ...(slim === 'on' ? { slimSameDay: true } : {}),
    ...(requestLimits === undefined ? {} : { requestLimits }),
    client: createChatCompletionClient({
      endpoint: endpoint!,
      apiKey: apiKey!,
      ...(maxAttempts === undefined ? {} : { maxAttempts }),
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
      ...(sessionHeader === undefined ? {} : { sessionHeader }),
      ...(requestLimits === undefined ? {} : { limiter: createRequestLimiter(requestLimits) }),
    }),
  };
}
/** Evidence directory of one resident under a town root: `agent/<id>` or `opencode/<id>`. */
export function residentDriverDirectory(root: string, kind: ResidentDriverKind, actorId: string) {
  return join(root, kind, actorId);
}
/** What a run, the daemon or a partition prints and records about the driver (no secrets). */
export function describeResidentDriver(config: ResidentDriverConfig) {
  return config.kind === 'agent'
    ? {
        driver: config.kind,
        model: config.model,
        endpointHost: new URL(config.client.url).host,
        driverVersion: RESIDENT_AGENT_DRIVER_VERSION,
        promptVersion: RESIDENT_AGENT_PROMPT_VERSION,
        townReference: config.townReference === false ? 'off' : 'on',
        compactTokens: config.compactTokens ?? DEFAULT_COMPACT_TOKENS,
        hardLimitTokens: config.hardLimitTokens ?? DEFAULT_HARD_LIMIT_TOKENS,
        reasoningAcrossWakes: config.reasoningAcrossWakes ?? 'keep',
        slimSameDay: config.slimSameDay === true ? 'on' : 'off',
        ...(config.requestLimits === undefined ? {} : { requestLimits: config.requestLimits }),
      }
    : { driver: config.kind, model: config.model };
}
export function createResidentDriver(
  config: ResidentDriverConfig,
  input: {
    readonly connection: TownConnection;
    readonly directory: string;
    readonly sessionId?: string;
    readonly sessionScope?: string;
    readonly task?: string;
  },
): ResidentDriver {
  const task = input.task === undefined ? {} : { task: input.task };
  if (config.kind === 'agent')
    // The resident's conversation continues from its file in `directory`; provider sessions are
    // not used.
    return createResidentAgentDriver({
      connection: input.connection,
      client: config.client,
      model: config.model,
      directory: input.directory,
      ...(config.townReference === false ? { townReference: false } : {}),
      ...(config.compactTokens === undefined ? {} : { compactTokens: config.compactTokens }),
      ...(config.hardLimitTokens === undefined ? {} : { hardLimitTokens: config.hardLimitTokens }),
      ...(config.reasoningAcrossWakes === undefined
        ? {}
        : { reasoningAcrossWakes: config.reasoningAcrossWakes }),
      ...(config.slimSameDay === true ? { slimSameDay: true } : {}),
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
