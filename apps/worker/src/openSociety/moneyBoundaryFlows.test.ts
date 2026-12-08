import { expect, test } from 'vitest';
import type { WorldEvent, WorldProjection } from '@aivilization/world';
import { committedWorldEventFlows } from './moneyBoundaryFlows';

function event(type: string, payload: Record<string, unknown> = {}): WorldEvent {
  return { id: `evt-${type}`, type, occurredAt: 10, payload } as unknown as WorldEvent;
}

function flows(input: { type: string; payload?: Record<string, unknown>; delta?: number }) {
  const before = { moneySupply: 100 } as WorldProjection;
  const after = { moneySupply: 100 + (input.delta ?? 1) } as WorldProjection;
  return committedWorldEventFlows({
    event: event(input.type, input.payload),
    before,
    after,
  });
}

test('untraded money-supply changes fall into the closed event classification', () => {
  expect(flows({ type: 'TradeExecuted', payload: { commodityName: 'Apple' } })[0]).toMatchObject({
    category: 'goods',
    sector: 'market',
  });
  expect(
    flows({
      type: 'ExternalTradeExecuted',
      payload: { direction: 'import', commodityName: 'Apple' },
    })[0],
  ).toMatchObject({ category: 'goods', sector: 'external' });
  expect(flows({ type: 'AgentRegistered', payload: { agentId: 'r1' } })[0]).toMatchObject({
    category: 'monetary-authority',
    sector: 'monetary-authority',
  });
  for (const type of ['WagePaid', 'SubsidyPaid', 'PensionPaid'])
    expect(flows({ type })[0]).toMatchObject({
      category: 'monetary-authority',
      sector: 'monetary-authority',
    });
  for (const type of ['AgentDied', 'AgentEmigrated', 'EnterpriseClosed'])
    expect(flows({ type })[0]).toMatchObject({
      category: 'monetary-authority',
      sector: 'external',
    });
  for (const type of ['AgentOwnershipArrived', 'AgentOwnershipDeparted'])
    expect(flows({ type })[0]).toMatchObject({ category: 'transfers', sector: 'external' });
  for (const type of [
    'ResidentialUpkeepCharged',
    'MedicalTreatmentCharged',
    'EducationInvestmentPaid',
    'EducationCompulsoryFeeCovered',
    'ResidentialTierUpgraded',
  ])
    expect(flows({ type })[0]).toMatchObject({ category: 'services', sector: 'external' });
  expect(flows({ type: 'SomeNewEvent' })[0]).toMatchObject({
    category: 'unclassified',
    sector: 'unknown',
  });
});

test('passive time upkeep records one service flow per charged resident', () => {
  const result = flows({
    type: 'ResidentTimeSettled',
    payload: { upkeep: { r1: 2, r2: 0, r3: 3 } },
    delta: -5,
  });
  expect(result.map((flow) => flow.transactionId)).toEqual([
    'evt-ResidentTimeSettled:upkeep:r1',
    'evt-ResidentTimeSettled:upkeep:r3',
  ]);
  expect(result.every((flow) => flow.category === 'services')).toBe(true);
  expect(result.reduce((sum, flow) => sum + flow.amount, 0)).toBe(5);
});

test('a recorded transaction is the primary source and leaves no residual', () => {
  const result = flows({
    type: 'ResidentCommerceCommitted',
    payload: {
      transaction: {
        transactionId: 'tx-1',
        reason: 'trade',
        entries: [
          { account: { accountId: 'agent:r1', sector: 'agent' }, amount: -4 },
          { account: { accountId: 'market:apple', sector: 'market' }, amount: 4 },
        ],
      },
    },
    delta: -4,
  });
  expect(result).toHaveLength(1);
  expect(result[0]).toMatchObject({ transactionId: 'tx-1', category: 'goods', amount: 4 });
});
