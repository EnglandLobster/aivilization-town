/**
 * `mortgage-v1` aggregate: the instalment schedule, collection, default and enforcement split
 * (RFC W3 §4 D10, invariants 2–3).
 *
 * `credit` never interprets the collateral: it is an opaque property id the application layer
 * checks through the property port. The outstanding balance changes only through a paid instalment
 * or an enforcement distribution. On default the lender may ask a court to enforce; the auction
 * proceeds pay the outstanding principal plus accrued interest, any surplus goes to the owner and
 * any shortfall becomes an ordinary claim. The code never appraises: a public lender's
 * loan-to-value cap reads the latest committed comparable price only.
 *
 * Pure decisions and appliers; no clock, randomness or I/O.
 */
import {
  MORTGAGE_VERSION,
  assertMortgageInstallment,
  assertMortgageTerms,
  type MortgageInstallment,
  type MortgageStatus,
  type MortgageTerms,
} from './contracts';

/** A month is thirty days on the simulation clock (the same month the cadences settle on). */
export const MORTGAGE_MONTH_MS = 30 * 24 * 60 * 60 * 1_000;

export type MortgageRecord = {
  readonly terms: MortgageTerms;
  readonly status: MortgageStatus;
  readonly outstandingPrincipal: number;
  readonly paidInstallments: number;
  readonly lienId: string;
  readonly defaultedAt?: number;
  readonly defaultedInstallment?: number;
  readonly enforcement?: { readonly auctionId: string; readonly at: number };
  readonly settlement?: {
    readonly salePrice: number;
    readonly toLender: number;
    readonly toOwner: number;
    readonly shortfall: number;
    readonly at: number;
  };
};

export type MortgageLedgerState = {
  readonly mortgages: Readonly<Record<string, MortgageRecord>>;
};

export const emptyMortgageLedger = (): MortgageLedgerState => ({ mortgages: {} });

export type MortgageDecision<T> =
  | { readonly accepted: true; readonly value: T }
  | { readonly accepted: false; readonly reason: string };

const accept = <T>(value: T): MortgageDecision<T> => ({ accepted: true, value });
const refuse = <T>(reason: string): MortgageDecision<T> => ({ accepted: false, reason });

const round2 = (value: number): number => Math.round(value * 100) / 100;

/**
 * The whole schedule: equal principal parts, interest on the outstanding balance for each period,
 * the last part taking the rounding remainder so the parts sum to the principal exactly.
 */
export function mortgageSchedule(terms: MortgageTerms): readonly MortgageInstallment[] {
  assertMortgageTerms(terms);
  const periodMs = Math.floor((terms.termMonths * MORTGAGE_MONTH_MS) / terms.installmentCount);
  const periodMonths = terms.termMonths / terms.installmentCount;
  const part = round2(terms.principal / terms.installmentCount);
  const schedule: MortgageInstallment[] = [];
  let outstanding = terms.principal;
  for (let index = 0; index < terms.installmentCount; index += 1) {
    const last = index === terms.installmentCount - 1;
    const principal = last ? round2(outstanding) : Math.min(part, round2(outstanding));
    const interest = round2((outstanding * terms.annualRateBps * periodMonths) / (10_000 * 12));
    const installment: MortgageInstallment = {
      mortgageId: terms.mortgageId,
      index,
      dueAt: terms.startedAt + (index + 1) * periodMs,
      principal,
      interest,
    };
    assertMortgageInstallment(installment);
    schedule.push(installment);
    outstanding = round2(outstanding - principal);
  }
  return schedule;
}

/** The public lender's cap and the borrower's equity floor, both against a committed price. */
export type MortgageIssueCaps = {
  readonly maximumLoanToValueBps: number;
  readonly minimumEquityBps: number;
};

/**
 * Decides an issue. Both parties consented to these exact terms before this is called. A public
 * lender must respect the definition's caps against the latest committed comparable price; a
 * private lender sets its own and needs no price at all.
 */
