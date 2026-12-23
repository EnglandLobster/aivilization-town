import { asAgentId, ceilCents, floorCents, roundCents, type AgentId } from '@aivilization/sim-core';
import { applyCreditDomainEvent, splitLoanPayment, type CreditDomainEvent } from './aggregate';
import { assertValidBankState, normalizeBankState, type BankState } from './model';
import { validateCreditPolicy, type CreditPolicy } from './policy';

/**
 * One daily credit accrual cadence (application scheduler adapter passes the
 * crossed day boundaries one at a time; this function decides exactly one).
 *
 * Per cadence, in deterministic order:
 * 1. Active loans (loanId order): interest accrues on principal, then the
 *    daily installment is auto-collected from the borrower's cash — the due
 *    amount is the remaining-principal amortization share plus all accrued
 *    interest, and the collected amount is min(due, borrower balance),
 *    applied interest-first. Under-covered days increment the consecutive
 *    missed-payment counter (a fully covered day resets it); once the counter
 *    exceeds `graceMissedPayments` the loan defaults.
 * 2. Deposit interest (agentId order): each settling depositor earns
 *    `deposit × depositDailyInterestRate`, paid out of the post-repayment
 *    bank cash account. A bank without enough cash pays what it has in
 *    agentId order (bank losses are the spread-cost of banking); deposit
 *    principal is never reduced by interest settlement.
 *
 * `borrowerBalance` returns the agent's current cash, or `undefined` when the
 * agent does not settle in this cadence (amortized bucket rotation, or the
 * agent left this partition) — its loans and deposits simply skip the cadence.
 */
export type DailyCreditAccrualInput = {
  readonly bank: BankState;
  readonly now: number;
  readonly policy: CreditPolicy;
  readonly borrowerBalance: (agentId: AgentId) => number | undefined;
};
/** Explicit new collection semantics; recorded loan events keep their existing replay meaning. */
export const CREDIT_SHARED_CASH_BUDGET_POLICY = {
  version: 'credit-shared-borrower-cash-budget-v1',
  order: 'loan-id-before-deposit-interest',
  cashRead: 'one-actual-source-read-per-customer-per-cadence',
} as const;
