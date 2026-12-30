import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ChatCompletionError,
  type ChatCompletionClient,
  type ChatCompletionRequest,
  type OpenAiCompatibleFetch,
} from '@aivilization/llm';
import { replaceFileDurably } from './durableFile';
import { sleepUnlessAborted } from './opportunityRunner';
import type { ResidentDriverConfig } from './residentDriver';
import { DEFAULT_COMPACT_TOKENS, DEFAULT_HARD_LIMIT_TOKENS } from './residentAgent';
import { estimateRequestTokens } from './softCompaction';
import {
  createRunGuard,
  mayPass,
  NO_LIMITS,
  NO_USAGE,
  tokensOf,
  type MachineModels,
  type ProviderRefusal,
  type RateLimits,
  type RunGuard,
  type RunUsage,
} from './runGuard';

/**
 * The model backends a run thinks on. One is a list of one: there is no other way to run.
 *
 * - A resident lives on one backend (`homes`, kept in the town directory across runs), so that its
 *   prefix cache holds their conversation. Homes are shared out by the `share` the list gives each:
 *   who carries the town is the operator's to say, not what a server could take.
 * - Each backend has its own guard (`runGuard.ts`): token limit, served model, refusals. One that
 *   refuses the key, has no quota left, answers as another model or reaches its limit takes no
 *   request any more; its residents go on at once on another, the very request that was refused
 *   included: nothing had come of it. Where there is none the run ends.
 * - One that limits the rate rests a while, and one with a line of tokens a minute is asked no
 *   faster than that (`runGuard.ts`): its residents wait where they are, off their wakes' time.
 * - One that says to come back only hours later is closed until then: its residents think elsewhere
 *   meanwhile, and are home again when it opens.
 * - One that cannot be reached is waited for in the same way: its residents stay with it, the others
 *   go on, and the town waits where its clock needs them.
 * - One that shares requests out to providers by itself (`routesItself`) is asked once at a time for
 *   a request and never rests: only the request it could not answer waits, for as long as it says or
 *   longer each time, off the wake's time, and is then asked again. Everybody else goes on; the
 *   town's clock waits for that wake at its window, as for any other.
 * - What refused or answered as another model stays stopped in later runs too, until `stopped` is
 *   taken out of the file (`live-town.mjs release`).
 */
export const BACKENDS_FILE = 'llm-backends.json';
/** One line per answer: which backend and machine, to whose session, how long, how many tokens. */
export const ANSWERS_FILE = 'llm-answers.jsonl';
/** Refusals kept in the file, the last ones. */
const REFUSALS_KEPT = 20;
const COUNT_EVERY_MS = 1000;
/** Asked again after this long where nothing is said, then twice as long, up to a minute. */
const AGAIN_MS = 5_000;
const LONGEST_AGAIN_MS = 60_000;
/** One that routes requests itself gives up on one after 240 s; its answer to that is waited for. */
const ROUTED_TIMEOUT_MS = 270_000;
/** These are of the moment, or follow from the count: a later run finds out for itself. */
const PASSING = /^token-limit/u;

/** One entry of the file `AIVILIZATION_LLM_BACKENDS` names. */
export type BackendSettings = {
  readonly name: string;
  readonly endpoint: string;
  /** The file holding the key; only its path is ever written down. */
  readonly keyFile: string;
  readonly model: string;
  readonly concurrency: number;
  /** Its part of the residents, beside the parts of the others: 9 and 1 are nine in ten and one. */
  readonly share: number;
  readonly contextWindowTokens: number;
  readonly compactTokens: number;
  readonly hardLimitTokens: number;
  readonly maxTotalTokens: number;
  /** Tokens it may be asked for in any minute, cached ones included; absent: as many as come. */
  readonly tokensPerMinute?: number;
  /**
   * Several machines behind this address: the header that names the one that answered, and the
   * exact model name each answers with. Without it the answer's name is `model` itself.
   */
  readonly machines?: MachineModels;
  /**
   * It is a gateway that chooses the provider, queues, limits and retries by itself: a request it
   * cannot answer now waits alone, and nothing here slows down for it.
   */
  readonly routesItself?: boolean;
  /** The header its server keeps a conversation together by; absent: none is sent. */
  readonly sessionHeader?: string;
  /** Merged into every request to this backend: what only its own server understands. */
  readonly extraBody?: Readonly<Record<string, unknown>>;
};
const FIELDS: Readonly<
  Record<keyof BackendSettings, 'text' | 'text?' | 'count' | 'count?' | 'object?' | 'flag?'>