export function decideMortgageIssue(input: {
  readonly state: MortgageLedgerState;
  readonly terms: MortgageTerms;
  readonly collateralHolderId: string | undefined;
  readonly collateralLienCount: number;
  readonly lenderBalance: number;
  readonly publicLender: boolean;
  readonly caps: MortgageIssueCaps;
  readonly comparablePrice?: number;
}): MortgageDecision<MortgageTerms> {
  const { terms } = input;
  try {
    assertMortgageTerms(terms);
  } catch (error) {
    return refuse(error instanceof Error ? error.message : 'mortgage:terms');
  }
  if (input.state.mortgages[terms.mortgageId] !== undefined) return refuse('mortgage:duplicate-id');
  if (input.collateralHolderId === undefined) return refuse('mortgage:unknown-collateral');
  if (input.collateralHolderId !== terms.borrowerId) return refuse('mortgage:borrower-not-holder');
  if (input.collateralLienCount > 0) return refuse('mortgage:collateral-already-pledged');
  if (input.lenderBalance + 1e-9 < terms.principal) return refuse('mortgage:lender-cannot-fund');
  if (input.publicLender) {
    if (input.comparablePrice === undefined || input.comparablePrice <= 0)
      return refuse('mortgage:no-committed-comparable');
    const capByLtv = (input.comparablePrice * input.caps.maximumLoanToValueBps) / 10_000;
    const capByEquity = (input.comparablePrice * (10_000 - input.caps.minimumEquityBps)) / 10_000;
    if (terms.principal > Math.min(capByLtv, capByEquity) + 1e-9)
      return refuse('mortgage:above-loan-to-value');
  }
  return accept(terms);
}

/** The instalments of an active mortgage due in `(from, to]`, in schedule order. */
export function dueMortgageInstallments(
  record: MortgageRecord,
  from: number,
  to: number,
): readonly MortgageInstallment[] {
  if (record.status !== 'active') return [];
  return mortgageSchedule(record.terms).filter(
    (installment) =>
      installment.index >= record.paidInstallments &&
      installment.dueAt > from &&
      installment.dueAt <= to,
  );
}

/** Collects one due instalment: paid when the borrower can pay the whole amount, else a default. */
export function collectMortgageInstallment(input: {
  readonly record: MortgageRecord;
  readonly installment: MortgageInstallment;
  readonly borrowerBalance: number;
}):
  | { readonly kind: 'paid'; readonly amount: number }
  | { readonly kind: 'defaulted' }
  | { readonly kind: 'skipped'; readonly reason: string } {
  const { record, installment } = input;
  if (record.status !== 'active') return { kind: 'skipped', reason: 'mortgage:not-active' };
  if (installment.index !== record.paidInstallments)
    return { kind: 'skipped', reason: 'mortgage:out-of-order' };
  const amount = round2(installment.principal + installment.interest);
  return input.borrowerBalance + 1e-9 >= amount ? { kind: 'paid', amount } : { kind: 'defaulted' };
}

/** Interest accrued on the outstanding balance since the last paid due date, to the cent. */
export function mortgageAccruedInterest(record: MortgageRecord, at: number): number {
  const schedule = mortgageSchedule(record.terms);
  const lastPaidAt =
    record.paidInstallments === 0
      ? record.terms.startedAt
      : schedule[record.paidInstallments - 1]!.dueAt;
  const elapsedMonths = Math.max(0, at - lastPaidAt) / MORTGAGE_MONTH_MS;
  return round2(
    (record.outstandingPrincipal * record.terms.annualRateBps * elapsedMonths) / (10_000 * 12),
  );
}

/**
 * The enforcement split of an auction sale: the lender takes the debt (principal plus accrued
 * interest) up to the price, the owner takes any surplus, and an unpaid remainder is a shortfall
 * the lender may claim as an ordinary creditor. The three parts sum to the price exactly.
 */
export function mortgageEnforcementSplit(input: {
  readonly record: MortgageRecord;
  readonly salePrice: number;
  readonly at: number;
}): { readonly toLender: number; readonly toOwner: number; readonly shortfall: number } {
  const debt = round2(
    input.record.outstandingPrincipal + mortgageAccruedInterest(input.record, input.at),
  );
  const toLender = round2(Math.min(debt, input.salePrice));
  const toOwner = round2(input.salePrice - toLender);
  const shortfall = round2(debt - toLender);
  return { toLender, toOwner, shortfall };
}

