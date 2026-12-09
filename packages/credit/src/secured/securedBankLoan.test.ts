import { describe, expect, test } from 'vitest';
import { asAgentId, asLoanId } from '@aivilization/sim-core';
import {
  createBilateralLoanLedger,
  createPledgeLedger,
  decideIssueSecuredBankLoan,
  decidePledgeSecurity,
  decideRegisterPledge,
  decideReleaseBankLoanPledges,
  type PledgeLedger,
} from '../index';
import { createBankState, TOWN_BANK_ACCOUNT_OWNER_ID } from '../model';
import type { CreditPolicy } from '../policy';
import type { BilateralLoanContract } from '../securedCredit';

const policy: CreditPolicy = {
  policyVersion: 'test',
  depositDailyInterestRate: 0,
  loanDailyInterestRate: 0.001,
  loanTermDays: 30,
  accrualCadenceMs: 86_400_000,
  reserveRatio: 0.1,
  maxLoansPerAgent: 3,
  graceMissedPayments: 2,
  baseLoanLimit: 1_000,
  creditLimitRepaidBonusRatio: 0.1,
  creditLimitDefaultPenaltyRatio: 0.5,
  creditLimitMinMultiplier: 0.5,
  creditLimitMaxMultiplier: 2,
  source: 'test',
};

const securityPolicy = { maxLtvBps: 10_000, minPledgeValue: 50 };

const contract: BilateralLoanContract = {
  version: 'secured-credit-v1',
  contractId: 'bank-loan-1',
  lenderId: TOWN_BANK_ACCOUNT_OWNER_ID,
  borrowerId: 'r1',
  principal: 100,
  currency: 'CNY',
  interestRateBps: 0,
  dueAt: 30 * 86_400_000,
  pledgeIds: ['p1'],
  defaultAfterMissed: 3,
};

const pledges = (): PledgeLedger => {
  const decision = decideRegisterPledge({
    ledger: createPledgeLedger(),
    pledge: {
      version: 'secured-credit-v1',
      pledgeId: 'p1',
      assetId: 'asset-1',
      assetKind: 'inventory-batch',
      debtorId: 'r1',
      lenderId: TOWN_BANK_ACCOUNT_OWNER_ID,
      value: 100,
      registeredAt: 0,
      status: 'active',
    },
  });
  if (!decision.accepted) throw new Error(decision.reason);
  return decision.next;
};

const issue = (overrides: Partial<typeof contract> = {}, pledgeLedger: PledgeLedger = pledges()) =>
  decideIssueSecuredBankLoan({
    bank: createBankState({ reserves: 1_000 }),
    loanId: asLoanId('bank-loan-1'),
    borrowerAgentId: asAgentId('r1'),
    amount: 100,
    issuedAt: 0,
    policy,
    securityPolicy,
    pledges: pledgeLedger,
    contract: { ...contract, ...overrides },
  });

