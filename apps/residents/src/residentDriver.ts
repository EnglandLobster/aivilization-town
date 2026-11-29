import { join } from 'node:path';
import type { OpenAgentDriver } from '@aivilization/agent-runtime';
import { createChatCompletionClient, type ChatCompletionClient } from '@aivilization/llm';
import { createOpenCodeResidentDriver } from './openCode';
import { createResidentAgentDriver } from './residentAgent';
import { RESIDENT_AGENT_PROMPT_VERSION } from './residentAgentPrompt';
import type { TownConnection } from './townConnection';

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
  return {
    kind,
    model: model!,
    ...(reference === 'off' ? { townReference: false } : {}),
    client: createChatCompletionClient({
      endpoint: endpoint!,
      apiKey: apiKey!,
      ...(maxAttempts === undefined ? {} : { maxAttempts }),
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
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
        promptVersion: RESIDENT_AGENT_PROMPT_VERSION,
        townReference: config.townReference === false ? 'off' : 'on',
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
): OpenAgentDriver {
  const task = input.task === undefined ? {} : { task: input.task };
  if (config.kind === 'agent')
    // A fresh conversation every opportunity: provider sessions are not resumed.
    return createResidentAgentDriver({
      connection: input.connection,
      client: config.client,
      model: config.model,
      directory: input.directory,
      ...(config.townReference === false ? { townReference: false } : {}),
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
