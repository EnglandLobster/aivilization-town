import { ceilCents, refusal, roundCents, type RefusalReason } from '@aivilization/sim-core';
import type { PublicBorrowingTerms } from './policy';

/**
 * General public (town) borrowing ledger: the town as borrower from its own bank or the level
 * above, later open to other lender kinds (e.g. bond series) without a new mechanism. Principal
 * for a construction loan goes to a dedicated public-service budget account (`projectFundService`)
 * that only that project may draw on; repayment comes from the town treasury on schedule, and an
 * uncovered scheduled payment is a public default fact on the record.
 */
export const RESIDENT_LENDER = 'residents';
export function townBondUnits(principal: number, repayment: number) {
  let n = 100;
  while (principal % n || repayment % n) n--;
  return n;
}
export const TOWN_BANK_LENDER = 'town-bank';
export const SUPERIOR_LENDER = 'superior';
/** External account owner id of the level above in the economy's accounts. */
export const SUPERIOR_LENDER_ACCOUNT_OWNER_ID = 'outside:superior-government';

const DAY_MS = 86_400_000;
const EPSILON = 1e-9;

export type TownBorrowingStatus = 'active' | 'defaulted' | 'repaid';

export type TownBorrowing = {
  readonly loanId: string;
  readonly lenderKind: string;
  readonly project: string;
  readonly projectFundService: string;
  readonly principalCents: number;
  readonly outstandingPrincipalCents: number;
  readonly accruedInterestCents: number;
  readonly dailyInterestRate: number;
  readonly monthlyPaymentCents: number;
  readonly monthLengthMs: number;
  readonly termMonths: number;
  readonly issuedAt: number;
  readonly lastAccrualAt: number;
  readonly nextPaymentAt: number;
  readonly paidInstallments: number;
  readonly missedPayments: number;
  readonly paidTotalCents: number;
  readonly interestPaidTotalCents: number;
  readonly status: TownBorrowingStatus;
  readonly defaultedAt?: number;
  readonly repaymentSource: string;
  readonly purpose: string;
  readonly proposalId?: string;
};

export type TownBorrowingsState = {
  readonly loans: Readonly<Record<string, TownBorrowing>>;
};

export const townProjectFundService = (loanId: string): string => `town-project:${loanId}`;

export function planTownLoanMonths(input: {
  readonly principalCents: number;
  readonly monthlyPaymentCents: number;
  readonly dailyInterestRate: number;
  readonly monthLengthMs: number;
  readonly maxTermMonths: number;
}):
  | { readonly ok: true; readonly termMonths: number; readonly totalInterestCents: number }
  | { readonly ok: false; readonly reason: RefusalReason } {
  const { principalCents: p0, monthlyPaymentCents, dailyInterestRate: r } = input;
  const factor = input.monthLengthMs / DAY_MS;
  const annuityRate = r * factor;
  const annuityMin =
    annuityRate <= 0
      ? Math.ceil(p0 / input.maxTermMonths)
      : Math.ceil((p0 * annuityRate) / (1 - Math.pow(1 + annuityRate, -input.maxTermMonths)));
  let remaining = p0;
  let months = 0;
  let totalInterestCents = 0;
  while (remaining > EPSILON && months <= input.maxTermMonths) {
    const interest = ceilCents(remaining * annuityRate);
    if (monthlyPaymentCents <= interest) {
      return {
        ok: false,
        reason: refusal('public-loan-payment-too-small', {
          monthlyPaymentCents,
          minMonthlyPaymentCents: Math.max(interest + 1, annuityMin),
          maxTermMonths: input.maxTermMonths,
        }),
      };
    }
    const payment = Math.min(monthlyPaymentCents, roundCents(remaining + interest));
    const principalPaid = roundCents(payment - Math.min(payment, interest));
    remaining = Math.max(0, roundCents(remaining - principalPaid));
    totalInterestCents += interest;
    months += 1;
  }
  if (remaining > EPSILON || months > input.maxTermMonths) {
    return {
      ok: false,
      reason: refusal('public-loan-payment-too-small', {
        monthlyPaymentCents,
        minMonthlyPaymentCents: Math.max(annuityMin, ceilCents(p0 / input.maxTermMonths)),
        maxTermMonths: input.maxTermMonths,
      }),
    };
  }
  return { ok: true, termMonths: months, totalInterestCents };
}