> = {
  name: 'text',
  endpoint: 'text',
  keyFile: 'text',
  model: 'text',
  concurrency: 'count',
  share: 'count',
  contextWindowTokens: 'count',
  compactTokens: 'count',
  hardLimitTokens: 'count',
  maxTotalTokens: 'count',
  tokensPerMinute: 'count?',
  sessionHeader: 'text?',
  extraBody: 'object?',
  machines: 'object?',
  routesItself: 'flag?',
};

export function parseBackends(value: unknown): readonly BackendSettings[] {
  const fail = (detail: string): never => {
    throw new Error(`invalid backends: ${detail}`);
  };
  if (!Array.isArray(value) || value.length === 0) return fail('a JSON array of at least one');
  const names = new Set<string>();
  for (const one of value as Record<string, unknown>[]) {
    if (one === null || typeof one !== 'object') fail('each is an object');
    const unknown = Object.keys(one).filter((key) => !Object.hasOwn(FIELDS, key));
    if (unknown.length > 0) fail(`unknown ${unknown.join(', ')}`);
    for (const [key, kind] of Object.entries(FIELDS)) {
      const given = one[key];
      const right =
        given === undefined
          ? kind.endsWith('?')
          : kind.startsWith('text')
            ? typeof given === 'string' && given !== ''
            : kind === 'object?'
              ? given !== null && typeof given === 'object' && !Array.isArray(given)
              : kind === 'flag?'
                ? typeof given === 'boolean'
                : Number.isSafeInteger(given) && (given as number) > 0;
      if (!right) fail(`${String(one.name)}: ${key}`);
    }
    if (one.machines !== undefined) {
      const { header, models } = one.machines as Record<string, unknown>;
      const named = models !== null && typeof models === 'object' ? Object.values(models) : [];
      if (typeof header !== 'string' || header === '' || named.length === 0)
        fail(`${String(one.name)}: machines needs a header and models`);
      if (named.some((model) => typeof model !== 'string' || model === ''))
        fail(`${String(one.name)}: machines.models`);
    }
    if (names.has(one.name as string)) fail(`two are named ${String(one.name)}`);
    names.add(one.name as string);
  }
  return value as readonly BackendSettings[];
}

/** A backend's settings as the environment one model is run by. */
export const backendEnvironment = (one: BackendSettings) => ({
  AIVILIZATION_LLM_ENDPOINT: one.endpoint,
  AIVILIZATION_LLM_API_KEY: '',
  AIVILIZATION_LLM_API_KEY_FILE: one.keyFile,
  AIVILIZATION_LLM_MODEL: one.model,
  AIVILIZATION_LLM_MAX_CONCURRENCY: String(one.concurrency),
  AIVILIZATION_LLM_MIN_CONCURRENCY: '1',
  AIVILIZATION_LLM_SESSION_HEADER: one.sessionHeader ?? '',
  AIVILIZATION_LLM_EXTRA_BODY: one.extraBody === undefined ? '' : JSON.stringify(one.extraBody),
  AIVILIZATION_RESIDENT_CONTEXT_WINDOW_TOKENS: String(one.contextWindowTokens),
  AIVILIZATION_RESIDENT_COMPACT_TOKENS: String(one.compactTokens),
  AIVILIZATION_RESIDENT_HARD_LIMIT_TOKENS: String(one.hardLimitTokens),
  // Sent once, waited for longer than the gateway itself tries, from a pool that stays as wide.
  ...(one.routesItself === true
    ? {
        AIVILIZATION_LLM_MIN_CONCURRENCY: String(one.concurrency),
        AIVILIZATION_LLM_TIMEOUT_MS: String(ROUTED_TIMEOUT_MS),
        AIVILIZATION_LLM_MAX_ATTEMPTS: '1',
        AIVILIZATION_LLM_HEDGE_QUANTILE: '',
      }
    : {}),
});

export type BackendPlan = {
  readonly name: string;
  readonly concurrency: number;
  readonly share: number;
  readonly maxTotalTokens?: number;
  readonly tokensPerMinute?: number;
  readonly servedModel?: string | MachineModels;
  readonly sessionHeader?: string;
  readonly routesItself?: boolean;
  /** The driver's settings, its requests sent through `fetch`. */
  readonly configure: (fetch: OpenAiCompatibleFetch | undefined) => ResidentDriverConfig;
};
export type Backend = {
  readonly name: string;
  readonly concurrency: number;
  readonly share: number;
  readonly config: ResidentDriverConfig;
};
/** A request that waits by itself for a gateway: what it was answered, and for how long. */
export type RequestWait = {
  readonly session?: string;
  readonly times: number;
  readonly waitMs: number;
  readonly error: string;
};
type Kept = {
  readonly homes: Readonly<Record<string, string>>;
  readonly backends: Readonly<
    Record<
      string,
      {
        readonly usage: RunUsage;
        readonly stopped?: { readonly at: string; readonly why: string };
        readonly limits?: RateLimits;
        readonly refusals?: readonly ProviderRefusal[];
      }
    >
  >;
};

