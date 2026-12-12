/**
 * Copy-on-write drafts for keyed entity tables (RFC W1 D15, W2a D15(f)).
 *
 * State is plain JSON-shaped objects: tables are ordinary records keyed by entity id, so
 * `structuredClone`, `JSON.stringify` and snapshot bytes see exactly what a reducer wrote. A pure
 * reducer that changes one entry must not write into a table another state still holds, so the
 * naive form copies the whole table (`{ ...table, [id]: next }`): O(population) per event.
 *
 * A draft belongs to one commit. The first write to a table copies it once and the draft owns the
 * copy; every later write in the same commit goes into that copy. The state the commit started
 * from is never written, so a rejected commit discards its draft and leaves the previous state,
 * snapshots and journal bytes exactly as they were. The draft lives beside the state, never inside
 * it: no field is added to a table or to a snapshot, and reads keep using the ordinary tables.
 *
 * Ownership is tracked by table identity, not by a slice name. A reducer that replaces a whole
 * table with a fresh object hands the draft a new identity; the next write copies that object and
 * never writes back into the earlier copy the draft still remembered.
 *
 * Key order is part of snapshot bytes. Writing `table[id] = value` into an owned copy produces the
 * same key order as `{ ...table, [id]: value }` (an existing key keeps its place, a new key goes
 * last), and deleting from the copy matches deleting from a spread, so a draft changes only how
 * many copies are made, never the resulting objects.
 *
 * Domain packages below the world use these primitives for their own nested tables (a study or
 * rest session table, a per-resident index), so one draft covers every table one commit writes.
 *
 * Derived indexes keyed by table identity (`WeakMap<table, index>`) assume a table object never
 * changes. A table handed out for an in-place write is therefore evicted from every registered
 * index (`registerTableIndex`) at that moment, and the next reader rebuilds it from the current
 * entries.
 *
 * No I/O, no clock, no randomness: a draft is a plain in-memory map scoped to one synchronous
 * commit.
 */

export type ProjectionDraft = {
  /** The table object this draft currently owns for a slice name, for diagnostics and reads. */
  readonly tables: Map<string, Record<string, unknown>>;
  /** The copy made for one source table, so a later writer of the same source reuses it. */
  readonly copies: WeakMap<object, Record<string, unknown>>;
  /** Every table object this draft made writable. */
  readonly owned: WeakSet<object>;
  /**
   * `scale-engine-v2` E1 (RFC W4 §10): a commit lineage's tables, owned across commits. A table of
   * one of `keys` that the lineage made (by an earlier commit's first copy) is written in place;
   * a first copy of such a table joins the lineage. Absent: every draft copies on first write.
   */
  readonly lineage?: LineageTables;
  /**
   * `scale-engine-v3` E3 (RFC W5 §7.1): a throwaway draft (a preview or a decision's trial apply,
   * never a commit) whose first write to a table makes an overlay of it instead of a copy. See
   * `overlayTable`: the same entries, key order and reads, at the cost of the entries written.
   */
  readonly overlay?: boolean;
};

/**
 * The tables one chain of committed states owns across commits (E1). Only the journal holds one,
 * for the chain it commits or replays in order; a state it has superseded shares these tables with
 * the newer state, so a reader must read the journal's current state, never a superseded one.
 */
export type LineageTables = {
  readonly owned: WeakSet<object>;
  /** The slice names written in place (the hot per-resident tables). */
  readonly keys: ReadonlySet<string>;
};

/** A new lineage table set for `keys`. */
export function createLineageTables(keys: readonly string[]): LineageTables {
  return { owned: new WeakSet(), keys: new Set(keys) };
}

const stack: ProjectionDraft[] = [];
const writableStack: WeakSet<object>[] = [];
const indexes = new Set<WeakMap<object, unknown>>();

/**
 * Registers a derived index keyed by table identity. Whenever a draft hands a table out for an
 * in-place write, that table's entry is dropped from every registered index.
 */
export function registerTableIndex<K extends object, V>(index: WeakMap<K, V>): WeakMap<K, V> {
  indexes.add(index);
  return index;
}

