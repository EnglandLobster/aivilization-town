import {
  asAgentId,
  asLoanId,
  createCommandEnvelope,
  createEventEnvelope,
  type CoreCommandType,
} from '@aivilization/sim-core';
import { describe, expect, test } from 'vitest';
import {
  applyWorldEvent,
  createBankState,
  createWorldProjection,
  dispatchWorldCommand,
  type CreditPolicy,
  type WorldCommandPolicies,
  type WorldEvent,
} from './index';

const DAY_MS = 86_400_000;

const creditPolicy: CreditPolicy = {
  policyVersion: 'credit-v1',
  depositDailyInterestRate: 0.001,
  loanDailyInterestRate: 0.01,
  loanTermDays: 3,
  mortgageTermDays: 60,
  accrualCadenceMs: DAY_MS,
  reserveRatio: 0.2,
  maxLoansPerAgent: 1,
  graceMissedPayments: 3,
  baseLoanLimit: 5000,
  creditLimitRepaidBonusRatio: 0.2,
  creditLimitDefaultPenaltyRatio: 0.5,
  creditLimitMinMultiplier: 0.1,
  creditLimitMaxMultiplier: 3,
  source: 'world credit integration test fixture',
};

const basePolicies: WorldCommandPolicies = {
  satietyRecoveryByCommodity: {},
  maxSatiety: 100,
  wageCalculator: () => 0,
  laborCost: { energyCostPerHour: 0, satietyCostPerHour: 0 },
  criticalThresholds: { energy: 0, health: 0 },
};

const policies: WorldCommandPolicies = {
  ...basePolicies,
  credit: creditPolicy,
};

function createAgent(agentId: string, balance: number) {
  return {
    agentId: asAgentId(agentId),
    locationId: null,
    physiology: { energy: 100, satiety: 100, health: 100 },
    educationScore: 0,
    balance,
    residentialTier: 1,
    job: null,
    inventory: {},
  };
}

function createTimedBank(reserves: number) {
  return { ...createBankState({ reserves }), depositAccrual: {} };
}

function createBankingProjection() {
  return createWorldProjection({
    agents: [createAgent('agent-saver', 2_000), createAgent('agent-borrower', 500)],
    moneySupply: 12_500,
    bank: createTimedBank(10_000),
    clock: { now: 0, tickDurationMs: 1000 },
  });
}

function makeCommand(input: {
  readonly id: string;
  readonly actorId: string;
  readonly type: CoreCommandType;
  readonly payload: unknown;
  readonly issuedAt: number;
}) {
  return createCommandEnvelope({
    id: input.id,
    simulationId: 'sim-credit',
    actorId: input.actorId,
    type: input.type,
    payload: input.payload,
    issuedAt: input.issuedAt,
  });
}

function makeTimeAdvance(id: string, day: number) {
  return createCommandEnvelope({
    id,
    simulationId: 'sim-credit',
    source: 'system',
    type: 'AdvanceSimulationTime',
    payload: { deltaMs: DAY_MS },
    issuedAt: day * DAY_MS,
  });
}

