import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { OpenAiCompatibleFetch } from '@aivilization/llm';
import { replaceFileDurably } from './durableFile';
import type { ResidentDriverConfig } from './residentDriver';
import {
  createRunGuard,
  NO_USAGE,
  tokensOf,
  type MachineModels,
  type RunGuard,
  type RunUsage,
} from './runGuard';

/**
 * The model backends a run thinks on. One is a list of one: there is no other way to run.
 *
 * - A resident lives on one backend (`homes`, kept in the town directory across runs), so that its
 *   prefix cache holds their conversation. Homes are shared out by the slots each backend has.
 * - Each backend has its own guard (`runGuard.ts`): token limit, served model, refusals. One that
 *   refuses, answers as another model, reaches its limit or does not answer takes no request any
 *   more in this run; its residents think on the others from their next wake. The run ends only
 *   when none is left.
 */
export const BACKENDS_FILE = 'llm-backends.json';
/** One line per answer: which backend and machine, to whose session, how long, how many tokens. */
export const ANSWERS_FILE = 'llm-answers.jsonl';
/** With another backend to go to, this many failures in a row are enough. */
const SILENT_AFTER = 6;

/** One entry of the file `AIVILIZATION_LLM_BACKENDS` names. */
export type BackendSettings = {
  readonly name: string;
  readonly endpoint: string;
  /** The file holding the key; only its path is ever written down. */
  readonly keyFile: string;
  readonly model: string;
  readonly concurrency: number;
  readonly contextWindowTokens: number;
  readonly compactTokens: number;
  readonly hardLimitTokens: number;
  readonly maxTotalTokens: number;
  /**
   * Several machines behind this address: the header that names the one that answered, and the
   * exact model name each answers with. Without it the answer's name is `model` itself.
   */
  readonly machines?: MachineModels;
  /** Merged into every request to this backend, e.g. what only one's own server understands. */
  readonly extraBody?: Readonly<Record<string, unknown>>;
};
/** The optional ones are the objects. */
const FIELDS: Readonly<Record<keyof BackendSettings, 'text' | 'count' | 'object'>> = {
  name: 'text',
  endpoint: 'text',
  keyFile: 'text',
  model: 'text',
  concurrency: 'count',
  contextWindowTokens: 'count',
  compactTokens: 'count',
  hardLimitTokens: 'count',
  maxTotalTokens: 'count',
  extraBody: 'object',
  machines: 'object',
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
        kind === 'text'
          ? typeof given === 'string' && given !== ''
          : kind === 'count'
            ? Number.isSafeInteger(given) && (given as number) > 0
            : given === undefined ||
              (given !== null && typeof given === 'object' && !Array.isArray(given));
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
  AIVILIZATION_LLM_EXTRA_BODY: one.extraBody === undefined ? '' : JSON.stringify(one.extraBody),
  AIVILIZATION_RESIDENT_CONTEXT_WINDOW_TOKENS: String(one.contextWindowTokens),
  AIVILIZATION_RESIDENT_COMPACT_TOKENS: String(one.compactTokens),
  AIVILIZATION_RESIDENT_HARD_LIMIT_TOKENS: String(one.hardLimitTokens),
});

export type BackendPlan = {
  readonly name: string;
  readonly concurrency: number;
  readonly maxTotalTokens?: number;
  readonly servedModel?: string | MachineModels;
  /** The driver's settings, its requests sent through `fetch`. */
  readonly configure: (fetch: OpenAiCompatibleFetch | undefined) => ResidentDriverConfig;
};
export type Backend = {
  readonly name: string;
  readonly concurrency: number;
  readonly config: ResidentDriverConfig;
};
type Kept = {
  readonly homes: Readonly<Record<string, string>>;
  readonly backends: Readonly<
    Record<
      string,
      { readonly usage: RunUsage; readonly stopped?: { readonly at: string; readonly why: string } }
    >
  >;
};

