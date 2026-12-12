import { formatYuan } from '@aivilization/economy';
import { asLoanId, type CommandEnvelope } from '@aivilization/sim-core';
import {
  assertAgentDepositPayload,
  assertAgentRepayDefaultedLoanPayload,
  assertAgentRequestLoanPayload,
  assertAgentWithdrawPayload,
} from '../commands';
import {
  CREDIT_V2_RISK_POLICY,
  decideDeposit,
  decideDepositV2,
  decideIssueLoan,
  decideIssueLoanV2,
  decideRecoverDefaultedLoan,
  decideWithdraw,
  decideWithdrawV2,
  estateCreditOutstandingLoanCount,
  isTimeWeightedBank,
  type CreditPolicy,
} from '@aivilization/credit';
import type { WorldEvent } from '../events';
import type { WorldProjection } from '../projection';
import {
  makeEvent,
  makeMemoryEvent,
  parsePayload,
  rejectCommand,
  resolveCommandAgent,
} from './shared';

/**
 * Town-bank command handlers. The world layer owns identity and the
 * agent-side cash checks; all banking invariants (deposit ledger, credit
 * limit, concurrency cap, reserve requirement) are domain decisions in
 * `@aivilization/credit`. Every movement is a transfer between circulating
 * accounts, so moneySupply never changes.
 */
export function handleAgentDepositCommand(input: {
  readonly command: CommandEnvelope<'AgentDeposit', unknown>;
  readonly projection: WorldProjection;
  readonly policy: CreditPolicy;
  readonly nextSequence: number;
}): WorldEvent[] {
  const agent = resolveCommandAgent(input.projection, input.command);
  const payloadResult = parsePayload(() => assertAgentDepositPayload(input.command.payload));
  if (payloadResult.status === 'invalid') {
    return rejectCommand(input, 'AgentDeposit', payloadResult.reason);
  }
  const payload = payloadResult.payload;
  if (agent.balance < payload.amount) {
    return rejectCommand(
      input,
      'AgentDeposit',
      `insufficient balance: required ${formatYuan(payload.amount)}, available ${formatYuan(agent.balance)}`,
    );
  }
  const bank = input.projection.bank;
  const bankPreviousBalance = bank?.balance ?? 0;
  // credit-v2: a time-weighted bank weights each deposit by how long it is held.
  if (isTimeWeightedBank(bank)) {
    const madeAt = input.projection.clock.now;
    const timed = decideDepositV2({
      bank,
      agentId: agent.agentId,
      amount: payload.amount,
      madeAt,
      riskPolicy: CREDIT_V2_RISK_POLICY,
    });
    if (timed.status === 'rejected') return rejectCommand(input, 'AgentDeposit', timed.reason);
    return [
      makeEvent(input, 0, 'TimedDepositMade', {
        agentId: agent.agentId,
        amount: payload.amount,
        madeAt,
        previousBalance: agent.balance,
        nextBalance: agent.balance - payload.amount,
        bankPreviousBalance,
        bankNextBalance: bankPreviousBalance + payload.amount,
        policyVersion: input.policy.policyVersion,
        riskPolicyVersion: CREDIT_V2_RISK_POLICY.version,
      }),
      makeMemoryEvent(input, 1, {
        summary: `Deposited ${formatYuan(payload.amount)} into the town bank; interest accrues on the time it stays.`,
        status: 'succeeded',
        tags: ['bank', 'deposit'],
        sourceEventOffsets: [0],
      }),
    ];
  }
  const decision = decideDeposit({ bank, agentId: agent.agentId, amount: payload.amount });
  if (decision.status === 'rejected') {
    return rejectCommand(input, 'AgentDeposit', decision.reason);
  }
  return [
    makeEvent(input, 0, 'DepositMade', {
      agentId: agent.agentId,
      amount: payload.amount,
      previousBalance: agent.balance,
      nextBalance: agent.balance - payload.amount,
      bankPreviousBalance,
      bankNextBalance: bankPreviousBalance + payload.amount,
      policyVersion: input.policy.policyVersion,
    }),
    makeMemoryEvent(input, 1, {
      summary: `Deposited ${formatYuan(payload.amount)} into the town bank.`,
      status: 'succeeded',
      tags: ['bank', 'deposit'],
      sourceEventOffsets: [0],
    }),
  ];
}

