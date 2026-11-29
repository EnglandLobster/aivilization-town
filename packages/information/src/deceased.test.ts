import { expect, test } from 'vitest';
import { applyCommunicationEvent, emptyCommunicationState } from './communication';
import { groupsWithoutDeceased } from './deceased';

test('the dead leave their groups; a group they controlled closes and its pending requests resolve', () => {
  const s = {
    ...emptyCommunicationState(),
    groups: {
      theirs: {
        id: 'theirs',
        ownerId: 'dead',
        title: 't',
        members: ['dead', 'a'],
        revision: 1,
        closed: false,
        at: 0,
      },
      others: {
        id: 'others',
        ownerId: 'a',
        title: 'o',
        members: ['a', 'dead'],
        revision: 2,
        closed: false,
        at: 0,
      },
      unrelated: {
        id: 'unrelated',
        ownerId: 'a',
        title: 'u',
        members: ['a'],
        revision: 1,
        closed: false,
        at: 0,
      },
    },
    invitations: {
      ask: {
        id: 'ask',
        groupId: 'theirs',
        residentId: 'b',
        kind: 'request' as const,
        status: 'pending' as const,
        at: 0,
      },
    },
  };
  const next = groupsWithoutDeceased(s, 'dead', 5).reduce(applyCommunicationEvent, s);
  expect(next.groups.theirs).toMatchObject({ closed: true, members: ['a'], revision: 2 });
  expect(next.groups.others).toMatchObject({ closed: false, members: ['a'], revision: 3 });
  expect(next.groups.unrelated!.revision).toBe(1);
  expect(next.invitations.ask!.status).toBe('rejected');
});