describe('secured bank loan', () => {
  test('issues against named pledges through the existing bank decision', () => {
    const decision = issue();
    expect(decision.accepted).toBe(true);
    if (!decision.accepted) return;
    expect(decision.events[0]).toMatchObject({
      type: 'LoanIssued',
      loanId: 'bank-loan-1',
      borrowerAgentId: 'r1',
      principal: 100,
    });
  });

  test('refuses a contract that does not describe this bank loan', () => {
    expect(issue({ contractId: 'other' })).toEqual({
      accepted: false,
      reason: 'secured-bank-loan:contract-id-mismatch',
    });
    expect(issue({ borrowerId: 'other' })).toEqual({
      accepted: false,
      reason: 'secured-bank-loan:borrower-mismatch',
    });
    expect(issue({ lenderId: 'other' })).toEqual({
      accepted: false,
      reason: 'secured-bank-loan:lender-not-bank',
    });
    expect(issue({ principal: 50 })).toEqual({
      accepted: false,
      reason: 'secured-bank-loan:principal-mismatch',
    });
  });

  test('refuses an inactive pledge, an under-covered LTV and a bank limit breach', () => {
    const released = {
      ...pledges(),
      pledges: { p1: { ...pledges().pledges.p1!, status: 'released' as const } },
    };
    expect(issue({}, released)).toEqual({ accepted: false, reason: 'pledge:not-active:p1' });
    const thin = {
      ...pledges(),
      pledges: { p1: { ...pledges().pledges.p1!, value: 50 } },
    };
    expect(issue({ pledgeIds: ['p1'] }, thin)).toEqual({
      accepted: false,
      reason: 'pledge:ltv-exceeded',
    });
    expect(
      decidePledgeSecurity({
        pledges: pledges(),
        contract,
        policy: { maxLtvBps: 20_000, minPledgeValue: 0 },
      }),
    ).toEqual({ accepted: false, reason: 'pledge:invalid-ltv' });
    expect(
      decidePledgeSecurity({
        pledges: pledges(),
        contract,
        policy: { maxLtvBps: 10_000, minPledgeValue: -1 },
      }),
    ).toEqual({ accepted: false, reason: 'pledge:invalid-minimum' });
    expect(
      decidePledgeSecurity({
        pledges: pledges(),
        contract: { ...contract, contractId: '' },
        policy: securityPolicy,
      }),
    ).toEqual({ accepted: false, reason: 'invalid:invalid-bilateral-loan:id' });
    expect(
      decideIssueSecuredBankLoan({
        bank: createBankState({ reserves: 1_000 }),
        loanId: asLoanId('bank-loan-1'),
        borrowerAgentId: asAgentId('r1'),
        amount: 100,
        issuedAt: 0,
        policy: { ...policy, baseLoanLimit: 50 },
        securityPolicy,
        pledges: pledges(),
        contract,
      }),
    ).toEqual({ accepted: false, reason: 'loan amount exceeds credit limit 50' });
  });

  test('releases every lien only when the repayment fact closes the loan', () => {
    const pledgeLedger = pledges();
    const partial = decideReleaseBankLoanPledges({
      pledges: pledgeLedger,
      contract,
      repayment: {
        type: 'LoanRepaid',
        loanId: asLoanId('bank-loan-1'),
        borrowerAgentId: asAgentId('r1'),
        settledAt: 10,
        interestAccrued: 0,
        paidAmount: 10,
        interestPaid: 0,
        principalPaid: 10,
        missedPayments: 0,
        status: 'active',
      },
    });
    expect(partial.accepted).toBe(true);
    if (!partial.accepted) return;
    expect(partial.events).toEqual([]);
    expect(partial.next).toBe(pledgeLedger);

    const full = decideReleaseBankLoanPledges({
      pledges: pledgeLedger,
      contract,
      repayment: {
        type: 'LoanRepaid',
        loanId: asLoanId('bank-loan-1'),
        borrowerAgentId: asAgentId('r1'),
        settledAt: 20,
        interestAccrued: 0,
        paidAmount: 100,
        interestPaid: 0,
        principalPaid: 100,
        missedPayments: 0,
        status: 'repaid',
      },
    });
    expect(full.accepted).toBe(true);
    if (!full.accepted) return;
    expect(full.events.map((event) => event.type)).toEqual(['PledgeReleased']);
    expect(full.next.pledges.p1?.status).toBe('released');

    expect(
      decideReleaseBankLoanPledges({
        pledges: pledgeLedger,
        contract,
        repayment: {
          type: 'LoanRepaid',
          loanId: asLoanId('other'),
          borrowerAgentId: asAgentId('r1'),
          settledAt: 20,
          interestAccrued: 0,
          paidAmount: 100,
          interestPaid: 0,
          principalPaid: 100,
          missedPayments: 0,
          status: 'repaid',
        },
      }),
    ).toEqual({ accepted: false, reason: 'secured-bank-loan:repayment-contract-mismatch' });
    expect(
      decideReleaseBankLoanPledges({
        pledges: pledgeLedger,
        contract,
        repayment: {
          type: 'LoanRepaid',
          loanId: asLoanId('bank-loan-1'),
          borrowerAgentId: asAgentId('other'),
          settledAt: 20,
          interestAccrued: 0,
          paidAmount: 100,
          interestPaid: 0,
          principalPaid: 100,
          missedPayments: 0,
          status: 'repaid',
        },
      }),
    ).toEqual({ accepted: false, reason: 'secured-bank-loan:repayment-borrower-mismatch' });
    expect(createBilateralLoanLedger().loans).toEqual({});
  });
});
