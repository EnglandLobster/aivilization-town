import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ChatCompletionError,
  type ChatCompletionClient,
  type OpenAiCompatibleFetch,
} from '@aivilization/llm';
import { estimateTokens } from './brainInput/tokens';
import { replaceFileDurably } from './durableFile';
import { sleepUnlessAborted } from './opportunityRunner';
import type { ResidentDriverConfig } from './residentDriver';

/**
 * The one address every resident thinks through, and what bounds a town's use of it. It is a gateway:
 * it chooses who answers, queues, limits and retries for all of them, and nothing here does that again.
 *
 * - A request is sent once. One that was not answered now (the client calls it `retryable`) waits
 *   alone, for as long as it was told or longer each time, off the wake's time, and is asked again.
 *   It says nothing about the next request: everybody else goes on.
 * - Every attempt passes `fetch`, the only place requests leave the process. There they are counted:
 *   `maxTotalTokens` (prompt and completion, cached ones included) holds for the town over all its
 *   runs. Near it no wake starts any more and the running ones finish; a request that could pass it is
 *   not sent. One whose answer never came counts at its worst.
 * - `machines`: who may answer, each under its own model's name. Another model's words never reach a
 *   resident. That, and an answer about access, ends the run: asking again would not help.
 */
/** What the town has used, over all its runs. */
export const USAGE_FILE = 'llm-usage.json';
/** One line per answer: which machine, to whose session, how long, how many tokens. */
export const ANSWERS_FILE = 'llm-answers.jsonl';
const COUNT_EVERY_MS = 1000;
/** Asked again after this long where nothing is said, then twice as long, up to a minute. */
const AGAIN_MS = 5_000;
const LONGEST_AGAIN_MS = 60_000;
/** What a request may answer when it states no `max_tokens`. */
const UNSTATED_OUTPUT_TOKENS = 8_192;
/** Left for the wakes that are running when the drain begins: above nine in ten whole wakes. */
const DRAIN_TOKENS_PER_WAKE = 250_000;
/** What the gateway says of the way a request went, beside the machine that answered. */
const ATTEMPTS_HEADER = 'x-strata-attempts';
const ORIGIN_HEADER = 'x-strata-origin';
const ACCESS = new Set([401, 402, 403]);
/** The gateway was never reached, so nothing was used. */
const NOT_REACHED = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
]);

/** The header that says which machine answered, and the exact model name of each. */
export type MachineModels = {
  readonly header: string;
  readonly models: Readonly<Record<string, string>>;
};
export type RunUsage = {
  readonly requests: number;
  readonly answered: number;
  readonly promptTokens: number;
  readonly cachedPromptTokens: number;
  readonly completionTokens: number;
  /** Sent, and no usage came back: counted at the most the request could have taken. */
  readonly unansweredTokens: number;
  /** Held for requests on their way; what a killed process leaves here is counted as unanswered. */
  readonly heldTokens: number;
};
const NO_USAGE: RunUsage = {
  requests: 0,
  answered: 0,
  promptTokens: 0,
  cachedPromptTokens: 0,
  completionTokens: 0,
  unansweredTokens: 0,
  heldTokens: 0,
};
const tokensOf = (usage: RunUsage) =>
  usage.promptTokens + usage.completionTokens + usage.unansweredTokens;
const numberOf = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;

/** `AIVILIZATION_LLM_MACHINES`, a JSON object. */
export function parseMachines(text: string): MachineModels {
  const { header, models } = JSON.parse(text) as Record<string, unknown>;
  const named = models !== null && typeof models === 'object' ? Object.values(models) : [];
  if (
    typeof header !== 'string' ||
    header === '' ||
    named.length === 0 ||
    named.some((model) => typeof model !== 'string' || model === '')
  )
    throw new Error(
      'AIVILIZATION_LLM_MACHINES must be {"header": NAME, "models": {MACHINE: MODEL}}',
    );
  return { header, models: models as MachineModels['models'] };
}