describe('town bank daily credit cadence', () => {
  test('deposit interest, amortized collection, and full repayment settle deterministically', () => {
    let projection = createBankingProjection();
    const allEvents: WorldEvent[] = [];
    let nextSequence = 1;
    const run = (command: Parameters<typeof dispatchWorldCommand>[0]['command']) => {
      const events = dispatchWorldCommand({
        command,
        projection,
        policies,
        nextSequence,
      });
      allEvents.push(...events);
      projection = events.reduce(applyWorldEvent, projection);
      nextSequence += events.length;
      return events;
    };

    run(
      makeCommand({
        id: 'deposit-1',
        actorId: 'agent-saver',
        type: 'AgentDeposit',
        payload: { amount: 1_000 },
        issuedAt: 0,
      }),
    );
    run(
      makeCommand({
        id: 'loan-1',
        actorId: 'agent-borrower',
        type: 'AgentRequestLoan',
        payload: { amount: 300 },
        issuedAt: 0,
      }),
    );
    expect(projection.agents['agent-borrower']?.balance).toBe(800);

    // Day 1: loan accrues 3 and amortizes 100 principal; the saver earns 1.
    const day1 = run(makeTimeAdvance('advance-day-1', 1));
    expect(day1.map((event) => event.type)).toEqual([
      'SimulationTimeAdvanced',
      'LoanInstallmentCollected',
      'TimeWeightedDepositInterestPaid',
    ]);
    expect(day1[1]?.payload).toMatchObject({
      loanId: 'loan-1:loan:0',
      interestAccrued: 3,
      cashPaid: 103,
      depositSetOff: 0,
      interestPaid: 3,
      principalPaid: 100,
      missedPayments: 0,
      status: 'active',
      borrowerPreviousBalance: 800,
      borrowerNextBalance: 697,
    });
    expect(day1[2]?.payload).toMatchObject({
      paidAt: DAY_MS,
      settlements: [
        { agentId: 'agent-saver', amount: 1, previousBalance: 1_000, nextBalance: 1_001 },
      ],
    });
    expect(projection.moneySupply).toBe(12_500);

    // Day 2: accrue 200×1% = 2; due 102.
    const day2 = run(makeTimeAdvance('advance-day-2', 2));
    expect(day2[1]?.payload).toMatchObject({ cashPaid: 102, status: 'active' });

    // Day 3: final installment closes the loan; the borrower earns history.
    const day3 = run(makeTimeAdvance('advance-day-3', 3));
    expect(day3.map((event) => event.type)).toEqual([
      'SimulationTimeAdvanced',
      'LoanInstallmentCollected',
      'ShortTermMemoryRecorded',
      'TimeWeightedDepositInterestPaid',
    ]);
    expect(day3[1]?.payload).toMatchObject({ cashPaid: 101, status: 'repaid' });

    expect(projection.agents['agent-borrower']?.balance).toBe(494);
    expect(projection.agents['agent-saver']?.balance).toBe(1_003);
    expect(projection.bank).toMatchObject({
      // 10_000 reserves + 1_000 deposit − 300 principal + 306 collected − 3 interest paid.
      balance: 11_003,
      deposits: { 'agent-saver': 1_000 },
    });
    expect(projection.bank?.loans['loan-1:loan:0']).toMatchObject({
      principal: 0,
      accruedInterest: 0,
      status: 'repaid',
    });
    expect(projection.bank?.creditHistoryByAgent['agent-borrower']).toEqual({
      repaidCount: 1,
      defaultedCount: 0,
    });
    expect(projection.moneySupply).toBe(12_500);

    // The repaid history lifts the next credit limit to 5000 × 1.2.
    const secondLoan = run(
      makeCommand({
        id: 'loan-2',
        actorId: 'agent-borrower',
        type: 'AgentRequestLoan',
        payload: { amount: 5_500 },
        issuedAt: 3 * DAY_MS,
      }),
    );
    expect(secondLoan.map((event) => event.type)).toEqual([
      'LoanIssued',
      'ShortTermMemoryRecorded',
    ]);

    // The full command stream replays from genesis to the identical state.
    const replayed = allEvents.reduce(applyWorldEvent, createBankingProjection());
    expect(replayed).toEqual(projection);
  });

  test('consecutive missed payments default the loan and cut the credit limit', () => {
    let projection = createWorldProjection({
      agents: [createAgent('agent-broke', 0)],
      moneySupply: 10_000,
      bank: createTimedBank(10_000),
      clock: { now: 0, tickDurationMs: 1000 },
    });
    let nextSequence = 1;
    const run = (command: Parameters<typeof dispatchWorldCommand>[0]['command']) => {
      const events = dispatchWorldCommand({ command, projection, policies, nextSequence });
      projection = events.reduce(applyWorldEvent, projection);
      nextSequence += events.length;
      return events;
    };

    run(
      makeCommand({
        id: 'loan-1',
        actorId: 'agent-broke',
        type: 'AgentRequestLoan',
        payload: { amount: 300 },
        issuedAt: 0,
      }),
    );
    expect(projection.agents['agent-broke']?.balance).toBe(300);

    // The borrower spends the principal externally before day 1.
    projection = {
      ...projection,
      agents: {
        ...projection.agents,
        'agent-broke': { ...projection.agents['agent-broke']!, balance: 0 },
      },
    };

    for (const day of [1, 2, 3]) {
      const events = run(makeTimeAdvance(`advance-day-${day}`, day));
      expect(events.map((event) => event.type)).toEqual([
        'SimulationTimeAdvanced',
        'LoanInstallmentCollected',
      ]);
      expect(events[1]?.payload).toMatchObject({ cashPaid: 0, missedPayments: day });
    }

    const day4 = run(makeTimeAdvance('advance-day-4', 4));
    expect(day4.map((event) => event.type)).toEqual([
      'SimulationTimeAdvanced',
      'LoanInstallmentCollected',
      'ShortTermMemoryRecorded',
    ]);
    expect(day4[1]?.payload).toMatchObject({
      loanId: 'loan-1:loan:0',
      missedPayments: 4,
      status: 'defaulted',
      borrowerPreviousBalance: 0,
      borrowerNextBalance: 0,
    });
    expect(projection.bank?.loans['loan-1:loan:0']).toMatchObject({
      status: 'defaulted',
      principal: 300,
      accruedInterest: 12,
    });
    expect(projection.bank?.creditHistoryByAgent['agent-broke']).toEqual({
      repaidCount: 0,
      defaultedCount: 1,
    });
    // The default write-off moves nothing: the borrower kept the principal.
    expect(projection.bank?.balance).toBe(9_700);
    expect(projection.moneySupply).toBe(10_000);

    // Defaulted loans stop accruing; the cadence goes quiet.
    const day5 = run(makeTimeAdvance('advance-day-5', 5));
    expect(day5.map((event) => event.type)).toEqual(['SimulationTimeAdvanced']);

    // The default halves the borrower's credit limit for the next request.
    const afterDefault = dispatchWorldCommand({
      command: makeCommand({
        id: 'loan-2',
        actorId: 'agent-broke',
        type: 'AgentRequestLoan',
        payload: { amount: 2_501 },
        issuedAt: 5 * DAY_MS,
      }),
      projection,
      policies,
      nextSequence,
    });
    expect(afterDefault[0]).toMatchObject({
      type: 'ActionRejected',
      payload: {
        reason: 'defaulted-debt-outstanding',
      },
    });
  });
});

