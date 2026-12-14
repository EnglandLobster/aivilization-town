/**
 * `demand-calls-v1` world facts (Industry S4): structured non-addressed demand calls, supplier
 * offers, and the state transitions of accepting, declining, withdrawing, cancelling or expiring.
 * Accepting an offer also commits ordinary `agreements-v1` agreement events in the same commit
 * (the application layer links them); these facts carry only the demand/offer records and who
 * the publication was objectively routed to.
 */
import type { DemandCall, DemandOffer } from '@aivilization/commerce';

export const DEMAND_CALL_EVENT_VERSION = 'demand-calls-v1' as const;

/** Who a published demand call was routed to, from committed facts at publication time. */
export type DemandCallNotice = {
  readonly recipientIds: readonly string[];
  readonly at: number;
};

export type DemandCallPublishedPayload = {
  readonly version: typeof DEMAND_CALL_EVENT_VERSION;
  readonly call: DemandCall;
  readonly notice: DemandCallNotice;
};

export type DemandOfferSubmittedPayload = {
  readonly version: typeof DEMAND_CALL_EVENT_VERSION;
  readonly offer: DemandOffer;
  readonly at: number;
};

export type DemandOfferAcceptedPayload = {
  readonly version: typeof DEMAND_CALL_EVENT_VERSION;
  readonly call: DemandCall;
  readonly offer: DemandOffer;
  readonly at: number;
};

export type DemandOfferDeclinedPayload = {
  readonly version: typeof DEMAND_CALL_EVENT_VERSION;
  readonly offer: DemandOffer;
  readonly at: number;
};

export type DemandOfferWithdrawnPayload = {
  readonly version: typeof DEMAND_CALL_EVENT_VERSION;
  readonly offer: DemandOffer;
  readonly at: number;
};

export type DemandCallCancelledPayload = {
  readonly version: typeof DEMAND_CALL_EVENT_VERSION;
  readonly call: DemandCall;
  readonly at: number;
};

export type DemandCallExpiredPayload = {
  readonly version: typeof DEMAND_CALL_EVENT_VERSION;
  readonly call: DemandCall;
  readonly at: number;
};

export const DEMAND_CALL_EVENT_TYPES = [
  'DemandCallPublished',
  'DemandOfferSubmitted',
  'DemandOfferAccepted',
  'DemandOfferDeclined',
  'DemandOfferWithdrawn',
  'DemandCallCancelled',
  'DemandCallExpired',
] as const;
export type DemandCallEventType = (typeof DEMAND_CALL_EVENT_TYPES)[number];

export type DemandCallEventPayloadByType = {
  readonly DemandCallPublished: DemandCallPublishedPayload;
  readonly DemandOfferSubmitted: DemandOfferSubmittedPayload;
  readonly DemandOfferAccepted: DemandOfferAcceptedPayload;
  readonly DemandOfferDeclined: DemandOfferDeclinedPayload;
  readonly DemandOfferWithdrawn: DemandOfferWithdrawnPayload;
  readonly DemandCallCancelled: DemandCallCancelledPayload;
  readonly DemandCallExpired: DemandCallExpiredPayload;
};
