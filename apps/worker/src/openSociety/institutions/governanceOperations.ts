import type { FeatureOperationContext, FeatureOperationOutcome } from '../featureOperations';

const disabled = (_context: FeatureOperationContext): FeatureOperationOutcome => ({
  kind: 'refused',
  reason: 'feature-not-enabled',
});

export const constitutionPropose = disabled;
export const constitutionVote = disabled;
export const constitutionDecide = disabled;
export const constitutionRead = disabled;
export const debtPropose = disabled;
export const debtIssue = disabled;
export const debtSubscribe = disabled;
export const debtPlaceOutside = disabled;
export const debtRead = disabled;
export const publicSpend = disabled;
