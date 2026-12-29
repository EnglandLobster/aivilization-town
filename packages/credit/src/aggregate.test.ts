import { asAgentId, asLoanId } from '@aivilization/sim-core';
import { describe, expect, test } from 'vitest';
import { applyCreditDomainEvent, decideIssueLoan, type CreditDomainEvent } from './aggregate';
import { createBankState, normalizeBankState, type BankState, type LoanState } from './model';
import { type CreditPolicy } from './policy';

const borrowerId = asAgentId('borrower');
const depositorId = asAgentId('depositor');

const policy: CreditPolicy = {
  policyVersion: 'credit-v1',
  depositDailyInterestRate: 0.001,
  loanDailyInterestRate: 0.01,
  loanTermDays: 30,
  mortgageTermDays: 60,
  accrualCadenceMs: 86_400_000,
  reserveRatio: 0.2,
  maxLoansPerAgent: 1,
  graceMissedPayments: 3,
  baseLoanLimit: 5000,
  creditLimitRepaidBonusRatio: 0.2,
  creditLimitDefaultPenaltyRatio: 0.5,
  creditLimitMinMultiplier: 0.1,
  creditLimitMaxMultiplier: 3,
  source: 'credit aggregate test fixture',
};

describe('loan issuance decisions', () => {
  test('rejects issuance that would breach the reserve requirement', () => {
    const bank = bankWith({ balance: 10_000, deposits: { [depositorId]: 4_000 } });
    const decision = decideIssueLoan({
      bank,
      loanId: asLoanId('loan-1'),
      borrowerAgentId: borrowerId,
      amount: 5000,
      issuedAt: 0,
      policy: { ...policy, baseLoanLimit: 50_000 },
    });
    expect(decision.status).toBe('accepted');

    // 10_000 − 9_201 < 4_000 × 0.2 = 800 → rejected even though the borrower
    // has plenty of credit limit left.
    expect(
      decideIssueLoan({
        bank,
        loanId: asLoanId('loan-2'),
        borrowerAgentId: borrowerId,
        amount: 9_201,
        issuedAt: 0,
        policy: { ...policy, baseLoanLimit: 50_000 },
      }),
    ).toEqual({
      status: 'rejected',
      reason: 'insufficient-bank-reserves',
    });
    // The exact reserve boundary is still acceptable.
    expect(
      decideIssueLoan({
        bank,
        loanId: asLoanId('loan-3'),
        borrowerAgentId: borrowerId,
        amount: 9_200,
        issuedAt: 0,
        policy: { ...policy, baseLoanLimit: 50_000 },
      }).status,
    ).toBe('accepted');
    // No reserves and no deposits: nothing can be lent.
    expect(
      decideIssueLoan({
        bank: bankWith({ balance: 0 }),
        loanId: asLoanId('loan-4'),
        borrowerAgentId: borrowerId,
        amount: 1,
        issuedAt: 0,
        policy,
      }).status,
    ).toBe('rejected');
  });
});

