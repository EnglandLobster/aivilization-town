import { createMoneyTransfer, economicAccount } from '@aivilization/economy';
import { asAgentId, createEventEnvelope, replayEvents } from '@aivilization/sim-core';
import { emptyCommerceState } from '@aivilization/commerce';
import { describe, expect, test } from 'vitest';
import {
  HOUSEHOLD_CARE_ACCOUNTING_REASON,
  RESIDENTIAL_UPKEEP_ACCOUNTING_REASON,
  applyWorldEvent,
  assertCarriedAccountingTransactions,
  createWorldProjection,
  householdCareAccountingTransaction,
  residentialUpkeepAccountingTransaction,
  type WorldEvent,
  type WorldProjection,
} from './index';

function agent(agentId: string, balance: number) {
  return {
    agentId: asAgentId(agentId),
    physiology: { energy: 100, satiety: 80, health: 100 },
    educationScore: 0,
    balance,
    residentialTier: 1,
    job: null,
    inventory: {},
  };
}

function upkeepEvent(input: {
  readonly id: string;
  readonly header: boolean;
  readonly transactions?: readonly ReturnType<typeof createMoneyTransfer>[];
}): WorldEvent {
  const payload = {
    agentId: asAgentId('agent-1'),
    residentialTier: 1,
    amount: 30,
    unpaidAmount: 0,
    previousBalance: 1_000,
    nextBalance: 970,
    reason: 'residential-upkeep',
    ...(input.transactions === undefined ? {} : { transactions: input.transactions }),
  };
  return createEventEnvelope({
    id: input.id,
    simulationId: 'sim-1',
    type: 'ResidentialUpkeepCharged',
    payload,
    occurredAt: 1,
    sequence: input.header ? 1 : 2,
  });
}

function careEvent(input: {
  readonly id: string;
  readonly header: boolean;
  readonly transactions?: readonly ReturnType<typeof createMoneyTransfer>[];
}): WorldEvent {
  const payload = {
    payerId: 'agent-1',
    beneficiaryId: 'agent-2',
    amount: 100,
    payerPreviousBalance: 970,
    payerNextBalance: 870,
    beneficiaryPreviousBalance: 500,
    beneficiaryNextBalance: 600,
    reason: 'household-care-payment' as const,
    ...(input.transactions === undefined ? {} : { transactions: input.transactions }),
  };
  return createEventEnvelope({
    id: input.id,
    simulationId: 'sim-1',
    type: 'HouseholdCareTransferred',
    payload,
    occurredAt: 1,
    sequence: input.header ? 1 : 2,
  });
}