/** Enforcement may be asked only for a delinquent mortgage, and only by its lender. */
export function decideMortgageEnforcement(input: {
  readonly record: MortgageRecord | undefined;
  readonly lenderId: string;
}): MortgageDecision<MortgageRecord> {
  if (input.record === undefined) return refuse('mortgage:unknown-mortgage');
  if (input.record.terms.lenderId !== input.lenderId) return refuse('mortgage:not-the-lender');
  if (input.record.status !== 'delinquent') return refuse('mortgage:not-in-default');
  return accept(input.record);
}

// --- appliers over committed facts -----------------------------------------------------------

export function withMortgageIssued(
  state: MortgageLedgerState,
  terms: MortgageTerms,
  lienId: string,
): MortgageLedgerState {
  assertMortgageTerms(terms);
  if (terms.version !== MORTGAGE_VERSION) throw new Error('mortgage-version');
  if (state.mortgages[terms.mortgageId] !== undefined)
    throw new Error(`mortgage-duplicate:${terms.mortgageId}`);
  return {
    mortgages: {
      ...state.mortgages,
      [terms.mortgageId]: {
        terms,
        status: 'active',
        outstandingPrincipal: terms.principal,
        paidInstallments: 0,
        lienId,
      },
    },
  };
}

function update(
  state: MortgageLedgerState,
  mortgageId: string,
  change: (record: MortgageRecord) => MortgageRecord,
): MortgageLedgerState {
  const record = state.mortgages[mortgageId];
  if (record === undefined) throw new Error(`mortgage-unknown:${mortgageId}`);
  return { mortgages: { ...state.mortgages, [mortgageId]: change(record) } };
}

export function withMortgageInstallmentPaid(
  state: MortgageLedgerState,
  installment: MortgageInstallment,
): MortgageLedgerState {
  return update(state, installment.mortgageId, (record) => {
    if (record.status !== 'active') throw new Error('mortgage-paid-while-not-active');
    if (installment.index !== record.paidInstallments)
      throw new Error('mortgage-paid-out-of-order');
    const outstandingPrincipal = round2(record.outstandingPrincipal - installment.principal);
    const paidInstallments = record.paidInstallments + 1;
    return {
      ...record,
      outstandingPrincipal,
      paidInstallments,
      status: paidInstallments === record.terms.installmentCount ? 'settled' : 'active',
    };
  });
}

export function withMortgageDefaulted(
  state: MortgageLedgerState,
  mortgageId: string,
  at: number,
): MortgageLedgerState {
  return update(state, mortgageId, (record) => {
    if (record.status !== 'active') throw new Error('mortgage-default-while-not-active');
    return {
      ...record,
      status: 'delinquent',
      defaultedAt: at,
      defaultedInstallment: record.paidInstallments,
    };
  });
}

export function withMortgageEnforced(
  state: MortgageLedgerState,
  mortgageId: string,
  auctionId: string,
  at: number,
): MortgageLedgerState {
  return update(state, mortgageId, (record) => {
    if (record.status !== 'delinquent') throw new Error('mortgage-enforced-while-not-delinquent');
    return { ...record, status: 'enforced', enforcement: { auctionId, at } };
  });
}

export function withMortgageSettledByAuction(
  state: MortgageLedgerState,
  mortgageId: string,
  settlement: NonNullable<MortgageRecord['settlement']>,
): MortgageLedgerState {
  return update(state, mortgageId, (record) => {
    // `insolvency-procedure-v2` (W4 block Ⅰ, D8): a liened property sold inside an accepted
    // procedure settles its mortgage in the same commit whatever its collection state; the lender
    // is paid through the waterfall as a secured claim. Only a settled mortgage is refused.
    if (record.status === 'settled') throw new Error('mortgage-settled-while-not-enforced');
    return { ...record, status: 'settled', outstandingPrincipal: 0, settlement };
  });
}
