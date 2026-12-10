/**
 * The composite-product hedonic reading and the two founding audit rules T11/T12
 * (RFC W3 §4 D9, §6).
 *
 * A composite good is priced by the same hedonic law as any other artifact: its attributes are read
 * from the definition, never from text. Founding adds T11 (every reachable combination's external
 * input cost is at least its hedonic value, so no combination prints money) and T12 (attributes are
 * bounded and closed: recursive depth is capped and returns fall with depth).
 *
 * Wave 0 freezes the audit ids and readings and the structural validator only.
 */

export const COMPOSITE_PRICING_VERSION = 'composite-invention-v1' as const;
export type CompositePricingVersion = typeof COMPOSITE_PRICING_VERSION;

export const COMPOSITE_AUDIT_RULES = ['T11', 'T12'] as const;
export type CompositeAuditRule = (typeof COMPOSITE_AUDIT_RULES)[number];

/** One reachable combination's cost and value, as the T11 audit reads them. */
export type CompositeCostValue = {
  readonly specificationId: string;
  readonly depth: number;
  readonly externalInputCost: number;
  readonly hedonicValue: number;
};

/** The T11 and T12 settings a v3 definition carries. */
export type CompositePricingTerms = {
  readonly version: typeof COMPOSITE_PRICING_VERSION;
  readonly maximumRecursiveDepth: number;
  /** Returns at depth d are multiplied by this per extra level (T12). */
  readonly depthReturnFactor: number;
  readonly auditRules: readonly CompositeAuditRule[];
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isArrayOf = <T>(value: unknown): value is readonly T[] => Array.isArray(value);

/** Throws `invalid-composite-pricing-terms:<detail>`. */
export function assertCompositePricingTerms(terms: CompositePricingTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-composite-pricing:shape');
  if (terms.version !== COMPOSITE_PRICING_VERSION)
    throw new Error('invalid-composite-pricing:version');
  if (!Number.isSafeInteger(terms.maximumRecursiveDepth) || terms.maximumRecursiveDepth < 1)
    throw new Error('invalid-composite-pricing:depth');
  if (
    !isAmount(terms.depthReturnFactor) ||
    terms.depthReturnFactor <= 0 ||
    terms.depthReturnFactor > 1
  )
    throw new Error('invalid-composite-pricing:return-factor');
  if (
    !isArrayOf<CompositeAuditRule>(terms.auditRules) ||
    terms.auditRules.length !== COMPOSITE_AUDIT_RULES.length
  )
    throw new Error('invalid-composite-pricing:audit-rules');
  for (const rule of COMPOSITE_AUDIT_RULES)
    if (!terms.auditRules.includes(rule))
      throw new Error(`invalid-composite-pricing:missing:${rule}`);
}

/**
 * T11: no reachable combination has a hedonic value above its external input cost. This is a
 * predicate over committed readings; it refuses a definition, it never prices a good.
 */
export function passesT11(readings: readonly CompositeCostValue[]): boolean {
  return readings.every((reading) => reading.hedonicValue <= reading.externalInputCost + 1e-9);
}

/** T12: every reachable combination is within the depth cap and positive-valued. */
export function passesT12(
  readings: readonly CompositeCostValue[],
  terms: CompositePricingTerms,
): boolean {
  return readings.every(
    (reading) => reading.depth <= terms.maximumRecursiveDepth && reading.hedonicValue >= 0,
  );
}

/** A name guard for the fixture cross-check. */
export function isCompositeName(value: unknown): value is string {
  return typeof value === 'string' && value.trim() === value && value.length > 0 && isName(value);
}
