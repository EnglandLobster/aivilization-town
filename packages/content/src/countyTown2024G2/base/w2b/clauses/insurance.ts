/**
 * `outside-insurance-v1` clause for `county-town-2024-v2b` (Track I1).
 *
 * The port loads direct cover by 20 % and a stop-loss layer by 25 %, plus a fixed policy fee. The
 * layer may list at most twenty items. Coverage may reach the full port replacement value, and the
 * default deductible is low enough that a minor loss still pays something. The three audit rules
 * IN1–IN3 are mandatory at founding.
 */
import type { W2bTerms } from '@aivilization/world';
import { deepFreeze } from '../../../../deepFreeze';

export const COUNTY_V2B_INSURANCE = deepFreeze({
  version: 'outside-insurance-v1',
  directLoadingBps: 2_000,
  stopLossLoadingBps: 2_500,
  fixedFee: 5000,
  maxExposureItems: 20,
  defaultDeductible: 10_000,
  coverageLimitRatioBps: 10_000,
  auditRules: ['IN1', 'IN2', 'IN3'],
} satisfies NonNullable<W2bTerms['insurance']>);
export const OUTSIDE_INSURANCE_CLAUSE = { feature: 'outside-insurance-v1' } as const;