/**
 * W5.F (RFC W5 §7.1): an index derived from a keyed table and kept current by difference instead
 * of rebuilt. Entries are replaced, never changed in place, so a new table is compared entry by
 * entry (the same object is skipped) and only changed entries are removed and added again: O(N)
 * identity checks and O(changed) index work, where a rebuild walks and regroups every entry.
 *
 * One follower per `family` follows the table of that family read last; a table written in place
 * is compared again before its next read (the freshness mark is a registered table index). The
 * index must not depend on visiting order (counts and sets), and its value is read at once: it
 * follows the next table its family reads.
 */
export function differenceIndex<V, D>(spec: {
  readonly create: () => D;
  readonly add: (index: D, id: string, value: V) => void;
  readonly remove: (index: D, id: string, value: V) => void;
}): (table: Readonly<Record<string, V>>, family?: string) => D {
  type Follower = { table: object | undefined; entries: Map<string, V>; index: D };
  const followers = new Map<string, Follower>();
  const fresh = registerTableIndex(new WeakMap<object, string>());
  return (table, family = '') => {
    let follower = followers.get(family);
    if (follower === undefined) {
      follower = { table: undefined, entries: new Map(), index: spec.create() };
      followers.set(family, follower);
    }
    if (follower.table === table && fresh.get(table) === family) return follower.index;
    const { entries, index } = follower;
    let size = 0;
    for (const id of Object.keys(table)) {
      size += 1;
      const value = table[id] as V;
      const before = entries.get(id);
      if (before === value) continue;
      if (before !== undefined) spec.remove(index, id, before);
      spec.add(index, id, value);
      entries.set(id, value);
    }
    if (entries.size !== size)
      for (const [id, value] of entries)
        if (!Object.hasOwn(table, id)) {
          spec.remove(index, id, value);
          entries.delete(id);
        }
    follower.table = table;
    fresh.set(table, family);
    return index;
  };
}

function writableInPlace<T extends object>(table: T): T {
  for (const index of indexes) index.delete(table);
  return table;
}

/**
 * A table its owner writes in place outside `cowRecord` (a batch's own table): every registered
 * index of it is evicted, so the next reader derives it again from the current entries.
 */
export function tableWrittenInPlace<T extends object>(table: T): T {
  return writableInPlace(table);
}

/**
 * A new, inactive draft. `withProjectionDraft` makes it the one writers see. A draft without a
 * lineage made inside `withOverlayDrafts(true, …)` is an overlay draft (E3); a lineage draft (the
 * journal's) never is.
 */
export function createProjectionDraft(lineage?: LineageTables): ProjectionDraft {
  const overlay = lineage === undefined && overlayScope.at(-1) === true;
  return {
    tables: new Map(),
    copies: new WeakMap(),
    owned: new WeakSet(),
    ...(lineage === undefined ? {} : { lineage }),
    ...(overlay ? { overlay } : {}),
  };
}

/** Opens a commit's draft. Nested commits get their own draft and restore the outer. */
export function beginProjectionDraft(): ProjectionDraft {
  const draft = createProjectionDraft();
  stack.push(draft);
  return draft;
}

const overlayScope: boolean[] = [];
/**
 * `scale-engine-v3` E3 (RFC W5 §7.1): runs `run` with drafts made inside it overlay drafts (`on`)
 * or copying drafts (`!on`). The runtime turns it on around the work that only reads its result (a
 * command's decision, the preview of its effects) and the journal turns it off around a commit, so
 * a committed state never holds an overlay.
 */
export function withOverlayDrafts<T>(on: boolean, run: () => T): T {
  overlayScope.push(on);
  try {
    return run();
  } finally {
    overlayScope.pop();
  }
}

/** Whether drafts made now are overlay drafts. */
export function overlayDraftsOn(): boolean {
  return overlayScope.at(-1) === true;
}

const DELETED: unique symbol = Symbol('deleted');
type Overlay = {
  readonly base: Readonly<Record<string, unknown>>;
  /** The entries written or removed since the overlay was made, newest value per key. */
  readonly current: Map<string, unknown>;
  /** Every write and removal in order, replayed onto a copy when the overlay is enumerated. */
  readonly log: (readonly [string, unknown])[];
  materialized: Record<string, unknown> | undefined;
};
const overlays = new WeakMap<object, Overlay>();
const own = (o: Overlay, key: string) =>
  o.current.has(key) ? o.current.get(key) !== DELETED : Object.hasOwn(o.base, key);
