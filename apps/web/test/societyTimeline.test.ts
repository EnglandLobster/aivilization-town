import societyObservation from './fixtures/society-observation-v1.json';
import { parseSocietyObservationDocument } from '@aivilization/observability';
import { describe, expect, test } from 'vitest';
import {
  advanceCursor,
  clampFrameIndex,
  cursorAt,
  frameBounds,
  frameIndexAt,
  frameIndexForCommit,
  keyframeTicks,
  orderedFrames,
} from '../client/society/logic/timeline';
import { activitySpans } from '../client/society/logic/timelineSpans';

const document = parseSocietyObservationDocument(societyObservation);
const frames = orderedFrames(document.frames);

describe('replay timeline indexing', () => {
  test('orders frames by simulation time and keeps them stable', () => {
    const shuffled = [...document.frames].reverse();
    const ordered = orderedFrames(shuffled);
    expect(ordered.map((frame) => frame.at)).toEqual(frames.map((frame) => frame.at));
    expect(ordered.map((frame) => frame.commit)).toEqual(frames.map((frame) => frame.commit));
  });

  test('finds the last keyframe at or before the cursor', () => {
    expect(frameIndexAt(frames, -100)).toBe(0);
    expect(frameIndexAt(frames, 0)).toBe(0);
    expect(frameIndexAt(frames, 299_999)).toBe(0);
    expect(frameIndexAt(frames, 300_000)).toBe(1);
    expect(frameIndexAt(frames, 4_500_000)).toBe(2);
    expect(frameIndexAt(frames, 24_661_000)).toBe(7);
    expect(frameIndexAt(frames, 99_000_000)).toBe(7);
    expect(frameIndexAt([], 10)).toBe(-1);
  });

  test('finds the last keyframe at or before a commit', () => {
    expect(frameIndexForCommit(frames, 0)).toBe(0);
    expect(frameIndexForCommit(frames, 1)).toBe(0);
    expect(frameIndexForCommit(frames, 8)).toBe(1);
    expect(frameIndexForCommit(frames, 56)).toBe(4);
    expect(frameIndexForCommit(frames, 83)).toBe(7);
    expect(frameIndexForCommit(frames, 1_000)).toBe(7);
    expect(frameIndexForCommit([], 3)).toBe(-1);
  });

  test('reports cursor progress toward the next keyframe', () => {
    const start = cursorAt(frames, 0)!;
    expect(start).toMatchObject({ index: 0, commit: 1, at: 0, progress: 0, nextAt: 300_000 });
    const middle = cursorAt(frames, 150_000)!;
    expect(middle.index).toBe(0);
    expect(middle.progress).toBeCloseTo(0.5, 6);
    const exact = cursorAt(frames, 4_500_000)!;
    expect(exact.index).toBe(2);
    expect(exact.commit).toBe(23);
    expect(exact.progress).toBe(0);
    const last = cursorAt(frames, 24_661_000)!;
    expect(last).toMatchObject({ index: 7, nextAt: null, progress: 0 });
    expect(cursorAt([], 0)).toBeNull();
  });

  test('bounds, ticks and index clamping', () => {
    expect(frameBounds(frames)).toEqual({ from: 0, to: 24_661_000 });
    expect(frameBounds([])).toEqual({ from: 0, to: 0 });
    const ticks = keyframeTicks(frames);
    expect(ticks).toHaveLength(frames.length);
    expect(ticks[0]).toEqual({ index: 0, commit: 1, at: 0 });
    expect(clampFrameIndex(frames, -5)).toBe(0);
    expect(clampFrameIndex(frames, 3.4)).toBe(3);
    expect(clampFrameIndex(frames, 99)).toBe(7);
    expect(clampFrameIndex(frames, Number.NaN)).toBe(0);
    expect(clampFrameIndex([], 2)).toBe(-1);
  });
});

describe('replay playback advance', () => {
  const bounds = { from: 0, to: 10_000 };

  test('advances inside the window', () => {
    expect(advanceCursor(0, 2_500, bounds, false)).toEqual({ at: 2_500, ended: false });
    expect(advanceCursor(9_000, 500, bounds, false)).toEqual({ at: 9_500, ended: false });
  });

  test('stops at the end unless looping, and loops with a modulo', () => {
    expect(advanceCursor(9_500, 1_000, bounds, false)).toEqual({ at: 10_000, ended: true });
    expect(advanceCursor(9_500, 1_000, bounds, true)).toEqual({ at: 500, ended: false });
    expect(advanceCursor(9_500, 9_000, bounds, true)).toEqual({ at: 8_500, ended: false });
  });

  test('treats a single-frame window as already ended and never moves backwards', () => {
    expect(advanceCursor(0, 100, { from: 5_000, to: 5_000 }, false)).toEqual({
      at: 5_000,
      ended: true,
    });
    expect(advanceCursor(5_000, -100, bounds, false)).toEqual({ at: 5_000, ended: false });
  });
});

describe('activity spans', () => {
  test('derives ordered approximate spans from keyframes', () => {
    const spans = activitySpans(frames, 'resident-0003');
    expect(spans.length).toBe(2);
    expect(spans[0]).toMatchObject({
      stage: 'idle',
      from: 0,
      to: 22_861_000,
      locationId: 'workshop',
      approximate: true,
    });
    expect(spans[1]).toMatchObject({
      stage: 'walking',
      from: 22_861_000,
      to: 24_661_000,
      locationId: 'workshop',
    });
  });

  test('splits a stage when the committed place changes and merges when it does not', () => {
    const spans = activitySpans(frames, 'resident-0001');
    expect(spans[0]).toMatchObject({
      stage: 'idle',
      from: 0,
      to: 4_500_000,
      locationId: 'workshop',
    });
    expect(spans[1]).toMatchObject({ stage: 'idle', from: 4_500_000, locationId: 'clinic' });
    expect(spans.every((span) => span.approximate)).toBe(true);
  });

  test('a resident absent from every keyframe has no spans', () => {
    expect(activitySpans(frames, 'resident-9999')).toEqual([]);
    expect(activitySpans([], 'resident-0001')).toEqual([]);
  });
});
