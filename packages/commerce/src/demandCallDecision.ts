/**
 * Pure decisions of `demand-calls-v1` (S4): publishing a call, submitting an offer, accepting,
 * declining, withdrawing or cancelling. This module decides only whether a record may change and
 * what the next records are; world handlers/appliers move facts, and accepting an offer pairs the
 * demand decision with an ordinary `agreements-v1` agreement in the application layer.
 */
import { roundCents } from '@aivilization/economy';
import {
  assertDemandCall,
  assertDemandCallState,
  assertDemandOffer,
  type DemandCall,
  type DemandCallState,
  type DemandOffer,
  type DemandOfferStatus,
} from './demandCall';

export type DemandCallDecision<T = object> =
  | ({ readonly ok: true } & T)
  | { readonly ok: false; readonly reason: string };

const refuse = (reason: string): { readonly ok: false; readonly reason: string } => ({
  ok: false,
  reason,
});

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** The status a call has at `now`: an open/partial call past its deadline is expired. */
export function effectiveDemandCallStatus(call: DemandCall, now: number): DemandCall['status'] {
  if ((call.status === 'open' || call.status === 'partially-filled') && call.deadline <= now)
    return 'expired';
  return call.status;
}

export function isDemandCallOpen(call: DemandCall, now: number): boolean {
  const status = effectiveDemandCallStatus(call, now);
  return status === 'open' || status === 'partially-filled';
}

export function demandCallRemaining(call: DemandCall): number {
  return Math.max(0, roundCents(call.quantity - call.filledQuantity));
}

export function decidePublishDemandCall(input: {
  readonly state: DemandCallState;
  readonly call: DemandCall;
  readonly now: number;
}): DemandCallDecision<{ readonly call: DemandCall }> {
  assertDemandCallState(input.state);
  try {
    assertDemandCall(input.call);
  } catch (error) {
    return refuse(error instanceof Error ? error.message : 'demand-call:invalid');
  }
  if (input.state.calls[input.call.demandCallId] !== undefined)
    return refuse(`demand-call:duplicate:${input.call.demandCallId}`);
  if (input.call.status !== 'open') return refuse('demand-call:must-start-open');
  if (input.call.revision !== 1) return refuse('demand-call:revision');
  if (input.call.filledQuantity !== 0) return refuse('demand-call:filled-quantity');
  if (input.call.publishedAt !== input.now) return refuse('demand-call:published-at');
  if (input.call.deadline <= input.now) return refuse('demand-call:deadline-in-the-past');
  if (input.call.budget.maxTotalCents === undefined && input.call.budget.maxUnitCents === undefined)
    return refuse('demand-call:budget-required');
  if (input.call.requirement.quantity <= 0) return refuse('demand-call:requirement-quantity');
  return { ok: true, call: input.call };
}

export function decideSubmitDemandOffer(input: {
  readonly state: DemandCallState;
  readonly offer: DemandOffer;
  readonly now: number;
}): DemandCallDecision<{ readonly offer: DemandOffer }> {
  assertDemandCallState(input.state);
  try {
    assertDemandOffer(input.offer);
  } catch (error) {
    return refuse(error instanceof Error ? error.message : 'demand-offer:invalid');
  }
  const { offer, now } = input;
  if (input.state.offers[offer.offerId] !== undefined)
    return refuse(`demand-offer:duplicate:${offer.offerId}`);
  const call = input.state.calls[offer.demandCallId];
  if (call === undefined) return refuse(`demand-offer:unknown-call:${offer.demandCallId}`);
  const status = effectiveDemandCallStatus(call, now);
  if (status !== 'open' && status !== 'partially-filled')
    return refuse(`demand-offer:call-${status}`);
  if (call.deadline <= now) return refuse('demand-offer:call-expired');
  if (offer.status !== 'open') return refuse('demand-offer:must-start-open');
  if (offer.createdAt !== now) return refuse('demand-offer:created-at');
  if (offer.deliverBy <= now) return refuse('demand-offer:deliver-by-in-the-past');
  if (offer.deliverBy > call.deadline) return refuse('demand-offer:deliver-by-after-deadline');
  if (offer.supplierId === call.publisherId && offer.supplierAccount === undefined)
    return refuse('demand-offer:own-demand');
  if (
    offer.supplierAccount !== undefined &&
    call.publisherAccount !== undefined &&
    offer.supplierAccount.kind === call.publisherAccount.kind &&
    offer.supplierAccount.id === call.publisherAccount.id
  )
    return refuse('demand-offer:own-demand');
  const remaining = demandCallRemaining(call);
  if (remaining <= 0) return refuse('demand-offer:call-filled');
  if (offer.quantity > remaining + 1e-9) return refuse('demand-offer:quantity-exceeds-remaining');
  if (call.budget.maxUnitCents !== undefined && offer.unitPriceCents > call.budget.maxUnitCents)
    return refuse('demand-offer:unit-price-above-budget');
  if (call.budget.maxTotalCents !== undefined && offer.totalCents > call.budget.maxTotalCents)
    return refuse('demand-offer:total-above-budget');
  if (offer.commitment.kind === 'service') {
    if (call.serviceEffect === undefined) return refuse('demand-offer:call-is-not-service');
    if (offer.commitment.effectKind !== call.serviceEffect.kind)
      return refuse('demand-offer:effect-kind-mismatch');
    if (
      offer.commitment.effect !== undefined &&
      offer.commitment.effect.kind !== offer.commitment.effectKind
    )
      return refuse('demand-offer:effect-kind-mismatch');
  } else {
    if (call.serviceEffect !== undefined) return refuse('demand-offer:call-is-service');
    if (offer.commitment.definitionId === undefined)
      return refuse('demand-offer:goods-definition-required');
  }
  return { ok: true, offer };
}

