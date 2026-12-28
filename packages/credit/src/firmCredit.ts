import { refusal, roundCents, type LoanId, type RefusalReason } from '@aivilization/sim-core';
import { splitLoanPayment, type CreditDomainEvent } from './aggregate';
import {
  applyCreditEvent,
  assertCreditRiskPolicy,
  countedLoansByBorrower,
  dueInstallment,
  isLoanDelinquent,
  isUnresolvedDefault,
  outstandingLoanDebt,
  type CreditEvent,
  type CreditRiskPolicy,
} from './credit';
import {
  CREDIT_AMOUNT_EPSILON,
  totalDeposits,
  type BankState,
  type FirmLoanCollateral,
  type LoanRateBreakdownItem,
  type LoanState,
} from './model';
import { validateCreditPolicy, type CreditPolicy, type FirmCreditTerms } from './policy';

export const ENTERPRISE_BORROWER_PREFIX = 'enterprise:';

/** Debtor account key on the bank's loan book for a firm's loan. */
export const firmBorrowerId = (enterpriseId: string): string =>
  `${ENTERPRISE_BORROWER_PREFIX}${enterpriseId}`;

export const firmIdOfBorrower = (borrower: string): string | undefined =>
  borrower.startsWith(ENTERPRISE_BORROWER_PREFIX)
    ? borrower.slice(ENTERPRISE_BORROWER_PREFIX.length)
    : undefined;

export type FirmCreditStats = {
  readonly openCount: number;
  readonly existingDebtCents: number;
  readonly delinquent: boolean;
  readonly defaultedDebtCents: number;
};

export function firmCreditStats(bank: BankState, borrowerParty: string): FirmCreditStats {
  const counted = countedLoansByBorrower(bank, borrowerParty as LoanState['borrowerAgentId']);
  const active = Object.values(bank.loans).filter(
    (loan) => loan.borrowerAgentId === borrowerParty && loan.status === 'active',
  );
  return {
    openCount: counted.length,
    existingDebtCents: active.reduce((sum, loan) => sum + outstandingLoanDebt(loan), 0),
    delinquent: Object.values(bank.loans).some(
      (loan) => loan.borrowerAgentId === borrowerParty && isLoanDelinquent(loan),
    ),
    defaultedDebtCents: counted
      .filter(isUnresolvedDefault)
      .reduce((sum, loan) => sum + outstandingLoanDebt(loan), 0),
  };
}

export type FirmLoanQuote = {
  readonly dailyInterestRate: number;
  readonly baseDailyInterestRate: number;
  readonly ltvRatio: number | null;
  readonly breakdown: readonly LoanRateBreakdownItem[];
};

/** Public spread rule: mayor's floor rate plus ledger-only factors (no credit score). */
export function priceFirmLoan(input: {
  readonly terms: FirmCreditTerms;
  readonly baseDailyInterestRate: number;
  readonly principalCents: number;
  readonly collateralValueCents: number;
  readonly existingDebtCents: number;
  readonly delinquent: boolean;
}): FirmLoanQuote {
  const { terms } = input;
  const items: LoanRateBreakdownItem[] = [
    { reason: 'base', dailyRateAdd: input.baseDailyInterestRate },
  ];
  let ltvRatio: number | null = null;
  if (input.collateralValueCents <= 0) {
    items.push({ reason: 'unsecured', dailyRateAdd: terms.unsecuredSpreadDailyRate });
  } else {
    ltvRatio = Math.round((input.principalCents / input.collateralValueCents) * 10_000) / 10_000;
    const steps = [...terms.ltvSpreadSteps].sort((a, b) => a.maxLtv - b.maxLtv);
    const step = steps.find((one) => ltvRatio! <= one.maxLtv) ?? steps[steps.length - 1]!;
    items.push({ reason: 'collateral', dailyRateAdd: step.dailySpread, basisValue: ltvRatio });
  }
  const debtSteps = [...terms.existingDebtSpreadSteps].sort(
    (a, b) => a.minExistingDebtCents - b.minExistingDebtCents,
  );
  const debtStep =
    [...debtSteps].reverse().find((one) => input.existingDebtCents >= one.minExistingDebtCents) ??
    debtSteps[0]!;
  items.push({
    reason: 'existing-debt',
    dailyRateAdd: debtStep.dailySpread,
    basisValue: input.existingDebtCents,
  });
  items.push({
    reason: 'delinquent',
    dailyRateAdd: input.delinquent ? terms.delinquentSpreadDailyRate : 0,
    basisValue: input.delinquent ? 1 : 0,
  });
  const dailyInterestRate =
    Math.round(items.reduce((sum, one) => sum + one.dailyRateAdd, 0) * 1e12) / 1e12;
  return {
    dailyInterestRate,
    baseDailyInterestRate: input.baseDailyInterestRate,
    ltvRatio,
    breakdown: items,
  };
}