describe('town bank replay safety', () => {
  test('the projection reducer rejects settlement events that contradict the book', () => {
    let projection = createBankingProjection();
    const issued = dispatchWorldCommand({
      command: makeCommand({
        id: 'loan-1',
        actorId: 'agent-borrower',
        type: 'AgentRequestLoan',
        payload: { amount: 300 },
        issuedAt: 0,
      }),
      projection,
      policies,
      nextSequence: 1,
    });
    projection = issued.reduce(applyWorldEvent, projection);

    // paidAmount must equal interestPaid + principalPaid.
    expect(() =>
      applyWorldEvent(
        projection,
        createEventEnvelope({
          id: 'forged-1',
          simulationId: 'sim-credit',
          type: 'LoanRepaid',
          payload: {
            loanId: asLoanId('loan-1:loan:0'),
            borrowerAgentId: asAgentId('agent-borrower'),
            settledAt: DAY_MS,
            interestAccrued: 3,
            paidAmount: 50,
            interestPaid: 20,
            principalPaid: 20,
            missedPayments: 0,
            status: 'active' as const,
            borrowerPreviousBalance: 800,
            borrowerNextBalance: 750,
            bankPreviousBalance: 9_700,
            bankNextBalance: 9_750,
            policyVersion: 'credit-v1',
          },
          occurredAt: DAY_MS,
          sequence: 99,
        }),
      ),
    ).toThrow(/interestPaid \+ principalPaid/);

    // Settling an unknown loan is rejected outright.
    expect(() =>
      applyWorldEvent(
        projection,
        createEventEnvelope({
          id: 'forged-2',
          simulationId: 'sim-credit',
          type: 'LoanRepaid',
          payload: {
            loanId: asLoanId('loan-unknown'),
            borrowerAgentId: asAgentId('agent-borrower'),
            settledAt: DAY_MS,
            interestAccrued: 0,
            paidAmount: 1,
            interestPaid: 0,
            principalPaid: 1,
            missedPayments: 0,
            status: 'active' as const,
            borrowerPreviousBalance: 800,
            borrowerNextBalance: 799,
            bankPreviousBalance: 9_700,
            bankNextBalance: 9_701,
            policyVersion: 'credit-v1',
          },
          occurredAt: DAY_MS,
          sequence: 100,
        }),
      ),
    ).toThrow(/unknown loan/);
  });
});
