import { tradeFactsEqual as equal } from '@aivilization/commerce';
import { assertResidentEstateCreditSnapshot } from '../residentEstateCredit';
import { cowSet } from '../projectionDraft';
import {
  assertMoneySupplyDelta,
  createMoneyTransfer,
  economicAccount,
  type EconomicAccountSector,
} from '@aivilization/economy';
import {
  applyCreditV2DomainEvent,
  assertValidBankState,
  CREDIT_V2_RISK_POLICY,
  type CreditV2DomainEvent,
  normalizeBankState,
  TOWN_BANK_ACCOUNT_OWNER_ID,
  CREDIT_SHARED_CASH_BUDGET_POLICY,
} from '@aivilization/credit';
import type { AgentId } from '@aivilization/sim-core';
import type { WorldEvent } from '../events';
import type { WorldAgentState, WorldProjection } from '../projection';

/**
 * Projection adapter for the credit bounded context. Banking state
 * transitions are delegated to the credit aggregate; this adapter only moves
 * the counterpart agent cash accounts and checks that every movement is a
 * supply-neutral transfer between circulating accounts.
 */
function applyCreditProjectionEventUnchecked(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (
    (event.type === 'LoanRepaid' ||
      event.type === 'LoanDefaulted' ||
      event.type === 'DepositInterestPaid') &&
    event.payload.collectionPolicyVersion !== undefined &&
    (event.payload.collectionPolicyVersion !== CREDIT_SHARED_CASH_BUDGET_POLICY.version ||
      projection.estateCredit?.policy.collectionPolicyVersion !==
        event.payload.collectionPolicyVersion ||
      projection.estateCredit.creditPolicy.policyVersion !== event.payload.policyVersion)
  )
    throw Error('credit-explicit-shared-budget-source-required');
  switch (event.type) {
    case 'TownBankSnapshotRecorded': {
      const bank = normalizeBankState(event.payload.bank);
      assertValidBankState(bank);
      if (projection.estateCredit) {
        assertResidentEstateCreditSnapshot({ ...projection, bank });
        if (
          !equal(bank, projection.bank) ||
          event.payload.recordedAt !== event.occurredAt ||
          event.occurredAt !== projection.clock.now ||
          event.payload.policyVersion !== projection.estateCredit.creditPolicy.policyVersion
        )
          throw Error('estate-credit-bank-snapshot-import-not-supported');
      }
      return { ...projection, bank };
    }
    case 'BankInterestCredited': {
      assertBankTransfer(event, 'bank', event.payload.agentId, event.payload.amount);
      return updateAgent(projection, event.payload.agentId, (agent) => ({
        ...agent,
        balance: event.payload.nextBalance,
      }));
    }
    case 'DepositMade': {
      assertBankTransfer(event, 'agent', event.payload.agentId, event.payload.amount);
      return updateAgent(
        applyBankEvent(projection, {
          type: 'DepositMade',
          agentId: event.payload.agentId,
          amount: event.payload.amount,
        }),
        event.payload.agentId,
        (agent) => ({ ...agent, balance: event.payload.nextBalance }),
      );
    }
    case 'WithdrawalMade': {
      assertBankTransfer(event, 'bank', event.payload.agentId, event.payload.amount);
      return updateAgent(
        applyBankEvent(projection, {
          type: 'WithdrawalMade',
          agentId: event.payload.agentId,
          amount: event.payload.amount,
        }),
        event.payload.agentId,
        (agent) => ({ ...agent, balance: event.payload.nextBalance }),
      );
    }
    case 'LoanIssued': {
      assertBankTransfer(event, 'bank', event.payload.borrowerAgentId, event.payload.principal);
      return updateAgent(
        applyBankEvent(projection, {
          type: 'LoanIssued',
          loanId: event.payload.loanId,
          borrowerAgentId: event.payload.borrowerAgentId,
          principal: event.payload.principal,
          dailyInterestRate: event.payload.dailyInterestRate,
          termDays: event.payload.termDays,
          issuedAt: event.payload.issuedAt,
        }),
        event.payload.borrowerAgentId,
        (agent) => ({ ...agent, balance: event.payload.borrowerNextBalance }),
      );
    }
    case 'LoanRepaid': {
      if (event.payload.paidAmount > 0) {
        assertBankTransfer(event, 'agent', event.payload.borrowerAgentId, event.payload.paidAmount);
      }
      return updateAgent(
        applyBankEvent(projection, {
          type: 'LoanRepaid',
          loanId: event.payload.loanId,
          borrowerAgentId: event.payload.borrowerAgentId,
          settledAt: event.payload.settledAt,
          interestAccrued: event.payload.interestAccrued,
          paidAmount: event.payload.paidAmount,
          interestPaid: event.payload.interestPaid,
          principalPaid: event.payload.principalPaid,
          missedPayments: event.payload.missedPayments,
          status: event.payload.status,
        }),
        event.payload.borrowerAgentId,
        (agent) => ({ ...agent, balance: event.payload.borrowerNextBalance }),
      );
    }
    case 'LoanDefaulted': {
      if (event.payload.paidAmount > 0) {
        assertBankTransfer(event, 'agent', event.payload.borrowerAgentId, event.payload.paidAmount);
      }
      return updateAgent(
        applyBankEvent(projection, {
          type: 'LoanDefaulted',
          loanId: event.payload.loanId,
          borrowerAgentId: event.payload.borrowerAgentId,
          defaultedAt: event.payload.defaultedAt,
          interestAccrued: event.payload.interestAccrued,
          paidAmount: event.payload.paidAmount,
          interestPaid: event.payload.interestPaid,
          principalPaid: event.payload.principalPaid,
          missedPayments: event.payload.missedPayments,
          outstandingPrincipal: event.payload.outstandingPrincipal,
          outstandingInterest: event.payload.outstandingInterest,
        }),
        event.payload.borrowerAgentId,
        (agent) => ({ ...agent, balance: event.payload.borrowerNextBalance }),
      );
    }
    case 'LoanWrittenOff':
      // Pure book operation: no cash moves, so no agent balance update and no
      // supply assertion (the loan money was already circulating).
      return applyBankEvent(projection, {
        type: 'LoanWrittenOff',
        loanId: event.payload.loanId,
        borrowerAgentId: event.payload.borrowerAgentId,
        writtenOffAt: event.payload.writtenOffAt,
        outstandingPrincipal: event.payload.outstandingPrincipal,
        outstandingInterest: event.payload.outstandingInterest,
      });
    case 'DepositForfeited':
      // Pure book operation: the deposit liability is extinguished without a
      // transfer; the bank keeps the cash and moneySupply is unchanged.
      return applyBankEvent(projection, {
        type: 'DepositForfeited',
        agentId: event.payload.agentId,
        forfeitedAmount: event.payload.forfeitedAmount,
        forfeitedAt: event.payload.forfeitedAt,
      });
    case 'DepositInterestPaid': {
      let next = applyBankEvent(projection, {
        type: 'DepositInterestPaid',
        paidAt: event.payload.paidAt,
        payments: event.payload.payments.map((payment) => ({
          agentId: payment.agentId,
          amount: payment.amount,
        })),
      });
      for (const payment of event.payload.payments) {
        assertBankTransfer(event, 'bank', payment.agentId, payment.amount);
        next = updateAgent(next, payment.agentId, (agent) => ({
          ...agent,
          balance: payment.nextBalance,
        }));
      }
      return next;
    }
    // credit-v2: the time-weighted bank (`@aivilization/credit` creditV2).
    case 'TimeWeightedDepositAccrualStarted':
      assertRiskPolicy(event.payload.policyVersion);
      if (projection.estateCredit) throw Error('credit-v2-requires-no-estate-credit');
      return applyBankEvent(projection, {
        type: 'TimeWeightedDepositAccrualStarted',
        startedAt: event.payload.startedAt,
        policyVersion: event.payload.policyVersion,
      });
    case 'TimedDepositMade': {
      assertRiskPolicy(event.payload.riskPolicyVersion);
      assertBankTransfer(event, 'agent', event.payload.agentId, event.payload.amount);
      return moveCash(
        applyBankEvent(projection, {
          type: 'TimedDepositMade',
          agentId: event.payload.agentId,
          amount: event.payload.amount,
          madeAt: event.payload.madeAt,
        }),
        event.payload.agentId,
        -event.payload.amount,
      );
    }
    case 'TimedWithdrawalMade': {
      assertRiskPolicy(event.payload.riskPolicyVersion);
      assertBankTransfer(event, 'bank', event.payload.agentId, event.payload.amount);
      return moveCash(
        applyBankEvent(projection, {
          type: 'TimedWithdrawalMade',
          agentId: event.payload.agentId,
          amount: event.payload.amount,
          withdrawnAt: event.payload.withdrawnAt,
        }),
        event.payload.agentId,
        event.payload.amount,
      );
    }
    case 'LoanInstallmentCollected': {
      const p = event.payload;
      assertRiskPolicy(p.riskPolicyVersion);
      // Only the cash part leaves the wallet; the deposit set-off is a book entry in the bank.
      if (p.cashPaid > 0) assertBankTransfer(event, 'agent', p.borrowerAgentId, p.cashPaid);
      return moveCash(
        applyBankEvent(projection, {
          type: 'LoanInstallmentCollected',
          loanId: p.loanId,
          borrowerAgentId: p.borrowerAgentId,
          settledAt: p.settledAt,
          interestAccrued: p.interestAccrued,
          cashPaid: p.cashPaid,
          depositSetOff: p.depositSetOff,
          interestPaid: p.interestPaid,
          principalPaid: p.principalPaid,
          missedPayments: p.missedPayments,
          status: p.status,
          policyVersion: p.riskPolicyVersion,
        }),
        p.borrowerAgentId,
        -p.cashPaid,
      );
    }
    case 'DefaultedDebtSetOff':
      assertRiskPolicy(event.payload.riskPolicyVersion);
      return applyBankEvent(projection, {
        type: 'DefaultedDebtSetOff',
        loanId: event.payload.loanId,
        borrowerAgentId: event.payload.borrowerAgentId,
        setOffAt: event.payload.setOffAt,
        amount: event.payload.amount,
        interestApplied: event.payload.interestApplied,
        principalApplied: event.payload.principalApplied,
      });
    case 'DefaultedLoanRecovered': {
      const p = event.payload;
      assertRiskPolicy(p.riskPolicyVersion);
      assertBankTransfer(event, 'agent', p.borrowerAgentId, p.paidAmount);
      return moveCash(
        applyBankEvent(projection, {
          type: 'DefaultedLoanRecovered',
          loanId: p.loanId,
          borrowerAgentId: p.borrowerAgentId,
          recoveredAt: p.recoveredAt,
          paidAmount: p.paidAmount,
          interestPaid: p.interestPaid,
          principalPaid: p.principalPaid,
        }),
        p.borrowerAgentId,
        -p.paidAmount,
      );
    }
    case 'DefaultedLoanWrittenOff':
      assertRiskPolicy(event.payload.riskPolicyVersion);
      return applyBankEvent(projection, {
        type: 'DefaultedLoanWrittenOff',
        loanId: event.payload.loanId,
        borrowerAgentId: event.payload.borrowerAgentId,
        writtenOffAt: event.payload.writtenOffAt,
        outstandingPrincipal: event.payload.outstandingPrincipal,
        outstandingInterest: event.payload.outstandingInterest,
      });
    case 'TimeWeightedDepositInterestPaid': {
      const p = event.payload;
      assertRiskPolicy(p.riskPolicyVersion);
      let next = applyBankEvent(projection, {
        type: 'TimeWeightedDepositInterestPaid',
        paidAt: p.paidAt,
        policyVersion: p.riskPolicyVersion,
        settlements: p.settlements.map((settlement) => ({
          agentId: settlement.agentId,
          weightedBalanceMs: settlement.weightedBalanceMs,
          interestBearingBalanceMs: settlement.interestBearingBalanceMs,
          amount: settlement.amount,
        })),
      });
      // A positive amount is interest credited from the bank's cash to the depositor's wallet.
      for (const settlement of p.settlements) {
        if (!(settlement.amount > 0)) continue;
        assertBankTransfer(event, 'bank', settlement.agentId, settlement.amount);
        next = moveCash(next, settlement.agentId, settlement.amount);
      }
      return next;
    }
    default:
      return undefined;
  }
}

