import type { TownObserver } from '@aivilization/worker/observation';
import { expect, test, vi } from 'vitest';
import { readTown } from './routes';

const day = vi.fn((subject: object, n: number, commit: number) => ({
  subject,
  day: n,
  commit,
  entries: [{ commit: 2 }, { commit: 2 }, { commit: 4 }],
}));
const lotHistory = vi.fn((subject: object, commit: number) => ({ subject, commit }));
const atlas = vi.fn((query: object, _resident?: string, layer?: string) => ({ ...query, layer }));
const frames = vi.fn((after?: number) => ({ after }));
const town = {
  history: { revision: 6, day, lotHistory },
  frames,
  atlas,
} as never as TownObserver;
const read = (path: string) => readTown(town, new URL('http://localhost/api/civ/' + path));

test('a town is read no further than its records go', () => {
  expect(() => read('observe')).toThrow('observer-not-found');
  expect(read('frames?after=3')).toEqual({ after: 3 });
  expect(read('atlas?commit=6')).toMatchObject({ commit: 6 });
  expect(() => read('atlas?commit=7')).toThrow('out-of-range');
  expect(() => read('atlas?commit=1&at=1')).toThrow('commit-and-at');
  expect(() => read('atlas?layer=gossip')).toThrow('atlas-layer-invalid');
  expect(() => read('story?resident=../a')).toThrow('observer-story-invalid');
});

test('a day and its playback pin one subject and one commit', () => {
  read('day?commit=5&parcel=p&day=2');
  expect(day).toHaveBeenLastCalledWith({ parcel: 'p' }, 2, 5);
  expect(read('day?commit=5&resident=x&day=2&view=steps')).toMatchObject({
    steps: [2, 4],
    commit: 5,
  });
  read('day?commit=5&location=home&day=2&view=history');
  expect(lotHistory).toHaveBeenLastCalledWith({ location: 'home' }, 5);
  for (const query of [
    'resident=a&parcel=p&day=1',
    'day=1',
    'resident=a&day=0',
    'resident=a&resident=b&day=1',
    'day=1&view=history',
    'parcel=p&location=x&day=1&view=history',
    'resident=a&day=1&view=history',
  ])
    expect(() => read('day?commit=5&' + query)).toThrow('observer-day-query-invalid');
});

test('up to three people are read side by side, each named once', () => {
  for (const query of [
    '',
    'resident=../a',
    'resident=a&resident=a',
    'resident=a&resident=b&resident=c&resident=d',
  ])
    expect(() => read('perspectives?' + query)).toThrow('observer-perspectives-invalid');
});