export function handleAgentWithdrawCommand(input: {
  readonly command: CommandEnvelope<'AgentWithdraw', unknown>;
  readonly projection: WorldProjection;
  readonly policy: CreditPolicy;
  readonly nextSequence: number;
}): WorldEvent[] {
  const agent = resolveCommandAgent(input.projection, input.command);
  const payloadResult = parsePayload(() => assertAgentWithdrawPayload(input.command.payload));
  if (payloadResult.status === 'invalid') {
    return rejectCommand(input, 'AgentWithdraw', payloadResult.reason);
  }
  const payload = payloadResult.payload;
  const bank = input.projection.bank;
  const bankPreviousBalance = bank?.balance ?? 0;
  // credit-v2: only the deposit above delinquent debt can leave the bank.
  if (isTimeWeightedBank(bank)) {
    const withdrawnAt = input.projection.clock.now;
    const timed = decideWithdrawV2({
      bank,
      agentId: agent.agentId,
      amount: payload.amount,
      withdrawnAt,
      riskPolicy: CREDIT_V2_RISK_POLICY,
    });
    if (timed.status === 'rejected') return rejectCommand(input, 'AgentWithdraw', timed.reason);
    return [
      makeEvent(input, 0, 'TimedWithdrawalMade', {
        agentId: agent.agentId,
        amount: payload.amount,
        withdrawnAt,
        previousBalance: agent.balance,
        nextBalance: agent.balance + payload.amount,
        bankPreviousBalance,
        bankNextBalance: bankPreviousBalance - payload.amount,
        policyVersion: input.policy.policyVersion,
        riskPolicyVersion: CREDIT_V2_RISK_POLICY.version,
      }),
      makeMemoryEvent(input, 1, {
        summary: `Withdrew ${formatYuan(payload.amount)} from the town bank.`,
        status: 'succeeded',
        tags: ['bank', 'withdrawal'],
        sourceEventOffsets: [0],
      }),
    ];
  }
  const decision = decideWithdraw({ bank, agentId: agent.agentId, amount: payload.amount });
  if (decision.status === 'rejected') {
    return rejectCommand(input, 'AgentWithdraw', decision.reason);
  }
  return [
    makeEvent(input, 0, 'WithdrawalMade', {
      agentId: agent.agentId,
      amount: payload.amount,
      previousBalance: agent.balance,
      nextBalance: agent.balance + payload.amount,
      bankPreviousBalance,
      bankNextBalance: bankPreviousBalance - payload.amount,
      policyVersion: input.policy.policyVersion,
    }),
    makeMemoryEvent(input, 1, {
      summary: `Withdrew ${formatYuan(payload.amount)} from the town bank.`,
      status: 'succeeded',
      tags: ['bank', 'withdrawal'],
      sourceEventOffsets: [0],
    }),
  ];
}

export function handleAgentRequestLoanCommand(input: {
  readonly command: CommandEnvelope<'AgentRequestLoan', unknown>;
  readonly projection: WorldProjection;
  readonly policy: CreditPolicy;
  readonly nextSequence: number;
}): WorldEvent[] {
  const agent = resolveCommandAgent(input.projection, input.command);
  const payloadResult = parsePayload(() => assertAgentRequestLoanPayload(input.command.payload));
  if (payloadResult.status === 'invalid') {
    return rejectCommand(input, 'AgentRequestLoan', payloadResult.reason);
  }
  const payload = payloadResult.payload;
  const bank = input.projection.bank;
  if (
    input.projection.estateCredit &&
    bank &&
    estateCreditOutstandingLoanCount(bank, agent.agentId) >=
      input.projection.estateCredit.policy.maxLoansPerCustomer
  ) {
    return rejectCommand(input, 'AgentRequestLoan', 'estate-credit-loan-capacity-unreserved');
  }
  // Deterministic loan id derived from the command so replay reproduces it.
  const loanId = asLoanId(`${input.command.id}:loan:0`);
  const issue = {
    bank,
    loanId,
    borrowerAgentId: agent.agentId,
    amount: payload.amount,
    issuedAt: input.projection.clock.now,
    policy: input.policy,
  };
  // credit-v2: no new loan while defaulted debt is outstanding; defaulted loans count.
  const decision = isTimeWeightedBank(bank)
    ? decideIssueLoanV2({ ...issue, riskPolicy: CREDIT_V2_RISK_POLICY })
    : decideIssueLoan(issue);
  if (decision.status === 'rejected') {
    return rejectCommand(input, 'AgentRequestLoan', decision.reason);
  }
  const bankPreviousBalance = bank?.balance ?? 0;
  return [
    makeEvent(input, 0, 'LoanIssued', {
      loanId,
      borrowerAgentId: agent.agentId,
      principal: payload.amount,
      dailyInterestRate: input.policy.loanDailyInterestRate,
      termDays: input.policy.loanTermDays,
      issuedAt: input.projection.clock.now,
      borrowerPreviousBalance: agent.balance,
      borrowerNextBalance: agent.balance + payload.amount,
      bankPreviousBalance,
      bankNextBalance: bankPreviousBalance - payload.amount,
      policyVersion: input.policy.policyVersion,
    }),
    makeMemoryEvent(input, 1, {
      summary: `Borrowed ${formatYuan(payload.amount)} from the town bank at a daily interest rate of ${input.policy.loanDailyInterestRate} over ${input.policy.loanTermDays} days.`,
      status: 'succeeded',
      tags: ['bank', 'loan', loanId],
      sourceEventOffsets: [0],
    }),
  ];
}

