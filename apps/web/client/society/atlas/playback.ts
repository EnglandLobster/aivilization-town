import type { AtlasMoment, TownAtlas } from '@aivilization/observability';

// Scrubbing and normal playback use the same sub-frame clock. Business data always
// belongs to the left-hand commit, never the next observation.
export function playbackTime(frame: TownAtlas, next: AtlasMoment | undefined, subframe: number) {
  if (!next || next.commit <= frame.commit) return frame.at;
  return Math.floor(frame.at + Math.max(0, next.at - frame.at) * subframe);
}
export function playbackDuration(frame: TownAtlas, next: AtlasMoment, follow?: string) {
  const delta = next.at - frame.at;
  if (frame.keyframes.at(-1)?.changes?.length) return 2400;
  if (delta <= 0) return 225;
  const riding = frame.people.filter((p) => p.journey);
  if (!riding.length) return Math.min(1750, 540 + delta / 2200);
  const watching = riding.some((p) => p.residentId === follow);
  return Math.max(450, Math.min(watching ? 20000 : 3600, delta / (watching ? 30 : 135)));
}
export function skippedMoments(frame: TownAtlas, after: number) {
  return frame.keyframes.filter(
    (k) => k.commit > after && k.commit < frame.commit && (k.arrivals || k.departures || k.changes),
  );
}

// During live polling, visit intervening departures / arrivals and openings in
// commit order, even when a whole trip took place between two polls.
export async function catchUp(
  from: TownAtlas,
  to: TownAtlas,
  signal: AbortSignal,
  read: (commit: number) => Promise<TownAtlas>,
  present: (frame: TownAtlas, time: number) => void,
) {
  const steps = skippedMoments(to, from.commit);
  let current = from;
  for (const k of [...steps, to]) {
    if (signal.aborted) return;
    const next = k === to ? to : await read(k.commit);
    if (signal.aborted) return;
    const delta = next.at - current.at;
    const active = delta > 0 && current.people.some((p) => p.journey);
    const duration = current.keyframes.at(-1)?.changes?.length
      ? 1450
      : active
        ? Math.max(450, 2400 / (steps.length + 1))
        : 150;
    const start = performance.now();
    for (;;) {
      if (signal.aborted) return;
      const progress = Math.min(1, (performance.now() - start) / duration);
      if (progress === 1) break;
      if (active) present(current, Math.floor(current.at + delta * progress));
      await new Promise<void>((resolve) => setTimeout(resolve, active ? 50 : duration));
    }
    present(next, next.at);
    current = next;
  }
}
