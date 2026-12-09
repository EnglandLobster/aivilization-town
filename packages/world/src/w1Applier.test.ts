/**
 * The W1 projection dispatch: families the world projection owns apply exactly; fact-only
 * families validate and leave it untouched; a balanced domestic transaction moves the named
 * accounts without changing the circulating supply.
 */
import { describe, expect, test } from 'vitest';
import { createMoneyTransfer, economicAccount } from '@aivilization/economy';
import { asAgentId, createEventEnvelope } from '@aivilization/sim-core';
import { createWorldProjection, type WorldProjection } from './projection';
import { applyW1ProjectionEvent } from './w1Applier';

const projection = (balance = 100): WorldProjection =>
  createWorldProjection({
    agents: [
      {
        agentId: asAgentId('agent-1'),
        physiology: { energy: 100, satiety: 100, health: 100 },
        educationScore: 0,
        balance,
        residentialTier: 1,
        job: null,
        inventory: {},
      },
    ],
    moneySupply: balance,
    clock: { now: 0, tickDurationMs: 1_000 },
  });

describe('W1 projection dispatch', () => {
  test('a standing-order execution moves both balances and keeps the supply constant', () => {
    const event = createEventEnvelope({
      id: 'standing-order',
      simulationId: 'sim',
      type: 'StandingOrderExecuted',
      occurredAt: 1,
      sequence: 1,
      payload: {
        orderId: 'order-1',
        at: 1,
        buyerId: 'agent-1',
        sellerId: 'agent-1',
        executed: { quantity: 1, unitPrice: 5, total: 5 },
        transaction: createMoneyTransfer({
          transactionId: 'order-1-txn',
          reason: 'standing-order.purchase',
          from: economicAccount('agent', 'agent-1'),
          to: economicAccount('treasury', 'town'),
          amount: 5,
        }),
      },
    });
    const next = applyW1ProjectionEvent(projection(), event)!;
    expect(next.moneySupply).toBe(100);
    expect(next.agents['agent-1']?.balance).toBe(95);
    expect(next.treasury).toBe(5);
  });

  test('a sector-tax charge without a transaction is a zero assessment with no effect', () => {
    const current = projection();
    const event = createEventEnvelope({
      id: 'tax-zero',
      simulationId: 'sim',
      type: 'SectorTaxCharged',
      occurredAt: 1,
      sequence: 1,
      payload: {
        assessmentId: 'tax-0',
        industryTag: 'tag-a',
        base: 0,
        threshold: 100,
        rateBps: 300,
        amount: 0,
        payerKind: 'agent' as const,
        payerId: 'agent-1',
        treasuryAccountId: 'town',
        at: 1,
      },
    });
    expect(applyW1ProjectionEvent(current, event)).toBe(current);
  });

  test('a sector-tax charge with a transaction debits the payer and credits the treasury', () => {
    const event = createEventEnvelope({
      id: 'tax',
      simulationId: 'sim',
      type: 'SectorTaxCharged',
      occurredAt: 1,
      sequence: 1,
      payload: {
        assessmentId: 'tax-1',
        industryTag: 'tag-a',
        base: 100,
        threshold: 0,
        rateBps: 300,
        amount: 3,
        payerKind: 'agent' as const,
        payerId: 'agent-1',
        treasuryAccountId: 'town',
        at: 1,
        transaction: createMoneyTransfer({
          transactionId: 'tax-1-txn',
          reason: 'sector-tax',
          from: economicAccount('agent', 'agent-1'),
          to: economicAccount('treasury', 'town'),
          amount: 3,
        }),
      },
    });
    const next = applyW1ProjectionEvent(projection(), event)!;
    expect(next.agents['agent-1']?.balance).toBe(97);
    expect(next.treasury).toBe(3);
  });

  test('fact-only W1 families change no projection state', () => {
    const current = projection();
    const events = [
      createEventEnvelope({
        id: 'stopped',
        simulationId: 'sim',
        type: 'StandingOrderStopped',
        occurredAt: 1,
        sequence: 1,
        payload: { orderId: 'order-1', at: 1, stoppedBecause: 'out-of-stock' },
      }),
      createEventEnvelope({
        id: 'changed',
        simulationId: 'sim',
        type: 'StandingOrderChanged',
        occurredAt: 1,
        sequence: 1,
        payload: { orderId: 'order-1', at: 1, status: 'draft' as const, revision: 1 },
      }),
      createEventEnvelope({
        id: 'meal',
        simulationId: 'sim',
        type: 'DiningServiceServed',
        occurredAt: 1,
        sequence: 1,
        payload: {
          orderId: 'meal-1',
          sellerId: 'shop',
          customerId: 'agent-1',
          chefId: 'chef',
          processId: 'cook',
          commodity: 'meal',
          quantity: 1,
          unitPrice: 1,
          total: 1,
          at: 1,
          seatStationId: 'seat',
          seatSlot: 0,
          kitchenStationId: 'kitchen',
          kitchenSlot: 0,
          experience: { hot: true, freshlyMade: true, seated: true },
        },
      }),
      createEventEnvelope({
        id: 'lease',
        simulationId: 'sim',
        type: 'LeaseSigned',
        occurredAt: 1,
        sequence: 1,
        payload: {
          leaseId: 'lease-1',
          parcelId: 'parcel-1',
          lessorId: 'public',
          lesseeId: 'agent-1',
          use: 'field',
          from: 0,
          to: 10,
        },
      }),
      createEventEnvelope({
        id: 'pledge',
        simulationId: 'sim',
        type: 'PledgeRegistered',
        occurredAt: 1,
        sequence: 1,
        payload: {
          pledgeId: 'pledge-1',
          assetId: 'asset-1',
          assetKind: 'lease' as const,
          debtorId: 'agent-1',
          lenderId: 'lender',
          at: 1,
        },
      }),
      createEventEnvelope({
        id: 'practice',
        simulationId: 'sim',
        type: 'SkillTierPracticeRecorded',
        occurredAt: 1,
        sequence: 1,
        payload: {
          residentId: 'agent-1',
          industryTag: 'tag-a',
          hours: 1,
          accumulatedHours: 1,
          at: 1,
        },
      }),
    ];
    for (const event of events) expect(applyW1ProjectionEvent(current, event)).toBe(current);
  });

  test('a non-W1 event is not this dispatcher’s', () => {
    const event = createEventEnvelope({
      id: 'clock',
      simulationId: 'sim',
      type: 'SimulationTimeAdvanced',
      occurredAt: 1,
      sequence: 1,
      payload: {
        previous: { now: 0, tickDurationMs: 1_000 },
        next: { now: 1_000, tickDurationMs: 1_000 },
        deltaMs: 1_000,
      },
    });
    expect(applyW1ProjectionEvent(projection(), event)).toBeUndefined();
  });

  test('an unbalanced or unowned transaction is refused', () => {
    const external = createEventEnvelope({
      id: 'tax-external',
      simulationId: 'sim',
      type: 'SectorTaxCharged',
      occurredAt: 1,
      sequence: 1,
      payload: {
        assessmentId: 'tax-x',
        industryTag: 'tag-a',
        base: 100,
        threshold: 0,
        rateBps: 300,
        amount: 3,
        payerKind: 'agent' as const,
        payerId: 'agent-1',
        treasuryAccountId: 'town',
        at: 1,
        transaction: createMoneyTransfer({
          transactionId: 'tax-x-txn',
          reason: 'sector-tax',
          from: economicAccount('agent', 'agent-1'),
          to: economicAccount('external', 'outside'),
          amount: 3,
        }),
      },
    });
    expect(() => applyW1ProjectionEvent(projection(), external)).toThrow(
      'w1-domestic-transaction-moves-supply',
    );

    const unknown = createEventEnvelope({
      id: 'tax-unknown',
      simulationId: 'sim',
      type: 'SectorTaxCharged',
      occurredAt: 1,
      sequence: 1,
      payload: {
        assessmentId: 'tax-u',
        industryTag: 'tag-a',
        base: 100,
        threshold: 0,
        rateBps: 300,
        amount: 3,
        payerKind: 'agent' as const,
        payerId: 'missing',
        treasuryAccountId: 'town',
        at: 1,
        transaction: createMoneyTransfer({
          transactionId: 'tax-u-txn',
          reason: 'sector-tax',
          from: economicAccount('agent', 'missing'),
          to: economicAccount('treasury', 'town'),
          amount: 3,
        }),
      },
    });
    expect(() => applyW1ProjectionEvent(projection(), unknown)).toThrow('w1-unknown-agent:');
  });
});
