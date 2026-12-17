import { test, expect } from 'vitest';
import type { OpenSocietyCommit, OpenSocietyState } from '../../types';
import { IncidentIndex, currentScenes } from './incidents';

test('a planned feast is not attendance, a receipt is not a score and equal-clock events stay separate', () => {
  const banquet = { id: 'b', kind: 'wedding', placeId: 'hall', hostId: 'a', status: 'planned' };
  const state = {
    world: { clock: { now: 12 } },
    activity: { activities: { b: banquet } },
  } as unknown as OpenSocietyState;
  const index = new IncidentIndex();
  const record = (sequence: number, effects: object) =>
    index.record({ sequence, ...effects } as OpenSocietyCommit, state, []);
  record(1, { activityEvents: [{ type: 'ActivityPlanned', activity: banquet }] });
  expect(currentScenes(state, 100)).toEqual([]);
  record(2, {
    worldEvents: [
      {
        type: 'ResidentCommerceCommitted',
        payload: {
          events: [
            {
              type: 'PaymentReceiptRecorded',
              receipt: { purpose: 'gift', ref: 'b', amount: 300, fromId: 'x', toId: 'a' },
            },
          ],
        },
      },
    ],
  });
  expect(index.moments('a', 2)).toHaveLength(1);
  expect(index.recent(1, 5)).toHaveLength(1);
  expect(index.recent(2, 5)[0]?.title).toContain('300');
  expect(index.recent(2, 5)[0]).toMatchObject({
    people: ['x', 'a'],
  });
  const held = {
    ...state,
    activity: {
      ...state.activity,
      activities: { b: { ...banquet, status: 'held', heldAt: 12, endAt: 16 } },
    },
  } as unknown as OpenSocietyState;
  expect(currentScenes(held, 100)[0]?.kind).toBe('banquet');
  expect(
    currentScenes(
      { ...held, world: { ...held.world, clock: { ...held.world.clock, now: 17 } } },
      100,
    ),
  ).toEqual([]);
});
test('courier dispatch, court and work milestones stay at their own commits', () => {
  const index = new IncidentIndex();
  const state = { world: { clock: { now: 1 } } } as unknown as OpenSocietyState;
  index.record(
    {
      sequence: 1,
      worldEvents: [
        { type: 'OnlineDeliveryStarted', payload: { courierId: 'c', orderId: 'O' } },
        { type: 'JobAssigned', payload: { agentId: 'a', occupationName: '木工' } },
      ],
    } as unknown as OpenSocietyCommit,
    state,
    [],
  );
  index.record(
    {
      sequence: 2,
      agreementEvents: [
        {
          type: 'CaseChanged',
          change: 'ruled',
          case: {
            id: 'C',
            filerId: 'a',
            respondentId: 'b',
            judgeId: 'j',
            ruling: { text: '驳回' },
          },
        },
      ],
    } as unknown as OpenSocietyCommit,
    state,
    [],
  );
  expect(index.recent(1, 1).map((r) => r.topic)).toEqual(['人生', '驿站']);
  expect(index.moments('j', 1)).toEqual([]);
  expect(index.moments('a', 2).map((r) => r.topic)).toEqual(['案件', '人生']);
});