export function quoteFirmLoanForBank(input: {
  readonly bank: BankState | undefined;
  readonly borrowerParty: string;
  readonly principalCents: number;
  readonly collateralValueCents: number;
  readonly policy: CreditPolicy;
  readonly terms: FirmCreditTerms;
}): FirmLoanQuote & { readonly lendableReserveCents: number } {
  const stats =
    input.bank === undefined ? undefined : firmCreditStats(input.bank, input.borrowerParty);
  const quote = priceFirmLoan({
    terms: input.terms,
    baseDailyInterestRate: input.policy.loanDailyInterestRate,
    principalCents: input.principalCents,
    collateralValueCents: input.collateralValueCents,
    existingDebtCents: stats?.existingDebtCents ?? 0,
    delinquent: stats?.delinquent ?? false,
  });
  const reserve =
    input.bank === undefined
      ? 0
      : Math.max(
          0,
          Math.floor(input.bank.balance - totalDeposits(input.bank) * input.policy.reserveRatio),
        );
  return { ...quote, lendableReserveCents: reserve };
}

/** Pure firm loan approval: open-loan cap, principal/LTV caps, reserve ratio and spread pricing. */
export function decideIssueFirmLoan(input: {
  readonly bank: BankState | undefined;
  readonly loanId: LoanId;
  readonly borrowerParty: string;
  readonly principalCents: number;
  readonly collateral?: FirmLoanCollateral;
  readonly collateralValueCents: number;
  readonly guarantorId?: string;
  readonly issuedAt: number;
  readonly policy: CreditPolicy;
  readonly terms: FirmCreditTerms;
  readonly riskPolicy: CreditRiskPolicy;
}):
  | { readonly status: 'accepted'; readonly events: readonly CreditEvent[] }
  | { readonly status: 'rejected'; readonly reason: RefusalReason } {
  assertCreditRiskPolicy(input.riskPolicy);
  validateCreditPolicy(input.policy);
  const bank = input.bank;
  if (bank === undefined) return rejected('bank is not initialized');
  if (!Number.isFinite(input.principalCents) || input.principalCents <= 0)
    return rejected('loan amount must be positive finite');
  if (!Number.isFinite(input.issuedAt) || input.issuedAt < 0)
    return rejected('loan issuedAt must be non-negative finite');
  if (bank.loans[input.loanId] !== undefined)
    return rejected(`loan ${input.loanId} already exists`);
  const stats = firmCreditStats(bank, input.borrowerParty);
  if (stats.defaultedDebtCents > CREDIT_AMOUNT_EPSILON) {
    return rejected(refusal('defaulted-debt-outstanding'));
  }
  if (stats.openCount >= input.terms.maxOpenLoans) {
    return rejected(refusal('loan-limit', { open: stats.openCount }));
  }
  const secured = input.collateral !== undefined && input.collateralValueCents > 0;
  const principalCap = secured
    ? input.terms.maxLoanCents
    : Math.min(input.terms.maxLoanCents, input.terms.unsecuredMaxLoanCents);
  if (input.principalCents > principalCap) {
    return rejected(
      refusal('firm-credit-limit', {
        requestedCents: input.principalCents,
        maxCents: principalCap,
      }),
    );
  }
  if (secured) {
    const maxLtvCents = Math.floor(input.collateralValueCents * input.terms.maxLtvRatio);
    if (input.principalCents > maxLtvCents) {
      return rejected(
        refusal('firm-loan-above-collateral', {
          requestedCents: input.principalCents,
          maxCents: maxLtvCents,
          collateralValueCents: input.collateralValueCents,
        }),
      );
    }
  }
  const requiredReserve = totalDeposits(bank) * input.policy.reserveRatio;
  const lendable = Math.max(0, Math.floor(bank.balance - requiredReserve));
  if (bank.balance - input.principalCents < requiredReserve - CREDIT_AMOUNT_EPSILON) {
    return rejected(
      refusal('bank-reserve-short', {
        requestedCents: input.principalCents,
        lendableCents: lendable,
        reserveRatioBps: Math.round(input.policy.reserveRatio * 10_000),
      }),
    );
  }
  const quote = priceFirmLoan({
    terms: input.terms,
    baseDailyInterestRate: input.policy.loanDailyInterestRate,
    principalCents: input.principalCents,
    collateralValueCents: secured ? input.collateralValueCents : 0,
    existingDebtCents: stats.existingDebtCents,
    delinquent: stats.delinquent,
  });
  const event: CreditDomainEvent = {
    type: 'LoanIssued',
    loanId: input.loanId,
    borrowerAgentId: input.borrowerParty as LoanState['borrowerAgentId'],
    principal: input.principalCents,
    dailyInterestRate: quote.dailyInterestRate,
    termDays: input.terms.termDays,
    issuedAt: input.issuedAt,
    ...(input.collateral === undefined ? {} : { collateral: input.collateral }),
    ...(input.guarantorId === undefined ? {} : { guarantorId: input.guarantorId }),
    rateBreakdown: quote.breakdown,
  };
  return { status: 'accepted', events: [event] };
}

