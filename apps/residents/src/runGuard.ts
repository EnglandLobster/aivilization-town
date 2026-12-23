import type { OpenAiCompatibleFetch } from '@aivilization/llm';
import { estimateTokens } from './brainInput/tokens';

/**
 * What bounds a town's use of one model backend, at the only place its requests leave the process:
 * every attempt of every wake, memory consolidation and question to an outsider passes `fetch`.
 *
 * - `maxTotalTokens` (prompt and completion, cached ones included) holds for the town, not for a
 *   process: the caller keeps `usage` across stops. Near the limit the backend drains (no new wake,
 *   running ones finish); a request that could pass the limit is not sent. A request whose answer
 *   never came counts at its worst.
 * - `servedModel`: the name the server must answer with. Another model's words never reach a resident.
 * - An answer about access, quota or rate ends its use: asking again would not help.
 */
/** What a request may answer when it states no `max_tokens`. */
const UNSTATED_OUTPUT_TOKENS = 8_192;
/** Left for the wakes that are running when the drain begins: above nine in ten whole wakes. */
const DRAIN_TOKENS_PER_WAKE = 250_000;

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
export const NO_USAGE: RunUsage = {
  requests: 0,
  answered: 0,
  promptTokens: 0,
  cachedPromptTokens: 0,
  completionTokens: 0,
  unansweredTokens: 0,
  heldTokens: 0,
};
export const tokensOf = (usage: RunUsage) =>
  usage.promptTokens + usage.completionTokens + usage.unansweredTokens;

export type RunGuard = {
  readonly fetch: OpenAiCompatibleFetch;
  readonly usage: () => RunUsage;
  /** Take no request any more; the reason is what every later one fails with. */
  readonly halt: (reason: string) => Error;
};

const REFUSED = new Set([401, 402, 403, 429]);
const QUOTA = /quota|arrear|insufficient[_ ]balance|billing|rate[_ ]?limit/iu;
/** The server was never reached, so nothing was used. */
const NOT_REACHED = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH']);
const numberOf = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;

export function createRunGuard(input: {
  /** What the town used here before, and where the count is kept. */
  readonly before: RunUsage;
  readonly keep: (usage: RunUsage) => void;
  readonly concurrency: number;
  readonly maxTotalTokens?: number;
  readonly servedModel?: string;
  /** Start no wake any more; the running ones finish. */
  readonly drain: (reason: string) => void;
  /** End now: no request can or may succeed. */
  readonly stop: (reason: string) => void;
  /** This many requests in a row found no working server. */
  readonly failing?: (inARow: number) => void;
  readonly fetch?: OpenAiCompatibleFetch;
}): RunGuard {
  const send = input.fetch ?? ((url, init) => fetch(url, init));
  const limit = input.maxTotalTokens ?? Number.POSITIVE_INFINITY;
  const reserve = Math.min(input.concurrency * DRAIN_TOKENS_PER_WAKE, limit / 5);
  const { before } = input;
  let usage: RunUsage = {
    ...before,
    unansweredTokens: before.unansweredTokens + before.heldTokens,
    heldTokens: 0,
  };
  let halted: string | undefined;
  let failed = 0;
  const save = (change: Partial<RunUsage>) => {
    usage = { ...usage, ...change };
    input.keep(usage);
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
  save({});
  near();

  return {
    usage: () => usage,
    halt,
    fetch: async (url, init) => {
      if (halted !== undefined) throw new Error(halted);
      const body = typeof init?.body === 'string' ? init.body : '';
      const stated = /"max_tokens":(\d+)/u.exec(body)?.[1];
      const worst =
        Math.ceil(estimateTokens(body) * 1.1) + Number(stated ?? UNSTATED_OUTPUT_TOKENS);
      if (tokensOf(usage) + usage.heldTokens + worst > limit) throw halt('token-limit');
      save({ requests: usage.requests + 1, heldTokens: usage.heldTokens + worst });
      const settle = (change: Partial<RunUsage>) => {
        save({ ...change, heldTokens: usage.heldTokens - worst });
        near();
      };
      const unanswered = () => settle({ unansweredTokens: usage.unansweredTokens + worst });
      let status: number;
      let headers: Headers;
      let text: string;
      try {
        const response = await send(url, init);
        ({ status, headers } = response);
        text = await response.text();
      } catch (error) {
        const code = ((error as Error).cause as NodeJS.ErrnoException | undefined)?.code;
        if (code !== undefined && NOT_REACHED.has(code)) settle({});
        else unanswered();
        // A wake that was cut off says nothing of the server.
        if (init?.signal?.aborted !== true || (error as Error).name === 'TimeoutError')
          input.failing?.((failed += 1));
        throw error;
      }
      if (status < 200 || status > 299) {
        settle({});
        if (status >= 500) input.failing?.((failed += 1));
        if (REFUSED.has(status) || QUOTA.test(text)) throw halt(`provider-refused:${status}`);
        return new Response(text, { status, headers });
      }
      failed = 0;
      let answer: { model?: unknown; usage?: Record<string, unknown> } | undefined;
      try {
        answer = JSON.parse(text) as typeof answer;
      } catch {
        answer = undefined;
      }
      const used = answer?.usage;
      if (used === undefined) unanswered();
      else {
        const details = used.prompt_tokens_details as Record<string, unknown> | undefined;
        settle({
          answered: usage.answered + 1,
          promptTokens: usage.promptTokens + numberOf(used.prompt_tokens),
          cachedPromptTokens: usage.cachedPromptTokens + numberOf(details?.cached_tokens),
          completionTokens: usage.completionTokens + numberOf(used.completion_tokens),
        });
      }
      if (
        answer !== undefined &&
        input.servedModel !== undefined &&
        answer.model !== input.servedModel
      )
        throw halt(`model-mismatch:${String(answer.model)}`);
      return new Response(text, { status, headers });
    },
  };
}
