/**
 * `tax-collection-v1`: the fiscal ledger's decisions and fold (W4 block Ⅱ, RFC W4 §1 D10).
 *
 * Pure functions over the ledger aggregate. A monthly assessment reads a holding's committed value
 * (the latest committed sale price of the property, or its opening registration) and the base's
 * rate (the constitution's own rate table, else the definition's calibration); it never estimates a
 * value. Withholding takes what the taxpayer's cash covers and records the rest as arrears, a
 * default fact that ranks in the insolvency tax tier. The roll sums the committed revenue of the
 * last twelve months and blends the months not yet covered with the opening calibration. Money is
 * rounded to the cent and every split is exact: assessed = paid + outstanding, always.
 */
import type { TaxBaseKind } from '../constitution/contracts';
import {
  TAX_COLLECTION_VERSION,
  type FiscalLedger,
  type PropertyHoldingRegistration,
  type TaxAssessment,
  type TaxCollectionTerms,
} from './contracts';

const DAY_MS = 86_400_000;

/** Round a money amount to the cent (the ledger never keeps sub-cent residue). */
export const fiscalToCents = (amount: number): number => Math.round(amount * 100);
export const fiscalFromCents = (cents: number): number => cents / 100;
export const fiscalRound = (amount: number): number => fiscalFromCents(fiscalToCents(amount));

export const EMPTY_FISCAL_LEDGER: FiscalLedger = {
  version: TAX_COLLECTION_VERSION,
  revenueByMonth: {},
  assessments: {},
  arrears: {},
  trailingRevenue: 0,
};

export type FiscalDecision<T> =
  | { readonly accepted: true; readonly value: T }
  | { readonly accepted: false; readonly reason: string };

const accept = <T>(value: T): FiscalDecision<T> => ({ accepted: true, value });
const refuse = <T>(reason: string): FiscalDecision<T> => ({ accepted: false, reason });

// --- periods -------------------------------------------------------------------------------------

/** The fiscal month length in days and the label of month 0 (defaults: 30 days, `2024-01`). */
export function fiscalCalendar(terms: Pick<TaxCollectionTerms, 'periodDays' | 'basePeriod'>): {
  readonly periodMs: number;
  readonly basePeriod: string;
} {
  return { periodMs: (terms.periodDays ?? 30) * DAY_MS, basePeriod: terms.basePeriod ?? '2024-01' };
}

/** The label (`YYYY-MM`) of month `index` counted from the base period. */
export function fiscalPeriodLabel(index: number, basePeriod = '2024-01'): string {
  const [year, month] = basePeriod.split('-').map(Number) as [number, number];
  const total = year * 12 + (month - 1) + index;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
}

/** The index of the fiscal month an instant falls in. */
export function fiscalPeriodIndex(at: number, periodMs: number): number {
  return Math.floor(at / periodMs);
}

/** The month starts in `(from, to]`: each boundary the monthly cadences settle, in time order. */
export function monthStartsBetween(from: number, to: number, periodMs: number): readonly number[] {
  const out: number[] = [];
  for (let index = Math.floor(from / periodMs) + 1; index * periodMs <= to; index += 1)
    out.push(index * periodMs);
  return out;
}

// --- assessment ----------------------------------------------------------------------------------

/** The annual rate of a base: the constitution's rate table at the value, else the calibration. */
export function annualRateBps(input: {
  readonly rateTable?: readonly { readonly from: number; readonly rateBps: number }[];
  readonly fallbackBps?: number;
  readonly value: number;
}): number | undefined {
  const table = input.rateTable;
  if (table !== undefined && table.length > 0) {
    let rate: number | undefined;
    for (const line of [...table].sort((a, b) => a.from - b.from))
      if (input.value >= line.from) rate = line.rateBps;
    return rate ?? 0;
  }
  return input.fallbackBps;
}

/** The value a holding is assessed on: the latest committed sale if newer, else its registration. */
export function committedHoldingValue(
  holding: PropertyHoldingRegistration,
  lastSale: { readonly price: number; readonly factId: string } | undefined,
): { readonly value: number; readonly factId: string } {
  if (lastSale !== undefined) return { value: lastSale.price, factId: lastSale.factId };
  return { value: holding.value, factId: holding.valueFactId };
}

/**
 * One month's `property-holding` assessment: share of the committed value × annual rate ÷ 12.
 * A residential holding is skipped when the terms exempt it; a zero amount is "nothing due".
 */
