/**
 * `outside-insurance-v1` pricing and claims (Track I1, RFC W2b §4 D7).
 *
 * The port is a boundary, never a tap. Direct cover is priced from the worst reachable state over
 * the term (the caller evaluates the `premises` hazard law and passes the rate in, because
 * `economy` may not depend on `premises`); a stop-loss layer is priced by exact integer
 * convolution over the declared exposure list. Both premiums are `(1 + loading) × expected + fee`
 * rounded up, so IN1 and IN3 hold for every reachable state. A payout never exceeds the loss and a
 * loss never exceeds the port replacement value (IN2).
 *
 * A claim is always raised by the insured party with the committed loss facts it relies on. The
 * functions here decide and value; the world handler books the boundary flow and the applier moves
 * the money. No clock, randomness or I/O.
 */
import {
  assertOutsideInsuranceTerms,
  type DirectInsuranceQuote,
  type InsuranceClaimRequest,
  type InsuranceExposureItem,
  type OutsideInsuranceTerms,
  type StopLossQuote,
} from './outsideInsurance';

const PPM = 1_000_000;
const BPS = 10_000;

export type InsuranceSeverityShare = {
  readonly band: string;
  readonly weightPpm: number;
  /** The share of replacement value this band destroys, in ppm (from `loss-facts-v1`). */
  readonly damageSharePpm: number;
};

export type InsurancePolicy = {
  readonly policyId: string;
  readonly kind: 'direct' | 'stop-loss';
  readonly quoteId: string;
  readonly subjectId: string;
  readonly termStart: number;
  readonly termEnd: number;
  readonly coverageLimit: number;
  readonly deductible: number;
  readonly replacementValue: number;
  readonly premium: number;
  readonly attachment?: number;
  readonly limit?: number;
};

type LossFactValue = {
  readonly lossId: string;
  readonly subjectId: string;
  readonly at: number;
  readonly replacementValue: number;
};

export type ClaimDecision =
  | {
      readonly status: 'paid';
      readonly amount: number;
      readonly lossValue: number;
    }
  | { readonly status: 'rejected'; readonly reason: string };

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isBps = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= BPS;

function weightedShare(severity: readonly InsuranceSeverityShare[]): number {
  let total = 0;
  for (const entry of severity) {
    if (!isAmount(entry.weightPpm) || entry.weightPpm < 0 || entry.weightPpm > PPM)
      throw new Error(`invalid-insurance-severity:weight:${entry.band}`);
    if (
      !Number.isSafeInteger(entry.damageSharePpm) ||
      entry.damageSharePpm < 0 ||
      entry.damageSharePpm > PPM
    )
      throw new Error(`invalid-insurance-severity:damage:${entry.band}`);
    total += Math.round((entry.weightPpm * entry.damageSharePpm) / PPM);
  }
  return total;
}

export type DirectQuoteInput = {
  readonly terms: OutsideInsuranceTerms;
  readonly quoteId: string;
  readonly subjectId: string;
  readonly coverageId: string;
  readonly termStart: number;
  readonly termEnd: number;
  readonly replacementValue: number;
  /** The worst reachable rate the `premises` law yields for the whole term, in ppm per day. */
  readonly worstStateRatePpm: number;
  readonly severity: readonly InsuranceSeverityShare[];
  readonly deductible?: number;
  /** Requested coverage; absent uses the definition's maximum ratio. */
  readonly coverageLimit?: number;
};

/**
 * Prices one direct policy from the worst state over the term. Expected loss is the integer sum of
 * daily `rate × expected damage share × replacement value`; the premium is that value loaded and
 * rounded up plus the fixed fee, so it can never fall below expected loss.
 */
