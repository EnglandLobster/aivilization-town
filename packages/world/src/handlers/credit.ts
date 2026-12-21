import { formatYuan } from '@aivilization/economy';
import { asAgentId, asLoanId, type CommandEnvelope } from '@aivilization/sim-core';
import {
  assertAgentDepositPayload,
  assertAgentRepayDefaultedLoanPayload,
  assertAgentRequestLoanPayload,
  assertAgentWithdrawPayload,
} from '../commands';
import {
  activeLoansByBorrower,
  countedLoansByBorrower,
  CREDIT_RISK_POLICY,
  decideDeposit,
  decideTimedDeposit,
  decideIssueLoan,
  decideIssueLoanChecked,
  decideRecoverDefaultedLoan,
  decideWithdraw,
  decideTimedWithdraw,
  estateCreditOutstandingLoanCount,
  getAgentDepositBalance,
  isTimeWeightedBank,
  isUnresolvedDefault,
  resolveCreditLimit,
  resolveCreditLimitForBank,
  withdrawableDepositBalance,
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
 * Shared town-bank preconditions used by both command handlers and affordance menus so menus
 * never offer actions the town bank will unconditionally reject.
 */
export function townBankDepositRefusal(input: {
  readonly projection: WorldProjection;
  readonly agentId: string;
  readonly amount?: number;
}): string | undefined {
  const bank = input.projection.bank;
  if (bank === undefined) return 'bank is unavailable';
  const agent = input.projection.agents[input.agentId];
  if (agent === undefined) return 'agent is missing';
  const needed = input.amount ?? 1;
  if (agent.balance < needed)
    return `insufficient balance: required ${formatYuan(needed)}, available ${formatYuan(agent.balance)}`;
  return undefined;
}

export function townBankWithdrawableCents(input: {
  readonly projection: WorldProjection;
  readonly agentId: string;
}): number {
  const bank = input.projection.bank;
  if (bank === undefined) return 0;
  const id = asAgentId(input.agentId);
  const deposit = isTimeWeightedBank(bank)
    ? withdrawableDepositBalance(bank, id)
    : getAgentDepositBalance(bank, id);
  return Math.max(0, Math.min(deposit, bank.balance));
}

export function townBankWithdrawRefusal(input: {
  readonly projection: WorldProjection;
  readonly agentId: string;
  readonly amount?: number;
}): string | undefined {
  const bank = input.projection.bank;
  if (bank === undefined) return 'bank is unavailable';
  const agent = input.projection.agents[input.agentId];
  if (agent === undefined) return 'agent is missing';
  const needed = input.amount ?? 1;
  const available = townBankWithdrawableCents({
    projection: input.projection,
    agentId: input.agentId,
  });
  if (available < needed) return 'insufficient withdrawable deposit';
  return undefined;
}

export function townBankRepayDefaultedLoanRefusal(input: {
  readonly projection: WorldProjection;
  readonly agentId: string;
  readonly loanId: string;
  readonly amount?: number;
}): string | undefined {
  const bank = input.projection.bank;
  if (!isTimeWeightedBank(bank)) return 'credit-v2-not-enabled';
  const agent = input.projection.agents[input.agentId];
  if (agent === undefined) return 'agent is missing';
  const loan = bank?.loans[input.loanId];
  if (loan === undefined || loan.borrowerAgentId !== agent.agentId)
    return `not your loan: ${input.loanId}`;
  if (!isUnresolvedDefault(loan)) return `loan is not in unresolved default: ${input.loanId}`;
  const available =
    input.amount === undefined ? agent.balance : Math.min(input.amount, agent.balance);
  if (!(available > 0)) return `insufficient balance: available ${formatYuan(agent.balance)}`;
  return undefined;
}

export function townBankLoanEligibility(input: {
  readonly projection: WorldProjection;
  readonly agentId: string;
  readonly policy: CreditPolicy;
}): { readonly limit: number; readonly open: number; readonly allowed: boolean } {
  const bank = input.projection.bank;
  if (bank === undefined) return { limit: 0, open: 0, allowed: false };
  const id = asAgentId(input.agentId);
  const v2 = isTimeWeightedBank(bank);
  const limit = v2
    ? resolveCreditLimitForBank({ bank, borrowerAgentId: id, policy: input.policy })
    : resolveCreditLimit({ history: bank.creditHistoryByAgent[id], policy: input.policy });
  const open = (v2 ? countedLoansByBorrower(bank, id) : activeLoansByBorrower(bank, id)).length;
  const estateBlocked =
    input.projection.estateCredit !== undefined &&
    estateCreditOutstandingLoanCount(bank, id) >=
      input.projection.estateCredit.policy.maxLoansPerCustomer;
  const capped = Math.min(limit, bank.balance);
  return {
    limit: capped,
    open,
    allowed: !estateBlocked && capped >= 1 && open < input.policy.maxLoansPerAgent,
  };
}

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
    const timed = decideTimedDeposit({
      bank,
      agentId: agent.agentId,
      amount: payload.amount,
      madeAt,
      riskPolicy: CREDIT_RISK_POLICY,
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
        riskPolicyVersion: CREDIT_RISK_POLICY.version,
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
    const timed = decideTimedWithdraw({
      bank,
      agentId: agent.agentId,
      amount: payload.amount,
      withdrawnAt,
      riskPolicy: CREDIT_RISK_POLICY,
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
        riskPolicyVersion: CREDIT_RISK_POLICY.version,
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
    ? decideIssueLoanChecked({ ...issue, riskPolicy: CREDIT_RISK_POLICY })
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
  const refusal = townBankRepayDefaultedLoanRefusal({
    projection: input.projection,
    agentId: agent.agentId,
    loanId: payload.loanId,
    amount: payload.amount,
  });
  if (refusal !== undefined) {
    return rejectCommand(input, 'AgentRepayDefaultedLoan', refusal);
  }
  const amount = Math.min(payload.amount, agent.balance);
  const decision = decideRecoverDefaultedLoan({
    bank,
    loanId: asLoanId(payload.loanId),
    amount,
    recoveredAt: input.projection.clock.now,
    riskPolicy: CREDIT_RISK_POLICY,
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
      riskPolicyVersion: CREDIT_RISK_POLICY.version,
    }),
    makeMemoryEvent(input, 1, {
      summary: `Repaid ${formatYuan(event.paidAmount)} of defaulted loan ${event.loanId} to the town bank.`,
      status: 'succeeded',
      tags: ['bank', 'loan', event.loanId],
      sourceEventOffsets: [0],
    }),
  ];
}