/**
 * One pass of daily settlements for all active firm bank loans over crossed global accrual
 * boundaries (`accrualCadenceMs`), from firm cash only (no personal deposit set-off).
 */
export function evaluateFirmLoanAccrual(input: {
  readonly bank: BankState;
  readonly now: number;
  readonly policy: CreditPolicy;
  readonly riskPolicy: CreditRiskPolicy;
  readonly firmCashOf: (borrowerParty: string) => number | undefined;
}): { readonly events: readonly CreditEvent[] } {
  assertCreditRiskPolicy(input.riskPolicy);
  validateCreditPolicy(input.policy);
  let bank = input.bank;
  const remainingCash = new Map<string, number | undefined>();
  const cashOf = (party: string): number | undefined => {
    if (!remainingCash.has(party)) {
      const cash = input.firmCashOf(party);
      if (cash !== undefined && (!Number.isFinite(cash) || cash < 0))
        throw new Error('firm cash balance must be non-negative finite');
      remainingCash.set(party, cash);
    }
    return remainingCash.get(party);
  };
  const cadence = input.policy.accrualCadenceMs;
  const activeFirmLoans = Object.values(bank.loans).filter(
    (loan) => loan.status === 'active' && firmIdOfBorrower(loan.borrowerAgentId) !== undefined,
  );
  const boundaries = new Set<number>();
  for (const loan of activeFirmLoans) {
    for (
      let k = Math.floor(loan.lastAccrualAt / cadence) + 1;
      k <= Math.floor(input.now / cadence);
      k += 1
    )
      boundaries.add(k * cadence);
  }
  const events: CreditEvent[] = [];
  for (const at of [...boundaries].sort((a, b) => a - b)) {
    const dueNow = Object.values(bank.loans)
      .filter(
        (loan) =>
          loan.status === 'active' &&
          firmIdOfBorrower(loan.borrowerAgentId) !== undefined &&
          loan.lastAccrualAt < at,
      )
      .sort((a, b) => a.loanId.localeCompare(b.loanId));
    for (const loan of dueNow) {
      const cash = cashOf(loan.borrowerAgentId);
      if (cash === undefined) continue;
      const { interestAccrued, accruedWithToday, due } = dueInstallment(loan, input.policy, at);
      const cashPaid = Math.min(due, loan.principal + accruedWithToday, Math.max(0, cash));
      const split = splitLoanPayment({ ...loan, accruedInterest: accruedWithToday }, cashPaid);
      remainingCash.set(loan.borrowerAgentId, Math.max(0, cash - split.paidAmount));
      const covered = split.paidAmount + CREDIT_AMOUNT_EPSILON >= due;
      const missedPayments = covered ? 0 : loan.missedPayments + 1;
      const status =
        missedPayments > input.policy.graceMissedPayments
          ? 'defaulted'
          : covered && split.nextPrincipal <= CREDIT_AMOUNT_EPSILON
            ? split.nextAccruedInterest <= CREDIT_AMOUNT_EPSILON
              ? 'repaid'
              : 'active'
            : split.status;
      const event: CreditEvent = {
        type: 'LoanInstallmentCollected',
        loanId: loan.loanId,
        borrowerAgentId: loan.borrowerAgentId,
        settledAt: at,
        interestAccrued,
        cashPaid: split.paidAmount,
        depositSetOff: 0,
        interestPaid: split.interestPaid,
        principalPaid: split.principalPaid,
        missedPayments,
        status,
        policyVersion: input.riskPolicy.version,
      };
      events.push(event);
      bank = applyCreditEvent(bank, event);
    }
  }
  return { events };
}