export function openBackends(input: {
  readonly root: string;
  readonly plans: readonly BackendPlan[];
  /** No backend takes a new wake any more. */
  readonly drain: (reason: string) => void;
  /** No backend takes a request any more. */
  readonly stop: (reason: string) => void;
  readonly onStopped?: (name: string, reason: string) => void;
  readonly fetch?: OpenAiCompatibleFetch;
}) {
  const { plans } = input;
  const file = join(input.root, BACKENDS_FILE);
  let kept: Kept = existsSync(file)
    ? (JSON.parse(readFileSync(file, 'utf8')) as Kept)
    : { homes: {}, backends: {} };
  const keep = (change: Partial<Kept>) => {
    kept = { ...kept, ...change };
    replaceFileDurably(file, `${JSON.stringify(kept, null, 2)}\n`);
  };
  const stopped = new Set<string>();
  const full = new Set<string>();
  const takes = (name: string) => !stopped.has(name) && !full.has(name);
  const guards = new Map<string, RunGuard>();
  const backends = plans.map((plan): Backend => {
    const { name, concurrency, maxTotalTokens, servedModel } = plan;
    if (maxTotalTokens === undefined && servedModel === undefined)
      return { name, concurrency, config: plan.configure(input.fetch) };
    const { [name]: before } = kept.backends;
    const record = (entry: Kept['backends'][string]) =>
      keep({ backends: { ...kept.backends, [name]: entry } });
    const guard = createRunGuard({
      before: before?.usage ?? NO_USAGE,
      // A new run asks again: what stopped the last one is forgotten here.
      keep: (usage) =>
        record({
          usage,
          ...(stopped.has(name) ? { stopped: kept.backends[name]!.stopped! } : {}),
        }),
      concurrency,
      ...(maxTotalTokens === undefined ? {} : { maxTotalTokens }),
      ...(servedModel === undefined ? {} : { servedModel }),
      onAnswer: (answer) =>
        appendFileSync(
          join(input.root, ANSWERS_FILE),
          `${JSON.stringify({ backend: name, ...answer })}\n`,
        ),
      drain: (reason) => {
        full.add(name);
        if (!plans.some((one) => takes(one.name))) input.drain(reason);
      },
      stop: (reason) => {
        stopped.add(name);
        record({
          usage: kept.backends[name]?.usage ?? NO_USAGE,
          stopped: { at: new Date().toISOString(), why: reason },
        });
        input.onStopped?.(name, reason);
        if (plans.every((one) => stopped.has(one.name))) input.stop(reason);
        else if (!plans.some((one) => takes(one.name))) input.drain(reason);
      },
      failing: (inARow) => {
        if (inARow >= SILENT_AFTER && plans.some((one) => one.name !== name && takes(one.name)))
          guards.get(name)!.halt('not-answering');
      },
      ...(input.fetch === undefined ? {} : { fetch: input.fetch }),
    });
    guards.set(name, guard);
    return { name, concurrency, config: plan.configure(guard.fetch) };
  });

  /** Where the residents of a backend that takes none any more think meanwhile. */
  const guests = new Map<string, string>();
  const least = (among: readonly Backend[], placed: Iterable<string>) => {
    const count = new Map<string, number>();
    for (const name of placed) count.set(name, (count.get(name) ?? 0) + 1);
    const load = (one: Backend) => ((count.get(one.name) ?? 0) + 1) / one.concurrency;
    return among.reduce((best, one) => (load(one) < load(best) ? one : best));
  };
  const byName = (name: string | undefined) => backends.find((one) => one.name === name);
  const settle = (residentId: string): Backend => {
    const home = least(backends, Object.values(kept.homes));
    keep({ homes: { ...kept.homes, [residentId]: home.name } });
    return home;
  };

  return {
    backends,
    /**
     * Shares the residents out before a run: whoever's backend is gone, or holds more than its share
     * because another one came, gets a home; everybody else stays where their conversation is.
     */
    settle: (residentIds: readonly string[]) => {
      const slots = backends.reduce((sum, one) => sum + one.concurrency, 0);
      const count = new Map<string, number>();
      const homes: Record<string, string> = {};
      for (const id of residentIds) {
        const home = byName(kept.homes[id]);
        if (home === undefined) continue;
        const held = count.get(home.name) ?? 0;
        if (held >= Math.ceil((residentIds.length * home.concurrency) / slots)) continue;
        count.set(home.name, held + 1);
        homes[id] = home.name;
      }
      keep({ homes });
      for (const id of residentIds) if (homes[id] === undefined) settle(id);
    },
    /** The backend a resident's next wake runs on. */
    of: (residentId: string): Backend => {
      const home = byName(kept.homes[residentId]) ?? settle(residentId);
      if (takes(home.name)) return home;
      const guest = byName(guests.get(residentId));
      if (guest !== undefined && takes(guest.name)) return guest;
      const open = backends.filter((one) => takes(one.name));
      if (open.length === 0) return home;
      const next = least(open, [...Object.values(kept.homes), ...guests.values()]);
      guests.set(residentId, next.name);
      return next;
    },
    /** For questions no resident asks. */
    any: (): Backend => backends.find((one) => takes(one.name)) ?? backends[0]!,
    usage: () =>
      Object.fromEntries(
        [...guards].map(([name, guard]) => {
          const usage = guard.usage();
          return [name, { ...usage, totalTokens: tokensOf(usage) }];
        }),
      ),
  };
}
