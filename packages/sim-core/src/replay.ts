export function replayEvents<TProjection, TEvent extends { readonly sequence: number }>(
  initialProjection: TProjection,
  events: readonly TEvent[],
  apply: (projection: TProjection, event: TEvent) => TProjection,
): TProjection {
  const ordered = [...events].sort((left, right) => left.sequence - right.sequence);
  return ordered.reduce<TProjection>(
    (projection, event) => apply(projection, event),
    initialProjection,
  );
}