function assertRiskPolicy(version: string): void {
  if (version !== CREDIT_V2_RISK_POLICY.version) throw Error('unsupported-credit-risk-policy');
}

/** A wallet moved by exactly the bank's cash leg (never by an audit field of the payload). */
function moveCash(projection: WorldProjection, agentId: AgentId, delta: number): WorldProjection {
  if (delta === 0) return projection;
  return updateAgent(projection, agentId, (agent) => {
    const balance = agent.balance + delta;
    if (balance < -1e-9) throw Error(`credit cash leg overdraws ${agentId}`);
    return { ...agent, balance: Math.max(0, balance) };
  });
}

/** v1 events fold exactly as before (the credit-v2 applier delegates them unchanged). */
function applyBankEvent(projection: WorldProjection, event: CreditV2DomainEvent): WorldProjection {
  return { ...projection, bank: applyCreditV2DomainEvent(projection.bank, event) };
}

function assertBankTransfer(
  event: WorldEvent,
  fromSector: 'agent' | 'bank',
  agentId: AgentId,
  amount: number,
): void {
  const toSector: EconomicAccountSector = fromSector === 'agent' ? 'bank' : 'agent';
  const transaction = createMoneyTransfer({
    transactionId: event.id,
    reason: `bank-${event.type}`,
    from:
      fromSector === 'agent'
        ? economicAccount('agent', agentId)
        : economicAccount('bank', TOWN_BANK_ACCOUNT_OWNER_ID),
    to:
      toSector === 'bank'
        ? economicAccount('bank', TOWN_BANK_ACCOUNT_OWNER_ID)
        : economicAccount('agent', agentId),
    amount,
  });
  // Both accounts are in circulation, so banking never moves the money supply.
  assertMoneySupplyDelta({ transaction, moneySupplyDelta: 0 });
}

function updateAgent(
  projection: WorldProjection,
  agentId: AgentId,
  update: (agent: WorldAgentState) => WorldAgentState,
): WorldProjection {
  const current = projection.agents[agentId];
  if (current === undefined) {
    throw new Error(`unknown agent ${agentId}`);
  }
  return {
    ...projection,
    agents: cowSet('agents', projection.agents, agentId, update(current)),
  };
}

/** Cross-domain subject and reserved claim capacity are checked on the completed atomic bank effect. */
export function applyCreditProjectionEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  const next = applyCreditProjectionEventUnchecked(projection, event);
  if (next) assertResidentEstateCreditSnapshot(next);
  return next;
}
