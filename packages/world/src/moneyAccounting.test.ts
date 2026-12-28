import { createMoneyTransfer, economicAccount } from '@aivilization/economy';
import { asAgentId, createEventEnvelope, replayEvents } from '@aivilization/sim-core';
import { describe, expect, test } from 'vitest';
import {
  applyWorldEvent,
  createWorldProjection,
  type WorldEvent,
  type WorldProjection,
} from './index';

/**
 * Money accounting invariants.
 *
 * Every currency movement in the world is exactly one of:
 * - mint (injection): moneySupply increases (goods sold to the outside)
 * - burn (destruction): moneySupply decreases (upkeep, upgrade fee, goods bought from the outside)
 * - transfer: moneySupply unchanged (wages, taxes, trades between residents)
 *
 * These tests pin the invariant `moneySupply == initial + Σminted − Σburned` so the
 * price index and inflation analysis rest on a correct money quantity.
 */

function createAgent(agentId: string, balance: number, residentialTier = 1) {
  return {
    agentId: asAgentId(agentId),
    physiology: { energy: 100, satiety: 80, health: 100 },
    educationScore: 0,
    balance,
    residentialTier,
    job: null,
    inventory: {},
  };
}

function sumAgentBalances(projection: WorldProjection): number {
  return Object.values(projection.agents).reduce((total, agent) => total + agent.balance, 0);
}

/** One settled trade between a resident and the outside, as the port writes it. */
const trade = (sequence: number, direction: 'import' | 'export', quantity: number, total: number) =>
  createEventEnvelope({
    id: `trade-${sequence}`,
    simulationId: 'sim-1',
    type: 'PortTradeSettled' as const,
    payload: {
      actorId: 'agent-1',
      commodity: 'Apple',
      direction,
      quantity,
      referencePrice: total / quantity,
      unitPrice: total / quantity,
      freight: 0,
      total,
      at: sequence,
      counterparty: 'outside' as const,
      transaction: createMoneyTransfer({
        transactionId: `trade-${sequence}`,
        reason: `port-${direction}`,
        from:
          direction === 'import'
            ? economicAccount('agent', 'agent-1')
            : economicAccount('external', 'outside'),
        to:
          direction === 'import'
            ? economicAccount('external', 'outside')
            : economicAccount('agent', 'agent-1'),
        amount: total,
      }),
    },
    occurredAt: sequence,
    sequence,
  }) as WorldEvent;

describe('money accounting invariants', () => {
  test('residential tier upgrade fee is burned from the money supply', () => {
    const initial = createWorldProjection({
      agents: [createAgent('agent-1', 500)],
      moneySupply: 1000,
    });

    const events: WorldEvent[] = [
      createEventEnvelope({
        id: 'event-upgrade',
        simulationId: 'sim-1',
        type: 'ResidentialTierUpgraded',
        payload: {
          agentId: asAgentId('agent-1'),
          previousResidentialTier: 1,
          nextResidentialTier: 2,
          currencyCost: 200,
          consumedInventory: {},
        },
        occurredAt: 1,
        sequence: 1,
      }),
    ];

    const projection = replayEvents(initial, events, applyWorldEvent);
    expect(projection.agents['agent-1']?.balance).toBe(300);
    expect(projection.agents['agent-1']?.residentialTier).toBe(2);
    expect(projection.moneySupply).toBe(800);
  });

  test('dividend tax is a transfer: supply unchanged, accounts conserved', () => {
    const initial = createWorldProjection({
      agents: [createAgent('agent-1', 100)],
      enterprises: [
        {
          enterpriseId: 'firm',
          name: 'Firm',
          ownerAgentId: asAgentId('agent-1'),
          managingIds: [asAgentId('agent-1')],
          occupationName: 'Maker',
          balance: 100,
          inventory: {},
          employeeAgentIds: [],
          status: 'active',
          foundedAt: 0,
          cumulativeSales: 100,
          cumulativePurchases: 0,
          cumulativeWages: 0,
        },
      ],
      moneySupply: 400,
      treasury: 200,
    });

    const events: WorldEvent[] = [
      // transfer −10: a dividend payout is taxed from the enterprise into the treasury
      createEventEnvelope({
        id: 'event-dividend-tax',
        simulationId: 'sim-1',
        type: 'DividendTaxCharged',
        payload: {
          enterpriseId: 'firm',
          dividendAmount: 100,
          amount: 10,
          enterprisePreviousBalance: 100,
          enterpriseNextBalance: 90,
          previousTreasury: 200,
          nextTreasury: 210,
          policyVersion: 'tax-regime-v2',
        },
        occurredAt: 2,
        sequence: 2,
      }),
    ];

    const projection = replayEvents(initial, events, applyWorldEvent);
    expect(projection.agents['agent-1']?.balance).toBe(100);
    expect(projection.enterprises.firm?.balance).toBe(90);
    expect(projection.treasury).toBe(200 + 10);
    // A transfer between circulating accounts.
    expect(projection.moneySupply).toBe(400);
  });

  test('trade with the outside moves the supply: selling out mints, buying in burns', () => {
    const initial = createWorldProjection({
      agents: [{ ...createAgent('agent-1', 100), inventory: { Apple: 5 } }],
      moneySupply: 1000,
    });
    const projection = replayEvents(
      initial,
      [trade(1, 'export', 5, 50), trade(2, 'import', 3, 30)],
      applyWorldEvent,
    );
    expect(projection.agents['agent-1']?.balance).toBe(120);
    expect(projection.agents['agent-1']?.inventory).toEqual({ Apple: 3 });
    // The outside is no account of the town, so exactly the settled totals come in and go out.
    expect(projection.moneySupply).toBe(1000 + 50 - 30);
  });

  test('mixed event stream satisfies moneySupply == initial + minted − burned', () => {
    const initial = createWorldProjection({
      agents: [
        { ...createAgent('agent-1', 200), inventory: { Apple: 5 } },
        createAgent('agent-2', 100, 2),
      ],
      moneySupply: 1000,
    });

    const events: WorldEvent[] = [
      // mint +75 (goods sold to the outside)
      trade(1, 'export', 5, 75),
      // burn −10 (upkeep)
      createEventEnvelope({
        id: 'event-upkeep',
        simulationId: 'sim-1',
        type: 'ResidentialUpkeepCharged',
        payload: {
          agentId: asAgentId('agent-2'),
          residentialTier: 2,
          amount: 10,
          unpaidAmount: 0,
          previousBalance: 100,
          nextBalance: 90,
          reason: 'residential-upkeep',
        },
        occurredAt: 3,
        sequence: 3,
      }),
      // burn −200 (upgrade)
      createEventEnvelope({
        id: 'event-upgrade',
        simulationId: 'sim-1',
        type: 'ResidentialTierUpgraded',
        payload: {
          agentId: asAgentId('agent-1'),
          previousResidentialTier: 1,
          nextResidentialTier: 2,
          currencyCost: 200,
          consumedInventory: {},
        },
        occurredAt: 4,
        sequence: 4,
      }),
    ];

    const projection = replayEvents(initial, events, applyWorldEvent);
    const minted = 75;
    const burned = 10 + 200;
    expect(projection.moneySupply).toBe(1000 + minted - burned);
    // Every minted/burned currency unit lands in or leaves an agent balance; agent
    // balances therefore move by minted − burned.
    expect(sumAgentBalances(projection)).toBe(300 + minted - burned);
  });
});