describe('accounting facts carried by legacy money events', () => {
  test('residential upkeep carries one balanced agent -> housing-maintenance transfer', () => {
    const tx = residentialUpkeepAccountingTransaction({
      eventId: 'upkeep-1',
      agentId: 'agent-1',
      amount: 30,
    });
    expect(tx).toMatchObject({
      transactionId: 'upkeep-1',
      reason: RESIDENTIAL_UPKEEP_ACCOUNTING_REASON,
      entries: [
        { account: { sector: 'agent', accountId: 'agent:agent-1' }, amount: -30 },
        {
          account: { sector: 'external', accountId: 'external:housing-maintenance' },
          amount: 30,
        },
      ],
    });
    expect(tx!.entries.reduce((sum, entry) => sum + entry.amount, 0)).toBe(0);
    expect(
      residentialUpkeepAccountingTransaction({
        eventId: 'upkeep-0',
        agentId: 'agent-1',
        amount: 0,
      }),
    ).toBeUndefined();
  });

  test('household care carries one balanced payer -> beneficiary transfer', () => {
    const tx = householdCareAccountingTransaction({
      eventId: 'care-1',
      payerId: 'agent-1',
      beneficiaryId: 'agent-2',
      amount: 100,
    });
    expect(tx).toMatchObject({
      transactionId: 'care-1',
      reason: HOUSEHOLD_CARE_ACCOUNTING_REASON,
      entries: [
        { account: { sector: 'agent', accountId: 'agent:agent-1' }, amount: -100 },
        { account: { sector: 'agent', accountId: 'agent:agent-2' }, amount: 100 },
      ],
    });
    expect(
      householdCareAccountingTransaction({
        eventId: 'care-0',
        payerId: 'agent-1',
        beneficiaryId: 'agent-2',
        amount: -1,
      }),
    ).toBeUndefined();
  });

  test('validation accepts matching or legacy-absent transactions and rejects changed shape', () => {
    const expected = residentialUpkeepAccountingTransaction({
      eventId: 'upkeep-1',
      agentId: 'agent-1',
      amount: 30,
    })!;
    expect(() => assertCarriedAccountingTransactions(undefined, [expected], 'bad')).not.toThrow();
    expect(() => assertCarriedAccountingTransactions([expected], [expected], 'bad')).not.toThrow();
    const wrongAmount = createMoneyTransfer({
      transactionId: 'upkeep-1',
      reason: RESIDENTIAL_UPKEEP_ACCOUNTING_REASON,
      from: economicAccount('agent', 'agent-1'),
      to: economicAccount('external', 'housing-maintenance'),
      amount: 31,
    });
    expect(() =>
      assertCarriedAccountingTransactions([wrongAmount], [expected], 'bad-transfer'),
    ).toThrow('bad-transfer');
    const wrongReason = createMoneyTransfer({
      transactionId: 'upkeep-1',
      reason: 'other',
      from: economicAccount('agent', 'agent-1'),
      to: economicAccount('external', 'housing-maintenance'),
      amount: 30,
    });
    expect(() =>
      assertCarriedAccountingTransactions([wrongReason], [expected], 'bad-transfer'),
    ).toThrow('bad-transfer');
    expect(() => assertCarriedAccountingTransactions([], [expected], 'bad-transfer')).toThrow(
      'bad-transfer',
    );
  });

  test('projection replays carried upkeep and household care, and keeps the legacy fallback', () => {
    const initial = createWorldProjection({
      agents: [agent('agent-1', 1_000), agent('agent-2', 500)],
      moneySupply: 2_000,
    });
    const tx = residentialUpkeepAccountingTransaction({
      eventId: 'upkeep-1',
      agentId: 'agent-1',
      amount: 30,
    })!;
    const carried = replayEvents(
      initial,
      [upkeepEvent({ id: 'upkeep-1', header: true, transactions: [tx] })],
      applyWorldEvent,
    );
    expect(carried.agents['agent-1']?.balance).toBe(970);
    expect(carried.moneySupply).toBe(1_970);
    const legacy = replayEvents(
      initial,
      [upkeepEvent({ id: 'upkeep-legacy', header: true })],
      applyWorldEvent,
    );
    expect(legacy.agents['agent-1']?.balance).toBe(970);
    expect(legacy.moneySupply).toBe(1_970);
    const badTx = createMoneyTransfer({
      transactionId: 'upkeep-1',
      reason: RESIDENTIAL_UPKEEP_ACCOUNTING_REASON,
      from: economicAccount('agent', 'agent-1'),
      to: economicAccount('external', 'housing-maintenance'),
      amount: 29,
    });
    expect(() =>
      applyWorldEvent(
        initial,
        upkeepEvent({ id: 'upkeep-1', header: true, transactions: [badTx] }),
      ),
    ).toThrow('invalid-residential-upkeep-transfer');

    const careTx = householdCareAccountingTransaction({
      eventId: 'care-1',
      payerId: 'agent-1',
      beneficiaryId: 'agent-2',
      amount: 100,
    })!;
    const careInitial = createWorldProjection({
      agents: [agent('agent-1', 970), agent('agent-2', 500)],
      moneySupply: 1_970,
    });
    const cared = replayEvents(
      careInitial,
      [careEvent({ id: 'care-1', header: true, transactions: [careTx] })],
      applyWorldEvent,
    );
    expect(cared.agents['agent-1']?.balance).toBe(870);
    expect(cared.agents['agent-2']?.balance).toBe(600);
    expect(cared.moneySupply).toBe(1_970);
    const legacyCare = replayEvents(
      careInitial,
      [careEvent({ id: 'care-legacy', header: true })],
      applyWorldEvent,
    );
    expect(legacyCare.agents['agent-2']?.balance).toBe(600);
    expect(legacyCare.moneySupply).toBe(1_970);
    const badCare = createMoneyTransfer({
      transactionId: 'care-1',
      reason: HOUSEHOLD_CARE_ACCOUNTING_REASON,
      from: economicAccount('agent', 'agent-1'),
      to: economicAccount('agent', 'agent-2'),
      amount: 99,
    });
    expect(() =>
      applyWorldEvent(
        careInitial,
        careEvent({ id: 'care-1', header: true, transactions: [badCare] }),
      ),
    ).toThrow('invalid-household-care-transfer');
  });

  test('a payment into a town with no treasury slice creates the public balance instead of rejecting', () => {
    const initial: WorldProjection = {
      ...createWorldProjection({
        agents: [agent('agent-1', 1_000)],
        moneySupply: 1_000,
      }),
      residentCommerce: emptyCommerceState(),
    };
    expect(initial.treasury).toBeUndefined();
    const transaction = createMoneyTransfer({
      transactionId: 'tx-public',
      reason: 'payments.transfer',
      from: economicAccount('agent', 'agent-1'),
      to: economicAccount('treasury', 'public-treasury'),
      amount: 250,
    });
    const event = createEventEnvelope({
      id: 'tx-public:commerce',
      simulationId: 'sim-1',
      type: 'ResidentCommerceCommitted',
      payload: {
        policyVersion: 'resident-commerce-v1' as const,
        events: [],
        transactions: [transaction],
        stockTransfers: [],
      },
      occurredAt: 1,
      sequence: 1,
    });
    const updated = applyWorldEvent(initial, event);
    expect(updated.agents['agent-1']?.balance).toBe(750);
    expect(updated.treasury).toBe(250);
    expect(updated.moneySupply).toBe(1_000);
  });
});
