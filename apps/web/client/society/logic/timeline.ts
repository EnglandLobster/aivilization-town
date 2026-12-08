/**
 * Replay timeline over committed keyframes.
 *
 * A keyframe is a committed observation: everybody's place and body stage, and each place's foot
 * traffic. The microscope never interpolates a person across two places — a keyframe shows what was
 * committed, and nothing else. What *is* interpolated is the simulation clock inside the wall-clock
 * ticker (so the cursor moves smoothly) and the deterministic drift of a dot inside the place it is
 * recorded at. Both are visualizations of committed state, not new facts.
 */
import type { SocietyCursor, SocietyFrame } from '../model';

/** Keyframes in simulation-time order, tie-broken by commit. */
export function orderedFrames(frames: readonly SocietyFrame[]): SocietyFrame[] {
  return [...frames].sort((a, b) => a.at - b.at || a.commit - b.commit);
}

/** Index of the last keyframe whose `at` is at or before `at`; 0 when the cursor precedes them all. */
export function frameIndexAt(frames: readonly SocietyFrame[], at: number): number {
  if (frames.length === 0) return -1;
  let low = 0;
  let high = frames.length - 1;
  let found = 0;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const frame = frames[middle];
    if (!frame) break;
    if (frame.at <= at) {
      found = middle;
      low = middle + 1;
    } else high = middle - 1;
  }
  return found;
}

/** Index of the last keyframe whose commit is at or before `commit`; 0 when it precedes them all. */
export function frameIndexForCommit(frames: readonly SocietyFrame[], commit: number): number {
  if (frames.length === 0) return -1;
  let found = 0;
  for (let index = 0; index < frames.length; index += 1) {
    const frame = frames[index];
    if (frame && frame.commit <= commit) found = index;
    else if (frame && frame.commit > commit) break;
  }
  return found;
}

export function cursorAt(frames: readonly SocietyFrame[], at: number): SocietyCursor | null {
  const index = frameIndexAt(frames, at);
  const frame = frames[index];
  if (!frame) return null;
  const next = frames[index + 1];
  const clamped = Math.max(frame.at, Number.isFinite(at) ? at : frame.at);
  const span = next ? next.at - frame.at : 0;
  const progress = span > 0 ? Math.min(1, Math.max(0, (clamped - frame.at) / span)) : 0;
  return {
    index,
    at: clamped,
    commit: frame.commit,
    progress,
    nextAt: next ? next.at : null,
  };
}

export type TimelineBounds = { readonly from: number; readonly to: number };

export function frameBounds(frames: readonly SocietyFrame[]): TimelineBounds {
  const first = frames[0];
  const last = frames[frames.length - 1];
  if (!first || !last) return { from: 0, to: 0 };
  return { from: first.at, to: last.at };
}

/**
 * Advance the replay cursor by `deltaMs` of simulated time. Reaching the end stops (and reports
 * `ended`) unless `loop` is set, in which case it wraps to the first keyframe.
 */
export function advanceCursor(
  at: number,
  deltaMs: number,
  bounds: TimelineBounds,
  loop: boolean,
): { at: number; ended: boolean } {
  const span = bounds.to - bounds.from;
  if (span <= 0) return { at: bounds.from, ended: true };
  const next = at + Math.max(0, deltaMs);
  if (next < bounds.to) return { at: next, ended: false };
  if (loop) return { at: bounds.from + ((next - bounds.from) % span), ended: false };
  return { at: bounds.to, ended: true };
}

export type KeyframeTick = {
  readonly index: number;
  readonly commit: number;
  readonly at: number;
};

export function keyframeTicks(frames: readonly SocietyFrame[]): KeyframeTick[] {
  return frames.map((frame, index) => ({ index, commit: frame.commit, at: frame.at }));
}

/** Clamp a keyframe index into range; -1 for an empty timeline. */
export function clampFrameIndex(frames: readonly SocietyFrame[], index: number): number {
  if (frames.length === 0) return -1;
  if (!Number.isFinite(index)) return 0;
  return Math.min(frames.length - 1, Math.max(0, Math.round(index)));
}
