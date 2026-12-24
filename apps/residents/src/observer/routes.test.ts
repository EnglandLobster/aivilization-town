import type { TownObserver } from '@aivilization/worker/observation';
import { expect, test, vi } from 'vitest';
import { readObserver } from './routes';

const day = vi.fn((subject: object, n: number, commit: number) => ({
  subject,
  day: n,
  commit,
  entries: [{ commit: 2 }, { commit: 2 }, { commit: 4 }],
}));
const lotHistory = vi.fn((subject: object, commit: number) => ({ subject, commit }));
const atlas = vi.fn((query: object, _resident?: string, layer?: string) => ({ ...query, layer }));
const member = vi.fn(
  () =>
    ({
      history: { revision: 6, day, lotHistory },
      refresh: vi.fn(),
      atlas,
    }) as never as TownObserver,
);
const read = (path: string) =>
  readObserver({ county: () => 'county', member }, new URL('http://localhost/api/civ/' + path));

test('only the members of the county are read, and no further than their records go', () => {
  expect(read('county')).toBe('county');
  expect(() => read('atlas?town=other')).toThrow('county-member-unknown');
  expect(() => read('atlas')).toThrow('county-member-unknown');
  expect(() => read('observe')).toThrow('observer-not-found');
  expect(member).not.toHaveBeenCalled();
  expect(read('atlas?town=hewan&commit=6')).toMatchObject({ commit: 6 });
  expect(member).toHaveBeenCalledWith('hewan');
  expect(() => read('atlas?town=hewan&commit=7')).toThrow('out-of-range');
  expect(() => read('atlas?town=hewan&commit=1&at=1')).toThrow('commit-and-at');
  expect(() => read('atlas?town=hewan&layer=gossip')).toThrow('atlas-layer-invalid');
});

test('a day and its playback pin one subject and one commit', () => {
  read('day?town=hewan&commit=5&parcel=p&day=2');
  expect(day).toHaveBeenLastCalledWith({ parcel: 'p' }, 2, 5);
  expect(read('day?town=hewan&commit=5&resident=x&day=2&view=steps')).toMatchObject({
    steps: [2, 4],
    commit: 5,
  });
  read('day?town=lingkou&commit=5&location=home&day=2&view=history');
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
    expect(() => read('day?town=hewan&commit=5&' + query)).toThrow('observer-day-query-invalid');
});

test('up to three people are read side by side, each named once', () => {
  for (const query of [
    '',
    'resident=../a',
    'resident=a&resident=a',
    'resident=a&resident=b&resident=c&resident=d',
  ])
    expect(() => read('perspectives?town=hewan&' + query)).toThrow('observer-perspectives-invalid');
});
