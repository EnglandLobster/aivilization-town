import { describe, expect, test } from 'vitest';
import type { MortgageTerms } from './contracts';
import {
  MORTGAGE_MONTH_MS,
  collectMortgageInstallment,
  decideMortgageEnforcement,
  decideMortgageIssue,
  dueMortgageInstallments,
  emptyMortgageLedger,
  mortgageEnforcementSplit,
  mortgageSchedule,
  withMortgageDefaulted,
  withMortgageEnforced,
  withMortgageInstallmentPaid,
  withMortgageIssued,
} from './ledger';

const TERMS: MortgageTerms = {
  version: 'mortgage-v1',
  mortgageId: 'm-1',
  lenderId: 'lender',
  borrowerId: 'owner',
  collateralId: 'property:use-right:p-1',
  principal: 1_000,
  minimumEquityBps: 2_000,
  annualRateBps: 1_200,
  termMonths: 3,
  installmentCount: 3,
  marginCallRequiresComparable: true,
  startedAt: 0,
};

describe('mortgage schedule and collection', () => {
  test('equal principal parts sum to the principal exactly; interest falls with the balance', () => {
    const schedule = mortgageSchedule(TERMS);
    expect(schedule.map((entry) => entry.principal)).toEqual([333.33, 333.33, 333.34]);
    expect(schedule.map((entry) => entry.interest)).toEqual([10, 6.67, 3.33]);
    expect(schedule.map((entry) => entry.dueAt)).toEqual(
      [1, 2, 3].map((n) => n * MORTGAGE_MONTH_MS),
    );
  });

  test('an instalment is paid in full or defaults; payments only reduce the balance', () => {
    let ledger = withMortgageIssued(emptyMortgageLedger(), TERMS, 'lien-1');
    const record = ledger.mortgages['m-1']!;
    const [first, second] = dueMortgageInstallments(record, 0, 2 * MORTGAGE_MONTH_MS);
    expect(
      collectMortgageInstallment({ record, installment: first!, borrowerBalance: 343.33 }),
    ).toEqual({
      kind: 'paid',
      amount: 343.33,
    });
    ledger = withMortgageInstallmentPaid(ledger, first!);
    expect(ledger.mortgages['m-1']?.outstandingPrincipal).toBe(666.67);
    const after = ledger.mortgages['m-1']!;
    expect(
      collectMortgageInstallment({ record: after, installment: second!, borrowerBalance: 5 }),
    ).toEqual({
      kind: 'defaulted',
    });
    ledger = withMortgageDefaulted(ledger, 'm-1', second!.dueAt);
    expect(dueMortgageInstallments(ledger.mortgages['m-1']!, 0, 10 * MORTGAGE_MONTH_MS)).toEqual(
      [],
    );
    expect(
      decideMortgageEnforcement({ record: ledger.mortgages['m-1'], lenderId: 'owner' }),
    ).toMatchObject({
      reason: 'mortgage:not-the-lender',
    });
    expect(
      decideMortgageEnforcement({ record: ledger.mortgages['m-1'], lenderId: 'lender' }).accepted,
    ).toBe(true);
    ledger = withMortgageEnforced(ledger, 'm-1', 'auction-1', second!.dueAt + 1);
    const enforced = ledger.mortgages['m-1']!;
    // The split sums to the price; the debt includes interest accrued since the last paid due date.
    const surplus = mortgageEnforcementSplit({
      record: enforced,
      salePrice: 900,
      at: 2 * MORTGAGE_MONTH_MS,
    });
    expect(surplus.toLender).toBeCloseTo(673.34, 2);
    expect(surplus.toLender + surplus.toOwner).toBeCloseTo(900, 9);
    expect(surplus.shortfall).toBe(0);
    const short = mortgageEnforcementSplit({
      record: enforced,
      salePrice: 500,
      at: 2 * MORTGAGE_MONTH_MS,
    });
    expect(short).toMatchObject({ toLender: 500, toOwner: 0 });
    expect(short.shortfall).toBeCloseTo(173.34, 2);
  });

  test('issue: collateral held by the borrower and unpledged; a public lender reads a committed price only', () => {
    const base = {
      state: emptyMortgageLedger(),
      terms: TERMS,
      collateralHolderId: 'owner',
      collateralLienCount: 0,
      lenderBalance: 5_000,
      publicLender: false,
      caps: { maximumLoanToValueBps: 8_000, minimumEquityBps: 2_000 },
    };
    expect(decideMortgageIssue(base).accepted).toBe(true);
    expect(decideMortgageIssue({ ...base, collateralHolderId: 'other' })).toMatchObject({
      reason: 'mortgage:borrower-not-holder',
    });
    expect(decideMortgageIssue({ ...base, collateralLienCount: 1 })).toMatchObject({
      reason: 'mortgage:collateral-already-pledged',
    });
    expect(decideMortgageIssue({ ...base, lenderBalance: 10 })).toMatchObject({
      reason: 'mortgage:lender-cannot-fund',
    });
    expect(decideMortgageIssue({ ...base, publicLender: true })).toMatchObject({
      reason: 'mortgage:no-committed-comparable',
    });
    expect(
      decideMortgageIssue({ ...base, publicLender: true, comparablePrice: 1_200 }),
    ).toMatchObject({
      reason: 'mortgage:above-loan-to-value',
    });
    expect(
      decideMortgageIssue({ ...base, publicLender: true, comparablePrice: 1_250 }).accepted,
    ).toBe(true);
  });
});