describe('credit event replay', () => {
  test('folds a full banking sequence deterministically from genesis', () => {
    const events: CreditDomainEvent[] = [
      {
        type: 'LoanIssued',
        loanId: asLoanId('loan-1'),
        borrowerAgentId: borrowerId,
        principal: 2_000,
        dailyInterestRate: 0.01,
        termDays: 2,
        issuedAt: 0,
      },
      {
        type: 'LoanRepaid',
        loanId: asLoanId('loan-1'),
        borrowerAgentId: borrowerId,
        settledAt: 86_400_000,
        interestAccrued: 20,
        paidAmount: 1_020,
        interestPaid: 20,
        principalPaid: 1_000,
        missedPayments: 0,
        status: 'active',
      },
      {
        type: 'LoanRepaid',
        loanId: asLoanId('loan-1'),
        borrowerAgentId: borrowerId,
        settledAt: 172_800_000,
        interestAccrued: 10,
        paidAmount: 1_010,
        interestPaid: 10,
        principalPaid: 1_000,
        missedPayments: 0,
        status: 'repaid',
      },
    ];
    const bank = events.reduce(
      applyCreditDomainEvent,
      bankWith({ balance: 4_000, deposits: { [depositorId]: 4_000 } }),
    );
    expect(bank.balance).toBe(4_000 - 2_000 + 1_020 + 1_010);
    expect(bank.deposits).toEqual({ [depositorId]: 4_000 });
    expect(bank.loans['loan-1']).toMatchObject({
      principal: 0,
      accruedInterest: 0,
      missedPayments: 0,
      status: 'repaid',
      lastAccrualAt: 172_800_000,
    });
    expect(bank.creditHistoryByAgent[borrowerId]).toEqual({ repaidCount: 1, defaultedCount: 0 });

    // A JSON round-trip of the snapshot normalizes back to the identical state
    // and decisions against it stay stable (snapshot compatibility).
    const revived = normalizeBankState(JSON.parse(JSON.stringify(bank)) as BankState);
    expect(revived).toEqual(bank);
    expect(
      decideIssueLoan({
        bank: revived,
        loanId: asLoanId('loan-2'),
        borrowerAgentId: borrowerId,
        amount: 2_000,
        issuedAt: 200_000_000,
        policy,
      }).status,
    ).toBe('accepted');
  });

  test('the reducer rejects events that contradict the loan book', () => {
    const bank = bankWith({ balance: 1_000, loans: { 'loan-1': loan({ principal: 300 }) } });
    expect(() =>
      applyCreditDomainEvent(bank, {
        type: 'LoanRepaid',
        loanId: asLoanId('loan-1'),
        borrowerAgentId: borrowerId,
        settledAt: 1,
        interestAccrued: 0,
        paidAmount: 50,
        interestPaid: 20,
        principalPaid: 20,
        missedPayments: 0,
        status: 'active',
      }),
    ).toThrow();
    expect(() =>
      applyCreditDomainEvent(bank, {
        type: 'LoanDefaulted',
        loanId: asLoanId('loan-1'),
        borrowerAgentId: borrowerId,
        defaultedAt: 1,
        interestAccrued: 0,
        paidAmount: 0,
        interestPaid: 0,
        principalPaid: 0,
        missedPayments: 4,
        outstandingPrincipal: 123,
        outstandingInterest: 0,
      }),
    ).toThrow(/does not match the loan book/);
  });
});

function bankWith(overrides: Partial<BankState> & { readonly balance: number }): BankState {
  return normalizeBankState({
    ...createBankState({ reserves: overrides.balance }),
    ...overrides,
  });
}

function loan(overrides: Partial<LoanState> = {}): LoanState {
  return {
    loanId: asLoanId('loan-1'),
    borrowerAgentId: borrowerId,
    principal: 300,
    dailyInterestRate: 0.01,
    termDays: 3,
    issuedAt: 0,
    accruedInterest: 0,
    lastAccrualAt: 0,
    missedPayments: 0,
    status: 'active',
    ...overrides,
  };
}

describe('what a death leaves on the book', () => {
  const deceasedId = asAgentId('deceased');

  function bankWithLoanAndDeposit(): BankState {
    // The deceased deposits 4,000 (bank cash 4,000), then borrows 2,000
    // (bank cash 2,000, deposit ledger still 4,000).
    return [
      {
        type: 'LoanIssued' as const,
        loanId: asLoanId('loan-1'),
        borrowerAgentId: deceasedId,
        principal: 2_000,
        dailyInterestRate: 0.01,
        termDays: 30,
        issuedAt: 0,
      },
    ].reduce(
      applyCreditDomainEvent,
      bankWith({ balance: 4_000, deposits: { [deceasedId]: 4_000 } }),
    );
  }

  test('replay rejects a write-off whose payload disagrees with the book', () => {
    const bank = bankWithLoanAndDeposit();
    expect(() =>
      applyCreditDomainEvent(bank, {
        type: 'LoanWrittenOff',
        loanId: asLoanId('loan-1'),
        borrowerAgentId: depositorId,
        writtenOffAt: 0,
        outstandingPrincipal: 2_001,
        outstandingInterest: 0,
      }),
    ).toThrow('does not match the loan book');
    expect(() =>
      applyCreditDomainEvent(bank, {
        type: 'DepositForfeited',
        agentId: depositorId,
        forfeitedAmount: 3_999,
        forfeitedAt: 0,
      }),
    ).toThrow('does not match the depositor ledger');
  });

  test('replay refuses to settle a written-off loan again', () => {
    const bank = [
      {
        type: 'LoanIssued' as const,
        loanId: asLoanId('loan-2'),
        borrowerAgentId: borrowerId,
        principal: 500,
        dailyInterestRate: 0.01,
        termDays: 30,
        issuedAt: 0,
      },
      {
        type: 'LoanWrittenOff' as const,
        loanId: asLoanId('loan-2'),
        borrowerAgentId: borrowerId,
        writtenOffAt: 0,
        outstandingPrincipal: 500,
        outstandingInterest: 0,
      },
    ].reduce(
      applyCreditDomainEvent,
      bankWith({ balance: 1_000, deposits: { [borrowerId]: 1_000 } }),
    );
    expect(() =>
      applyCreditDomainEvent(bank, {
        type: 'LoanWrittenOff',
        loanId: asLoanId('loan-2'),
        borrowerAgentId: borrowerId,
        writtenOffAt: 1,
        outstandingPrincipal: 500,
        outstandingInterest: 0,
      }),
    ).toThrow('cannot settle written-off loan');
  });
});