export function openBackends(input: {
  readonly root: string;
  readonly plans: readonly BackendPlan[];
  /** A backend takes no new wake any more, and nobody can take its residents. */
  readonly drain: (reason: string) => void;
  /** A backend takes no request any more, and nobody can take its residents. */
  readonly stop: (reason: string) => void;
  readonly onStopped?: (name: string, reason: string) => void;
  /** Every refusal, in the server's words without the key. */
  readonly onRefusal?: (name: string, refusal: ProviderRefusal) => void;
  readonly onLowered?: (name: string, to: number) => void;
  readonly onAway?: (name: string, isAway: boolean) => void;
  readonly onRequestWaits?: (name: string, wait: RequestWait) => void;
  readonly now?: () => number;
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly fetch?: OpenAiCompatibleFetch;
}) {
  const { plans } = input;
  const file = join(input.root, BACKENDS_FILE);
  let kept: Kept = existsSync(file)
    ? (JSON.parse(readFileSync(file, 'utf8')) as Kept)
    : { homes: {}, backends: {} };
  let writtenAt = 0;
  const write = () => {
    writtenAt = Date.now();
    replaceFileDurably(file, `${JSON.stringify(kept, null, 2)}\n`);
  };
  const keep = (change: Partial<Kept>) => {
    kept = { ...kept, ...change };
    write();
  };
  const now = input.now ?? Date.now;
  const sleep = input.sleep ?? sleepUnlessAborted;
  const why = (name: string) => kept.backends[name]?.stopped?.why;
  const stopped = new Set(
    plans.map(({ name }) => name).filter((name) => !PASSING.test(why(name) ?? 'token-limit')),
  );
  const full = new Set<string>();
  const guards = new Map<string, RunGuard>();
  const isClosed = (name: string) => guards.get(name)?.isClosed() === true;
  /** It has not ended its use, whether or not it rests now or is closed for today. */
  const lasts = (name: string) => !stopped.has(name) && !full.has(name);
  const open = (name: string) => lasts(name) && !isClosed(name);
  /** Who may take the residents of one that ended its use. */
  const heirs = (name: string) => plans.filter((one) => one.name !== name && lasts(one.name));
  const rests = (name: string) => guards.get(name)?.restsUntil();
  const backends = plans.map((plan): Backend => {
    const { name, concurrency, share, maxTotalTokens, tokensPerMinute, servedModel } = plan;
    const { sessionHeader, routesItself = false } = plan;
    if (maxTotalTokens === undefined && servedModel === undefined)
      return { name, concurrency, share, config: plan.configure(input.fetch) };
    const { [name]: before } = kept.backends;
    const withChange = (change: Partial<Kept['backends'][string]>) => ({
      ...kept.backends,
      [name]: { usage: NO_USAGE, ...kept.backends[name], ...change },
    });
    const record = (change: Partial<Kept['backends'][string]>) =>
      keep({ backends: withChange(change) });
    /** The count changes twice a request: written at most once a second, and by `save`. */
    const count = (usage: RunUsage) => {
      kept = { ...kept, backends: withChange({ usage }) };
      if (Date.now() - writtenAt >= COUNT_EVERY_MS) write();
    };
    // What was only of the moment is asked again.
    if (before?.stopped !== undefined && !stopped.has(name)) {
      const { stopped: _passed, ...rest } = before;
      void _passed;
      keep({ backends: { ...kept.backends, [name]: rest } });
    }
    const guard = createRunGuard({
      before: before?.usage ?? NO_USAGE,
      keep: count,
      concurrency,
      ...(stopped.has(name) ? { halted: before!.stopped!.why } : {}),
      limits: (routesItself ? undefined : before?.limits) ?? NO_LIMITS,
      routesItself,
      keepLimits: (limits) => record({ limits }),
      onLowered: (to) => input.onLowered?.(name, to),
      onRefusal: (refusal) => {
        record({
          refusals: [...(kept.backends[name]?.refusals ?? []), refusal].slice(-REFUSALS_KEPT),
        });
        input.onRefusal?.(name, refusal);
      },
      now,
      ...(maxTotalTokens === undefined ? {} : { maxTotalTokens }),
      ...(tokensPerMinute === undefined ? {} : { tokensPerMinute }),
      ...(servedModel === undefined ? {} : { servedModel }),
      onAnswer: (answer) =>
        appendFileSync(
          join(input.root, ANSWERS_FILE),
          `${JSON.stringify({ backend: name, ...answer })}\n`,
        ),
      drain: (reason) => {
        full.add(name);
        if (heirs(name).length === 0) input.drain(reason);
      },
      stop: (reason) => {
        stopped.add(name);
        record({ stopped: { at: new Date(now()).toISOString(), why: reason } });
        input.onStopped?.(name, reason);
        if (heirs(name).length === 0) input.stop(reason);
      },
      onAway: (isAway) => input.onAway?.(name, isAway),
      ...(sessionHeader === undefined ? {} : { sessionHeader }),
      ...(input.fetch === undefined ? {} : { fetch: input.fetch }),
    });
    guards.set(name, guard);
    return { name, concurrency, share, config: plan.configure(guard.fetch) };
  });

  const lost = plans.find(({ name }) => stopped.has(name) && heirs(name).length === 0);
  if (lost !== undefined) input.drain(`${lost.name} is stopped: ${why(lost.name)}`);

  /** Where the residents of a backend that takes none any more think meanwhile. */
  const guests = new Map<string, string>();
  const least = (among: readonly Backend[], placed: Iterable<string>) => {
    const count = new Map<string, number>();
    for (const name of placed) count.set(name, (count.get(name) ?? 0) + 1);
    const load = (one: Backend) => ((count.get(one.name) ?? 0) + 1) / one.share;
    return among.reduce((best, one) => (load(one) < load(best) ? one : best));
  };
  const byName = (name: string | undefined) => backends.find((one) => one.name === name);
  const heirsOf = ({ name }: Backend) =>
    backends.filter((one) => one.name !== name && open(one.name));
  const settle = (residentId: string): Backend => {
    const able = backends.filter((one) => open(one.name));
    const home = least(able.length === 0 ? backends : able, Object.values(kept.homes));
    keep({ homes: { ...kept.homes, [residentId]: home.name } });
    return home;
  };

  /** The backend a resident's next wake runs on. */
  const of = (residentId: string): Backend => {
    const home = byName(kept.homes[residentId]) ?? settle(residentId);
    if (open(home.name)) return home;
    const guest = byName(guests.get(residentId));
    if (guest !== undefined && open(guest.name)) return guest;
    const others = heirsOf(home);
    if (others.length === 0) return home;
    const next = least(others, [...Object.values(kept.homes), ...guests.values()]);
    guests.set(residentId, next.name);
    return next;
  };
  const routed = new Set(plans.filter((one) => one.routesItself === true).map(({ name }) => name));
  /** Until when a gateway is asked no question that the town's clock would wait for. */
  let questionsRest = 0;
  /**
   * The client of one wake, and the limits of the backend it is on: it stays where it began, waits
   * there for a rest to end, off the wake's time, and goes elsewhere only from a backend that was
   * stopped, with the very request it would not answer. What is too long for the others is answered
   * once as too long, so that the wake folds its conversation to their size and asks again.
   */
  const wakeOn = (
    began: Backend,
    /** The clock waits for the answer: rather none now than a wait. It is asked again later. */
    holdsClock = false,
  ): Pick<ResidentDriverConfig, 'client' | 'limitsNow'> => {
    let at = began;
    let folded = false;
    const limitsOf = ({ config }: Backend) => ({
      compactTokens: config.compactTokens ?? DEFAULT_COMPACT_TOKENS,
      hardLimitTokens: config.hardLimitTokens ?? DEFAULT_HARD_LIMIT_TOKENS,
    });
    /** Who takes this request from a backend that was stopped or is closed; undefined: nobody. */
    const instead = (request: ChatCompletionRequest) => {
      const size = estimateRequestTokens(request.messages, request.tools);
      const others = heirsOf(at);
      const roomy = others.filter((one) => size < limitsOf(one).hardLimitTokens);
      if (roomy.length > 0) return least(roomy, guests.values());
      if (others.length > 0 && !folded && request.admission?.priority !== 'background') {
        folded = true;
        throw new ChatCompletionError(
          `too long for ${others.map(({ name }) => name).join(', ')}: about ${size} tokens`,
          false,
          undefined,
          1,
          true,
        );
      }
      // Past its line, but better asked than lost; the wake ends on it.
      return others[0];
    };
    const client: ChatCompletionClient = {
      url: began.config.client.url,
      complete: async (request) => {
        for (let times = 1; ; ) {
          if (stopped.has(at.name) || isClosed(at.name)) at = instead(request) ?? at;
          const wait = async (until: number | Promise<void>) => {
            request.admission?.waiting?.(true);
            try {
              await (typeof until === 'number' ? sleep(until, request.signal) : until);
            } finally {
              request.admission?.waiting?.(false);
            }
            request.signal?.throwIfAborted();
          };
          const until = stopped.has(at.name) ? undefined : rests(at.name);
          if (until !== undefined) {
            await wait(until - now());
            continue;
          }
          const answered = await guards
            .get(at.name)!
            .admit(estimateRequestTokens(request.messages, request.tools), wait);
          // What it said while this one waited for its turn.
          if (stopped.has(at.name) || rests(at.name) !== undefined) {
            answered(0);
            continue;
          }
          const { admission } = request;
          const isRouted = routed.has(at.name);
          if (isRouted && holdsClock && questionsRest > now()) {
            answered(0);
            throw new Error('the gateway asked for time');
          }
          const usedMs = admission?.usedMs?.();
          const isBack = isRouted ? admission?.setsOut?.() : undefined;
          try {
            const result = await at.config.client.complete({ ...request, model: at.config.model });
            isBack?.(true);
            answered(result.usage && result.usage.promptTokens + result.usage.completionTokens);
            return result;
          } catch (error) {
            isBack?.(false);
            // (Too long is too long, whatever the status: that one is folded, not waited for.)
            if (
              isRouted &&
              error instanceof ChatCompletionError &&
              !error.contextOverflow &&
              mayPass(error.status)
            ) {
              answered(error.status === 429 ? 0 : undefined);
              request.signal?.throwIfAborted();
              const waitMs =
                error.retryAfterMs ?? Math.min(AGAIN_MS * 2 ** (times - 1), LONGEST_AGAIN_MS);
              input.onRequestWaits?.(at.name, {
                ...(request.sessionId === undefined ? {} : { session: request.sessionId }),
                times,
                waitMs,
                error: error.message,
              });
              if (holdsClock) {
                questionsRest = now() + waitMs;
                throw error;
              }
              times += 1;
              await wait(waitMs);
              continue;
            }
            const refused = error instanceof ChatCompletionError && error.status === 429;
            answered(refused ? 0 : undefined);
            if (request.signal?.aborted) throw error;
            // Limited, or lost on the way: asked again here once it has rested, off the wake's time.
            if (refused) {
              if (usedMs !== undefined) admission?.giveBack?.(admission.usedMs!() - usedMs);
              continue;
            }
            // Its own failure, or nobody is left to ask.
            if (!stopped.has(at.name) || heirsOf(at).length === 0) throw error;
          }
        }
      },
    };
    return { client, limitsNow: () => limitsOf(at) };
  };

  return {
    backends,
    /** Writes down what was counted since the last time; whoever ends a run calls it. */
    save: write,
    /**
     * Shares the residents out before a run: whoever's backend is gone, or holds more than the list
     * gives it now, gets a home; everybody else stays where their conversation is.
     */
    settle: (residentIds: readonly string[]) => {
      const shares = backends.reduce((sum, one) => sum + one.share, 0);
      const count = new Map<string, number>();
      const homes: Record<string, string> = {};
      for (const id of residentIds) {
        const home = byName(kept.homes[id]);
        if (home === undefined) continue;
        const held = count.get(home.name) ?? 0;
        if (held >= Math.ceil((residentIds.length * home.share) / shares)) continue;
        count.set(home.name, held + 1);
        homes[id] = home.name;
      }
      keep({ homes });
      for (const id of residentIds) if (homes[id] === undefined) settle(id);
    },
    of,
    /** The settings of a resident's next wake. */
    configOf: (residentId: string): ResidentDriverConfig => {
      const began = of(residentId);
      return guards.size === 0 ? began.config : { ...began.config, ...wakeOn(began) };
    },
    /** The settings for questions no resident asks. */
    any: (): ResidentDriverConfig => {
      const able = backends.filter((one) => open(one.name));
      const one = least(able.length === 0 ? backends : able, []);
      return guards.size === 0 ? one.config : { ...one.config, ...wakeOn(one, true) };
    },
    usage: () =>
      Object.fromEntries(
        [...guards].map(([name, guard]) => {
          const usage = guard.usage();
          return [name, { ...usage, totalTokens: tokensOf(usage) }];
        }),
      ),
  };
}
