/**
 * `outside-insurance-v1`: the external insurance port (RFC W2b §4 D7).
 *
 * Two quotes (direct cover and stop-loss excess) and one claim request, all priced from committed
 * facts. Money enters and leaves only through the boundary: premiums and claims are BoP v3 flows
 * (see `balanceOfPaymentsV3.ts`). The definition-time audit ids IN1–IN3 are frozen here so a town
 * gate can name them before Track I1 implements the proofs.
 *
 * Types, version constants and structural validators only.
 */

export const OUTSIDE_INSURANCE_VERSION = 'outside-insurance-v1' as const;

/** The three definition-time no-arbitrage proof ids. */
export const INSURANCE_AUDIT_RULE_IDS = ['IN1', 'IN2', 'IN3'] as const;
export type InsuranceAuditRuleId = (typeof INSURANCE_AUDIT_RULE_IDS)[number];

/** The definition clause: loading, fixed fee, exposure cap and coverage bounds. */
export type OutsideInsuranceTerms = {
  readonly version: typeof OUTSIDE_INSURANCE_VERSION;
  readonly directLoadingBps: number;
  readonly stopLossLoadingBps: number;
  readonly fixedFee: number;
  readonly maxExposureItems: number;
  readonly defaultDeductible: number;
  /** The coverage limit may not exceed this share of replacement value, in basis points. */
  readonly coverageLimitRatioBps: number;
  readonly auditRules: readonly InsuranceAuditRuleId[];
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !isArrayOf(value);

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isBps = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 10_000;

/** Throws `invalid-outside-insurance-terms:<detail>`. */
export function assertOutsideInsuranceTerms(terms: OutsideInsuranceTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-outside-insurance-terms:shape');
  if (terms.version !== OUTSIDE_INSURANCE_VERSION)
    throw new Error('invalid-outside-insurance-terms:version');
  if (!isBps(terms.directLoadingBps))
    throw new Error('invalid-outside-insurance-terms:direct-loading');
  if (!isBps(terms.stopLossLoadingBps))
    throw new Error('invalid-outside-insurance-terms:stop-loss-loading');
  if (!isAmount(terms.fixedFee)) throw new Error('invalid-outside-insurance-terms:fee');
  if (!Number.isSafeInteger(terms.maxExposureItems) || terms.maxExposureItems < 1)
    throw new Error('invalid-outside-insurance-terms:exposure-cap');
  if (!isAmount(terms.defaultDeductible))
    throw new Error('invalid-outside-insurance-terms:deductible');
  if (!isBps(terms.coverageLimitRatioBps))
    throw new Error('invalid-outside-insurance-terms:coverage-ratio');
  if (!isArrayOf(terms.auditRules) || terms.auditRules.length === 0)
    throw new Error('invalid-outside-insurance-terms:audit-rules');
  for (const rule of terms.auditRules)
    if (!(INSURANCE_AUDIT_RULE_IDS as readonly string[]).includes(rule))
      throw new Error(`invalid-outside-insurance-terms:audit-rule:${String(rule)}`);
}

/** Runtime defence keeps a typed array typed: `Array.isArray` alone widens to `any[]`. */
function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}
