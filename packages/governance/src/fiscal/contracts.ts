/**
 * `tax-collection-v1`: one fiscal ledger for every tax (W4 Wave 0, RFC W4 §1 D10).
 *
 * The ledger does two things: it folds every existing per-transaction tax fact (income, trade,
 * sector, dividend and closure tax), and it assesses, monthly, every constitution tax base that has
 * no per-transaction collector (the closed set gains `property-holding`, assessed on the latest
 * committed price or the opening registration value: the code never estimates). Statutory
 * withholding collects at the due date; a shortfall is a `TaxArrearsRecorded` default fact that
 * ranks in the insolvency tax tier. A base with a collector is never assessed again.
 * `trailingRevenue` is the last twelve months of committed tax; the first twelve months blend the
 * uncovered share with the opening calibration.
 *
 * Types, version constants and structural validators only.
 */
import { TAX_BASE_KINDS, type TaxBaseKind } from '../constitution/contracts';

export const TAX_COLLECTION_VERSION = 'tax-collection-v1' as const;
export type TaxCollectionVersion = typeof TAX_COLLECTION_VERSION;

/**
 * The per-transaction tax facts the ledger folds (D10 ①); each already has its collector. The
 * closure tax rides on `DividendTaxCharged` (its optional `closureTax` field), not on a type of its
 * own.
 */
export const FOLDED_TAX_EVENT_TYPES = [
  'IncomeTaxCharged',
  'TradeTaxCharged',
  'SectorTaxCharged',
  'DividendTaxCharged',
] as const;
export type FoldedTaxEventType = (typeof FOLDED_TAX_EVENT_TYPES)[number];

/** The named refusals of the fiscal ledger. */
export const TAX_COLLECTION_REFUSALS = [
  'tax:base-has-collector',
  'tax:no-committed-value',
  'tax:not-the-taxpayer',
  'tax:nothing-due',
  // Block Ⅱ (append-only): an assessment the caller names does not exist, or the base has no rate.
  'tax:unknown-assessment',
  'tax:no-rate',
  'tax:insufficient-cash',
] as const;
export type TaxCollectionRefusal = (typeof TAX_COLLECTION_REFUSALS)[number];

/** `w4.tax`: which bases the ledger assesses monthly and how the opening blends. */
export type TaxCollectionTerms = {
  readonly version: typeof TAX_COLLECTION_VERSION;
  /** Bases with no per-transaction collector; a validator refuses a double assessment. */
  readonly assessedBases: readonly TaxBaseKind[];
  /** Bases a collector already taxes per transaction; never assessed by the ledger. */
  readonly collectedBases: readonly TaxBaseKind[];
  /** Days after assessment when withholding falls due. */
  readonly dueDays: number;
  /** Opening calibration of the yearly own revenue, blended over the first twelve months. */
  readonly openingAnnualRevenue: number;
  /** `property-holding`: assessed share of the latest price and the rate (metro: 70% × 1.2%). */
  readonly propertyHolding?: {
    readonly assessedShareBps: number;
    readonly annualRateBps: number;
    readonly residentialExempt: boolean;
  };
  /**
   * Block Ⅱ (append-only): the opening registration of every holding the ledger assesses, each with
   * the registered value it was entered at (the "开局登记值"). A later committed sale price of the
   * same property replaces the value; the code never estimates one.
   */
  readonly openingRegister?: readonly PropertyHoldingRegistration[];
  /** Block Ⅱ (append-only): the fiscal month in days (default 30) and the label of month 0. */
  readonly periodDays?: number;
  readonly basePeriod?: string;
};

/** One registered holding: who holds it, whether it is residential, and its committed value. */
export type PropertyHoldingRegistration = {
  readonly holdingId: string;
  readonly holderId: string;
  readonly placeId?: string;
  /** A W3 property record whose latest committed price supersedes the registered value. */
  readonly propertyId?: string;
  readonly residential: boolean;
  readonly value: number;
  /** The committed fact the value rests on (an opening registration or a sale). */
  readonly valueFactId: string;
};

/** One monthly assessment notice. */
export type TaxAssessment = {
  readonly version: typeof TAX_COLLECTION_VERSION;
  readonly assessmentId: string;
  readonly taxpayerId: string;
  readonly base: TaxBaseKind;
  readonly period: string;
  /** The committed fact the value was read from (a sale, a registration); never an estimate. */
  readonly valueFactId: string;
  readonly baseValue: number;
  readonly amount: number;
  readonly dueAt: number;
};

