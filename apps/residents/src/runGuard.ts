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
 * - `servedModel`: the name the server must answer with, or behind one address with several machines
 *   the name each of them has. Another model's words never reach a resident.
 * - An answer about access or a spent quota ends its use: asking again would not help.
 * - `tokensPerMinute`: requests are spaced (`admit`), each after the one before by as long as that one's
 *   tokens take at this pace, cached ones included. A minute's worth sent at once is refused though the
 *   minute is far from full: servers hold a rate by the second. First come, first sent.
 * - One that cannot be reached, or says it is not there or has too much to do (502, 503, 504, an
 *   overload: its own, not ours to slow down for), rests a little,
 *   longer each time: nobody who thinks there is at fault, and nobody goes elsewhere for it.
 * - An answer about the rate rests it, for as long as the server says or a minute, twice as long each
 *   time it is refused again soon after. The first refusal of such a spell sets the line to what was
 *   really used in the minutes before; a tenth comes back each half hour without another. What a
 *   server allows changes with the hour: the line follows it both ways.
 * - One that shares requests out to providers by itself (`routesItself`) queues, limits and retries
 *   for all of them: what it cannot answer now (`mayPass`, or no answer at all) says nothing about
 *   the next request. It never rests here; the one request is handed back, to be asked again.
 */
/** What a request may answer when it states no `max_tokens`. */
const UNSTATED_OUTPUT_TOKENS = 8_192;
/** Left for the wakes that are running when the drain begins: above nine in ten whole wakes. */
const DRAIN_TOKENS_PER_WAKE = 250_000;

const REST_MS = 60_000;
const LONGEST_REST_MS = 480_000;
const MINUTE_MS = 60_000;
const HALF_HOUR_MS = 1_800_000;
/** Refused again within this time after a rest, it is the same spell. */
const SPELL_MS = 600_000;
/** One that is not there is asked again after this long, then twice as long, up to a minute. */
const AWAY_MS = 5_000;
const AWAY = new Set([502, 503, 504]);
const OVERLOADED = /overload/iu;
/** Of one that routes requests itself: this one was not answered now, and may be later. */
export const mayPass = (status: number | undefined): boolean =>
  status !== undefined && (status === 408 || status === 429 || status >= 500);
/** What it says of the way a request went, beside the machine that answered. */
const ATTEMPTS_HEADER = 'x-strata-attempts';
const ORIGIN_HEADER = 'x-strata-origin';
/** What was used is measured over this long, or since it was first asked. */
const MEASURED_MS = 300_000;
/** Spaced as they are, requests tell their pace after this long. */
const LEAST_MEASURED_MS = 10_000;
/** The line never goes under this part of what the list says. */
const LEAST_LINE = 0.25;
const BACK_EACH_HALF_HOUR = 1.1;

/** Why a server would not answer: who asks, what is left to them, or how often they ask. */
export type RefusalKind = 'access' | 'quota' | 'rate';
export type ProviderRefusal = {
  readonly at: string;
  readonly status: number;
  readonly kind: RefusalKind;
  /** The server's own words, without the key. */
  readonly text: string;
};
/** How a server has limited the rate: until when it rests; when it last did, and the line since. */
export type RateLimits = {
  readonly restUntil: number;
  readonly closedUntil?: number;
  readonly line?: { readonly at: number; readonly to: number };
};
export const NO_LIMITS: RateLimits = { restUntil: 0 };
/** The tokens a minute it is asked for at an instant. */
export const lineAt = (listed: number, { line }: RateLimits, at: number): number =>
  line === undefined
    ? listed
    : Math.min(listed, line.to * BACK_EACH_HALF_HOUR ** Math.floor((at - line.at) / HALF_HOUR_MS));