export function decideAcceptDemandOffer(input: {
  readonly state: DemandCallState;
  readonly offerId: string;
  readonly now: number;
  readonly agreementId: string;
  readonly obligationIds: readonly string[];
}): DemandCallDecision<{
  readonly call: DemandCall;
  readonly offer: DemandOffer;
  readonly acceptedQuantity: number;
  readonly acceptedTotalCents: number;
}> {
  assertDemandCallState(input.state);
  const offer = input.state.offers[input.offerId];
  if (offer === undefined) return refuse(`demand-offer:unknown:${input.offerId}`);
  if (offer.status !== 'open') return refuse(`demand-offer:already-${offer.status}`);
  const call = input.state.calls[offer.demandCallId];
  if (call === undefined) return refuse(`demand-offer:unknown-call:${offer.demandCallId}`);
  const status = effectiveDemandCallStatus(call, input.now);
  if (status !== 'open' && status !== 'partially-filled') return refuse(`demand-call:${status}`);
  if (offer.deliverBy <= input.now) return refuse('demand-offer:deliver-by-passed');
  const remaining = demandCallRemaining(call);
  if (remaining <= 0) return refuse('demand-call:filled');
  const acceptedQuantity = Math.min(offer.quantity, remaining);
  if (!(acceptedQuantity > 0)) return refuse('demand-offer:quantity');
  const unitPriceCents = offer.unitPriceCents;
  if (call.budget.maxUnitCents !== undefined && unitPriceCents > call.budget.maxUnitCents)
    return refuse('demand-offer:unit-price-above-budget');
  const acceptedTotalCents = Math.round(unitPriceCents * acceptedQuantity);
  if (call.budget.maxTotalCents !== undefined) {
    const alreadyAccepted = Object.values(input.state.offers)
      .filter((candidate) => candidate.demandCallId === call.demandCallId)
      .filter((candidate) => candidate.status === 'accepted')
      .reduce(
        (sum, candidate) =>
          sum +
          Math.round((candidate.acceptedQuantity ?? candidate.quantity) * candidate.unitPriceCents),
        0,
      );
    if (alreadyAccepted + acceptedTotalCents > call.budget.maxTotalCents)
      return refuse('demand-offer:total-above-budget');
  }
  const filledQuantity = roundCents(call.filledQuantity + acceptedQuantity);
  if (filledQuantity > call.quantity + 1e-9) return refuse('demand-call:overfill');
  const nextCall: DemandCall = {
    ...call,
    filledQuantity,
    status: filledQuantity >= call.quantity - 1e-9 ? 'filled' : 'partially-filled',
    revision: call.revision + 1,
  };
  const nextOffer: DemandOffer = {
    ...offer,
    status: 'accepted',
    acceptedQuantity,
    agreementId: input.agreementId,
    obligationIds: [...input.obligationIds],
  };
  return {
    ok: true,
    call: nextCall,
    offer: nextOffer,
    acceptedQuantity,
    acceptedTotalCents,
  };
}

function offerStatusDecision(
  state: DemandCallState,
  offerId: string,
  next: DemandOfferStatus,
  now: number,
): DemandCallDecision<{ readonly offer: DemandOffer }> {
  assertDemandCallState(state);
  const offer = state.offers[offerId];
  if (offer === undefined) return refuse(`demand-offer:unknown:${offerId}`);
  if (offer.status !== 'open') return refuse(`demand-offer:already-${offer.status}`);
  if (offer.createdAt > now) return refuse('demand-offer:not-yet-submitted');
  return { ok: true, offer: { ...offer, status: next } };
}

export function decideDeclineDemandOffer(input: {
  readonly state: DemandCallState;
  readonly offerId: string;
  readonly now: number;
}): DemandCallDecision<{ readonly offer: DemandOffer }> {
  return offerStatusDecision(input.state, input.offerId, 'declined', input.now);
}

export function decideWithdrawDemandOffer(input: {
  readonly state: DemandCallState;
  readonly offerId: string;
  readonly now: number;
}): DemandCallDecision<{ readonly offer: DemandOffer }> {
  return offerStatusDecision(input.state, input.offerId, 'withdrawn', input.now);
}

export function decideCancelDemandCall(input: {
  readonly state: DemandCallState;
  readonly demandCallId: string;
  readonly now: number;
}): DemandCallDecision<{ readonly call: DemandCall }> {
  assertDemandCallState(input.state);
  const call = input.state.calls[input.demandCallId];
  if (call === undefined) return refuse(`demand-call:unknown:${input.demandCallId}`);
  const status = effectiveDemandCallStatus(call, input.now);
  if (status === 'filled') return refuse('demand-call:filled');
  if (status === 'expired') return refuse('demand-call:expired');
  if (status === 'cancelled') return refuse('demand-call:already-cancelled');
  return {
    ok: true,
    call: { ...call, status: 'cancelled', revision: call.revision + 1 },
  };
}

export function decideExpireDemandCall(input: {
  readonly state: DemandCallState;
  readonly demandCallId: string;
  readonly now: number;
}): DemandCallDecision<{ readonly call: DemandCall }> {
  assertDemandCallState(input.state);
  const call = input.state.calls[input.demandCallId];
  if (call === undefined) return refuse(`demand-call:unknown:${input.demandCallId}`);
  const status = effectiveDemandCallStatus(call, input.now);
  if (status !== 'expired') return refuse(`demand-call:not-expired:${status}`);
  if (!isTime(call.deadline)) return refuse('demand-call:deadline');
  return {
    ok: true,
    call: { ...call, status: 'expired', revision: call.revision + 1 },
  };
}