/** The fiscal ledger aggregate root (RFC W4 §4). */
export type FiscalLedger = {
  readonly version: typeof TAX_COLLECTION_VERSION;
  /** Committed tax revenue by month (`YYYY-MM` in simulated time) and base. */
  readonly revenueByMonth: Readonly<Record<string, Readonly<Record<string, number>>>>;
  readonly assessments: Readonly<Record<string, TaxAssessment>>;
  readonly arrears: Readonly<Record<string, number>>;
  readonly trailingRevenue: number;
  /** Block Ⅱ (append-only): what has been paid against each assessment. */
  readonly paid?: Readonly<Record<string, number>>;
  /** Block Ⅱ (append-only): months of committed history the last roll covered. */
  readonly coveredMonths?: number;
  /** Block Ⅱ (append-only): the last rolled period (`YYYY-MM`). */
  readonly lastRolledPeriod?: string;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;
const isBps = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 10_000;
const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;
const isBaseList = (value: unknown): value is readonly TaxBaseKind[] =>
  Array.isArray(value) &&
  new Set(value).size === value.length &&
  value.every((base) => (TAX_BASE_KINDS as readonly string[]).includes(base as string));

/** Throws `invalid-tax-collection-terms:<detail>`. */
export function assertTaxCollectionTerms(terms: TaxCollectionTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-tax-collection-terms:shape');
  if (terms.version !== TAX_COLLECTION_VERSION)
    throw new Error('invalid-tax-collection-terms:version');
  if (!isBaseList(terms.assessedBases)) throw new Error('invalid-tax-collection-terms:assessed');
  if (!isBaseList(terms.collectedBases)) throw new Error('invalid-tax-collection-terms:collected');
  // D10: a base with a per-transaction collector is never assessed again.
  for (const base of terms.assessedBases)
    if (terms.collectedBases.includes(base))
      throw new Error(`invalid-tax-collection-terms:double-taxation:${base}`);
  if (!Number.isSafeInteger(terms.dueDays) || terms.dueDays < 0)
    throw new Error('invalid-tax-collection-terms:due');
  if (!isAmount(terms.openingAnnualRevenue))
    throw new Error('invalid-tax-collection-terms:opening-revenue');
  if (terms.propertyHolding !== undefined) {
    const holding = terms.propertyHolding;
    if (!isRecord(holding) || !isBps(holding.assessedShareBps) || !isBps(holding.annualRateBps))
      throw new Error('invalid-tax-collection-terms:property-holding');
    if (typeof holding.residentialExempt !== 'boolean')
      throw new Error('invalid-tax-collection-terms:property-holding-exempt');
    if (!terms.assessedBases.includes('property-holding'))
      throw new Error('invalid-tax-collection-terms:property-holding-not-assessed');
  }
  if (
    terms.periodDays !== undefined &&
    (!Number.isSafeInteger(terms.periodDays) || terms.periodDays < 1)
  )
    throw new Error('invalid-tax-collection-terms:period-days');
  if (terms.basePeriod !== undefined && !/^\d{4}-\d{2}$/u.test(terms.basePeriod))
    throw new Error('invalid-tax-collection-terms:base-period');
  if (terms.openingRegister !== undefined) {
    if (!Array.isArray(terms.openingRegister))
      throw new Error('invalid-tax-collection-terms:register');
    const seen = new Set<string>();
    for (const [index, holding] of terms.openingRegister.entries()) {
      if (
        !isRecord(holding) ||
        !isName(holding.holdingId) ||
        seen.has(holding.holdingId) ||
        !isName(holding.holderId) ||
        !isName(holding.valueFactId) ||
        typeof holding.residential !== 'boolean' ||
        !isAmount(holding.value) ||
        (holding.placeId !== undefined && !isName(holding.placeId)) ||
        (holding.propertyId !== undefined && !isName(holding.propertyId))
      )
        throw new Error(`invalid-tax-collection-terms:holding:${index}`);
      seen.add(holding.holdingId);
    }
  }
}

/** Throws `invalid-tax-assessment:<detail>`. */
export function assertTaxAssessment(assessment: TaxAssessment): void {
  if (!isRecord(assessment)) throw new Error('invalid-tax-assessment:shape');
  if (assessment.version !== TAX_COLLECTION_VERSION)
    throw new Error('invalid-tax-assessment:version');
  for (const value of [assessment.assessmentId, assessment.taxpayerId, assessment.valueFactId])
    if (!isName(value)) throw new Error('invalid-tax-assessment:identity');
  if (!(TAX_BASE_KINDS as readonly string[]).includes(assessment.base))
    throw new Error('invalid-tax-assessment:base');
  if (!/^\d{4}-\d{2}$/u.test(assessment.period)) throw new Error('invalid-tax-assessment:period');
  if (!isAmount(assessment.baseValue) || !isAmount(assessment.amount))
    throw new Error('invalid-tax-assessment:amount');
  if (!Number.isSafeInteger(assessment.dueAt) || assessment.dueAt < 0)
    throw new Error('invalid-tax-assessment:due');
}