/** Several machines behind one address: the header that says which one answered, and its model. */
export type MachineModels = {
  readonly header: string;
  readonly models: Readonly<Record<string, string>>;
};
/** One answer as it came back: which machine gave it, to whose session, how long it took. */
export type ServedAnswer = {
  readonly at: string;
  readonly machine?: string;
  /** Of one that routes requests itself: the model that answered, and what it says of the way. */
  readonly model?: string;
  readonly attempts?: string;
  readonly origin?: string;
  readonly session?: string;
  readonly elapsedMs: number;
  readonly promptTokens: number;
  readonly cachedPromptTokens: number;
  readonly completionTokens: number;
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
  /** What requests waited, all told, for the tokens a minute. */
  readonly waitedMs: number;
};
export const NO_USAGE: RunUsage = {
  requests: 0,
  answered: 0,
  promptTokens: 0,
  cachedPromptTokens: 0,
  completionTokens: 0,
  unansweredTokens: 0,
  heldTokens: 0,
  waitedMs: 0,
};
export const tokensOf = (usage: RunUsage) =>
  usage.promptTokens + usage.completionTokens + usage.unansweredTokens;

export type RunGuard = {
  readonly fetch: OpenAiCompatibleFetch;
  readonly usage: () => RunUsage;
  /** Take no request any more; the reason is what every later one fails with. */
  readonly halt: (reason: string) => Error;
  /** Until when it is not asked, having limited the rate; undefined: it is asked. */
  readonly restsUntil: () => number | undefined;
  /** It said to come back only much later (a day's quota is used up): until then it is closed. */
  readonly isClosed: () => boolean;
  /**
   * Waits for a request of about so many tokens to fit under the line, and holds its place. The
   * answer is told what it took: nothing when it was refused, unknown when it is not said.
   */
  readonly admit: (
    estimate: number,
    /** Off the time of whoever asks: for so long, or for those before them. */
    wait: (until: number | Promise<void>) => Promise<void>,
  ) => Promise<(took?: number) => void>;
};

const ACCESS = new Set([401, 402, 403]);
const RATE = /rate[_ ]?limit|throttl|too many requests|allocated quota/iu;
const SPENT =
  /insufficient[_ ]?quota|quota[^.]*exhaust|exhaust[^.]*quota|current quota|arrear|insufficient[_ ]balance|billing/iu;
/**
 * What an answer that is no success refuses, or undefined when it is about something else. The words
 * decide: Alibaba sends `insufficient_quota` both for a spent plan and, with "Allocated quota
 * exceeded", for too many tokens a minute. A 429 that says neither is about the rate.
 */
export function refusalKind(status: number, text: string): RefusalKind | undefined {
  if (ACCESS.has(status)) return 'access';
  if (/allocated quota/iu.test(text)) return 'rate';
  if (SPENT.test(text)) return 'quota';
  return status === 429 || RATE.test(text) ? 'rate' : undefined;
}
/** `retry-after-ms`, or `retry-after` in seconds or as a date. */
function statedRestMs(headers: Headers, now: number): number | undefined {
  const ms = Number(headers.get('retry-after-ms') ?? Number.NaN);
  if (ms > 0) return ms;
  const after = headers.get('retry-after');
  if (after === null) return undefined;
  const rest = Number.isFinite(Number(after)) ? Number(after) * 1_000 : Date.parse(after) - now;
  return rest > 0 ? rest : undefined;
}
const withoutKey = (text: string, headers: Headers): string => {
  const key = headers.get('authorization')?.replace(/^Bearer /u, '');
  // (A key of a few letters is no secret, and would cut words to pieces.)
  return (key !== undefined && key.length >= 8 ? text.replaceAll(key, '[KEY]') : text)
    .replace(/\bsk-[\w-]{6,}/gu, '[KEY]')
    .slice(0, 500);
};
const wayOf = (headers: Headers, model: unknown) => {
  const attempts = headers.get(ATTEMPTS_HEADER);
  const origin = headers.get(ORIGIN_HEADER);
  return {
    model: String(model),
    ...(attempts === null ? {} : { attempts }),
    ...(origin === null ? {} : { origin }),
  };
};
/** The server was never reached, so nothing was used. */
const NOT_REACHED = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
]);
const numberOf = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;

