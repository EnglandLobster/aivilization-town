import { describe, expect, test } from 'vitest';
import { createMoneyTransfer, economicAccount } from '@aivilization/economy';
import { createEventEnvelope } from '@aivilization/sim-core';
import { applyWorldEvent, createWorldProjection, type WorldProjection } from './index';
import { visitorProjectionOf } from './vApplier';

const OPENING = 10 * 86_400_000;

function projection(): WorldProjection {
  const base = createWorldProjection({
    agents: [
      {
        agentId: 'r-buyer' as never,
        locationId: null,
        physiology: { energy: 100, satiety: 100, health: 100 },
        educationScore: 0,
        balance: 100,
        residentialTier: 1,
        job: null,
        inventory: {},
      },
      {
        agentId: 'r-elder' as never,
        locationId: null,
        physiology: { energy: 100, satiety: 100, health: 100 },
        educationScore: 0,
        balance: 100,
        residentialTier: 1,
        job: null,
        inventory: {},
      },
    ],
    enterprises: [
      {
        enterpriseId: 'e-tea',
        name: 'tea',
        ownerAgentId: 'r-buyer' as never,
        occupationName: 'tea',
        balance: 50,
        inventory: {},
        maxEmployees: 2,
        employeeAgentIds: [],
        status: 'active',
        foundedAt: 0,
        cumulativeSales: 0,
        cumulativePurchases: 0,
        cumulativeWages: 0,
      },
    ],
    moneySupply: 250,
    clock: { now: OPENING, tickDurationMs: 1_000 },
  });
  return {
    ...base,
    publicBudget: {
      cumulativeSpendingByService: {},
      serviceBalances: { 'budget-affairs': 100 },
      lastSettledAt: OPENING,
    },
  };
}

const exportTransaction = (wallet: string, seller: string, amount: number) =>
  createMoneyTransfer({
    transactionId: `export-${wallet}`,
    reason: 'visitor-spending-export',
    from: economicAccount('external', wallet),
    to: economicAccount('enterprise', seller),
    amount,
  });

describe('Track V projection appliers', () => {
  test('a visitor purchase is an export and the leftover never enters circulation', () => {
    let world = projection();
    const openingSupply = world.moneySupply;
    world = applyWorldEvent(
      world,
      createEventEnvelope({
        id: 'arrive',
        simulationId: 'sim',
        sequence: 1,
        occurredAt: OPENING,
        type: 'VisitorArrived',
        payload: {
          visitorId: 'v-1',
          at: OPENING,
          change: 'arrived' as const,
          walletId: 'wallet-1',
          initialBalance: 100,
        },
      }),
    );
    expect(visitorProjectionOf(world)?.visitors['v-1']?.balance).toBe(100);

    world = applyWorldEvent(
      world,
      createEventEnvelope({
        id: 'spend',
        simulationId: 'sim',
        sequence: 2,
        occurredAt: OPENING + 1,
        type: 'VisitorSpent',
        payload: {
          visitorId: 'v-1',
          at: OPENING + 1,
          amount: 30,
          sellerId: 'e-tea',
          sellerKind: 'enterprise' as const,
          period: 'day-1',
          walletBalanceAfter: 70,
          transaction: exportTransaction('wallet-1', 'e-tea', 30),
        },
      }),
    );
    expect(world.moneySupply).toBe(openingSupply + 30);
    expect(world.enterprises['e-tea']?.balance).toBe(80);
    expect(visitorProjectionOf(world)?.visitors['v-1']?.balance).toBe(70);

    world = applyWorldEvent(
      world,
      createEventEnvelope({
        id: 'leave',
        simulationId: 'sim',
        sequence: 3,
        occurredAt: OPENING + 2,
        type: 'VisitorDeparted',
        payload: {
          visitorId: 'v-1',
          at: OPENING + 2,
          change: 'departed' as const,
          walletId: 'wallet-1',
          leftover: 70,
        },
      }),
    );
    expect(world.moneySupply).toBe(openingSupply + 30);
    expect(visitorProjectionOf(world)?.visitors['v-1']?.leftAt).toBe(OPENING + 2);
  });

  test('a pension posting is an external transfer and raises the supply by the benefit', () => {
    const world = projection();
    const next = applyWorldEvent(
      world,
      createEventEnvelope({
        id: 'pension',
        simulationId: 'sim',
        sequence: 1,
        occurredAt: OPENING,
        type: 'TransferSchedulePosted',
        payload: {
          scheduleId: 'pension-v2',
          kind: 'pension' as const,
          beneficiaryId: 'r-elder',
          period: 'pension-v2:0',
          amount: 120,
          at: OPENING,
          transaction: createMoneyTransfer({
            transactionId: 'pension-txn',
            reason: 'pension-transfer',
            from: economicAccount('external', 'pension-fund'),
            to: economicAccount('agent', 'r-elder'),
            amount: 120,
          }),
        },
      }),
    );
    expect(next.moneySupply).toBe(world.moneySupply + 120);
    expect(next.agents['r-elder']?.balance).toBe(220);
  });

  test('a subsidy pays from its budget and never moves the supply', () => {
    const world = projection();
    const next = applyWorldEvent(
      world,
      createEventEnvelope({
        id: 'subsidy',
        simulationId: 'sim',
        sequence: 1,
        occurredAt: OPENING,
        type: 'SectorSubsidyPaid',
        payload: {
          industryTag: 'retail',
          period: 'subsidy:1',
          amount: 60,
          budgetAccountId: 'budget-affairs',
          recipientId: 'e-tea',
          at: OPENING,
          transaction: createMoneyTransfer({
            transactionId: 'subsidy-txn',
            reason: 'sector-subsidy',
            from: economicAccount('public-service', 'budget-affairs'),
            to: economicAccount('enterprise', 'e-tea'),
            amount: 60,
          }),
        },
      }),
    );
    expect(next.moneySupply).toBe(world.moneySupply);
    expect(next.publicBudget?.serviceBalances['budget-affairs']).toBe(40);
    expect(next.enterprises['e-tea']?.balance).toBe(110);
  });

  test('an over-budget subsidy is refused and leaves the budget untouched', () => {
    const world = projection();
    const next = applyWorldEvent(
      world,
      createEventEnvelope({
        id: 'subsidy-refused',
        simulationId: 'sim',
        sequence: 1,
        occurredAt: OPENING,
        type: 'SectorSubsidyRefused',
        payload: {
          industryTag: 'retail',
          period: 'subsidy:1',
          budgetAccountId: 'budget-affairs',
          recipientId: 'e-tea',
          requestedAmount: 150,
          available: 100,
          reason: 'sector-subsidy:budget-insufficient',
          at: OPENING,
        },
      }),
    );
    expect(next.moneySupply).toBe(world.moneySupply);
    expect(next.publicBudget?.serviceBalances['budget-affairs']).toBe(100);
  });

  test('a legacy projection stays byte-for-byte without the Track V slices', () => {
    const world = projection();
    expect('w2aVisitors' in world).toBe(false);
    expect('w2aTransferSchedule' in world).toBe(false);
    expect('w2aSectorSubsidies' in world).toBe(false);
  });
});
