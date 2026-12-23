import { expect, test } from 'vitest';
import { recordResultsToTell, resultsToTell } from './toldResults';
import type { OpenSocietyCommit, OpenSocietyState, ResidentTurn } from './types';

const base = {
  residents: { ann: { actorId: 'ann' }, bob: { actorId: 'bob' } },
  turns: {},
  world: { enterprises: {}, clock: { now: 1_000 } },
} as unknown as OpenSocietyState;
const commit = (fields: object) =>
  ({ actorId: 'system', ...fields }) as unknown as OpenSocietyCommit;
const exam = (id: string, agentId = 'ann') =>
  commit({
    worldEvents: [
      {
        id,
        type: 'EducationExamResolved',
        payload: { agentId, targetLevel: 3, status: 'admitted' },
      },
    ],
  });
/** Ann's wake, opened with what waited for her then. */
const begins = (state: OpenSocietyState): OpenSocietyState => ({
  ...state,
  residents: {
    ...state.residents,
    ann: { ...state.residents['ann']!, activeTurnId: 't' },
  },
  turns: {
    t: {
      id: 't',
      actorId: 'ann',
      status: 'running',
      openedWithResultIds: (state.resultsToTell?.['ann'] ?? []).map((one) => one.id),
    } as unknown as ResidentTurn,
  },
});
const ends = (state: OpenSocietyState, how: Partial<ResidentTurn>): OpenSocietyState => {
  const turn = { ...state.turns['t']!, status: 'completed' as const, ...how };
  return recordResultsToTell({ ...state, turns: { t: turn } }, commit({ turns: [turn] }));
};
const told = (state: OpenSocietyState, id = 'ann') => resultsToTell(state, id).map((one) => one.id);

test('a result is told in one wake that was read, whatever comes in between', () => {
  const opened = begins(recordResultsToTell(base, exam('e1')));
  expect(told(opened)).toEqual(['e1']);
  // One that comes in the middle of the wake waits for the next.
  const midway = recordResultsToTell(opened, exam('e2'));
  expect(told(midway)).toEqual(['e1']);
  expect(told(ends(midway, {}))).toEqual(['e2']);
  // The model never answered, or a habit ran in their place: nothing was read.
  expect(told(ends(midway, { status: 'provider-error' }))).toEqual(['e1', 'e2']);
  expect(told(ends(midway, { unreadSince: 0 }))).toEqual(['e1', 'e2']);
});

test('nobody else reads it, and nobody is told what their own call did', () => {
  const state = recordResultsToTell(base, exam('e1'));
  expect(told(state, 'bob')).toEqual([]);
  expect(told(recordResultsToTell(base, { ...exam('e1'), actorId: 'ann' }))).toEqual([]);
});