export function decideTownBorrowStart(input: {
  readonly loanId: string;
  readonly lenderKind: string;
  readonly project: string;
  readonly principalCents: number;
  readonly monthlyPaymentCents: number;
  readonly repaymentSource: string;
  readonly purpose: string;
  readonly proposalId?: string;
  readonly at: number;
  readonly bankBalanceCents: number;
  readonly totalDepositsCents: number;
  readonly reserveRatio: number;
  readonly policyDailyInterestRate: number;
  readonly terms: PublicBorrowingTerms;
  readonly validProject: (project: string) => boolean;
}):
  | { readonly status: 'accepted'; readonly borrowing: TownBorrowing }
  | { readonly status: 'rejected'; readonly reason: RefusalReason } {
  const { terms } = input;
  if (!input.validProject(input.project))
    return {
      status: 'rejected',
      reason: refusal('public-loan-project-invalid', { project: input.project }),
    };
  if (
    input.lenderKind !== RESIDENT_LENDER &&
    input.lenderKind !== TOWN_BANK_LENDER &&
    input.lenderKind !== SUPERIOR_LENDER
  )
    return {
      status: 'rejected',
      reason: refusal('public-loan-lender-invalid', { lender: input.lenderKind }),
    };
  if (!Number.isFinite(input.principalCents) || input.principalCents <= 0)
    return { status: 'rejected', reason: 'loan amount must be positive finite' };
  if (!Number.isFinite(input.monthlyPaymentCents) || input.monthlyPaymentCents <= 0)
    return { status: 'rejected', reason: 'monthly payment must be positive finite' };
  if (input.repaymentSource.trim().length === 0)
    return { status: 'rejected', reason: 'repayment source must be written' };
  const maxPrincipal =
    input.lenderKind === TOWN_BANK_LENDER
      ? terms.maxTownBankPrincipalCents
      : terms.superiorMaxPrincipalCents;
  if (input.principalCents > maxPrincipal)
    return {
      status: 'rejected',
      reason: refusal('public-loan-above-limit', {
        requestedCents: input.principalCents,
        maxCents: maxPrincipal,
      }),
    };
  if (input.lenderKind === RESIDENT_LENDER && input.monthlyPaymentCents < input.principalCents)
    return {
      status: 'rejected',
      reason: refusal('public-loan-payment-too-small', {
        monthlyPaymentCents: input.monthlyPaymentCents,
        minMonthlyPaymentCents: input.principalCents,
        maxTermMonths: 1,
      }),
    };
  const dailyInterestRate =
    input.lenderKind === RESIDENT_LENDER
      ? ((input.monthlyPaymentCents / input.principalCents - 1) * DAY_MS) / terms.monthLengthMs
      : input.lenderKind === TOWN_BANK_LENDER
        ? input.policyDailyInterestRate
        : terms.superiorDailyInterestRate;
  const plan =
    input.lenderKind === RESIDENT_LENDER
      ? { ok: true as const, termMonths: 1 }
      : planTownLoanMonths({
          principalCents: input.principalCents,
          monthlyPaymentCents: input.monthlyPaymentCents,
          dailyInterestRate,
          monthLengthMs: terms.monthLengthMs,
          maxTermMonths: terms.maxTermMonths,
        });
  if (!plan.ok) return { status: 'rejected', reason: plan.reason };
  if (input.lenderKind === TOWN_BANK_LENDER) {
    const requiredReserve = input.totalDepositsCents * input.reserveRatio;
    if (input.bankBalanceCents - input.principalCents < requiredReserve - EPSILON)
      return {
        status: 'rejected',
        reason: refusal('bank-reserve-short', {
          requestedCents: input.principalCents,
          lendableCents: Math.max(0, Math.floor(input.bankBalanceCents - requiredReserve)),
          reserveRatioBps: Math.round(input.reserveRatio * 10_000),
        }),
      };
  }
  const borrowing: TownBorrowing = {
    loanId: input.loanId,
    lenderKind: input.lenderKind,
    project: input.project,
    projectFundService: townProjectFundService(input.loanId),
    principalCents: input.principalCents,
    outstandingPrincipalCents: input.principalCents,
    accruedInterestCents: 0,
    dailyInterestRate,
    monthlyPaymentCents: input.monthlyPaymentCents,
    monthLengthMs: terms.monthLengthMs,
    termMonths: plan.termMonths,
    issuedAt: input.at,
    lastAccrualAt: input.at,
    nextPaymentAt: input.at + terms.monthLengthMs,
    paidInstallments: 0,
    missedPayments: 0,
    paidTotalCents: 0,
    interestPaidTotalCents: 0,
    status: 'active',
    repaymentSource: input.repaymentSource,
    purpose: input.purpose,
    ...(input.proposalId === undefined ? {} : { proposalId: input.proposalId }),
  };
  return { status: 'accepted', borrowing };
}

