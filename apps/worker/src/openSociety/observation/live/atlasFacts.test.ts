import { expect, test } from 'vitest';
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  applyPublicOfficeAppointedProjection,
  publicOfficeAppointedEvent,
} from '@aivilization/world';
import { townLifeFeatures } from '../../runProfile';
import { initialOpenSocietyState } from '../../state';
import { atlasFacts, officeHolders } from './atlasFacts';
import { createTownManifest } from '../../testFixtures/manifests';

function town() {
  const manifest = createTownManifest({
    count: 40,
    ...townLifeFeatures(),
  });
  return { state: initialOpenSocietyState(manifest), id: manifest.residents[0]!.id };
}
const base = { sequence: 1, occurredAt: 0, simulationId: 'atlas', id: 'sample' };

test('water and power receipts exclude treasury income and bills left unpaid', () => {
  const { state } = town();
  const bill = (amount: number, firm?: string, unpaid = false) =>
    createEventEnvelope({
      ...base,
      type: 'NetworkUsageBilled',
      payload: {
        change: 'billed',
        connectionId: 'a',
        carrier: '电',
        amount,
        at: 0,
        unpaid,
        ...(firm ? { payeeEnterpriseId: firm } : {}),
      } as const,
    });
  expect(
    atlasFacts(
      state,
      state,
      {
        worldEvents: [
          bill(25, 'grid'),
          bill(55, 'grid'),
          bill(100, 'grid', true),
          bill(70),
          bill(10, 'other'),
        ],
      },
      new Map(),
    ),
  ).toEqual([
    { kind: 'bills', firm: 'grid', commodity: '电', paid: 80, count: 2, unpaid: 100 },
    { kind: 'bills', firm: 'other', commodity: '电', paid: 10, count: 1, unpaid: 0 },
  ]);
});

test('appointments are public, private petition subjects are excluded', () => {
  const { state, id } = town();
  const appointment = publicOfficeAppointedEvent({
    projection: state.world,
    simulationId: 'test',
    requestId: 'seat',
    nextSequence: 1,
    officeId: 'mayor',
    residentId: id,
  });
  const after = {
    ...state,
    world: applyPublicOfficeAppointedProjection(state.world, appointment)!,
  };
  expect(officeHolders(state).has(id)).toBe(false);
  expect(officeHolders(after).get(id)).toBe('镇长');
  const send = (senderId: string, recipientId: string, content: string) => ({
    type: 'MessageSent' as const,
    message: { senderId, recipientId, content, sentAt: 0, id: 'a' },
  });
  const messages = [
    send('r', id, '【信访·缺货】test'),
    send(id, 'r', '【信访答复·缺货】办了'),
    send('other', 'r', '【信访答复·缺货】办了'),
  ];
  expect(
    atlasFacts(
      state,
      after,
      { worldEvents: [appointment], informationEvents: messages },
      new Map(),
    ),
  ).toEqual([{ kind: 'office', id, title: '镇长', appointed: true }]);
});

test('a winner is reported from the actual tally before taking office', () => {
  const { state, id } = town();
  const election = createEventEnvelope({
    ...base,
    type: 'PublicOfficesSettled',
    payload: {
      transactions: [],
      settlement: {
        policyVersion: 'public-offices-v4',
        at: 0,
        salaries: [],
        vacated: [],
        nextSalaryAt: 1,
        elections: [
          {
            officeId: 'mayor',
            at: 0,
            validBallots: 7,
            tally: [
              { candidateId: 'passed', votes: 4 },
              { candidateId: id, votes: 3 },
            ],
            winnerId: id,
            passedOver: ['passed'],
            electionClosesAt: 1,
          },
        ],
      },
    } as const,
  });
  expect(atlasFacts(state, state, { worldEvents: [election] }, new Map())).toEqual([
    { kind: 'election', id, title: '镇长', valid: 7, votes: 3 },
  ]);
});
