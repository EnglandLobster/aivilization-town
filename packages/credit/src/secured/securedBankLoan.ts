/**
 * A bank loan that names pledges (W1 Track C). The town bank's own aggregate still owns the loan
 * book; this adapter asks the pledge register whether the named assets secure the advance, then
 * delegates issuance to the existing decision. It never changes the bank's reserve rule or creates
 * money, and it releases the liens when the loan is fully repaid.
 *
 * `credit` may not import `authority`, so the security check runs against the mirrored contract
 * shape the world handler already validated (see `bilateralLoan.ts`).
 */
import type { AgentId, LoanId } from '@aivilization/sim-core';
import { decideIssueLoan, type CreditDomainEvent } from '../aggregate';
import { TOWN_BANK_ACCOUNT_OWNER_ID, type BankState } from '../model';
import type { CreditPolicy } from '../policy';
import type { BilateralLoanContract } from '../securedCredit';
import {
  applyPledgeEvent,
  bindContractPledges,
  decidePledgeSecurity,
  decideReleasePledge,
  releaseContractBindings,
  type PledgeEvent,
  type PledgeLedger,
  type PledgeSecurityPolicy,
} from './pledgeRegister';

export type SecuredBankLoanAcceptance = {
  readonly accepted: true;
  /** The existing bank facts (`LoanIssued`); no cash is created by this adapter. */
  readonly events: readonly CreditDomainEvent[];
  /**
   * The pledge facts the caller commits in the same batch as `events`: the contract binding. The
   * bank's `LoanIssued` does not name pledges, so this fact is what a replay rebuilds the binding
   * from; `nextPledges` is exactly `pledgeEvents` applied to the input ledger.
   */
  readonly pledgeEvents: readonly PledgeEvent[];
  /** The pledge ledger with the contract's bindings established. */
  readonly nextPledges: PledgeLedger;
};

export type SecuredBankLoanRefusal = { readonly accepted: false; readonly reason: string };

export type SecuredBankLoanDecision = SecuredBankLoanAcceptance | SecuredBankLoanRefusal;

/**
 * Issue a bank loan against named pledges. The contract must describe this exact loan: the bank is
 * the lender, the borrower and principal match, and every pledge is active and clears the LTV cap.
 */
export function decideIssueSecuredBankLoan(input: {
  readonly bank: BankState | undefined;
  readonly loanId: LoanId;
  readonly borrowerAgentId: AgentId;
  readonly amount: number;
  readonly issuedAt: number;
  readonly policy: CreditPolicy;
  readonly securityPolicy: PledgeSecurityPolicy;
  readonly pledges: PledgeLedger;
  readonly contract: BilateralLoanContract;
}): SecuredBankLoanDecision {
  if (input.contract.contractId !== input.loanId)
    return { accepted: false, reason: 'secured-bank-loan:contract-id-mismatch' };
  if (input.contract.borrowerId !== input.borrowerAgentId)
    return { accepted: false, reason: 'secured-bank-loan:borrower-mismatch' };
  if (input.contract.lenderId !== TOWN_BANK_ACCOUNT_OWNER_ID)
    return { accepted: false, reason: 'secured-bank-loan:lender-not-bank' };
  if (input.contract.principal !== input.amount)
    return { accepted: false, reason: 'secured-bank-loan:principal-mismatch' };
  const security = decidePledgeSecurity({
    pledges: input.pledges,
    contract: input.contract,
    policy: input.securityPolicy,
  });
  if (!security.accepted) return security;
  const bound = bindContractPledges({
    ledger: input.pledges,
    contractId: input.contract.contractId,
    pledgeIds: input.contract.pledgeIds,
  });
  if (!bound.ok) return { accepted: false, reason: bound.reason };
  const pledgeEvents: PledgeEvent[] =
    input.contract.pledgeIds.length === 0
      ? []
      : [
          {
            type: 'PledgeContractBound',
            contractId: input.contract.contractId,
            pledgeIds: [...input.contract.pledgeIds],
            at: input.issuedAt,
          },
        ];
  const decision = decideIssueLoan({
    bank: input.bank,
    loanId: input.loanId,
    borrowerAgentId: input.borrowerAgentId,
    amount: input.amount,
    issuedAt: input.issuedAt,
    policy: input.policy,
  });
  if (decision.status === 'rejected') return { accepted: false, reason: decision.reason };
  return {
    accepted: true,
    events: decision.events,
    pledgeEvents,
    nextPledges: pledgeEvents.reduce(applyPledgeEvent, input.pledges),
  };
}

/**
 * Release every lien on a bank loan when a full repayment fact closes it. A partial repayment
 * leaves the liens in place; the caller reuses this on each settlement.
 */
export function decideReleaseBankLoanPledges(input: {
  readonly pledges: PledgeLedger;
  readonly contract: BilateralLoanContract;
  readonly repayment: Extract<CreditDomainEvent, { readonly type: 'LoanRepaid' }>;
}):
  | {
      readonly accepted: true;
      readonly events: readonly PledgeEvent[];
      readonly next: PledgeLedger;
    }
  | SecuredBankLoanRefusal {
  if (input.repayment.loanId !== input.contract.contractId)
    return { accepted: false, reason: 'secured-bank-loan:repayment-contract-mismatch' };
  if (input.repayment.borrowerAgentId !== input.contract.borrowerId)
    return { accepted: false, reason: 'secured-bank-loan:repayment-borrower-mismatch' };
  if (input.repayment.status !== 'repaid')
    return { accepted: true, events: [], next: input.pledges };
  let next = input.pledges;
  const events: PledgeEvent[] = [];
  for (const pledgeId of input.contract.pledgeIds) {
    const pledge = next.pledges[pledgeId];
    if (pledge === undefined || pledge.status !== 'active') continue;
    const released = decideReleasePledge({
      ledger: next,
      pledgeId,
      at: input.repayment.settledAt,
      reason: 'repaid',
      contractId: input.contract.contractId,
    });
    if (!released.accepted) return released;
    next = released.next;
    events.push(...released.events);
  }
  return { accepted: true, events, next: releaseContractBindings(next, input.contract.contractId) };
}
