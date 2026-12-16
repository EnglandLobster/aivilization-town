import type { ObserverResponse } from './routes';
import { test, expect, vi } from 'vitest';
import { serveCivObserverRequest } from './civRoutes';

test('county reads use only the supplied civilization and named members', () => {
  const respond = vi.fn<ObserverResponse>(),
    member = vi.fn();
  const read = (path: string, method = 'GET') =>
    serveCivObserverRequest({
      method,
      root: '/example',
      respond,
      member,
      url: new URL(path, 'http://localhost'),
    });
  read('/api/civ/county', 'POST');
  read('/api/civ/atlas?town=hewan', 'PUT');
  read('/api/civ/atlas?town=other');
  read('/api/civ/atlas');
  expect(respond.mock.calls.map(([status]) => status)).toEqual([405, 405, 404, 404]);
  expect(member).not.toHaveBeenCalled();
  member.mockReturnValue({
    history: { revision: 6 },
    status: { commits: 6 },
    atlas: () => ({ commit: 6 }),
  });
  read('/api/civ/atlas?town=hewan&commit=6');
  expect(member).toHaveBeenCalledWith('/example/towns/hewan');
  expect(respond).toHaveBeenLastCalledWith(200, { commit: 6 });
});

test('member day and playback reads pin one subject and one local commit', () => {
  const respond = vi.fn<ObserverResponse>();
  const day = vi.fn((subject: object, n: number, commit: number) => ({
    subject,
    day: n,
    commit,
    entries: [{ commit: 2 }, { commit: 2 }, { commit: 4 }],
  }));
  const member = vi.fn().mockReturnValue({ status: { commits: 6 }, history: { revision: 6, day } });
  const read = (query: string) =>
    serveCivObserverRequest({
      method: 'GET',
      member,
      root: '/county',
      respond,
      url: new URL('http://localhost/api/civ/day?town=hewan&commit=5&' + query),
    });
  read('parcel=p&day=2');
  expect(day).toHaveBeenCalledWith({ parcel: 'p' }, 2, 5);
  read('resident=x&day=2&view=steps');
  expect(respond).toHaveBeenLastCalledWith(
    200,
    expect.objectContaining({ steps: [2, 4], commit: 5 }),
  );
  for (const q of [
    'resident=a&parcel=p&day=1',
    'day=1',
    'resident=a&day=0',
    'resident=a&resident=b&day=1',
  ])
    expect(() => read(q)).toThrow('observer-day-query-invalid');
  expect(day).toHaveBeenCalledTimes(2);
});