/** A request that waits by itself: what it was answered, and for how long. */
export type RequestWait = {
  readonly session?: string;
  readonly times: number;
  readonly waitMs: number;
  readonly error: string;
};

export function openModelEntry(input: {
  /** The directory that keeps the count and the answers. */
  readonly root: string;
  readonly concurrency: number;
  readonly maxTotalTokens?: number;
  readonly machines?: MachineModels;
  /** The header that carries the session, for the record of answers. */
  readonly sessionHeader?: string;
  /** The driver's settings, its requests sent through `fetch`. */
  readonly configure: (fetch: OpenAiCompatibleFetch) => ResidentDriverConfig;
  /** Start no wake any more; the running ones finish. */
  readonly drain: (reason: string) => void;
  /** End now: no request can or may succeed. */
  readonly stop: (reason: string) => void;
  readonly onWait?: (wait: RequestWait) => void;
  readonly now?: () => number;
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly fetch?: OpenAiCompatibleFetch;
}) {
  const now = input.now ?? Date.now;
  const sleep = input.sleep ?? sleepUnlessAborted;
  const send = input.fetch ?? ((url, init) => fetch(url, init));
  const limit = input.maxTotalTokens ?? Number.POSITIVE_INFINITY;
  const reserve = Math.min(input.concurrency * DRAIN_TOKENS_PER_WAKE, limit / 5);
  const file = join(input.root, USAGE_FILE);
  const before = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as RunUsage) : NO_USAGE;
  let usage: RunUsage = {
    ...before,
    unansweredTokens: before.unansweredTokens + before.heldTokens,
    heldTokens: 0,
  };
  let writtenAt = 0;
  let halted: string | undefined;
  /** Writes down what was counted since the last time; whoever ends a run calls it. */
  const save = () => {
    if (usage.requests === 0) return;
    writtenAt = Date.now();
    replaceFileDurably(file, `${JSON.stringify(usage, null, 2)}\n`);
  };
  /** The count changes twice a request: written at most once a second, and by `save`. */
  const count = (change: Partial<RunUsage>) => {
    usage = { ...usage, ...change };
    if (Date.now() - writtenAt >= COUNT_EVERY_MS) save();
  };
  const halt = (reason: string): Error => {
    if (halted === undefined) {
      halted = reason;
      input.stop(reason);
    }
    return new Error(halted);
  };
  const near = () => {
    if (tokensOf(usage) + usage.heldTokens >= limit - reserve) input.drain('token-limit-near');
  };
  /** The machine that answered, as itself; an error says who answered as what. */
  const servedBy = (headers: Headers, model: unknown): { readonly machine?: string } => {
    if (input.machines === undefined) return {};
    const { header, models } = input.machines;
    const machine = headers.get(header) ?? 'unnamed';
    if (!Object.hasOwn(models, machine) || models[machine] !== model)
      throw halt(`model-mismatch:${machine}:${String(model)}`);
    return { machine };
  };
  near();

  const guarded: OpenAiCompatibleFetch = async (url, init) => {
    if (halted !== undefined) throw new Error(halted);
    const body = typeof init?.body === 'string' ? init.body : '';
    const stated = /"max_tokens":(\d+)/u.exec(body)?.[1];
    const worst = Math.ceil(estimateTokens(body) * 1.1) + Number(stated ?? UNSTATED_OUTPUT_TOKENS);
    if (tokensOf(usage) + usage.heldTokens + worst > limit) throw halt('token-limit');
    count({ requests: usage.requests + 1, heldTokens: usage.heldTokens + worst });
    const settle = (change: Partial<RunUsage>) => {
      count({ ...change, heldTokens: usage.heldTokens - worst });
      near();
    };
    const unanswered = () => settle({ unansweredTokens: usage.unansweredTokens + worst });
    const sentAt = now();
    let response: Response;
    let text: string;
    try {
      response = await send(url, init);
      text = await response.text();
    } catch (error) {
      const code = ((error as Error).cause as NodeJS.ErrnoException | undefined)?.code;
      if (code !== undefined && NOT_REACHED.has(code)) settle({});
      else unanswered();
      throw error;
    }
    const { status, headers } = response;
    if (!response.ok) {
      settle({});
      if (ACCESS.has(status)) {
        const key = new Headers(init?.headers).get('authorization')?.replace(/^Bearer /u, '');
        const words = (key ? text.replaceAll(key, '[KEY]') : text).slice(0, 300);
        throw halt(`provider-refused:${status}: ${words}`);
      }
      return new Response(text, { status, headers });
    }
    let answer: { model?: unknown; usage?: Record<string, unknown> } | undefined;
    try {
      answer = JSON.parse(text) as typeof answer;
    } catch {
      answer = undefined;
    }
    const used = answer?.usage;
    const details = used?.prompt_tokens_details as Record<string, unknown> | undefined;
    const took = {
      promptTokens: numberOf(used?.prompt_tokens),
      cachedPromptTokens: numberOf(details?.cached_tokens),
      completionTokens: numberOf(used?.completion_tokens),
    };
    if (used === undefined) unanswered();
    else
      settle({
        answered: usage.answered + 1,
        promptTokens: usage.promptTokens + took.promptTokens,
        cachedPromptTokens: usage.cachedPromptTokens + took.cachedPromptTokens,
        completionTokens: usage.completionTokens + took.completionTokens,
      });
    if (answer !== undefined) {
      const by = servedBy(headers, answer.model);
      const session = input.sessionHeader && new Headers(init?.headers).get(input.sessionHeader);
      const attempts = headers.get(ATTEMPTS_HEADER);
      const origin = headers.get(ORIGIN_HEADER);
      appendFileSync(
        join(input.root, ANSWERS_FILE),
        `${JSON.stringify({
          at: new Date().toISOString(),
          ...by,
          model: String(answer.model),
          ...(attempts === null ? {} : { attempts }),
          ...(origin === null ? {} : { origin }),
          ...(session ? { session } : {}),
          elapsedMs: now() - sentAt,
          ...took,
        })}\n`,
      );
    }
    return new Response(text, { status, headers });
  };

  const config = input.configure(guarded);
  /** Until when no question is asked that the town's clock would wait for. */
  let questionsRest = 0;
  const clientOf = (
    /** The clock waits for the answer: rather none now than a wait. It is asked again later. */
    holdsClock: boolean,
  ): ChatCompletionClient => ({
    url: config.client.url,
    complete: async (request) => {
      const { admission, signal } = request;
      for (let times = 1; ; times++) {
        if (holdsClock && questionsRest > now()) throw new Error('the gateway asked for time');
        const isBack = admission?.setsOut?.();
        let waitMs: number;
        try {
          return await config.client.complete(request);
        } catch (error) {
          if (halted !== undefined || !(error instanceof ChatCompletionError) || !error.retryable)
            throw error;
          signal?.throwIfAborted();
          waitMs = error.retryAfterMs ?? Math.min(AGAIN_MS * 2 ** (times - 1), LONGEST_AGAIN_MS);
          input.onWait?.({
            ...(request.sessionId === undefined ? {} : { session: request.sessionId }),
            times,
            waitMs,
            error: error.message,
          });
          if (holdsClock) {
            questionsRest = now() + waitMs;
            throw error;
          }
        } finally {
          isBack?.();
        }
        admission?.waiting?.(true);
        try {
          await sleep(waitMs, signal);
        } finally {
          admission?.waiting?.(false);
        }
        signal?.throwIfAborted();
      }
    },
  });
  return {
    /** The settings of a resident's wakes. */
    config: { ...config, client: clientOf(false) },
    /** The settings for questions no resident asks. */
    questions: { ...config, client: clientOf(true) },
    save,
    usage: () => ({ ...usage, totalTokens: tokensOf(usage) }),
  };
}
