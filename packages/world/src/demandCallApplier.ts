/**
 * `demand-calls-v1` applier: folds demand calls, offers and publication notices into the optional
 * world slice. Each event carries the full next record, so replay never decides again; records
 * are validated and a mismatched key or duplicate identity is a corrupt journal.
 */
import {
  assertDemandCall,
  assertDemandOffer,
  type DemandCall,
  type DemandOffer,
} from '@aivilization/commerce';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { registerWorldEventApplier } from './applierRegistry';
import {
  demandCallStateOf,
  writeDemandCallProjection,
  type DemandCallProjectionState,
} from './demandCallProjection';
import { DEMAND_CALL_EVENT_VERSION } from './demandCallEvents';

function assertVersion(version: unknown): void {
  if (version !== DEMAND_CALL_EVENT_VERSION) throw new Error('demand-call:event-version');
}

function putCall(
  state: DemandCallProjectionState,
  call: DemandCall,
  requireExisting: boolean,
): DemandCallProjectionState {
  assertDemandCall(call);
  const previous = state.calls[call.demandCallId];
  if (requireExisting && previous === undefined)
    throw new Error(`demand-call:unknown:${call.demandCallId}`);
  if (!requireExisting && previous !== undefined)
    throw new Error(`demand-call:duplicate:${call.demandCallId}`);
  return { ...state, calls: { ...state.calls, [call.demandCallId]: call } };
}

function putOffer(
  state: DemandCallProjectionState,
  offer: DemandOffer,
  requireExisting: boolean,
): DemandCallProjectionState {
  assertDemandOffer(offer);
  const previous = state.offers[offer.offerId];
  if (requireExisting && previous === undefined)
    throw new Error(`demand-offer:unknown:${offer.offerId}`);
  if (!requireExisting && previous !== undefined)
    throw new Error(`demand-offer:duplicate:${offer.offerId}`);
  if (state.calls[offer.demandCallId] === undefined)
    throw new Error(`demand-offer:unknown-call:${offer.demandCallId}`);
  return { ...state, offers: { ...state.offers, [offer.offerId]: offer } };
}

export function applyDemandCallEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  const type = event.type as string;
  if (!(type in DEMAND_CALL_EVENT_PAYLOAD_CHECK)) return undefined;
  const current = demandCallStateOf(projection);
  switch (type) {
    case 'DemandCallPublished': {
      const payload = event.payload as Extract<
        WorldEvent,
        { readonly type: 'DemandCallPublished' }
      >['payload'];
      assertVersion(payload.version);
      if (payload.call.publishedAt !== event.occurredAt)
        throw new Error('demand-call:published-at-mismatch');
      if (
        !Array.isArray(payload.notice.recipientIds) ||
        payload.notice.recipientIds.some(
          (id) => typeof id !== 'string' || id.trim() === '' || id === payload.call.publisherId,
        )
      )
        throw new Error('demand-call:notice-recipients');
      if (payload.notice.at !== event.occurredAt) throw new Error('demand-call:notice-at');
      let next = putCall(current, payload.call, false);
      next = {
        ...next,
        notices: {
          ...next.notices,
          [payload.call.demandCallId]: {
            recipientIds: [...new Set(payload.notice.recipientIds)].sort(),
            at: payload.notice.at,
          },
        },
      };
      return writeDemandCallProjection(projection, next);
    }
    case 'DemandOfferSubmitted': {
      const payload = event.payload as Extract<
        WorldEvent,
        { readonly type: 'DemandOfferSubmitted' }
      >['payload'];
      assertVersion(payload.version);
      if (payload.offer.createdAt !== event.occurredAt)
        throw new Error('demand-offer:created-at-mismatch');
      if (payload.at !== event.occurredAt) throw new Error('demand-offer:at-mismatch');
      return writeDemandCallProjection(projection, putOffer(current, payload.offer, false));
    }
    case 'DemandOfferAccepted': {
      const payload = event.payload as Extract<
        WorldEvent,
        { readonly type: 'DemandOfferAccepted' }
      >['payload'];
      assertVersion(payload.version);
      if (payload.at !== event.occurredAt) throw new Error('demand-offer:at-mismatch');
      if (payload.offer.agreementId === undefined)
        throw new Error('demand-offer:accepted-without-agreement');
      let next = putCall(current, payload.call, true);
      next = putOffer(next, payload.offer, true);
      return writeDemandCallProjection(projection, next);
    }
    case 'DemandOfferDeclined':
    case 'DemandOfferWithdrawn': {
      const payload = event.payload as Extract<
        WorldEvent,
        { readonly type: 'DemandOfferDeclined' | 'DemandOfferWithdrawn' }
      >['payload'];
      assertVersion(payload.version);
      if (payload.at !== event.occurredAt) throw new Error('demand-offer:at-mismatch');
      return writeDemandCallProjection(projection, putOffer(current, payload.offer, true));
    }
    case 'DemandCallCancelled':
    case 'DemandCallExpired': {
      const payload = event.payload as Extract<
        WorldEvent,
        { readonly type: 'DemandCallCancelled' | 'DemandCallExpired' }
      >['payload'];
      assertVersion(payload.version);
      if (payload.at !== event.occurredAt) throw new Error('demand-call:at-mismatch');
      return writeDemandCallProjection(projection, putCall(current, payload.call, true));
    }
    default:
      return undefined;
  }
}

const DEMAND_CALL_EVENT_PAYLOAD_CHECK: Readonly<Record<string, true>> = {
  DemandCallPublished: true,
  DemandOfferSubmitted: true,
  DemandOfferAccepted: true,
  DemandOfferDeclined: true,
  DemandOfferWithdrawn: true,
  DemandCallCancelled: true,
  DemandCallExpired: true,
};

registerWorldEventApplier(applyDemandCallEvent);
