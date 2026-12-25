/**
 * Retirement under `life-course-v2` (RFC §4 D8, §4 D16).
 *
 * Reaching the definition's retirement age is a law: the status changes once, the person keeps
 * their body and their household, and the fact names the definition's pension schedule. What the
 * schedule pays is Track V's boundary-transfer port; this module never mints, pays or estimates.
 */
import type { LifeCourseTerms } from './contract';
import { retirementDue } from './aging';

export const RETIREMENT_VERSION = 'retirement-v1' as const;
export type RetirementVersion = typeof RETIREMENT_VERSION;

export type RetirementRecord = {
  readonly version: RetirementVersion;
  readonly residentId: string;
  readonly retiredAt: number;
  readonly ageDays: number;
  readonly pensionScheduleId: string;
  readonly status: 'retired';
  /** They retired in another town, which pays the pension. */
  readonly pensionElsewhere?: true;
};

export type RetirementDecision =
  | { readonly accepted: true; readonly record: RetirementRecord }
  | { readonly accepted: false; readonly reason: string };

/** Decides the one retirement fact for a resident; a second retirement is a stable rejection. */
export function decideRetirement(input: {
  readonly terms: LifeCourseTerms;
  readonly residentId: string;
  readonly ageDays: number;
  readonly at: number;
  readonly alreadyRetired: boolean;
}): RetirementDecision {
  if (input.residentId.trim() === '') return { accepted: false, reason: 'retirement-resident' };
  if (!Number.isSafeInteger(input.at) || input.at < 0)
    return { accepted: false, reason: 'retirement-instant' };
  if (input.alreadyRetired) return { accepted: false, reason: 'retirement-already-retired' };
  if (!retirementDue(input.terms, input.ageDays))
    return { accepted: false, reason: 'retirement-not-due' };
  return {
    accepted: true,
    record: {
      version: RETIREMENT_VERSION,
      residentId: input.residentId,
      retiredAt: input.at,
      ageDays: input.ageDays,
      pensionScheduleId: input.terms.retirement.pensionScheduleId,
      status: 'retired',
    },
  };
}

/**
 * The first instant a pension transfer under a schedule is due: the retirement instant itself. A
 * schedule decides later periods; this module only proves the port is triggered no earlier.
 */
export function pensionScheduleTriggeredAt(record: RetirementRecord): number {
  return record.retiredAt;
}
