/**
 * `outside-insurance-v1` world handler (Track I1, RFC W2b §4 D7).
 *
 * The port prices and pays, but every unit leaves or enters through the boundary: a premium is an
 * `insurance-premium` outflow and a claim an `insurance-claim` inflow, both frozen BoP v3 classes.
 * The handler decides with the economy pricing/claims module and returns the event the applier
 * books. It reads committed facts only; the caller supplies the worst-state hazard rate the
 * `premises` law produced and the committed loss facts a claim cites.
 *
 * Rejections are stable reasons, never text judgements: `duplicate-cover`, `loss-fact-unknown`,
 * `subject-mismatch`, `outside-term`, `below-attachment`, `duplicate-claim`.
 */
import {
  decideClaim,
  quoteDirectCover,
  quoteStopLoss,
  type DirectQuoteInput,
  type DirectInsuranceQuote,
  type InsurancePolicy,
  type StopLossInput,
  type StopLossQuote,
} from '@aivilization/economy';
import {
  assertInsuranceClaimRequest,
  type InsuranceClaimRequest,
  type OutsideInsuranceTerms,
} from '@aivilization/economy';
import { createEventEnvelope } from '@aivilization/sim-core';
import type { W2BEventOf } from '../w2bEvents';
import type { InsuranceBopFlow } from '../w2bEvents';

/** The boundary account premiums go to and claims come from. */
export const INSURANCE_PORT_ACCOUNT = 'outside:insurance-port';

export type InsuranceEventContext = {
  readonly simulationId: string;
  readonly commandId: string;
  readonly issuedAt: number;
  readonly nextSequence: number;
};

function envelope<
  TType extends 'InsurancePolicyIssued' | 'InsuranceClaimSettled' | 'InsuranceClaimRefused',
>(
  context: InsuranceEventContext,
  type: TType,
  payload: W2BEventOf<TType>['payload'],
  offset: number,
): W2BEventOf<TType> {
  return createEventEnvelope({
    id: `${context.commandId}:event:${offset}`,
    simulationId: context.simulationId,
    commandId: context.commandId,
    type,
    payload,
    occurredAt: context.issuedAt,
    sequence: context.nextSequence + offset,
  });
}

/** True when two half-open terms overlap; the same subject may not be covered twice. */
export function insuranceTermsOverlap(
  left: { termStart: number; termEnd: number },
  right: { termStart: number; termEnd: number },
): boolean {
  return left.termStart < right.termEnd && right.termStart < left.termEnd;
}

/** The active policy already covering this subject in an overlapping term, if any. */
export function overlappingPolicy(
  policies: readonly InsurancePolicy[],
  subjectId: string,
  term: { termStart: number; termEnd: number },
): InsurancePolicy | undefined {
  return policies.find(
    (policy) => policy.subjectId === subjectId && insuranceTermsOverlap(policy, term),
  );
}

export type DirectPolicyResult =
  | {
      readonly status: 'issued';
      readonly quote: DirectInsuranceQuote;
      readonly policy: InsurancePolicy;
      readonly event: W2BEventOf<'InsurancePolicyIssued'>;
    }
  | { readonly status: 'rejected'; readonly reason: string };

/** Issues one direct policy; a second cover on the same subject and term is refused. */
export function issueDirectPolicy(input: {
  readonly terms: OutsideInsuranceTerms;
  readonly existingPolicies: readonly InsurancePolicy[];
  readonly quote: DirectQuoteInput;
  readonly ownerAccountId: string;
  readonly context: InsuranceEventContext;
}): DirectPolicyResult {
  const overlapping = overlappingPolicy(input.existingPolicies, input.quote.subjectId, input.quote);
  if (overlapping !== undefined) return { status: 'rejected', reason: 'duplicate-cover' };
  let quote: DirectInsuranceQuote;
  try {
    quote = quoteDirectCover(input.quote);
  } catch (error) {
    return {
      status: 'rejected',
      reason: error instanceof Error ? error.message : String(error),
    };
  }
  const policy: InsurancePolicy = {
    policyId: `policy:${quote.quoteId}`,
    kind: 'direct',
    quoteId: quote.quoteId,
    subjectId: quote.subjectId,
    termStart: quote.termStart,
    termEnd: quote.termEnd,
    coverageLimit: quote.coverageLimit,
    deductible: quote.deductible,
    replacementValue: quote.replacementValue,
    premium: quote.premium,
  };
  const bopFlow: InsuranceBopFlow = {
    version: 'balance-of-payments-v3',
    category: 'insurance-premium',
    amount: quote.premium,
    fromId: input.ownerAccountId,
    toId: INSURANCE_PORT_ACCOUNT,
    policyId: policy.policyId,
    at: input.context.issuedAt,
  };
  const event = envelope(
    input.context,
    'InsurancePolicyIssued',
    {
      policyId: policy.policyId,
      quoteId: quote.quoteId,
      subjectId: quote.subjectId,
      kind: 'direct',
      premium: quote.premium,
      bopFlow,
      at: input.context.issuedAt,
    },
    0,
  );
  return { status: 'issued', quote, policy, event };
}

export type StopLossPolicyResult =
  | {
      readonly status: 'issued';
      readonly quote: StopLossQuote;
      readonly policy: InsurancePolicy;
      readonly event: W2BEventOf<'InsurancePolicyIssued'>;
    }
  | { readonly status: 'rejected'; readonly reason: string };