/**
 * credit-v2: a borrower repays defaulted debt in cash (interest first), which lifts the new-loan
 * block once the debt is gone. Only on a time-weighted bank; v1 towns keep their default rules.
 */
export function handleAgentRepayDefaultedLoanCommand(input: {
  readonly command: CommandEnvelope<'AgentRepayDefaultedLoan', unknown>;
  readonly projection: WorldProjection;
  readonly nextSequence: number;
}): WorldEvent[] {
  const agent = resolveCommandAgent(input.projection, input.command);
  const payloadResult = parsePayload(() =>
    assertAgentRepayDefaultedLoanPayload(input.command.payload),
  );
  if (payloadResult.status === 'invalid') {
    return rejectCommand(input, 'AgentRepayDefaultedLoan', payloadResult.reason);
  }
  const payload = payloadResult.payload;
  const bank = input.projection.bank;
  if (!isTimeWeightedBank(bank))
    return rejectCommand(input, 'AgentRepayDefaultedLoan', 'credit-v2-not-enabled');
  const loan = bank?.loans[payload.loanId];
  if (loan === undefined || loan.borrowerAgentId !== agent.agentId)
    return rejectCommand(input, 'AgentRepayDefaultedLoan', `not your loan: ${payload.loanId}`);
  const amount = Math.min(payload.amount, agent.balance);
  if (!(amount > 0))
    return rejectCommand(
      input,
      'AgentRepayDefaultedLoan',
      `insufficient balance: available ${formatYuan(agent.balance)}`,
    );
  const decision = decideRecoverDefaultedLoan({
    bank,
    loanId: asLoanId(payload.loanId),
    amount,
    recoveredAt: input.projection.clock.now,
    riskPolicy: CREDIT_V2_RISK_POLICY,
  });
  if (decision.status === 'rejected')
    return rejectCommand(input, 'AgentRepayDefaultedLoan', decision.reason);
  const event = decision.events[0];
  if (event?.type !== 'DefaultedLoanRecovered')
    return rejectCommand(input, 'AgentRepayDefaultedLoan', 'unexpected-credit-decision');
  const bankPreviousBalance = bank?.balance ?? 0;
  return [
    makeEvent(input, 0, 'DefaultedLoanRecovered', {
      loanId: event.loanId,
      borrowerAgentId: event.borrowerAgentId,
      recoveredAt: event.recoveredAt,
      paidAmount: event.paidAmount,
      interestPaid: event.interestPaid,
      principalPaid: event.principalPaid,
      borrowerPreviousBalance: agent.balance,
      borrowerNextBalance: agent.balance - event.paidAmount,
      bankPreviousBalance,
      bankNextBalance: bankPreviousBalance + event.paidAmount,
      riskPolicyVersion: CREDIT_V2_RISK_POLICY.version,
    }),
    makeMemoryEvent(input, 1, {
      summary: `Repaid ${formatYuan(event.paidAmount)} of defaulted loan ${event.loanId} to the town bank.`,
      status: 'succeeded',
      tags: ['bank', 'loan', event.loanId],
      sourceEventOffsets: [0],
    }),
  ];
}