export function decidePropertyHoldingAssessment(input: {
  readonly terms: TaxCollectionTerms;
  readonly ledger: FiscalLedger;
  readonly holding: PropertyHoldingRegistration;
  readonly value: { readonly value: number; readonly factId: string };
  readonly rateBps: number | undefined;
  readonly period: string;
  readonly assessedAt: number;
}): FiscalDecision<TaxAssessment> {
  const base: TaxBaseKind = 'property-holding';
  if (!input.terms.assessedBases.includes(base)) return refuse('tax:base-has-collector');
  const holding = input.terms.propertyHolding;
  if (holding === undefined) return refuse('tax:no-rate');
  if (input.holding.residential && holding.residentialExempt) return refuse('tax:nothing-due');
  if (input.rateBps === undefined) return refuse('tax:no-rate');
  if (!(input.value.value > 0)) return refuse('tax:no-committed-value');
  const assessmentId = `tax:${base}:${input.holding.holdingId}:${input.period}`;
  if (input.ledger.assessments[assessmentId] !== undefined) return refuse('tax:nothing-due');
  const cents = Math.round(
    (fiscalToCents(input.value.value) * holding.assessedShareBps * input.rateBps) /
      10_000 /
      10_000 /
      12,
  );
  if (cents <= 0) return refuse('tax:nothing-due');
  return accept({
    version: TAX_COLLECTION_VERSION,
    assessmentId,
    taxpayerId: input.holding.holderId,
    base,
    period: input.period,
    valueFactId: input.value.factId,
    baseValue: fiscalRound(input.value.value),
    amount: fiscalFromCents(cents),
    dueAt: input.assessedAt + input.terms.dueDays * DAY_MS,
  });
}

// --- payment and withholding ---------------------------------------------------------------------

/** What is still owed on an assessment (assessed minus paid, in cents, never below zero). */
export function outstandingCents(ledger: FiscalLedger, assessmentId: string): number {
  const assessment = ledger.assessments[assessmentId];
  if (assessment === undefined) return 0;
  return Math.max(
    0,
    fiscalToCents(assessment.amount) - fiscalToCents(ledger.paid?.[assessmentId] ?? 0),
  );
}

/** A voluntary payment by the taxpayer (all of what is owed, or the part they name). */
export function decideTaxPayment(input: {
  readonly ledger: FiscalLedger;
  readonly assessmentId: string;
  readonly payerId: string;
  readonly amount?: number;
  readonly cash: number;
}): FiscalDecision<{ readonly amount: number; readonly assessment: TaxAssessment }> {
  const assessment = input.ledger.assessments[input.assessmentId];
  if (assessment === undefined) return refuse('tax:unknown-assessment');
  if (assessment.taxpayerId !== input.payerId) return refuse('tax:not-the-taxpayer');
  const owed = outstandingCents(input.ledger, input.assessmentId);
  if (owed === 0) return refuse('tax:nothing-due');
  const wanted = input.amount === undefined ? owed : Math.min(owed, fiscalToCents(input.amount));
  if (!(wanted > 0)) return refuse('tax:nothing-due');
  if (fiscalToCents(input.cash) < wanted) return refuse('tax:insufficient-cash');
  return accept({ amount: fiscalFromCents(wanted), assessment });
}

/**
 * Statutory withholding at the due date: the cash covers what it can; the rest is arrears. Returns
 * `undefined` when nothing is owed (paid in full before the due date).
 */
export function decideWithholding(input: {
  readonly ledger: FiscalLedger;
  readonly assessmentId: string;
  readonly cash: number;
}):
  | {
      readonly assessment: TaxAssessment;
      readonly withheld: number;
      readonly arrears: number;
    }
  | undefined {
  const assessment = input.ledger.assessments[input.assessmentId];
  if (assessment === undefined) return undefined;
  if (input.ledger.arrears[input.assessmentId] !== undefined) return undefined;
  const owed = outstandingCents(input.ledger, input.assessmentId);
  if (owed === 0) return undefined;
  const withheld = Math.max(0, Math.min(owed, fiscalToCents(input.cash)));
  return {
    assessment,
    withheld: fiscalFromCents(withheld),
    arrears: fiscalFromCents(owed - withheld),
  };
}

/** Assessments due by `at` that still owe money and carry no arrears fact yet, in id order. */
export function dueAssessments(ledger: FiscalLedger, at: number): readonly TaxAssessment[] {
  return Object.values(ledger.assessments)
    .filter(
      (assessment) =>
        assessment.dueAt <= at &&
        ledger.arrears[assessment.assessmentId] === undefined &&
        outstandingCents(ledger, assessment.assessmentId) > 0,
    )
    .sort((a, b) => a.dueAt - b.dueAt || a.assessmentId.localeCompare(b.assessmentId, 'en'));
}

/** Outstanding arrears against a debtor: one claim per assessment, in cents (the tax tier). */
export function outstandingArrears(
  ledger: FiscalLedger,
  taxpayerId: string,
): readonly { readonly assessmentId: string; readonly cents: number }[] {
  return Object.keys(ledger.arrears)
    .sort()
    .flatMap((assessmentId) => {
      const assessment = ledger.assessments[assessmentId];
      if (assessment === undefined || assessment.taxpayerId !== taxpayerId) return [];
      const cents = outstandingCents(ledger, assessmentId);
      return cents > 0 ? [{ assessmentId, cents }] : [];
    });
}

// --- fold ----------------------------------------------------------------------------------------

export function foldAssessment(ledger: FiscalLedger, assessment: TaxAssessment): FiscalLedger {
  return {
    ...ledger,
    assessments: { ...ledger.assessments, [assessment.assessmentId]: assessment },
  };
}