/** The plain table the overlay stands for: `{ ...base }` with every logged write replayed. */
function materialize(o: Overlay): Record<string, unknown> {
  if (o.materialized === undefined) {
    const table: Record<string, unknown> = { ...o.base };
    for (const [key, value] of o.log)
      if (value === DELETED) delete table[key];
      else table[key] = value;
    o.materialized = table;
  }
  return o.materialized;
}
const OVERLAY_HANDLER: ProxyHandler<Record<string, unknown>> = {
  get(target, key): unknown {
    const o = overlays.get(target)!;
    // Anything the table does not own is read from the (empty) target: its prototype's members.
    const inherited = () => (target as Record<PropertyKey, unknown>)[key];
    if (typeof key !== 'string') return inherited();
    if (o.materialized !== undefined)
      return Object.hasOwn(o.materialized, key) ? o.materialized[key] : inherited();
    if (o.current.has(key)) {
      const value = o.current.get(key);
      return value === DELETED ? inherited() : value;
    }
    return Object.hasOwn(o.base, key) ? o.base[key] : inherited();
  },
  set(target, key, value) {
    const o = overlays.get(target)!;
    if (typeof key !== 'string') return false;
    // `current` and `log` keep every write after materializing too (`overlayWrittenKeys`,
    // `overlayChanges`); the log is replayed only once, when the copy is made.
    o.current.set(key, value);
    o.log.push([key, value]);
    if (o.materialized !== undefined) o.materialized[key] = value;
    return true;
  },
  deleteProperty(target, key) {
    const o = overlays.get(target)!;
    if (typeof key !== 'string') return true;
    if (o.materialized !== undefined) {
      if (Object.hasOwn(o.materialized, key)) {
        o.current.set(key, DELETED);
        o.log.push([key, DELETED]);
      }
      delete o.materialized[key];
    } else if (own(o, key)) {
      o.current.set(key, DELETED);
      o.log.push([key, DELETED]);
    }
    return true;
  },
  defineProperty(target, key, descriptor) {
    if (typeof key !== 'string' || !('value' in descriptor)) return false;
    return OVERLAY_HANDLER.set!(target, key, descriptor.value, target);
  },
  has(target, key) {
    const o = overlays.get(target)!;
    if (typeof key !== 'string') return Reflect.has(target, key);
    if (o.materialized !== undefined) return key in o.materialized;
    return own(o, key) || Reflect.has(target, key);
  },
  getOwnPropertyDescriptor(target, key) {
    const o = overlays.get(target)!;
    if (typeof key !== 'string') return undefined;
    if (o.materialized !== undefined) return Reflect.getOwnPropertyDescriptor(o.materialized, key);
    if (!own(o, key)) return undefined;
    const value = o.current.has(key) ? o.current.get(key) : o.base[key];
    return { value, writable: true, enumerable: true, configurable: true };
  },
  ownKeys(target) {
    return Reflect.ownKeys(materialize(overlays.get(target)!));
  },
};

/**
 * `scale-engine-v3` E3: a writable table that reads as `{ ...base }` with the writes made to it,
 * without copying `base`. Entries are written into and read from a small change set; enumerating
 * the table (keys, values, spread, JSON) materializes the copy once, replaying the writes in order,
 * so key order is exactly the copy's. `base` must not change while the overlay is in use: overlays
 * belong to throwaway drafts, which end before the next commit writes a lineage table in place.
 */
/**
 * The keys written into `table` since it was made as an overlay of `base`, or `undefined` when it
 * is not an overlay made directly over `base` (then the caller compares the whole table).
 */
export function overlayWrittenKeys(
  table: Readonly<Record<string, unknown>>,
  base: Readonly<Record<string, unknown>>,
): readonly string[] | undefined {
  const target = overlayTargets.get(table);
  const o = target === undefined ? undefined : overlays.get(target);
  return o === undefined || o.base !== base ? undefined : [...o.current.keys()];
}
const overlayTargets = new WeakMap<object, object>();

/**
 * Every write and removal made to the overlay `table`, in order (`undefined` for a removal): the
 * changes that turn its base into it. Throws for a table that is not an overlay.
 */
export function overlayChanges<T>(
  table: Readonly<Record<string, T>>,
): readonly { readonly id: string; readonly value: T | undefined }[] {
  const target = overlayTargets.get(table);
  const o = target === undefined ? undefined : overlays.get(target);
  if (o === undefined) throw new Error('not-an-overlay');
  return o.log.map(([id, value]) => ({
    id,
    value: value === DELETED ? undefined : (value as T),
  }));
}

