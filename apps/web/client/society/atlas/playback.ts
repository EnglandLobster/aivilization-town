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

/** The timeline up to a commit, which itself is always a place on it. */
export function framesThrough(
  frames: readonly AtlasMoment[],
  commit: number,
  at: number,
): readonly AtlasMoment[] {
  let end = frames.length;
  while (end > 0 && frames[end - 1]!.commit > commit) end--;
  const past = frames.slice(0, end);
  return past.at(-1)?.commit === commit ? past : [...past, { commit, at }];
}

/** Which place on the timeline shows a commit: its own, or the last one before it. */
export function frameAt(frames: readonly AtlasMoment[], commit: number) {
  let found = 0;
  for (const [i, frame] of frames.entries()) if (frame.commit <= commit) found = i;
  return found;
}
