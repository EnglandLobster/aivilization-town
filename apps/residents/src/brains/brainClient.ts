import { createHash } from 'node:crypto';
import type {
  ChatCompletionClient,
  ChatCompletionRequest,
  ChatCompletionResult,
  ChatMessage,
} from '@aivilization/llm';
import { heuristicV1 } from './heuristic';
import { PoolCache, wakePosition } from './perception';
import { brainRng } from './random';
import {
  DEFAULT_STEPS_PER_WAKE,
  zeroIntelligence,
  type BrainInput,
  type BrainReply,
  type StepsPerWake,
} from './zeroIntelligence';

/**
 * `brain-providers-v1`: brains that are not language models, behind the same OpenAI-compatible
 * client the native resident agent drives (`ChatCompletionClient`), so the driver, the harness,
 * the tools and the town are exactly those of an LLM run and only the brain differs. They are the
 * baselines every cognitive claim is measured against (experiment substrate A1, E1):
 *
 * - `zi-u`: zero intelligence, unconstrained — uniformly drawn legal-looking acts.
 * - `zi-c`: zero intelligence under a budget — the same draw, never naming more money than the
 *   cash left, refused acts redrawn.
 * - `heuristic-v1`: four myopic rules (eat, sleep, apply for the best-paid job, work, sell piles).
 *
 * Each reply is a deterministic function of the seed and the conversation, so a run replicates from
 * its seed. No network, no model. Usage is reported as characters / 4 so the driver's conversation
 * bounds behave as they would for a model.
 */
export const BRAIN_PROVIDER_VERSION = 'brain-providers-v1';
export const BRAIN_KINDS = ['zi-u', 'zi-c', 'heuristic-v1'] as const;
export type BrainKind = (typeof BRAIN_KINDS)[number];
export const isBrainKind = (value: unknown): value is BrainKind =>
  (BRAIN_KINDS as readonly unknown[]).includes(value);

export type BrainConfig = {
  readonly kind: BrainKind;
  /** The run's brain seed; with the conversation it decides every reply. */
  readonly seed: string;
  readonly stepsPerWake?: StepsPerWake;
};

const BRAINS: Readonly<Record<BrainKind, (input: BrainInput) => BrainReply>> = {
  'zi-u': zeroIntelligence(false),
  'zi-c': zeroIntelligence(true),
  'heuristic-v1': heuristicV1,
};

const hash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 24);
const chars = (messages: readonly ChatMessage[]) =>
  messages.reduce(
    (sum, message) =>
      sum +
      (message.content?.length ?? 0) +
      (message.role === 'assistant'
        ? (message.toolCalls ?? []).reduce((s, c) => s + c.arguments.length + c.name.length, 0)
        : 0),
    0,
  );

export type BrainClient = ChatCompletionClient & {
  readonly brain: BrainConfig;
  /** Replies given, by kind, for the run record. */
  readonly stats: () => {
    readonly requests: number;
    readonly calls: number;
    readonly texts: number;
  };
};

export function createBrainClient(config: BrainConfig): BrainClient {
  const brain = BRAINS[config.kind];
  const steps = config.stepsPerWake ?? DEFAULT_STEPS_PER_WAKE;
  const pools = new PoolCache();
  const stats = { requests: 0, calls: 0, texts: 0 };
  const answer = (request: ChatCompletionRequest): ChatCompletionResult => {
    stats.requests++;
    const messages = request.messages;
    const opening = messages[1]?.role === 'user' ? messages[1].content : '';
    const conversation = request.sessionId ?? hash(opening.slice(0, 4096));
    const position = wakePosition(messages);
    const last = messages.at(-1);
    const lastText = last === undefined || last.role === 'assistant' ? '' : last.content;
    let reply: BrainReply;
    if (position.kind === 'closing') reply = { kind: 'text', content: `${config.kind} handoff` };
    else {
      const wakeText = messages[position.wakeAt];
      reply = brain({
        messages,
        tools: request.tools,
        position,
        pools: pools.pools(conversation, messages),
        rng: brainRng(
          `${config.seed}|${config.kind}|${conversation}|${messages.length}|${hash(lastText)}`,
        ),
        wakeRng: brainRng(
          `${config.seed}|${config.kind}|${conversation}|wake|${position.wakeAt}|${hash(
            wakeText === undefined || wakeText.role === 'assistant' ? '' : wakeText.content,
          )}`,
        ),
        stepsPerWake: steps,
      });
    }
    const message =
      reply.kind === 'call'
        ? {
            role: 'assistant' as const,
            content: null,
            toolCalls: [
              { id: `brain-${messages.length}`, name: reply.name, arguments: reply.arguments },
            ],
          }
        : { role: 'assistant' as const, content: reply.content };
    if (reply.kind === 'call') stats.calls++;
    else stats.texts++;
    return {
      model: request.model,
      message,
      finishReason: reply.kind === 'call' ? 'tool_calls' : 'stop',
      usage: {
        promptTokens: Math.ceil(chars(messages) / 4),
        cachedPromptTokens: 0,
        completionTokens: 16,
      },
      attempts: 1,
    };
  };
  return {
    url: `brain://${config.kind}`,
    brain: { ...config, stepsPerWake: steps },
    complete: (request) => Promise.resolve().then(() => answer(request)),
    stats: () => ({ ...stats }),
  };
}

/** `--brain-steps`: a mean (geometric) or a JSON histogram `[0, 12, 30, ...]`. */
export function parseStepsPerWake(value: string | undefined): StepsPerWake | undefined {
  if (value === undefined || value === '') return undefined;
  if (value.trim().startsWith('[')) {
    const counts: unknown = JSON.parse(value);
    if (
      !Array.isArray(counts) ||
      counts.length === 0 ||
      !counts.every((count) => Number.isFinite(count) && count >= 0)
    )
      throw new Error('--brain-steps histogram must be a JSON array of non-negative counts');
    return { kind: 'histogram', counts: counts as number[] };
  }
  const mean = Number(value);
  if (!(mean >= 1 && mean <= 40)) throw new Error('--brain-steps must be a mean in [1, 40]');
  return { kind: 'geometric', mean };
}

export type { StepsPerWake } from './zeroIntelligence';