export function quoteDirectCover(input: DirectQuoteInput): DirectInsuranceQuote {
  assertOutsideInsuranceTerms(input.terms);
  if (!isTime(input.termStart) || !isTime(input.termEnd) || input.termEnd <= input.termStart)
    throw new Error('invalid-direct-quote:term');
  if (!isAmount(input.replacementValue) || input.replacementValue <= 0)
    throw new Error('invalid-direct-quote:replacement');
  if (!isAmount(input.worstStateRatePpm) || !Number.isSafeInteger(input.worstStateRatePpm))
    throw new Error('invalid-direct-quote:rate');
  if (input.worstStateRatePpm > PPM) throw new Error('invalid-direct-quote:rate-above-ppm');
  const days = Math.floor((input.termEnd - input.termStart) / 86_400_000);
  if (days < 1) throw new Error('invalid-direct-quote:term-days');
  const expectedSharePpm = weightedShare(input.severity);
  const expectedLossWorstState = Math.round(
    (input.replacementValue * input.worstStateRatePpm * expectedSharePpm * days) / (PPM * PPM),
  );
  const maximumCoverage = Math.floor(
    (input.replacementValue * input.terms.coverageLimitRatioBps) / BPS,
  );
  const coverageLimit = input.coverageLimit ?? maximumCoverage;
  if (!Number.isSafeInteger(coverageLimit) || coverageLimit <= 0)
    throw new Error('invalid-direct-quote:coverage');
  if (coverageLimit > maximumCoverage) throw new Error('invalid-direct-quote:coverage-above-ratio');
  const deductible = input.deductible ?? input.terms.defaultDeductible;
  if (!isAmount(deductible)) throw new Error('invalid-direct-quote:deductible');
  const premium = Math.ceil(
    (expectedLossWorstState * (BPS + input.terms.directLoadingBps)) / BPS + input.terms.fixedFee,
  );
  const quote: DirectInsuranceQuote = {
    version: 'outside-insurance-v1',
    quoteId: input.quoteId,
    subjectId: input.subjectId,
    coverageId: input.coverageId,
    termStart: input.termStart,
    termEnd: input.termEnd,
    replacementValue: input.replacementValue,
    expectedLossWorstState,
    deductible,
    coverageLimit,
    premium,
    loadingBps: input.terms.directLoadingBps,
    fixedFee: input.terms.fixedFee,
  };
  assertDirectQuote(quote, input.terms);
  return quote;
}

/** IN1/IN2 on one direct quote: premium covers expected loss; payout bounds are inside value. */
export function assertDirectQuote(quote: DirectInsuranceQuote, terms: OutsideInsuranceTerms): void {
  assertOutsideInsuranceTerms(terms);
  if (quote.version !== 'outside-insurance-v1') throw new Error('invalid-direct-quote:version');
  if (!isAmount(quote.expectedLossWorstState) || !isAmount(quote.premium))
    throw new Error('invalid-direct-quote:price');
  const floor = Math.ceil(
    (quote.expectedLossWorstState * (BPS + terms.directLoadingBps)) / BPS + terms.fixedFee,
  );
  if (quote.premium < floor) throw new Error('invalid-direct-quote:IN1-premium-below-floor');
  if (quote.deductible > quote.coverageLimit)
    throw new Error('invalid-direct-quote:IN2-deductible-above-cover');
  if (quote.coverageLimit > quote.replacementValue)
    throw new Error('invalid-direct-quote:IN2-cover-above-replacement');
  if (quote.replacementValue <= 0) throw new Error('invalid-direct-quote:IN2-value');
  if (!isBps(quote.loadingBps) || !isAmount(quote.fixedFee))
    throw new Error('invalid-direct-quote:terms');
}

export type StopLossInput = {
  readonly terms: OutsideInsuranceTerms;
  readonly quoteId: string;
  readonly cedentId: string;
  readonly attachment: number;
  readonly limit: number;
  readonly exposure: readonly InsuranceExposureItem[];
  readonly termDays: number;
  /** The worst-state fire rate per subject, in ppm per day, evaluated by `world`. */
  readonly worstStateRatePpmBySubject: Readonly<Record<string, number>>;
  readonly severity: readonly InsuranceSeverityShare[];
};

type Outcome = { readonly loss: number; readonly weightPpm: number };

/**
 * One subject's loss distribution over the term: no loss, or one event in a severity band. Each
 * subject's weights are integers summing to exactly one million, so the convolution below is exact
 * integer arithmetic rather than a floating approximation.
 */
function subjectOutcomes(input: {
  readonly subjectId: string;
  readonly termDays: number;
  readonly ratePpm: number;
  readonly severity: readonly InsuranceSeverityShare[];
  readonly coverageLimit: number;
  readonly replacementValue: number;
}): readonly Outcome[] {
  const hitPpm = Math.min(PPM, input.termDays * input.ratePpm);
  if (hitPpm === 0) return [{ loss: 0, weightPpm: PPM }];
  const outcomes: Outcome[] = [{ loss: 0, weightPpm: PPM - hitPpm }];
  let allocated = 0;
  for (const [index, entry] of input.severity.entries()) {
    const isLast = index === input.severity.length - 1;
    const weightPpm = isLast ? hitPpm - allocated : Math.round((hitPpm * entry.weightPpm) / PPM);
    allocated += weightPpm;
    if (weightPpm <= 0) continue;
    const damage = Math.round((input.replacementValue * entry.damageSharePpm) / PPM);
    outcomes.push({
      loss: Math.min(input.coverageLimit, damage),
      weightPpm,
    });
  }
  if (allocated !== hitPpm) throw new Error('invalid-stoploss-convolution:weights');
  return outcomes;
}