export function overlayTable<T>(base: Readonly<Record<string, T>>): Record<string, T> {
  const target: Record<string, unknown> = {};
  const proxy = new Proxy(target, OVERLAY_HANDLER);
  const o: Overlay = { base, current: new Map(), log: [], materialized: undefined };
  overlays.set(target, o);
  overlayTargets.set(proxy, target);
  return proxy as Record<string, T>;
}

/** Closes the draft. Called from `finally`, so a rejected commit drops it without touching state. */
export function endProjectionDraft(draft: ProjectionDraft): void {
  const index = stack.lastIndexOf(draft);
  if (index >= 0) stack.splice(index, 1);
}

/**
 * Runs `run` with an existing draft visible to writers. One commit applied as several ordered
 * packets keeps one draft across them: a table the first packet copied is written in place by the
 * next, instead of being copied once per packet. Between packets the draft is not visible, so
 * read-only previews and validators that run there copy as they always did.
 */
export function withProjectionDraft<T>(draft: ProjectionDraft, run: () => T): T {
  stack.push(draft);
  try {
    return run();
  } finally {
    endProjectionDraft(draft);
  }
}

/** Whether a commit draft is open (used by batch writers that must keep one table identity). */
export function hasProjectionDraft(): boolean {
  return stack.length > 0;
}

/** Runs `run` with no draft visible (a narrowed view must copy only its own entries). */
export function withoutProjectionDraft<T>(run: () => T): T {
  const saved = stack.splice(0, stack.length);
  const savedWritable = writableStack.splice(0, writableStack.length);
  try {
    return run();
  } finally {
    stack.push(...saved);
    writableStack.push(...savedWritable);
  }
}

/**
 * Runs `run` with tables this advance already owns writable in place. The first `cowRecord` of a
 * table copies it and adds the copy; later steps that start from that result reuse it instead of
 * copying the whole table again. Only a linear sequence of steps may share this set (death probes
 * branch from one pre-step state and keep their own copies).
 */
export function withWritableTables<T>(owned: WeakSet<object> | undefined, run: () => T): T {
  if (owned === undefined) return run();
  writableStack.push(owned);
  try {
    return run();
  } finally {
    writableStack.pop();
  }
}

/**
 * The commit's writable copy of one table.
 *
 * - a table an outer advance already owns is returned as is;
 * - a source this draft already copied returns the same copy, so two writers that both read the
 *   pre-event table share one table;
 * - any other source (a first touch, or a table another reducer replaced wholesale) is copied
 *   from *that* source, so no earlier copy is written back over the new identity.
 *
 * Without an open draft it is a plain copy, exactly the naive `{ ...source }`. Inside
 * `withWritableTables`, a copy also joins the advance's owned set, so the next step of the same
 * advance writes it in place instead of copying it again.
 */
export function cowRecord<T>(key: string, source: Readonly<Record<string, T>>): Record<string, T> {
  const owned = writableStack.at(-1);
  if (owned?.has(source)) return writableInPlace(source as Record<string, T>);
  const draft = stack.at(-1);
  if (draft === undefined) return { ...source };
  if (draft.owned.has(source)) return writableInPlace(source as Record<string, T>);
  // E1: a lineage table of an in-place slice is written in place across commits.
  const lineage =
    draft.lineage !== undefined && draft.lineage.keys.has(key) ? draft.lineage : undefined;
  if (lineage?.owned.has(source)) {
    draft.tables.set(key, source);
    return writableInPlace(source as Record<string, T>);
  }
  const cached = draft.copies.get(source) as Record<string, T> | undefined;
  if (cached !== undefined) {
    draft.tables.set(key, cached);
    return writableInPlace(cached);
  }
  const copy: Record<string, T> = draft.overlay ? overlayTable(source) : { ...source };
  draft.copies.set(source, copy);
  draft.owned.add(copy);
  draft.tables.set(key, copy);
  // A linear advance (`withWritableTables`) keeps the copy for its later steps as well.
  owned?.add(copy);
  lineage?.owned.add(copy);
  return copy;
}

/** `cowRecord` plus one assignment, for the common one-entity update. */
export function cowSet<T>(
  key: string,
  source: Readonly<Record<string, T>>,
  id: string,
  value: T,
): Record<string, T> {
  const table = cowRecord(key, source);
  table[id] = value;
  return table;
}