export type TownBorrowingSettlementPlan = {
  readonly previousLoan: TownBorrowing;
  readonly nextLoan: TownBorrowing;
  readonly scheduledAt: number;
  readonly interestAccruedCents: number;
  readonly paidCents: number;
  readonly interestPaidCents: number;
  readonly principalPaidCents: number;
  readonly missed: boolean;
};

/** Settles every crossed monthly payment instant per loan, in order, bounded by treasury cash. */
export function planTownBorrowingSettlements(input: {
  readonly state: TownBorrowingsState;
  readonly now: number;
  readonly treasuryCents: number;
}): {
  readonly settlements: readonly TownBorrowingSettlementPlan[];
  readonly treasuryAfterCents: number;
} {
  const loans: Record<string, TownBorrowing> = { ...input.state.loans };
  let treasury = Math.max(0, Math.floor(input.treasuryCents));
  const settlements: TownBorrowingSettlementPlan[] = [];
  for (;;) {
    const due = Object.values(loans)
      .filter(
        (loan) =>
          loan.lenderKind !== RESIDENT_LENDER &&
          loan.status !== 'repaid' &&
          loan.nextPaymentAt <= input.now,
      )
      .sort(
        (a, b) => a.nextPaymentAt - b.nextPaymentAt || a.loanId.localeCompare(b.loanId, 'en'),
      )[0];
    if (due === undefined) break;
    const scheduledAt = due.nextPaymentAt;
    const periodDays = (scheduledAt - due.lastAccrualAt) / DAY_MS;
    const periodInterest = ceilCents(
      due.outstandingPrincipalCents * due.dailyInterestRate * periodDays,
    );
    const interestDue = roundCents(due.accruedInterestCents + periodInterest);
    const dueCents = Math.min(
      due.monthlyPaymentCents,
      roundCents(due.outstandingPrincipalCents + interestDue),
    );
    const paidCents = Math.min(dueCents, treasury);
    const interestPaidCents = Math.min(interestDue, paidCents);
    const principalPaidCents = Math.min(
      due.outstandingPrincipalCents,
      Math.max(0, roundCents(paidCents - interestPaidCents)),
    );
    const outstandingPrincipalCents = Math.max(
      0,
      roundCents(due.outstandingPrincipalCents - principalPaidCents),
    );
    const accruedInterestCents = Math.max(0, roundCents(interestDue - interestPaidCents));
    const missed = paidCents + EPSILON < dueCents;
    const repaid = outstandingPrincipalCents <= EPSILON && accruedInterestCents <= EPSILON;
    const status: TownBorrowingStatus = repaid
      ? 'repaid'
      : missed || due.status === 'defaulted'
        ? 'defaulted'
        : 'active';
    const defaultedAt = due.defaultedAt ?? (missed ? scheduledAt : undefined);
    const nextLoan: TownBorrowing = {
      ...due,
      outstandingPrincipalCents: repaid ? 0 : outstandingPrincipalCents,
      accruedInterestCents: repaid ? 0 : accruedInterestCents,
      lastAccrualAt: scheduledAt,
      nextPaymentAt: scheduledAt + due.monthLengthMs,
      paidInstallments: due.paidInstallments + 1,
      missedPayments: due.missedPayments + (missed ? 1 : 0),
      paidTotalCents: due.paidTotalCents + paidCents,
      interestPaidTotalCents: due.interestPaidTotalCents + interestPaidCents,
      status,
      ...(defaultedAt === undefined ? {} : { defaultedAt }),
    };
    loans[due.loanId] = nextLoan;
    treasury -= paidCents;
    settlements.push({
      previousLoan: due,
      nextLoan,
      scheduledAt,
      interestAccruedCents: interestDue,
      paidCents,
      interestPaidCents,
      principalPaidCents,
      missed,
    });
  }
  return { settlements, treasuryAfterCents: treasury };
}