/** The exact layer payout for one aggregate loss. */
export function stopLossPayout(loss: number, attachment: number, limit: number): number {
  if (!isAmount(loss) || !isAmount(attachment) || !isAmount(limit))
    throw new Error('invalid-stoploss-payout:amount');
  return Math.min(limit, Math.max(0, loss - attachment));
}

export type StopLossExpectation = {
  readonly expectedLayerLoss: number;
  /** Distinct aggregate loss amounts the convolution touched; a deterministic complexity bound. */
  readonly distinctLosses: number;
};

const MAX_DISTINCT_LOSSES = 200_000;

/** Exact integer convolution of the declared exposure list against the layer. */
export function expectedLayerLoss(input: StopLossInput): StopLossExpectation {
  assertOutsideInsuranceTerms(input.terms);
  if (!Number.isSafeInteger(input.termDays) || input.termDays < 1)
    throw new Error('invalid-stoploss:term-days');
  if (!isAmount(input.attachment) || !isAmount(input.limit) || input.limit <= 0)
    throw new Error('invalid-stoploss:layer');
  if (!Number.isSafeInteger(input.exposure.length) || input.exposure.length < 1)
    throw new Error('invalid-stoploss:exposure');
  if (input.exposure.length > input.terms.maxExposureItems)
    throw new Error('invalid-stoploss:exposure-above-cap');
  const seen = new Set<string>();
  let distribution = new Map<number, bigint>([[0, 1n]]);
  for (const item of input.exposure) {
    if (seen.has(item.subjectId)) throw new Error(`invalid-stoploss:duplicate:${item.subjectId}`);
    seen.add(item.subjectId);
    const ratePpm = input.worstStateRatePpmBySubject[item.subjectId];
    if (ratePpm === undefined) throw new Error(`invalid-stoploss:missing-rate:${item.subjectId}`);
    if (!isAmount(ratePpm) || !Number.isSafeInteger(ratePpm) || ratePpm > PPM)
      throw new Error(`invalid-stoploss:rate:${item.subjectId}`);
    const outcomes = subjectOutcomes({
      subjectId: item.subjectId,
      termDays: input.termDays,
      ratePpm,
      severity: input.severity,
      coverageLimit: item.coverageLimit,
      replacementValue: item.replacementValue,
    });
    const next = new Map<number, bigint>();
    for (const [sum, count] of distribution) {
      for (const outcome of outcomes) {
        const loss = sum + outcome.loss;
        next.set(loss, (next.get(loss) ?? 0n) + count * BigInt(outcome.weightPpm));
        if (next.size > MAX_DISTINCT_LOSSES)
          throw new Error('invalid-stoploss:convolution-too-large');
      }
    }
    distribution = next;
  }
  let numerator = 0n;
  for (const [loss, count] of distribution)
    numerator += count * BigInt(stopLossPayout(loss, input.attachment, input.limit));
  const denominator = BigInt(PPM) ** BigInt(input.exposure.length);
  const expectedLayerLoss = Number(numerator) / Number(denominator);
  if (!Number.isFinite(expectedLayerLoss)) throw new Error('invalid-stoploss:expected');
  return { expectedLayerLoss, distinctLosses: distribution.size };
}

/** Prices one stop-loss layer; the premium covers the exact expected layer loss (IN3). */
export function quoteStopLoss(input: StopLossInput): StopLossQuote {
  const { expectedLayerLoss: expected } = expectedLayerLoss(input);
  const premium = Math.ceil(
    (expected * (BPS + input.terms.stopLossLoadingBps)) / BPS + input.terms.fixedFee,
  );
  const quote: StopLossQuote = {
    version: 'outside-insurance-v1',
    quoteId: input.quoteId,
    cedentId: input.cedentId,
    layer: { attachment: input.attachment, limit: input.limit },
    exposure: input.exposure.map((item) => ({ ...item })),
    expectedLayerLoss: expected,
    premium,
    loadingBps: input.terms.stopLossLoadingBps,
    fixedFee: input.terms.fixedFee,
  };
  assertStopLossAudit(quote, input.terms);
  return quote;
}

