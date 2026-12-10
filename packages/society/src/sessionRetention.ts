import { registerTableIndex } from '@aivilization/sim-core';

/**
 * A session table holds live sessions plus each resident's most recent finished one. When a
 * resident starts the next session, their finished ones leave the table: the journal keeps the
 * history, and nothing settles against a finished session except where `retain` says so.
 *
 * The table is keyed by session id; retirement is per resident. `byActor` indexes the table once
 * per table object (a fresh table is a fresh index), so a start looks up that resident's session
 * ids instead of scanning every resident's sessions in town. A commit draft that writes a table
 * in place evicts its index (`registerTableIndex`), so the index always matches the entries.
 */
const byActor = registerTableIndex(new WeakMap<object, ReadonlyMap<string, readonly string[]>>());

function indexOf(sessions: object): ReadonlyMap<string, readonly string[]> {
  const cached = byActor.get(sessions);
  if (cached !== undefined) return cached;
  const grouped = new Map<string, string[]>();
  for (const [id, s] of Object.entries(sessions) as [string, { readonly actorId: string }][]) {
    const ids = grouped.get(s.actorId);
    if (ids === undefined) grouped.set(s.actorId, [id]);
    else ids.push(id);
  }
  byActor.set(sessions, grouped);
  return grouped;
}

/** The session ids the table holds for one resident, or an empty list. */
export function sessionIdsOf(
  sessions: Readonly<Record<string, { readonly actorId: string }>>,
  actorId: string,
): readonly string[] {
  return indexOf(sessions).get(actorId) ?? [];
}

export function retireFinishedSessions<
  T extends { readonly actorId: string; readonly status: string },
>(
  sessions: Readonly<Record<string, T>>,
  actorId: string,
  retain: (id: string) => boolean = () => false,
  writable: (table: Readonly<Record<string, T>>) => Record<string, T> = (table) => ({ ...table }),
): Readonly<Record<string, T>> {
  let next: Record<string, T> | undefined;
  for (const id of sessionIdsOf(sessions, actorId)) {
    const s = sessions[id];
    if (s !== undefined && s.status !== 'active' && !retain(id)) {
      next ??= writable(sessions);
      delete next[id];
    }
  }
  return next ?? sessions;
}