export function decideLoanDebtAdjustment(input: {
  readonly bank: BankState | undefined;
  readonly loanId: LoanId;
  readonly borrowerAgentId: string;
  readonly principalAfter: number;
  readonly interestAfter: number;
  readonly extendDays?: number;
  readonly missedPaymentsAfter?: number;
  readonly statusAfter: 'active' | 'defaulted' | 'repaid' | 'written-off';
  readonly adjustedAt: number;
  readonly reason: string;
}):
  | { readonly status: 'accepted'; readonly events: readonly CreditEvent[] }
  | { readonly status: 'rejected'; readonly reason: RefusalReason } {
  const loan = input.bank?.loans[input.loanId];
  if (loan === undefined || input.bank === undefined) return rejected(refusal('loan-not-found'));
  if (loan.borrowerAgentId !== input.borrowerAgentId) return rejected('loan borrower mismatch');
  if (loan.status !== 'active' && loan.status !== 'defaulted')
    return rejected(refusal('loan-not-defaulted'));
  const principalAfter = Math.max(0, roundCents(input.principalAfter));
  const interestAfter = Math.max(0, roundCents(input.interestAfter));
  if (principalAfter > loan.principal + 1e-6 || interestAfter > loan.accruedInterest + 1e-6)
    return rejected('adjustment cannot raise loan debt');
  const extendDays = input.extendDays ?? 0;
  const termDaysAfter = loan.termDays + extendDays;
  if (!Number.isInteger(termDaysAfter) || termDaysAfter < 1)
    return rejected('adjusted termDays must be a positive integer');
  const closed = input.statusAfter === 'repaid' || input.statusAfter === 'written-off';
  if (closed && (principalAfter > 0 || interestAfter > 0))
    return rejected('closed adjusted loan must carry zero debt');
  return {
    status: 'accepted',
    events: [
      {
        type: 'LoanDebtAdjusted',
        loanId: loan.loanId,
        borrowerAgentId: loan.borrowerAgentId,
        adjustedAt: input.adjustedAt,
        principalAfter,
        interestAfter,
        termDaysAfter,
        missedPaymentsAfter: input.missedPaymentsAfter ?? 0,
        statusAfter: input.statusAfter,
        reason: input.reason,
      },
    ],
  };
}

function rejected(reason: RefusalReason) {
  return { status: 'rejected' as const, reason };
}

/** Release the pledge into the same atomic batch as its sale. Future default or
 * liquidation must never spend fresh inventory against an already enforced lien. */
export function enforceFirmCollateral(loan: LoanState, at: number) {
  if (!loan.collateral || loan.collateralEnforcedAt !== undefined)
    throw Error('loan-without-live-pledge');
  return {
    type: 'LoanDebtAdjusted' as const,
    payload: {
      loanId: loan.loanId,
      borrowerAgentId: loan.borrowerAgentId,
      adjustedAt: at,
      principalAfter: loan.principal,
      interestAfter: loan.accruedInterest,
      termDaysAfter: loan.termDays,
      missedPaymentsAfter: loan.missedPayments,
      statusAfter: loan.status,
      reason: 'collateral-enforced',
      collateralEnforcedAt: at,
    },
  };
}
