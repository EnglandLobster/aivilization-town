import { expect, test } from 'vitest';
import { applyCollectiveEvent } from './collectives';
import type { CollectiveCharter, CollectiveDecision, CollectivesState } from './collectiveModel';
import { emptyCollectivesState } from './collectiveModel';
import { collectivesWithoutDeceased, settleCollectiveDecision } from './index';

function state(quorum: number, threshold: number, voters: string[]): CollectivesState {
  const s = emptyCollectivesState();
  const charter = {
    id: 'club',
    revision: 2,
    version: 1,
    status: 'active',
    members: voters,
    voters,
    quorum,
    threshold,
  } as unknown as CollectiveCharter;
  const decision = {
    id: 'd',
    collectiveId: 'club',
    voters,
    quorum,
    threshold,
    timing: 'deadline',
    votes: { a: 'yes', b: 'yes' },
    status: 'open',
    revision: 3,
    closesAt: 100,
  } as unknown as CollectiveDecision;
  return { ...s, charters: { club: charter }, decisions: { d: decision } };
}
const apply = (s: CollectivesState, id: string) =>
  collectivesWithoutDeceased(s, id).reduce(applyCollectiveEvent, s);

test('the dead leave charters and open decisions; a count the living cannot reach is lowered to them', () => {
  // Quorum 3 of a, b, c: when c dies, 2 living voters; their yes votes now pass at the deadline.
  const s = apply(state(3, 3, ['a', 'b', 'c']), 'c');
  expect(s.charters.club).toMatchObject({
    members: ['a', 'b'],
    quorum: 2,
    threshold: 2,
    version: 1,
  });
  expect(s.decisions.d).toMatchObject({ voters: ['a', 'b'], quorum: 2, threshold: 2 });
  expect(settleCollectiveDecision(s.decisions.d!, 100)!.status).toBe('passed');
  // A count the living can still reach is unchanged; the dead's ballot no longer counts.
  const t = apply(state(2, 2, ['a', 'b', 'c']), 'b');
  expect(t.decisions.d).toMatchObject({
    voters: ['a', 'c'],
    quorum: 2,
    threshold: 2,
    votes: { a: 'yes' },
  });
  expect(settleCollectiveDecision(t.decisions.d!, 100)!.status).toBe('rejected');
});
