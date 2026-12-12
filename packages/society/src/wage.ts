import { cumulativeUnitAllocation, roundCents } from '@aivilization/economy';
import { resolveOccupation, type OccupationCatalog } from './occupation-catalog';
import { calculateEffectiveKnowledgeThreshold, type EducationScores } from './occupation';
import { evaluateIncomeTax, type TaxPolicy } from './tax';

export type KnowledgePremiumFunction = (effectiveKnowledgeThreshold: number) => number;

export function calculateStaticWage(input: {
  readonly occupationName: string;
  readonly overallPriceChangeRatio: number;
  readonly catalog: OccupationCatalog;
}): number {
  assertPositiveFinite(input.overallPriceChangeRatio, 'overallPriceChangeRatio');

  const occupation = resolveOccupation(input);
  if (occupation.wageRegime !== 'static') {
    throw new Error(`${occupation.name} uses dynamic wage regime`);
  }

  return occupation.baseWage * input.overallPriceChangeRatio;
}

export function calculateDynamicWage(input: {
  readonly occupationName: string;
  readonly populationEducationScores: EducationScores;
  readonly overallPriceChangeRatio: number;
  readonly shortTermAdjustment: number;
  readonly maxShortTermAdjustment: number;
  readonly knowledgePremium: KnowledgePremiumFunction;
  readonly catalog: OccupationCatalog;
}): number {
  assertPositiveFinite(input.overallPriceChangeRatio, 'overallPriceChangeRatio');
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

  return (
    occupation.baseWage * premium * input.overallPriceChangeRatio * (1 + input.shortTermAdjustment)
  );
}

function assertPositiveFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be positive`);
  }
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
  readonly taxPolicyVersion: string;
  readonly withholdingVersion: typeof EARNED_LABOR_WITHHOLDING_VERSION;
};

/** Opted-in institution: brackets apply to the declared reference-period wage, not each clock slice. */
export function quoteEarnedLaborCompensation(input: {
  readonly quotedWage: number;
  readonly laborSeconds: number;
  readonly pay: LaborPayPolicy;
  readonly tax?: TaxPolicy;
}): EarnedLaborCompensation {
  const grossCents = roundCents(calculateLaborPay(input.quotedWage, input.laborSeconds, input.pay));
  const referenceGross = roundCents(input.quotedWage);
  const referenceTax = input.tax
    ? roundCents(evaluateIncomeTax({ wageAmount: input.quotedWage, policy: input.tax }))
    : 0;
  if (
    ![grossCents, referenceGross, referenceTax].every((n) => Number.isSafeInteger(n) && n >= 0) ||
    (input.quotedWage > 0 && referenceGross === 0) ||
    referenceTax > referenceGross
  )
    throw Error('invalid-earned-labor-compensation');
  return {
    grossCents,
    taxCents:
      referenceGross === 0 ? 0 : cumulativeUnitAllocation(grossCents, referenceTax, referenceGross),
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
