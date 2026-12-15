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
