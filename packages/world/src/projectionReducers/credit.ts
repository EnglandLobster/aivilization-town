import { cowSet } from '../projectionDraft';
import {
  assertMoneySupplyDelta,
  createMoneyTransfer,
  economicAccount,
  type EconomicAccount,
} from '@aivilization/economy';
import {
  applyCreditEvent,
  CREDIT_RISK_POLICY,
  firmIdOfBorrower,
  type CreditEvent,
  TOWN_BANK_ACCOUNT_OWNER_ID,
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
    (event.type === 'LoanRepaid' || event.type === 'LoanDefaulted') &&
    event.payload.collectionPolicyVersion !== undefined
  )
    throw Error('credit-explicit-shared-budget-source-required');
  switch (event.type) {
    case 'LoanIssued': {
      assertBankTransfer(event, 'bank', event.payload.borrowerAgentId, event.payload.principal);
      const nextBank = applyBankEvent(projection, {
        type: 'LoanIssued',
        loanId: event.payload.loanId,
        borrowerAgentId: event.payload.borrowerAgentId,
        principal: event.payload.principal,
        dailyInterestRate: event.payload.dailyInterestRate,
        termDays: event.payload.termDays,
        issuedAt: event.payload.issuedAt,
        ...(event.payload.collateral === undefined ? {} : { collateral: event.payload.collateral }),
        ...(event.payload.guarantorId === undefined
          ? {}
          : { guarantorId: event.payload.guarantorId }),
        ...(event.payload.rateBreakdown === undefined
          ? {}
          : { rateBreakdown: event.payload.rateBreakdown }),
      });
      if (firmIdOfBorrower(event.payload.borrowerAgentId) !== undefined)
        return moveCash(nextBank, event.payload.borrowerAgentId, event.payload.principal);
      return updateAgent(nextBank, event.payload.borrowerAgentId, (agent) => ({
        ...agent,
        balance: event.payload.borrowerNextBalance,
      }));
    }
    case 'LoanRepaid': {
      if (event.payload.paidAmount > 0) {
        assertBankTransfer(event, 'agent', event.payload.borrowerAgentId, event.payload.paidAmount);
      }
      const nextBank = applyBankEvent(projection, {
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
      });
      if (firmIdOfBorrower(event.payload.borrowerAgentId) !== undefined)
        return moveCash(nextBank, event.payload.borrowerAgentId, -event.payload.paidAmount);
      return updateAgent(nextBank, event.payload.borrowerAgentId, (agent) => ({
        ...agent,
        balance: event.payload.borrowerNextBalance,
      }));
    }
    case 'LoanDefaulted': {
      if (event.payload.paidAmount > 0) {
        assertBankTransfer(event, 'agent', event.payload.borrowerAgentId, event.payload.paidAmount);
      }
      if (firmIdOfBorrower(event.payload.borrowerAgentId) !== undefined)
        return moveCash(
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
          -event.payload.paidAmount,
        );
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
    // credit-v2: the time-weighted bank (`@aivilization/credit` creditV2).
    case 'TimeWeightedDepositAccrualStarted':
      assertRiskPolicy(event.payload.policyVersion);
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
    case 'LoanAssumed':
      return applyBankEvent(projection, {
        type: 'LoanAssumed',
        ...event.payload,
      });
    case 'LoanDebtAdjusted':
      return applyBankEvent(projection, {
        type: 'LoanDebtAdjusted',
        ...event.payload,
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
  if (version !== CREDIT_RISK_POLICY.version) throw Error('unsupported-credit-risk-policy');
}

/** A wallet or firm account moved by exactly the bank's cash leg (never by an audit field). */
function moveCash(projection: WorldProjection, agentId: AgentId, delta: number): WorldProjection {
  if (delta === 0) return projection;
  const firmId = firmIdOfBorrower(agentId);
  if (firmId !== undefined) {
    const firm = projection.enterprises[firmId];
    if (firm === undefined) throw new Error(`credit cash leg unknown firm ${firmId}`);
    const balance = firm.balance + delta;
    if (balance < -1e-9) throw new Error(`credit cash leg overdraws firm ${firmId}`);
    return {
      ...projection,
      enterprises: cowSet('enterprises', projection.enterprises, firmId, {
        ...firm,
        balance: Math.max(0, balance),
      }),
    };
  }
  return updateAgent(projection, agentId, (agent) => {
    const balance = agent.balance + delta;
    if (balance < -1e-9) throw Error(`credit cash leg overdraws ${agentId}`);
    return { ...agent, balance: Math.max(0, balance) };
  });
}

/** v1 events fold exactly as before (the credit-v2 applier delegates them unchanged). */
function applyBankEvent(projection: WorldProjection, event: CreditEvent): WorldProjection {
  const bank = applyCreditEvent(projection.bank, event);
  const next = { ...projection, bank };
  if (!('loanId' in event)) return next;
  // The loan is the custody record. Only unpledged stock belongs to the warehouse.
  const before = projection.bank?.loans[event.loanId];
  const after = bank.loans[event.loanId];
  const held = (loan: typeof before) =>
    loan?.collateral?.kind === 'goods' &&
    loan.collateralEnforcedAt === undefined &&
    (loan.status === 'active' || loan.status === 'defaulted')
      ? loan.collateral.quantity
      : 0;
  const delta = held(before) - held(after);
  if (delta === 0) return next;
  const loan = before ?? after!;
  const firmId = firmIdOfBorrower(loan.borrowerAgentId);
  if (firmId === undefined || loan.collateral?.kind !== 'goods') throw Error('pledge-without-firm');
  const firm = projection.enterprises[firmId]!;
  const { commodity } = loan.collateral;
  const inventory = { ...firm.inventory };
  const balance = (inventory[commodity] ?? 0) + delta;
  if (balance < 0) throw Error('pledge-exceeds-inventory');
  if (balance === 0) delete inventory[commodity];
  else inventory[commodity] = balance;
  return {
    ...next,
    enterprises: cowSet('enterprises', projection.enterprises, firmId, { ...firm, inventory }),
  };
}

function borrowerAccount(borrowerAgentId: AgentId): EconomicAccount {
  const firmId = firmIdOfBorrower(borrowerAgentId);
  return firmId === undefined
    ? economicAccount('agent', borrowerAgentId)
    : economicAccount('enterprise', firmId);
}

function assertBankTransfer(
  event: WorldEvent,
  fromSector: 'agent' | 'bank',
  borrowerAgentId: AgentId,
  amount: number,
): void {
  const bankAccount = economicAccount('bank', TOWN_BANK_ACCOUNT_OWNER_ID);
  const other = borrowerAccount(borrowerAgentId);
  const transaction = createMoneyTransfer({
    transactionId: event.id,
    reason: `bank-${event.type}`,
    from: fromSector === 'agent' ? other : bankAccount,
    to: fromSector === 'bank' ? other : bankAccount,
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
  return next;
}