test('repayment, default and write-off remain bound to the original loan borrower; a substituted economic subject cannot gain credit history or redirect settlement', () => {
  const bank = bankWith({ balance: 1000, loans: { 'loan-1': loan({ principal: 300 }) } });
  const snapshot = structuredClone(bank);
  const events: CreditDomainEvent[] = [
    {
      type: 'LoanRepaid',
      loanId: asLoanId('loan-1'),
      borrowerAgentId: depositorId,
      settledAt: 1,
      interestAccrued: 0,
      paidAmount: 300,
      interestPaid: 0,
      principalPaid: 300,
      missedPayments: 0,
      status: 'repaid',
    },
    {
      type: 'LoanDefaulted',
      loanId: asLoanId('loan-1'),
      borrowerAgentId: depositorId,
      defaultedAt: 1,
      interestAccrued: 0,
      paidAmount: 0,
      interestPaid: 0,
      principalPaid: 0,
      missedPayments: 4,
      outstandingPrincipal: 300,
      outstandingInterest: 0,
    },
    {
      type: 'LoanWrittenOff',
      loanId: asLoanId('loan-1'),
      borrowerAgentId: depositorId,
      writtenOffAt: 1,
      outstandingPrincipal: 300,
      outstandingInterest: 0,
    },
  ];
  for (const event of events)
    expect(() => applyCreditDomainEvent(bank, event)).toThrow(
      'borrower does not match the loan book',
    );
  expect(bank).toEqual(snapshot);
});

test('valid original-borrower repayment, default and write-off facts still replay with their existing book semantics', () => {
  const bank = bankWith({ balance: 1000, loans: { 'loan-1': loan({ principal: 300 }) } });
  const repaid = applyCreditDomainEvent(bank, {
    type: 'LoanRepaid',
    loanId: asLoanId('loan-1'),
    borrowerAgentId: borrowerId,
    settledAt: 0,
    interestAccrued: 0,
    paidAmount: 300,
    interestPaid: 0,
    principalPaid: 300,
    missedPayments: 0,
    status: 'repaid',
  });
  expect(repaid.balance).toBe(1300);
  expect(repaid.creditHistoryByAgent[borrowerId]?.repaidCount).toBe(1);
  const defaulted = applyCreditDomainEvent(bank, {
    type: 'LoanDefaulted',
    loanId: asLoanId('loan-1'),
    borrowerAgentId: borrowerId,
    defaultedAt: 1,
    interestAccrued: 0,
    paidAmount: 0,
    interestPaid: 0,
    principalPaid: 0,
    missedPayments: 4,
    outstandingPrincipal: 300,
    outstandingInterest: 0,
  });
  expect(defaulted.balance).toBe(1000);
  expect(defaulted.loans['loan-1']?.status).toBe('defaulted');
  const writtenOff = applyCreditDomainEvent(bank, {
    type: 'LoanWrittenOff',
    loanId: asLoanId('loan-1'),
    borrowerAgentId: borrowerId,
    writtenOffAt: 1,
    outstandingPrincipal: 300,
    outstandingInterest: 0,
  });
  expect(writtenOff.balance).toBe(1000);
  expect(writtenOff.loans['loan-1']?.status).toBe('written-off');
  expect(writtenOff.creditHistoryByAgent).toEqual(bank.creditHistoryByAgent);
});
