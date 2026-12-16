import { test, expect } from 'vitest';
import { dates, partner, describe } from '../client/society/atlas/day';
import { parseAtlas } from '../client/society/atlas/source';

test('day ends include the last commit at the same timestamp, not the next midnight', () => {
  expect(
    dates(
      [0, 0, 86400000, 86400000, 172800000].map((at, commit) => ({ at, commit })),
      2,
    ),
  ).toEqual({ prev: 1, end: 3, next: 4 });
  const e = { at: 1, commit: 4, kind: 'talk' as const, resident: 'a', other: 'b', ref: 'x' };
  expect(partner(e, 'a')).toBe('b');
  expect(partner(e, 'b')).toBe('a');
  expect(partner(e, 'c')).toBeUndefined();
  expect(describe({ ...e, kind: 'work' }, 'a', String, String, String, '元')).toEqual({
    title: '工作时长未知',
    detail: '未知',
  });
  const d = {
    schema: 'atlas-day-v1',
    day: 1,
    dayLengthMs: 86400000,
    subject: { resident: 'a' },
    at: 1,
    commit: 3,
    entries: [e],
  };
  const frame = {
    schema: 'town-atlas-v1',
    at: 1,
    commit: 3,
    people: [],
    sites: [],
    foundingLocations: [],
    keyframes: [{ commit: 3 }],
    overview: { trades: {}, enterprises: {} },
    activityDay: d,
  };
  expect(() => parseAtlas(frame, 3, 'a')).toThrow('时间带');
  expect(() => parseAtlas({ ...frame, activityDay: { ...d, entries: [] } }, 3, 'b')).toThrow(
    '时间带',
  );
});
