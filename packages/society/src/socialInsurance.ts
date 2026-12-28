/**
 * Social insurance terms and pure benefit arithmetic (`social-insurance-v1`).
 *
 * Long-term firm employees contribute from gross wages (personal share withheld, employer share
 * on top) into one social-insurance account separate from the treasury. Benefits (clinic fee
 * reimbursement, work injury, loss of labor capacity, retirement pension) are written terms of
 * this one fund; every parameter here is definition data set by public decision, never a rate
 * hardcoded in a handler.
 */
export const SOCIAL_INSURANCE_TERMS_VERSION = 'social-insurance-terms-v1' as const;

export const PENSION_PERIOD_DAYS = 30;
export const PENSION_PERIOD_MS = PENSION_PERIOD_DAYS * 86_400_000;

export type SocialInsuranceTerms = {
  readonly version: typeof SOCIAL_INSURANCE_TERMS_VERSION;
  /** Personal share of gross wage paid by covered shop employees (0..1). */
  readonly employeeRate: number;
  /** Employer share paid by the shop on top of gross wages (0..1). */
  readonly employerRate: number;
  /** Share of a clinic consultation fee reimbursed by social insurance to an insured resident (0..1). */
  readonly medicalReimburseRate: number;
  /** Share of a recorded work-injury valuation paid to an insured injured worker (0..1). */
  readonly workInjuryPayRate: number;
  /** Work injury whose injury-table incapacity horizon reaches this many days pays the disability grant. */
  readonly disabilityMinIncapacityDays: number;
  /** One-off loss-of-capacity grant in whole cents per qualifying work injury. */
  readonly disabilityGrantCents: number;
  /** Pension paid per 30-day period to a retired resident (not pensioned elsewhere), in whole cents. */
  readonly pensionMonthlyCents: number;
};

const rateInUnit = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;

const nonNegativeCents = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

export function assertSocialInsuranceTerms(terms: SocialInsuranceTerms): void {
  if (terms === null || typeof terms !== 'object')
    throw new Error('invalid-social-insurance:shape');
  if (terms.version !== SOCIAL_INSURANCE_TERMS_VERSION)
    throw new Error('invalid-social-insurance:version');
  if (!rateInUnit(terms.employeeRate)) throw new Error('invalid-social-insurance:employee-rate');
  if (!rateInUnit(terms.employerRate)) throw new Error('invalid-social-insurance:employer-rate');
  if (!rateInUnit(terms.medicalReimburseRate))
    throw new Error('invalid-social-insurance:medical-rate');
  if (!rateInUnit(terms.workInjuryPayRate))
    throw new Error('invalid-social-insurance:work-injury-rate');
  if (
    !Number.isSafeInteger(terms.disabilityMinIncapacityDays) ||
    terms.disabilityMinIncapacityDays < 1
  )
    throw new Error('invalid-social-insurance:disability-days');
  if (!nonNegativeCents(terms.disabilityGrantCents))
    throw new Error('invalid-social-insurance:disability-grant');
  if (!nonNegativeCents(terms.pensionMonthlyCents))
    throw new Error('invalid-social-insurance:pension-amount');
}

export function medicalReimbursementCents(feeCents: number, terms: SocialInsuranceTerms): number {
  if (!nonNegativeCents(feeCents)) throw new Error('invalid-social-insurance:fee');
  return Math.round(feeCents * terms.medicalReimburseRate);
}

export function workInjuryBenefitsCents(input: {
  readonly replacementValueCents: number;
  readonly incapacityDays: number;
  readonly terms: SocialInsuranceTerms;
}): { readonly workInjuryCents: number; readonly disabilityCents: number } {
  const base = Math.max(0, Math.round(input.replacementValueCents));
  return {
    workInjuryCents: Math.round(base * input.terms.workInjuryPayRate),
    disabilityCents:
      input.incapacityDays >= input.terms.disabilityMinIncapacityDays
        ? input.terms.disabilityGrantCents
        : 0,
  };
}
