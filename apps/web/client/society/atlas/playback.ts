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
