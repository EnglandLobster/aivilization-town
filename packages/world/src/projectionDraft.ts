/**
 * Per-commit copy-on-write for the world projection's entity tables (RFC W1 D15).
 *
 * A commit applies many events to one projection. Without a draft every event clones the full
 * table it touches (agents, enterprises, mood, activity reservations, ...), so one resident's turn
 * costs O(population). A draft belongs to one commit: the first touch of a table copies it once,
 * every later event in the same commit writes into that copy, and the commit drops the draft. The
 * committed projection a later commit starts from is never mutated, so a rejected commit discards
 * its draft and leaves the previous state, snapshots and journal bytes exactly as they were.
 *
 * The draft lives beside the state, never inside it: no field is added to a projection or to a
 * snapshot, and reads keep using the ordinary tables.
 *
 * Ownership is tracked by table identity, not only by a slice name. A reducer that replaces a
 * whole table with a fresh object (a spread of the previous table, an import, a normalization)
 * hands the draft a new identity; the next write must copy that object, never write back into the
 * earlier copy the draft still remembered. Keying by identity keeps both the batch amortisation
 * (one clone per table per commit) and the "other reducer replaced the table" case correct.
 *
 * No I/O, no clock, no randomness: the draft is a plain in-memory map scoped to one synchronous
 * commit.
 */

export type ProjectionDraft = {
  /** The table object this draft currently owns for a slice name, for diagnostics and reads. */
  readonly tables: Map<string, Record<string, unknown>>;
  /** The copy made for one source table, so a later writer of the same source reuses it. */
  readonly copies: WeakMap<object, Record<string, unknown>>;
  /** Every table object this draft made writable. */
  readonly owned: WeakSet<object>;
};

const stack: ProjectionDraft[] = [];
const writableStack: WeakSet<object>[] = [];

/** Opens a commit's draft. Nested commits (none today) get their own draft and restore the outer. */
export function beginProjectionDraft(): ProjectionDraft {
  const draft: ProjectionDraft = {
    tables: new Map(),
    copies: new WeakMap(),
    owned: new WeakSet(),
  };
  stack.push(draft);
  return draft;
}

/** Closes the draft. Called from `finally`, so a rejected commit drops it without touching state. */
export function endProjectionDraft(draft: ProjectionDraft): void {
  const index = stack.lastIndexOf(draft);
  if (index >= 0) stack.splice(index, 1);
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
 */
export function cowRecord<T>(key: string, source: Readonly<Record<string, T>>): Record<string, T> {
  const owned = writableStack.at(-1);
  if (owned?.has(source)) return source;
  const draft = stack.at(-1);
  if (draft === undefined) return { ...source };
  if (draft.owned.has(source)) return source;
  const cached = draft.copies.get(source) as Record<string, T> | undefined;
  if (cached !== undefined) {
    draft.tables.set(key, cached);
    return cached;
  }
  const copy: Record<string, T> = { ...source };
  draft.copies.set(source, copy);
  draft.owned.add(copy);
  draft.tables.set(key, copy);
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
