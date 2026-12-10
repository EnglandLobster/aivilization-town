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
export type OutsideInsuranceVersion = typeof OUTSIDE_INSURANCE_VERSION;

/** The three definition-time no-arbitrage proof ids. */
export const INSURANCE_AUDIT_RULE_IDS = ['IN1', 'IN2', 'IN3'] as const;
export type InsuranceAuditRuleId = (typeof INSURANCE_AUDIT_RULE_IDS)[number];

/** One existing built-stock item the cedent declares in a stop-loss exposure list. */
export type InsuranceExposureItem = {
  readonly subjectId: string;
  readonly coverageLimit: number;
  readonly replacementValue: number;
};

/** Direct cover: priced from the worst reachable state over the term, never below expected loss. */
export type DirectInsuranceQuote = {
  readonly version: typeof OUTSIDE_INSURANCE_VERSION;
  readonly quoteId: string;
  readonly subjectId: string;
  readonly coverageId: string;
  readonly termStart: number;
  readonly termEnd: number;
  readonly replacementValue: number;
  readonly expectedLossWorstState: number;
  readonly deductible: number;
  readonly coverageLimit: number;
  readonly premium: number;
  readonly loadingBps: number;
  readonly fixedFee: number;
};

/** Stop-loss excess: one layer over an exposure list, priced by exact integer convolution. */
export type StopLossQuote = {
  readonly version: typeof OUTSIDE_INSURANCE_VERSION;
  readonly quoteId: string;
  readonly cedentId: string;
  readonly layer: {
    readonly attachment: number;
    readonly limit: number;
  };
  readonly exposure: readonly InsuranceExposureItem[];
  readonly expectedLayerLoss: number;
  readonly premium: number;
  readonly loadingBps: number;
  readonly fixedFee: number;
};

/** A claim is always raised by the insured party with the loss facts it relies on. */
export type InsuranceClaimRequest = {
  readonly version: typeof OUTSIDE_INSURANCE_VERSION;
  readonly claimId: string;
  readonly quoteId: string;
  readonly claimantId: string;
  readonly lossFactIds: readonly string[];
  readonly claimedAmount: number;
};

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

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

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

/** Throws `invalid-stoploss-quote:<detail>`. */
export function assertStopLossQuote(quote: StopLossQuote): void {
  if (!isRecord(quote)) throw new Error('invalid-stoploss-quote:shape');
  if (quote.version !== OUTSIDE_INSURANCE_VERSION)
    throw new Error('invalid-stoploss-quote:version');
  if (!isName(quote.quoteId) || !isName(quote.cedentId))
    throw new Error('invalid-stoploss-quote:identity');
  if (!isAmount(quote.layer.attachment) || !isAmount(quote.layer.limit))
    throw new Error('invalid-stoploss-quote:layer');
  if (quote.layer.limit <= 0) throw new Error('invalid-stoploss-quote:layer-limit');
  if (!isArrayOf(quote.exposure) || quote.exposure.length === 0)
    throw new Error('invalid-stoploss-quote:exposure');
  const seen = new Set<string>();
  for (const item of quote.exposure) {
    if (!isName(item.subjectId)) throw new Error('invalid-stoploss-quote:subject');
    if (seen.has(item.subjectId))
      throw new Error(`invalid-stoploss-quote:duplicate:${item.subjectId}`);
    seen.add(item.subjectId);
    if (!isAmount(item.coverageLimit) || !isAmount(item.replacementValue))
      throw new Error(`invalid-stoploss-quote:item:${item.subjectId}`);
    if (item.coverageLimit > item.replacementValue)
      throw new Error(`invalid-stoploss-quote:over-replacement:${item.subjectId}`);
  }
  if (!isAmount(quote.expectedLayerLoss) || !isAmount(quote.premium))
    throw new Error('invalid-stoploss-quote:price');
  if (!isBps(quote.loadingBps)) throw new Error('invalid-stoploss-quote:loading');
  if (!isAmount(quote.fixedFee)) throw new Error('invalid-stoploss-quote:fee');
}

/** Throws `invalid-insurance-claim:<detail>`. */
export function assertInsuranceClaimRequest(request: InsuranceClaimRequest): void {
  if (!isRecord(request)) throw new Error('invalid-insurance-claim:shape');
  if (request.version !== OUTSIDE_INSURANCE_VERSION)
    throw new Error('invalid-insurance-claim:version');
  if (!isName(request.claimId) || !isName(request.quoteId) || !isName(request.claimantId))
    throw new Error('invalid-insurance-claim:identity');
  if (!isArrayOf(request.lossFactIds) || request.lossFactIds.length === 0)
    throw new Error('invalid-insurance-claim:loss-facts');
  if (!request.lossFactIds.every(isName)) throw new Error('invalid-insurance-claim:loss-fact-id');
  if (!isAmount(request.claimedAmount)) throw new Error('invalid-insurance-claim:amount');
}

/** A term boundary helper used by the definition validator and the later handler. */
export function isInInsuranceTerm(
  quote: { termStart: number; termEnd: number },
  at: number,
): boolean {
  return isTime(at) && at >= quote.termStart && at < quote.termEnd;
}

/** Runtime defence keeps a typed array typed: `Array.isArray` alone widens to `any[]`. */
function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}
