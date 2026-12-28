import { cumulativeUnitAllocation, roundCents } from '@aivilization/economy';
import { resolveOccupation, type OccupationCatalog } from './occupation-catalog';
import { calculateEffectiveKnowledgeThreshold, type EducationScores } from './occupation';
import { evaluateIncomeTax, type TaxPolicy } from './tax';

export type KnowledgePremiumFunction = (effectiveKnowledgeThreshold: number) => number;

export function calculateStaticWage(input: {
  readonly occupationName: string;
  readonly catalog: OccupationCatalog;
}): number {
  const occupation = resolveOccupation(input);
  if (occupation.wageRegime !== 'static') {
    throw new Error(`${occupation.name} uses dynamic wage regime`);
  }

  return occupation.baseWage;
}

export function calculateDynamicWage(input: {
  readonly occupationName: string;
  readonly populationEducationScores: EducationScores;
  readonly shortTermAdjustment: number;
  readonly maxShortTermAdjustment: number;
  readonly knowledgePremium: KnowledgePremiumFunction;
  readonly catalog: OccupationCatalog;
}): number {
  assertNonNegativeFinite(input.maxShortTermAdjustment, 'maxShortTermAdjustment');
  assertFinite(input.shortTermAdjustment, 'shortTermAdjustment');

  if (Math.abs(input.shortTermAdjustment) > input.maxShortTermAdjustment) {
    throw new Error(
      'shortTermAdjustment must be within [-maxShortTermAdjustment, maxShortTermAdjustment]',
    );
  }
  if (1 + input.shortTermAdjustment < 0) {
    throw new Error('shortTermAdjustment must not make the wage multiplier negative');
  }

  const occupation = resolveOccupation(input);
  if (occupation.wageRegime !== 'dynamic') {
    throw new Error(`${occupation.name} uses static wage regime`);
  }

  const effectiveKnowledgeThreshold = calculateEffectiveKnowledgeThreshold({
    educationScores: input.populationEducationScores,
    educationFloor: occupation.educationFloor,
    eligibilityShare: occupation.eligibilityShare,
  });
  const premium = input.knowledgePremium(effectiveKnowledgeThreshold);
  assertNonNegativeFinite(premium, 'knowledgePremium result');

  return occupation.baseWage * premium * (1 + input.shortTermAdjustment);
}

function assertNonNegativeFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${name} must be non-negative`);
  }
}

function assertFinite(value: number, name: string): void {
  if (!Number.isFinite(value)) {
    throw new Error(`${name} must be finite`);
  }
}

export type LaborPayPolicy = {
  readonly version: 'labor-proportional-pay-v1';
  readonly referenceSeconds: number;
};
/** Existing quoted wages remain intact; an opted-in regime states the time period of that quote. */
export function calculateLaborPay(
  quotedWage: number,
  laborSeconds: number,
  policy: LaborPayPolicy,
): number {
  if (
    policy.version !== 'labor-proportional-pay-v1' ||
    !Number.isFinite(policy.referenceSeconds) ||
    policy.referenceSeconds <= 0
  )
    throw new Error('invalid-labor-pay-policy');
  if (
    !Number.isFinite(quotedWage) ||
    quotedWage < 0 ||
    !Number.isFinite(laborSeconds) ||
    laborSeconds <= 0
  )
    throw new Error('invalid-labor-pay-input');
  return roundCents(quotedWage * (laborSeconds / policy.referenceSeconds));
}

export const EARNED_LABOR_WITHHOLDING_VERSION = 'labor-reference-period-withholding-v1';
export type EarnedLaborCompensation = {
  readonly grossCents: number;
  readonly taxCents: number;
  /** Reference-period social-insurance amounts; absent on non-covered labor. */
  readonly employeeSocialCents?: number;
  readonly employerSocialCents?: number;
  readonly taxPolicyVersion: string;
  readonly withholdingVersion: typeof EARNED_LABOR_WITHHOLDING_VERSION;
};

/** Opted-in institution: brackets apply to the declared reference-period wage, not each clock slice. */
export function quoteEarnedLaborCompensation(input: {
  readonly quotedWage: number;
  readonly laborSeconds: number;
  readonly pay: LaborPayPolicy;
  readonly tax?: TaxPolicy;
  readonly social?: {
    readonly employeeRate: number;
    readonly employerRate: number;
  };
}): EarnedLaborCompensation {
  const grossCents = roundCents(calculateLaborPay(input.quotedWage, input.laborSeconds, input.pay));
  const referenceGross = roundCents(input.quotedWage);
  const referenceTax = input.tax
    ? roundCents(evaluateIncomeTax({ wageAmount: input.quotedWage, policy: input.tax }))
    : 0;
  if (input.social !== undefined)
    for (const rate of [input.social.employeeRate, input.social.employerRate])
      if (!Number.isFinite(rate) || rate < 0 || rate > 1)
        throw Error('invalid-social-insurance-rate');
  const taxCents =
    referenceGross === 0 ? 0 : cumulativeUnitAllocation(grossCents, referenceTax, referenceGross);
  if (
    ![grossCents, referenceGross, referenceTax].every((n) => Number.isSafeInteger(n) && n >= 0) ||
    (input.quotedWage > 0 && referenceGross === 0) ||
    referenceTax > referenceGross
  )
    throw Error('invalid-earned-labor-compensation');
  const employeeSocialCents =
    input.social === undefined
      ? undefined
      : Math.min(
          Math.round(input.quotedWage * input.social.employeeRate),
          Math.max(0, referenceGross - referenceTax),
        );
  const employerSocialCents =
    input.social === undefined
      ? undefined
      : Math.round(input.quotedWage * input.social.employerRate);
  return {
    grossCents,
    taxCents,
    ...(employeeSocialCents === undefined || employerSocialCents === undefined
      ? {}
      : { employeeSocialCents, employerSocialCents }),
    taxPolicyVersion: input.tax?.policyVersion ?? 'no-income-tax',
    withholdingVersion: EARNED_LABOR_WITHHOLDING_VERSION,
  };
}

/** Cumulative withholding is invariant under splitting an earned claim into payments. */
export function earnedLaborWithholding(
  terms: Pick<EarnedLaborCompensation, 'grossCents' | 'taxCents'>,
  paidCents: number,
): number {
  if (
    ![terms.grossCents, terms.taxCents, paidCents].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    ) ||
    terms.taxCents > terms.grossCents ||
    paidCents > terms.grossCents
  )
    throw Error('invalid-labor-withholding-proof');
  return terms.grossCents === 0
    ? 0
    : cumulativeUnitAllocation(terms.taxCents, paidCents, terms.grossCents);
}

/** Cumulative social contributions at cumulative gross paid, split for one payment so net pay never goes below zero. */
export function socialPaymentDelta(input: {
  readonly terms: EarnedLaborCompensation;
  readonly previousPaidCents: number;
  readonly paymentGrossCents: number;
  readonly paymentTaxCents: number;
}): { readonly employeeCents: number; readonly employerCents: number } {
  const { terms, previousPaidCents, paymentGrossCents, paymentTaxCents } = input;
  const { grossCents } = terms;
  const employeeRef = terms.employeeSocialCents ?? 0;
  const employerRef = terms.employerSocialCents ?? 0;
  if (grossCents === 0 || (employeeRef === 0 && employerRef === 0) || paymentGrossCents === 0)
    return { employeeCents: 0, employerCents: 0 };
  if (
    ![previousPaidCents, paymentGrossCents, paymentTaxCents].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    ) ||
    paymentTaxCents > paymentGrossCents
  )
    throw Error('invalid-social-payment-input');
  const currentPaid = previousPaidCents + paymentGrossCents;
  const cumEmp =
    cumulativeUnitAllocation(employeeRef, currentPaid, grossCents) -
    cumulativeUnitAllocation(employeeRef, previousPaidCents, grossCents);
  const cumEr =
    cumulativeUnitAllocation(employerRef, currentPaid, grossCents) -
    cumulativeUnitAllocation(employerRef, previousPaidCents, grossCents);
  return {
    employeeCents: Math.max(0, Math.min(cumEmp, paymentGrossCents - paymentTaxCents)),
    employerCents: Math.max(0, cumEr),
  };
}
