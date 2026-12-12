import { differenceIndex } from '@aivilization/sim-core';

/**
 * A session table holds live sessions plus each resident's most recent finished one. When a
 * resident starts the next session, their finished ones leave the table: the journal keeps the
 * history, and nothing settles against a finished session except where `retain` says so.
 *
 * The table is keyed by session id; retirement is per resident. `byActor` groups the table's ids
 * by resident and is kept current by difference (`differenceIndex`, W5.F): a table written in
 * place, or the next table of the same `family` (study, rest, labour), moves only the changed
 * sessions, so a start looks up that resident's ids instead of regrouping every session in town.
 * Which order the ids are visited in does not matter: retirement only deletes them.
 */
const byActor = differenceIndex<{ readonly actorId: string }, Map<string, Set<string>>>({
  create: () => new Map(),
  add: (index, id, session) => {
    const ids = index.get(session.actorId);
    if (ids === undefined) index.set(session.actorId, new Set([id]));
    else ids.add(id);
  },
  remove: (index, id, session) => {
    const ids = index.get(session.actorId);
    ids?.delete(id);
    if (ids?.size === 0) index.delete(session.actorId);
  },
});

/** The session ids the table holds for one resident, or an empty list. */
export function sessionIdsOf(
  sessions: Readonly<Record<string, { readonly actorId: string }>>,
  actorId: string,
  family = 'sessions',
): readonly string[] {
  const ids = byActor(sessions, family).get(actorId);
  return ids === undefined ? [] : [...ids];
}

export function retireFinishedSessions<
  T extends { readonly actorId: string; readonly status: string },
>(
  sessions: Readonly<Record<string, T>>,
  actorId: string,
  retain: (id: string) => boolean = () => false,
  writable: (table: Readonly<Record<string, T>>) => Record<string, T> = (table) => ({ ...table }),
  /** Which table this is (`study`, `rest`, …): each family's index follows its own table. */
  family = 'sessions',
): Readonly<Record<string, T>> {
  let next: Record<string, T> | undefined;
  for (const id of sessionIdsOf(sessions, actorId, family)) {
    const s = sessions[id];
    if (s !== undefined && s.status !== 'active' && !retain(id)) {
      next ??= writable(sessions);
      delete next[id];
    }
  }
  return next ?? sessions;
}
