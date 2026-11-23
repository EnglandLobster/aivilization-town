/**
 * A session table holds live sessions plus each resident's most recent finished one. When a
 * resident starts the next session, their finished ones leave the table: the journal keeps the
 * history, and nothing settles against a finished session except where `retain` says so.
 */
export function retireFinishedSessions<
  T extends { readonly actorId: string; readonly status: string },
>(
  sessions: Readonly<Record<string, T>>,
  actorId: string,
  retain: (id: string) => boolean = () => false,
): Readonly<Record<string, T>> {
  let next: Record<string, T> | undefined;
  for (const [id, s] of Object.entries(sessions))
    if (s.actorId === actorId && s.status !== 'active' && !retain(id)) {
      next ??= { ...sessions };
      delete next[id];
    }
  return next ?? sessions;
}
