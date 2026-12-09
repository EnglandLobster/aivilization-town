/**
 * The batch copy-on-write must apply a W1 batch exactly as one-event-at-a-time replay does. The
 * regression is a table replaced by a spread: the draft kept its first copy and the next event
 * wrote into a different object, so an earlier resident's debit silently came back.
 */
import { createMoneyTransfer, economicAccount } from '@aivilization/economy';
import { asAgentId, createEventEnvelope } from '@aivilization/sim-core';
import { describe, expect, test } from 'vitest';
import { applyWorldEvent, createWorldProjection, type WorldProjection } from './projection';
import { beginProjectionDraft, endProjectionDraft } from './projectionDraft';
import type { WorldEvent } from './events';

const projection = (): WorldProjection =>
  createWorldProjection({
    agents: [
      {
        agentId: asAgentId('a'),
        physiology: { energy: 100, satiety: 100, health: 100 },
        educationScore: 0,
        balance: 100,
        residentialTier: 1,
        job: null,
        inventory: {},
      },
      {
        agentId: asAgentId('b'),
        physiology: { energy: 100, satiety: 100, health: 100 },
        educationScore: 0,
        balance: 100,
        residentialTier: 1,
        job: null,
        inventory: { Wool: 5 },
      },
    ],
    moneySupply: 200,
    clock: { now: 0, tickDurationMs: 1_000 },
  });

const circulating = (world: WorldProjection): number =>
  Object.values(world.agents).reduce((sum, agent) => sum + agent.balance, 0) +
  Object.values(world.enterprises).reduce((sum, enterprise) => sum + enterprise.balance, 0) +
  (world.treasury ?? 0);

function events(): WorldEvent[] {
  const tax = (id: string, payer: string, amount: number, sequence: number): WorldEvent =>
    createEventEnvelope({
      id,
      simulationId: 'sim',
      type: 'SectorTaxCharged',
      occurredAt: sequence,
      sequence,
      payload: {
        assessmentId: id,
        industryTag: 'trade',
        base: amount * 10,
        threshold: 0,
        rateBps: 300,
        amount,
        payerKind: 'agent' as const,
        payerId: payer,
        treasuryAccountId: 'town',
        at: sequence,
        transaction: createMoneyTransfer({
          transactionId: `${id}:txn`,
          reason: 'sector-tax',
          from: economicAccount('agent', payer),
          to: economicAccount('treasury', 'town'),
          amount,
        }),
      },
    });
  return [
    tax('tax-a', 'a', 3, 1),
    createEventEnvelope({
      id: 'clock',
      simulationId: 'sim',
      type: 'SimulationTimeAdvanced',
      occurredAt: 2,
      sequence: 2,
      payload: {
        previous: { now: 0, tickDurationMs: 1_000 },
        next: { now: 1_000, tickDurationMs: 1_000 },
        deltaMs: 1_000,
      },
    }),
    tax('tax-b', 'b', 5, 3),
    createEventEnvelope({
      id: 'order',
      simulationId: 'sim',
      type: 'StandingOrderExecuted',
      occurredAt: 4,
      sequence: 4,
      payload: {
        orderId: 'o1',
        at: 4,
        buyerId: 'a',
        sellerId: 'b',
        commodity: 'Wool',
        executed: { quantity: 2, unitPrice: 4, total: 8 },
        delivery: { commodity: 'Wool', quantity: 2, sellerId: 'b', buyerId: 'a' },
        transaction: createMoneyTransfer({
          transactionId: 'order:txn',
          reason: 'standing-order.purchase',
          from: economicAccount('agent', 'a'),
          to: economicAccount('agent', 'b'),
          amount: 8,
        }),
      },
    }),
    createEventEnvelope({
      id: 'port',
      simulationId: 'sim',
      type: 'PortTradeSettledV3',
      occurredAt: 5,
      sequence: 5,
      payload: {
        actorId: 'b',
        commodity: 'Wool',
        direction: 'export' as const,
        quantity: 1,
        referencePrice: 4,
        unitPrice: 4,
        freight: 0,
        total: 4,
        at: 5,
        counterparty: 'outside' as const,
        transaction: createMoneyTransfer({
          transactionId: 'port:txn',
          reason: 'external-trade-export',
          from: economicAccount('external', 'port'),
          to: economicAccount('agent', 'b'),
          amount: 4,
        }),
      },
    }),
    createEventEnvelope({
      id: 'transfer',
      simulationId: 'sim',
      type: 'DefinitionTransferPosted',
      occurredAt: 6,
      sequence: 6,
      payload: {
        ruleId: 'grant',
        kind: 'superior-grant' as const,
        period: 'monthly:1',
        amount: 10,
        accountId: 'agent:a',
        at: 6,
        transaction: createMoneyTransfer({
          transactionId: 'transfer:txn',
          reason: 'definition-transfer',
          from: economicAccount('external', 'superior'),
          to: economicAccount('agent', 'a'),
          amount: 10,
        }),
      },
    }),
  ];
}

describe('W1 commit draft equivalence', () => {
  test('two payers, a delivery, a port trade and a transfer are byte-identical either way', () => {
    const stream = events();
    const perEvent = stream.reduce<WorldProjection>(applyWorldEvent, projection());
    const draft = beginProjectionDraft();
    let batched = projection();
    try {
      for (const event of stream) batched = applyWorldEvent(batched, event);
    } finally {
      endProjectionDraft(draft);
    }
    expect(JSON.stringify(batched)).toBe(JSON.stringify(perEvent));
    expect(batched.agents.a?.balance).toBe(99);
    expect(batched.agents.b?.balance).toBe(107);
    expect(batched.treasury).toBe(8);
    expect(batched.agents.a?.inventory.Wool).toBe(2);
    expect(batched.agents.b?.inventory.Wool).toBe(2);
    expect(circulating(batched)).toBe(batched.moneySupply);
    expect(batched.moneySupply).toBe(214);
  });

  test('a whole-table replacement by another reducer is copied from the replacement, not the stale draft', () => {
    const stream = events();
    const perEvent = stream.reduce<WorldProjection>(
      (world, event) =>
        event.type === 'SimulationTimeAdvanced'
          ? { ...applyWorldEvent(world, event), agents: { ...world.agents } }
          : applyWorldEvent(world, event),
      projection(),
    );
    const draft = beginProjectionDraft();
    let batched = projection();
    try {
      for (const event of stream)
        batched =
          event.type === 'SimulationTimeAdvanced'
            ? { ...applyWorldEvent(batched, event), agents: { ...batched.agents } }
            : applyWorldEvent(batched, event);
    } finally {
      endProjectionDraft(draft);
    }
    expect(JSON.stringify(batched)).toBe(JSON.stringify(perEvent));
  });
});