/** Issues one stop-loss layer for a cedent's declared exposure list. */
export function issueStopLossPolicy(input: {
  readonly terms: OutsideInsuranceTerms;
  readonly existingPolicies: readonly InsurancePolicy[];
  readonly quote: StopLossInput;
  readonly termStart: number;
  readonly cedentAccountId: string;
  readonly context: InsuranceEventContext;
}): StopLossPolicyResult {
  const term = {
    termStart: input.termStart,
    termEnd: input.termStart + input.quote.termDays * 86_400_000,
  };
  if (overlappingPolicy(input.existingPolicies, input.quote.cedentId, term) !== undefined)
    return { status: 'rejected', reason: 'duplicate-cover' };
  let quote: StopLossQuote;
  try {
    quote = quoteStopLoss(input.quote);
  } catch (error) {
    return { status: 'rejected', reason: error instanceof Error ? error.message : String(error) };
  }
  const policy: InsurancePolicy = {
    policyId: `policy:${quote.quoteId}`,
    kind: 'stop-loss',
    quoteId: quote.quoteId,
    subjectId: quote.cedentId,
    termStart: term.termStart,
    termEnd: term.termEnd,
    coverageLimit: quote.layer.limit,
    deductible: quote.layer.attachment,
    replacementValue: quote.exposure.reduce((sum, item) => sum + item.replacementValue, 0),
    premium: quote.premium,
    attachment: quote.layer.attachment,
    limit: quote.layer.limit,
  };
  const bopFlow: InsuranceBopFlow = {
    version: 'balance-of-payments-v3',
    category: 'insurance-premium',
    amount: quote.premium,
    fromId: input.cedentAccountId,
    toId: INSURANCE_PORT_ACCOUNT,
    policyId: policy.policyId,
    at: input.context.issuedAt,
  };
  const event = envelope(
    input.context,
    'InsurancePolicyIssued',
    {
      policyId: policy.policyId,
      quoteId: quote.quoteId,
      subjectId: quote.cedentId,
      kind: 'stop-loss',
      premium: quote.premium,
      bopFlow,
      at: input.context.issuedAt,
    },
    0,
  );
  return { status: 'issued', quote, policy, event };
}

export type ClaimResult =
  | {
      readonly status: 'paid';
      readonly amount: number;
      readonly event: W2BEventOf<'InsuranceClaimSettled'>;
    }
  | {
      readonly status: 'rejected';
      readonly reason: string;
      readonly event: W2BEventOf<'InsuranceClaimRefused'>;
    };

/**
 * Decides and books one claim. The claimant must be the policy's subject for a stop-loss layer;
 * a direct policy is claimed by whoever holds the loss, so only the loss fact's subject is checked
 * against the covered building. An empty loss-fact list can never reach a payout.
 */
export function requestInsuranceClaim(input: {
  readonly policy: InsurancePolicy;
  readonly request: InsuranceClaimRequest;
  readonly lossFacts: Readonly<
    Record<string, { lossId: string; subjectId: string; at: number; replacementValue: number }>
  >;
  readonly priorClaims?: readonly { claimId: string; amount: number }[];
  readonly priorAggregateLoss?: number;
  readonly claimantAccountId: string;
  readonly context: InsuranceEventContext;
}): ClaimResult {
  try {
    assertInsuranceClaimRequest(input.request);
  } catch (error) {
    return {
      status: 'rejected',
      reason: error instanceof Error ? error.message : String(error),
      event: refusedEvent(
        input.context,
        input.policy,
        input.request.claimId,
        'claim-request-invalid',
      ),
    };
  }
  if (input.policy.kind === 'stop-loss' && input.request.claimantId !== input.policy.subjectId)
    return {
      status: 'rejected',
      reason: 'claimant-not-cedent',
      event: refusedEvent(
        input.context,
        input.policy,
        input.request.claimId,
        'claimant-not-cedent',
      ),
    };
  const decision = decideClaim({
    policy: input.policy,
    request: input.request,
    lossFacts: input.lossFacts,
    ...(input.priorClaims === undefined ? {} : { priorClaims: input.priorClaims }),
    ...(input.priorAggregateLoss === undefined
      ? {}
      : { priorAggregateLoss: input.priorAggregateLoss }),
    at: input.context.issuedAt,
  });
  if (decision.status === 'rejected')
    return {
      status: 'rejected',
      reason: decision.reason,
      event: refusedEvent(input.context, input.policy, input.request.claimId, decision.reason),
    };
  const bopFlow: InsuranceBopFlow = {
    version: 'balance-of-payments-v3',
    category: 'insurance-claim',
    amount: decision.amount,
    fromId: INSURANCE_PORT_ACCOUNT,
    toId: input.claimantAccountId,
    policyId: input.policy.policyId,
    claimId: input.request.claimId,
    at: input.context.issuedAt,
  };
  const event = envelope(
    input.context,
    'InsuranceClaimSettled',
    {
      claimId: input.request.claimId,
      policyId: input.policy.policyId,
      claimantId: input.request.claimantId,
      lossFactIds: [...input.request.lossFactIds],
      amount: decision.amount,
      bopFlow,
      at: input.context.issuedAt,
    },
    0,
  );
  return { status: 'paid', amount: decision.amount, event };
}

function refusedEvent(
  context: InsuranceEventContext,
  policy: InsurancePolicy,
  claimId: string,
  reason: string,
): W2BEventOf<'InsuranceClaimRefused'> {
  return envelope(
    context,
    'InsuranceClaimRefused',
    { claimId, policyId: policy.policyId, reason, at: context.issuedAt },
    0,
  );
}
