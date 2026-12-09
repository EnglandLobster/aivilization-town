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
 * No I/O, no clock, no randomness: the draft is a plain in-memory map scoped to one synchronous
 * commit.
 */

export type ProjectionDraft = { readonly tables: Map<string, Record<string, unknown>> };

const stack: ProjectionDraft[] = [];
const writableStack: WeakSet<object>[] = [];

/** Opens a commit's draft. Nested commits (none today) get their own draft and restore the outer. */
export function beginProjectionDraft(): ProjectionDraft {
  const draft: ProjectionDraft = { tables: new Map() };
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

/** The commit's copy of one table, cloned from `source` on first touch and reused after that. */
export function cowRecord<T>(key: string, source: Readonly<Record<string, T>>): Record<string, T> {
  const owned = writableStack.at(-1);
  if (owned?.has(source)) return source;
  const draft = stack.at(-1);
  if (draft === undefined) return { ...source };
  const current = draft.tables.get(key) as Record<string, T> | undefined;
  if (current !== undefined) return current;
  const copy: Record<string, T> = { ...source };
  draft.tables.set(key, copy);
  owned?.add(copy);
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