export function createRunGuard(input: {
  /** What the town used here before, and where the count is kept. */
  readonly before: RunUsage;
  readonly keep: (usage: RunUsage) => void;
  readonly concurrency: number;
  readonly maxTotalTokens?: number;
  readonly tokensPerMinute?: number;
  readonly servedModel?: string | MachineModels;
  /** It shares requests out to providers by itself. */
  readonly routesItself?: boolean;
  /** What ended its use in an earlier run: nothing is sent. */
  readonly halted?: string;
  readonly limits?: RateLimits;
  readonly keepLimits?: (limits: RateLimits) => void;
  /** Hears of every refusal, in the server's words. */
  readonly onRefusal?: (refusal: ProviderRefusal) => void;
  /** It limited the rate: from now on it is asked for so many tokens a minute. */
  readonly onLowered?: (to: number) => void;
  readonly now?: () => number;
  /** Hears of every answer that counts. */
  readonly onAnswer?: (answer: ServedAnswer) => void;
  /** Start no wake any more; the running ones finish. */
  readonly drain: (reason: string) => void;
  /** End now: no request can or may succeed. */
  readonly stop: (reason: string) => void;
  /** It cannot be reached (true), or answers again (false). */
  readonly onAway?: (isAway: boolean) => void;
  /** The header that carries the conversation's ID, for the record of answers. */
  readonly sessionHeader?: string;
  readonly fetch?: OpenAiCompatibleFetch;
}): RunGuard {
  const send = input.fetch ?? ((url, init) => fetch(url, init));
  const limit = input.maxTotalTokens ?? Number.POSITIVE_INFINITY;
  const reserve = Math.min(input.concurrency * DRAIN_TOKENS_PER_WAKE, limit / 5);
  const { before } = input;
  let usage: RunUsage = {
    ...NO_USAGE,
    ...before,
    unansweredTokens: before.unansweredTokens + before.heldTokens,
    heldTokens: 0,
  };
  let { halted } = input;
  const now = input.now ?? Date.now;
  let limits = input.limits ?? NO_LIMITS;
  let limitedAt = 0;
  let busy = 0;
  const waiting: (() => void)[] = [];
  /** Not there: since which request was sent, how often in a row, and until when it is left alone. */
  let away = { at: 0, times: 0, until: 0 };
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
  /** The machine that answered, as itself; an error says who answered as what. */
  const servedBy = (headers: Headers, model: unknown): { readonly machine?: string } => {
    const { servedModel } = input;
    if (servedModel === undefined || model === servedModel) return {};
    if (typeof servedModel === 'string') throw halt(`model-mismatch:${String(model)}`);
    const machine = headers.get(servedModel.header) ?? 'unnamed';
    if (!Object.hasOwn(servedModel.models, machine) || servedModel.models[machine] !== model)
      throw halt(`model-mismatch:${machine}:${String(model)}`);
    return { machine };
  };
  const near = () => {
    if (tokensOf(usage) + usage.heldTokens >= limit - reserve) input.drain('token-limit-near');
  };
  const restsUntil = () => {
    const until = Math.max(limits.restUntil, away.until);
    return until > now() ? until : undefined;
  };
  /** The requests of the last minutes: what each took, or is thought to while it is out. */
  let lately: { tokens: number; readonly sentAt: number; answeredAt?: number }[] = [];
  const isRecent = ({ answeredAt }: (typeof lately)[number]) =>
    answeredAt === undefined || answeredAt > now() - MEASURED_MS;
  /** Tokens a minute, as they really went out of late. */
  const usedAMinute = () => {
    const some = lately.filter(isRecent);
    const since = Math.min(...some.map(({ sentAt }) => sentAt));
    const minutes = Math.min(MEASURED_MS, Math.max(LEAST_MEASURED_MS, now() - since)) / MINUTE_MS;
    return some.reduce((sum, { tokens }) => sum + tokens, 0) / minutes;
  };
  /** When the tokens sent so far have had their time. */
  let freeAt = 0;
  /** What an answer took beside what was estimated, of late: estimates are of another tokenizer. */
  let truer: number | undefined;
  let lastInLine: Promise<void> | undefined;
  /** Refusals of this spell. */
  let refusals = 0;
  const letIn = () => {
    while (waiting.length > 0 && busy < input.concurrency) {
      busy += 1;
      waiting.shift()!();
    }
  };
  const turn = async (signal: AbortSignal | null | undefined) => {
    if (waiting.length === 0 && busy < input.concurrency) {
      busy += 1;
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const enter = () => {
        signal?.removeEventListener('abort', leave);
        resolve();
      };
      const leave = () => {
        waiting.splice(waiting.indexOf(enter), 1);
        reject(signal?.reason instanceof Error ? signal.reason : new Error('aborted'));
      };
      waiting.push(enter);
      signal?.addEventListener('abort', leave, { once: true });
      if (signal?.aborted) leave();
    });
  };
  /** Not to be asked again by whoever asked before the rest has ended. */
  const resting = (text: string) =>
    new Response(text, { status: 429, headers: { 'x-should-retry': 'false' } });
  /** One request that went unanswered, handed back with how long it was told to wait. */
  const handedBack = (status: number, text: string, headers?: Headers) => {
    const stated = headers && statedRestMs(headers, now());
    return new Response(text, {
      status,
      headers: {
        'x-should-retry': 'false',
        ...(stated === undefined ? {} : { 'retry-after-ms': String(Math.ceil(stated)) }),
      },
    });
  };
  const notThere = (sentAt: number): Response => {
    // Those sent before it was first missed are one with it.
    if (sentAt >= away.at) {
      const times = away.times + 1;
      if (times === 1) input.onAway?.(true);
      const rest = Math.min(AWAY_MS * 2 ** (times - 1), REST_MS);
      away = { at: now(), times, until: now() + rest };
    }
    return resting('not there');
  };
  const limited = (sentAt: number, stated: number | undefined) => {
    // Those sent before the server first said so are one with it.
    const again = sentAt > limitedAt;
    const isNewSpell = now() > limits.restUntil + SPELL_MS;
    if (again) {
      limitedAt = now();
      refusals = isNewSpell ? 1 : refusals + 1;
    }
    const rest = Math.min(REST_MS * 2 ** Math.max(0, refusals - 1), LONGEST_REST_MS);
    const { tokensPerMinute: listed } = input;
    if (again && listed !== undefined) {
      const line = lineAt(listed, limits, now());
      const to = isNewSpell
        ? Math.round(Math.max(Math.min(line, usedAMinute()), listed * LEAST_LINE))
        : line;
      limits = { ...limits, line: { at: now(), to } };
      if (isNewSpell) input.onLowered?.(to);
    }
    limits = {
      ...limits,
      restUntil: Math.max(limits.restUntil, now() + (stated ?? rest)),
      ...(stated !== undefined && stated > LONGEST_REST_MS ? { closedUntil: now() + stated } : {}),
    };
    input.keepLimits?.(limits);
  };
  save({});
  if (halted === undefined) near();

  return {
    usage: () => usage,
    halt,
    restsUntil,
    isClosed: () => (limits.closedUntil ?? 0) > now(),
    admit: async (estimate, wait) => {
      const { tokensPerMinute: listed } = input;
      if (listed === undefined) return () => {};
      const came = now();
      const before = lastInLine;
      let goOn!: () => void;
      const mine = new Promise<void>((resolve) => (goOn = resolve));
      lastInLine = mine;
      try {
        if (before !== undefined) await wait(before);
        const tokens = Math.ceil(estimate * (truer ?? 1));
        while (freeAt > now()) await wait(freeAt - now());
        const msEach = MINUTE_MS / lineAt(listed, limits, now());
        freeAt = now() + tokens * msEach;
        lately = lately.filter(isRecent);
        const one: (typeof lately)[number] = { tokens, sentAt: now() };
        lately.push(one);
        if (now() > came) save({ waitedMs: usage.waitedMs + now() - came });
        return (took) => {
          one.answeredAt = now();
          if (took === undefined) return;
          freeAt += (took - tokens) * msEach;
          one.tokens = took;
          if (took > 0)
            truer = truer === undefined ? took / estimate : truer * 0.8 + (took / estimate) * 0.2;
        };
      } finally {
        if (lastInLine === mine) lastInLine = undefined;
        goOn();
      }
    },
    fetch: async (url, init) => {
      if (halted !== undefined) throw new Error(halted);
      if (restsUntil() !== undefined) return resting('resting after a rate limit');
      await turn(init?.signal);
      try {
        return await ask(url, init);
      } finally {
        busy -= 1;
        letIn();
      }
    },
  };

  async function ask(
    url: Parameters<OpenAiCompatibleFetch>[0],
    init: Parameters<OpenAiCompatibleFetch>[1],
  ): Promise<Response> {
    // What it said while this one waited for its turn.
    if (halted !== undefined) throw new Error(halted);
    if (restsUntil() !== undefined) return resting('resting after a rate limit');
    const body = typeof init?.body === 'string' ? init.body : '';
    const stated = /"max_tokens":(\d+)/u.exec(body)?.[1];
    const worst = Math.ceil(estimateTokens(body) * 1.1) + Number(stated ?? UNSTATED_OUTPUT_TOKENS);
    if (tokensOf(usage) + usage.heldTokens + worst > limit) throw halt('token-limit');
    save({ requests: usage.requests + 1, heldTokens: usage.heldTokens + worst });
    const settle = (change: Partial<RunUsage>) => {
      save({ ...change, heldTokens: usage.heldTokens - worst });
      near();
    };
    const unanswered = () => settle({ unansweredTokens: usage.unansweredTokens + worst });
    const sentAt = now();
    let status: number;
    let headers: Headers;
    let text: string;
    try {
      const response = await send(url, init);
      ({ status, headers } = response);
      text = await response.text();
    } catch (error) {
      const { name, cause } = error as Error;
      const code = (cause as NodeJS.ErrnoException | undefined)?.code;
      if (code !== undefined && NOT_REACHED.has(code)) settle({});
      else unanswered();
      if (input.routesItself === true) {
        // Whoever asked gave up, unless it was the time a request has.
        const { aborted = false, reason } = init?.signal ?? {};
        if (aborted && (reason as Error | undefined)?.name !== 'TimeoutError') throw error;
        return handedBack(503, `no answer: ${code ?? name}`);
      }
      // A wake that was cut off, or a long answer, says nothing of the way there; what lost it
      // says why (`cause`).
      if (init?.signal?.aborted === true || name === 'TimeoutError' || cause === undefined)
        throw error;
      return notThere(sentAt);
    }
    if (status < 200 || status > 299) {
      settle({});
      if (input.routesItself === true && mayPass(status)) {
        const words = withoutKey(text, new Headers(init?.headers));
        if (status === 429)
          input.onRefusal?.({
            at: new Date(now()).toISOString(),
            status,
            kind: 'rate',
            text: words,
          });
        return handedBack(status, words, headers);
      }
      if (AWAY.has(status) || (status === 429 && OVERLOADED.test(text))) return notThere(sentAt);
      const kind = refusalKind(status, text);
      if (kind !== undefined) {
        const words = withoutKey(text, new Headers(init?.headers));
        input.onRefusal?.({ at: new Date(now()).toISOString(), status, kind, text: words });
        if (kind !== 'rate') throw halt(`provider-refused:${status}:${kind}`);
        limited(sentAt, statedRestMs(headers, now()));
        return resting(words);
      }
      return new Response(text, { status, headers });
    }
    if (away.times > 0) {
      away = { at: 0, times: 0, until: 0 };
      input.onAway?.(false);
    }
    let answer: { model?: unknown; usage?: Record<string, unknown> } | undefined;
    try {
      answer = JSON.parse(text) as typeof answer;
    } catch {
      answer = undefined;
    }
    const used = answer?.usage;
    if (answer === undefined && input.routesItself === true) {
      unanswered();
      return handedBack(502, 'unreadable answer');
    }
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
    if (answer !== undefined) {
      const by = servedBy(headers, answer.model);
      const session =
        input.sessionHeader === undefined
          ? null
          : new Headers(init?.headers).get(input.sessionHeader);
      const details = used?.prompt_tokens_details as Record<string, unknown> | undefined;
      input.onAnswer?.({
        at: new Date().toISOString(),
        ...by,
        ...(input.routesItself === true ? wayOf(headers, answer.model) : {}),
        ...(session === null ? {} : { session }),
        elapsedMs: now() - sentAt,
        promptTokens: numberOf(used?.prompt_tokens),
        cachedPromptTokens: numberOf(details?.cached_tokens),
        completionTokens: numberOf(used?.completion_tokens),
      });
    }
    return new Response(text, { status, headers });
  }
}
