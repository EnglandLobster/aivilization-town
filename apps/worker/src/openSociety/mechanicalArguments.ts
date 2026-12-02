import { personallyControls } from '@aivilization/authority';
import type { OpenSocietyState } from './types';
import { ToolRefusal } from './arguments';
import { digest } from './jsonCommitments';

/**
 * Arguments the system fills when a resident leaves them out, because filling them involves no
 * choice: a fresh ID for a new record, and the current revision of a resource the caller acts on
 * as its own (where a revision only guards against the caller's own stale read). A call that gives
 * them is untouched. What, how much, where, with whom, at what price and for how long stay the
 * resident's to say; a revision that is consent to someone else's exact terms stays required (the
 * classification is in specs/RESIDENT_AGENT_HARNESS_ROUND.md).
 */
type Args = Readonly<Record<string, unknown>>;
/** The current revision, or undefined when the resource is missing or not the caller's own. */
type Lookup = (s: OpenSocietyState, id: string, actorId: string, args: Args) => number | undefined;
type CurrentRevision = {
  /** The argument naming the resource; while it is absent the capability chooses the resource. */
  readonly by: string;
  /** What the caller must own for the revision to be left out, for the refusal. */
  readonly own: string;
  readonly lookup: Lookup;
};

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const has = <T>(record: Readonly<Record<string, T>> | undefined, id: string) =>
  record && Object.hasOwn(record, id) ? record[id] : undefined;

const ownStock: Lookup = (s, id, actorId) => {
  const stock = has(s.world.materials?.stocks, id);
  return stock && personallyControls(stock, actorId) ? stock.revision : undefined;
};
/** A finite source is nobody's offer: its revision only tracks what is left. */
const source: Lookup = (s, id) => {
  const found = has(s.world.materials?.extraction?.sources, id);
  if (!found) throw new ToolRefusal('material-source-not-found');
  return found.revision;
};
/** A batch's terms are fixed when it is made; its revision only tracks progress and who works. */
const listedWork: Lookup = (s, id, actorId) => {
  const job = has(s.world.materials?.productions, id);
  return job?.workers.includes(actorId) ? job.revision : undefined;
};

const stock = (by: string): CurrentRevision => ({ by, own: 'stock', lookup: ownStock });
export const CURRENT_REVISIONS: Readonly<
  Record<string, Readonly<Record<string, CurrentRevision>>>
> = {
  'production.gather': {
    expectedRevision: stock('stockId'),
    sourceRevision: { by: 'sourceId', own: 'source', lookup: source },
  },
  'production.create': { expectedRevision: stock('stockId') },
  'production.start': {
    expectedRevision: { by: 'id', own: 'batch you are listed to work on', lookup: listedWork },
  },
  'stocks.deposit': { expectedRevision: stock('id') },
};

/** Capabilities that make a new record, and the prefix of the ID made when the caller leaves it out. */
export const FRESH_IDS: Readonly<Record<string, string>> = {
  'production.gather': 'gather',
  'production.create': 'batch',
  'stocks.create': 'stock',
  'offers.publish': 'offer',
  'orders.create': 'order',
  'payments.request': 'payment',
  'deposits.lock': 'deposit',
  'schedule.plan': 'plan',
  'schedule.remind': 'reminder',
};
/** Stable for the request, so a retried call makes the same ID. */
export function freshId(prefix: string, actorId: string, requestId: string) {
  return `${prefix}-${digest([actorId, requestId]).slice(0, 12)}`;
}

/** Fill the current revisions a call left out, against `s` (the state the call acts on). */
export function withCurrentRevisions(
  s: OpenSocietyState,
  actorId: string,
  name: string,
  args: Args,
): { readonly args: Args; readonly filled: Readonly<Record<string, number>> } {
  const filled: Record<string, number> = {};
  for (const [argument, entry] of Object.entries(CURRENT_REVISIONS[name] ?? {})) {
    if (args[argument] !== undefined || args[entry.by] === undefined) continue;
    const revision = entry.lookup(s, str(args[entry.by]), actorId, args);
    if (revision === undefined)
      throw new ToolRefusal(
        `${argument}-required: it may be left out only for your own ${entry.own}; read it and give its revision`,
      );
    filled[argument] = revision;
  }
  return Object.keys(filled).length ? { args: { ...args, ...filled }, filled } : { args, filled };
}

/** Every mechanical argument of a call: a fresh ID, then current revisions. */
export function withMechanicalArguments(
  s: OpenSocietyState,
  actorId: string,
  name: string,
  args: Args,
  requestId: string,
): { readonly args: Args; readonly filled: Readonly<Record<string, unknown>> } {
  const prefix = FRESH_IDS[name];
  const id =
    prefix !== undefined && args.id === undefined ? freshId(prefix, actorId, requestId) : '';
  const revisions = withCurrentRevisions(s, actorId, name, id ? { ...args, id } : args);
  const filled = { ...(id ? { id } : {}), ...revisions.filled };
  return { args: revisions.args, filled };
}

/** The result names what the system filled in, so the resident can refer to it later. */
export function withFilled(data: unknown, filled: Readonly<Record<string, unknown>>): unknown {
  if (!Object.keys(filled).length) return data;
  if (data !== null && typeof data === 'object' && !Array.isArray(data)) {
    const own = (data as { filled?: unknown }).filled;
    return {
      ...data,
      filled: { ...filled, ...(own !== null && typeof own === 'object' ? own : {}) },
    };
  }
  return { result: data, filled };
}
