import { test, expect } from 'vitest';
import type { OpenSocietyCommit, OpenSocietyState } from '../../types';
import { IncidentIndex } from './incidents';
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