/** IN3 on one stop-loss quote: the premium is at or above the loaded exact expectation. */
export function assertStopLossAudit(quote: StopLossQuote, terms: OutsideInsuranceTerms): void {
  assertOutsideInsuranceTerms(terms);
  if (!isAmount(quote.expectedLayerLoss) || !isAmount(quote.premium))
    throw new Error('invalid-stoploss-quote:price');
  if (!isAmount(quote.layer.attachment) || !isAmount(quote.layer.limit) || quote.layer.limit <= 0)
    throw new Error('invalid-stoploss-quote:layer');
  if (!isBps(quote.loadingBps) || !isAmount(quote.fixedFee))
    throw new Error('invalid-stoploss-quote:terms');
  const floor = Math.ceil(
    (quote.expectedLayerLoss * (BPS + terms.stopLossLoadingBps)) / BPS + terms.fixedFee,
  );
  if (quote.premium < floor) throw new Error('invalid-stoploss-quote:IN3-premium-below-floor');
  for (const item of quote.exposure)
    if (item.coverageLimit > item.replacementValue)
      throw new Error(`invalid-stoploss-quote:IN2-cover-above-replacement:${item.subjectId}`);
}

export type ClaimContext = {
  readonly policy: InsurancePolicy;
  readonly request: InsuranceClaimRequest;
  /** Every committed loss fact the town knows, keyed by id. */
  readonly lossFacts: Readonly<Record<string, LossFactValue>>;
  /** Claims already settled against this policy, for the duplicate and aggregate checks. */
  readonly priorClaims?: readonly { readonly claimId: string; readonly amount: number }[];
  /** The aggregate loss already attached to a stop-loss policy, including this claim's facts. */
  readonly priorAggregateLoss?: number;
  readonly at: number;
};

/**
 * Decides one claim. A direct claim pays `min(claimed, cover, loss − deductible)`; a stop-loss
 * claim pays only the part of the aggregate loss above the attachment, and reports
 * `below-attachment` instead of pretending a zero payment is a settlement.
 */
export function decideClaim(context: ClaimContext): ClaimDecision {
  const { policy, request } = context;
  if (policy.quoteId !== request.quoteId) return { status: 'rejected', reason: 'quote-mismatch' };
  if (request.lossFactIds.length === 0) return { status: 'rejected', reason: 'loss-fact-required' };
  if ((context.priorClaims ?? []).some((claim) => claim.claimId === request.claimId))
    return { status: 'rejected', reason: 'duplicate-claim' };
  let lossValue = 0;
  for (const lossFactId of request.lossFactIds) {
    const fact = context.lossFacts[lossFactId];
    if (fact === undefined) return { status: 'rejected', reason: 'loss-fact-unknown' };
    if (fact.subjectId !== policy.subjectId)
      return { status: 'rejected', reason: 'subject-mismatch' };
    if (fact.at < policy.termStart || fact.at >= policy.termEnd)
      return { status: 'rejected', reason: 'outside-term' };
    lossValue += fact.replacementValue;
  }
  if (!isAmount(request.claimedAmount)) return { status: 'rejected', reason: 'amount-invalid' };
  if (lossValue > policy.replacementValue && policy.kind === 'direct')
    return { status: 'rejected', reason: 'IN2-loss-above-replacement' };
  if (policy.kind === 'direct') {
    const payable = Math.max(0, Math.min(lossValue, request.claimedAmount) - policy.deductible);
    const amount = Math.min(payable, policy.coverageLimit, policy.replacementValue);
    return { status: 'paid', amount, lossValue };
  }
  const attachment = policy.attachment ?? 0;
  const limit = policy.limit ?? policy.coverageLimit;
  const aggregate = context.priorAggregateLoss ?? lossValue;
  const cumulativePayout = stopLossPayout(aggregate, attachment, limit);
  const priorPaid = (context.priorClaims ?? []).reduce((sum, claim) => sum + claim.amount, 0);
  const amount = cumulativePayout - priorPaid;
  if (amount <= 0) return { status: 'rejected', reason: 'below-attachment' };
  if (amount > policy.limit!) return { status: 'rejected', reason: 'IN2-above-layer-limit' };
  return { status: 'paid', amount, lossValue };
}

/** A claim's payout never exceeds the loss it cites and never exceeds replacement value (IN2). */
export function assertClaimWithinLoss(decision: ClaimDecision, lossValue: number): void {
  if (decision.status !== 'paid') return;
  if (decision.amount > lossValue + 1e-9) throw new Error('invalid-claim:IN2-above-loss');
}
