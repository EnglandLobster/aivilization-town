/**
 * `sector-tax-v1` mechanism (W1 Track E): a process or a good carries an industry tag from the
 * town definition; the public schedule maps that tag to a basis-point rate and an exempt
 * threshold. W1 only collects — a negative rate is a subsidy and is refused (RFC §4 D13).
 *
 * This file computes the assessment; the application layer turns it into a balanced
 * `AccountingTransaction` from the payer's own account (agent or enterprise) to the treasury.
 * The tag and the base are arguments, never content names in code.
 */
import { sectorTaxDue, type SectorTaxSchedule } from './sectorTax';

/** The tax base a W1 assessment can come from: a finished process or a sold good. */
export type SectorTaxSubjectKind = 'process' | 'good';

export type SectorTaxSubject = {
  readonly kind: SectorTaxSubjectKind;
  readonly id: string;
  readonly industryTag: string;
  /** Gross proceeds or output value the line applies to. */
  readonly base: number;
};

export type SectorTaxAssessment = {
  readonly version: 'sector-tax-v1';
  readonly subjectKind: SectorTaxSubjectKind;
  readonly subjectId: string;
  readonly industryTag: string;
  readonly base: number;
  readonly threshold: number;
  readonly rateBps: number;
  readonly amount: number;
};

export type SectorTaxDecision =
  | { readonly status: 'accepted'; readonly assessment: SectorTaxAssessment }
  | { readonly status: 'rejected'; readonly reason: string };

/** The schedule line for one tag, or undefined when the tag has no line (no tax is due). */
export function sectorTaxLineForTag(
  schedule: SectorTaxSchedule,
  industryTag: string,
): SectorTaxSchedule['items'][number] | undefined {
  return schedule.items.find((item) => item.industryTag === industryTag);
}

/**
 * Assess one process or good. A tag with no line is untaxed rather than an error: a town may tax
 * only some industries, and an unlisted industry simply pays nothing. A negative base or a
 * negative rate is refused, never silently clamped.
 */
export function assessSectorTax(input: {
  readonly schedule: SectorTaxSchedule;
  readonly subject: SectorTaxSubject;
}): SectorTaxDecision {
  if (!Number.isFinite(input.subject.base) || input.subject.base < 0)
    return { status: 'rejected', reason: 'sector-tax:negative-base' };
  if (input.subject.industryTag.trim() === '')
    return { status: 'rejected', reason: 'sector-tax:missing-tag' };
  const line = sectorTaxLineForTag(input.schedule, input.subject.industryTag);
  if (line === undefined)
    return {
      status: 'accepted',
      assessment: {
        version: 'sector-tax-v1',
        subjectKind: input.subject.kind,
        subjectId: input.subject.id,
        industryTag: input.subject.industryTag,
        base: input.subject.base,
        threshold: 0,
        rateBps: 0,
        amount: 0,
      },
    };
  if (!Number.isSafeInteger(line.rateBps) || line.rateBps < 0)
    return { status: 'rejected', reason: 'sector-tax:negative-rate' };
  const amount = sectorTaxDue(line, input.subject.base);
  return {
    status: 'accepted',
    assessment: {
      version: 'sector-tax-v1',
      subjectKind: input.subject.kind,
      subjectId: input.subject.id,
      industryTag: input.subject.industryTag,
      base: input.subject.base,
      threshold: line.threshold,
      rateBps: line.rateBps,
      amount,
    },
  };
}

/**
 * The base of a sale: unit price times quantity. Kept here so an application layer never
 * re-derives it with a different rounding rule.
 */
export function sectorTaxSaleBase(input: {
  readonly unitPrice: number;
  readonly quantity: number;
}): number {
  if (!Number.isFinite(input.unitPrice) || input.unitPrice < 0)
    throw new Error('sector-tax:invalid-unit-price');
  if (!Number.isFinite(input.quantity) || input.quantity < 0)
    throw new Error('sector-tax:invalid-quantity');
  return input.unitPrice * input.quantity;
}

/** The payer's own account: an individual acts as an agent, a firm as an enterprise. */
export type SectorTaxPayer =
  | { readonly kind: 'agent'; readonly id: string }
  | { readonly kind: 'enterprise'; readonly id: string };