/** A committed tax payment (voluntary, withheld or folded) into the month it was paid in. */
export function foldTaxRevenue(
  ledger: FiscalLedger,
  input: {
    readonly period: string;
    /** A constitution base, or the folded per-transaction fact type. */
    readonly base: string;
    readonly amount: number;
    readonly assessmentId?: string;
  },
): FiscalLedger {
  const month = ledger.revenueByMonth[input.period] ?? {};
  const revenue = fiscalFromCents(
    fiscalToCents(month[input.base] ?? 0) + fiscalToCents(input.amount),
  );
  const paid =
    input.assessmentId === undefined
      ? ledger.paid
      : {
          ...(ledger.paid ?? {}),
          [input.assessmentId]: fiscalFromCents(
            fiscalToCents(ledger.paid?.[input.assessmentId] ?? 0) + fiscalToCents(input.amount),
          ),
        };
  return {
    ...ledger,
    revenueByMonth: {
      ...ledger.revenueByMonth,
      [input.period]: { ...month, [input.base]: revenue },
    },
    ...(paid === undefined ? {} : { paid }),
  };
}

export function foldArrears(
  ledger: FiscalLedger,
  input: { readonly assessmentId: string; readonly outstanding: number },
): FiscalLedger {
  return { ...ledger, arrears: { ...ledger.arrears, [input.assessmentId]: input.outstanding } };
}

/**
 * The per-transaction tax facts the ledger folds (D10 ①), keyed by their own type: each already has
 * its collector, so the ledger only records the committed amount in its month.
 */
export function foldPerTransactionTax(
  ledger: FiscalLedger,
  input: { readonly eventType: string; readonly amount: number; readonly period: string },
): FiscalLedger {
  if (!(input.amount > 0)) return ledger;
  return foldTaxRevenue(ledger, {
    period: input.period,
    base: input.eventType,
    amount: input.amount,
  });
}

/** One month's committed revenue, by base, exactly as folded. */
export function monthRevenue(
  ledger: FiscalLedger,
  period: string,
): Readonly<Record<string, number>> {
  const month = ledger.revenueByMonth[period] ?? {};
  return Object.fromEntries(
    Object.keys(month)
      .sort()
      .map((base) => [base, month[base]!]),
  );
}

/**
 * The roll at the start of month `index + 1` closing month `index`: the committed revenue of the
 * last twelve closed months plus the opening calibration's share for the months not yet covered.
 */
export function rollFiscalRevenue(input: {
  readonly ledger: FiscalLedger;
  readonly closedIndex: number;
  readonly basePeriod: string;
  readonly openingAnnualRevenue: number;
  /** The first fiscal month the ledger covers (the month the town was founded in). */
  readonly firstIndex: number;
}): {
  readonly period: string;
  readonly revenueByBase: Readonly<Record<string, number>>;
  readonly trailingRevenue: number;
  readonly coveredMonths: number;
} {
  const period = fiscalPeriodLabel(input.closedIndex, input.basePeriod);
  const coveredMonths = Math.max(0, Math.min(12, input.closedIndex - input.firstIndex + 1));
  let committed = 0;
  for (let offset = 0; offset < coveredMonths; offset += 1) {
    const month =
      input.ledger.revenueByMonth[fiscalPeriodLabel(input.closedIndex - offset, input.basePeriod)];
    for (const amount of Object.values(month ?? {})) committed += fiscalToCents(amount);
  }
  const blended = Math.round(
    (fiscalToCents(input.openingAnnualRevenue) * (12 - coveredMonths)) / 12,
  );
  return {
    period,
    revenueByBase: monthRevenue(input.ledger, period),
    trailingRevenue: fiscalFromCents(committed + blended),
    coveredMonths,
  };
}

export function foldRevenueRoll(
  ledger: FiscalLedger,
  roll: {
    readonly period: string;
    readonly trailingRevenue: number;
    readonly coveredMonths: number;
  },
): FiscalLedger {
  return {
    ...ledger,
    trailingRevenue: roll.trailingRevenue,
    coveredMonths: roll.coveredMonths,
    lastRolledPeriod: roll.period,
  };
}

/**
 * FS1: the opening calibration against the opening tax base. The registered non-exempt holdings'
 * annual `property-holding` yield; the check passes within ±`toleranceBps` (RFC: 10%).
 */
export function openingPropertyHoldingYield(terms: TaxCollectionTerms): number {
  const holding = terms.propertyHolding;
  if (holding === undefined) return 0;
  let cents = 0;
  for (const registration of terms.openingRegister ?? []) {
    if (registration.residential && holding.residentialExempt) continue;
    cents += Math.round(
      (fiscalToCents(registration.value) * holding.assessedShareBps * holding.annualRateBps) /
        10_000 /
        10_000,
    );
  }
  return fiscalFromCents(cents);
}

export function fiscalOpeningWithinTolerance(
  terms: TaxCollectionTerms,
  toleranceBps = 1_000,
): boolean {
  const computed = openingPropertyHoldingYield(terms);
  const opening = terms.openingAnnualRevenue;
  if (computed === 0) return opening === 0;
  return Math.abs(opening - computed) * 10_000 <= computed * toleranceBps;
}
