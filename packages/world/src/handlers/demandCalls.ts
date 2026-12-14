/**
 * World handlers for `demand-calls-v1` (Industry S4): publish a structured, non-addressed demand
 * call; submit a supplier offer; accept/decline/withdraw/cancel/expire. The pure commerce decisions
 * decide legality; these handlers emit the ordinary world event carrying the next record. Accepting
 * an offer pairs the demand event with the ordinary `agreements-v1` events in the caller's commit.
 */
import {
  decideAcceptDemandOffer,
  decideCancelDemandCall,
  decideDeclineDemandOffer,
  decideExpireDemandCall,
  decidePublishDemandCall,
  decideSubmitDemandOffer,
  decideWithdrawDemandOffer,
  type DemandCall,
  type DemandCallState,
  type DemandOffer,
} from '@aivilization/commerce';
import { createEventEnvelope } from '@aivilization/sim-core';
import type { DEMAND_CALL_EVENT_TYPES } from '../demandCallEvents';
import { DEMAND_CALL_EVENT_VERSION, type DemandCallEventPayloadByType } from '../demandCallEvents';
import { demandCallStateOf } from '../demandCallProjection';
import type { WorldEvent } from '../events';
import type { WorldProjection } from '../projection';

export type DemandCallCommand<TPayload> = {
  readonly id: string;
  readonly simulationId: string;
  readonly actorId?: string;
  readonly issuedAt: number;
  readonly payload: TPayload;
};

export type DemandCallHandlerResult =
  | { readonly status: 'accepted'; readonly events: readonly WorldEvent[]; readonly data?: unknown }
  | { readonly status: 'rejected'; readonly reason: string };

const rejected = (reason: string): DemandCallHandlerResult => ({ status: 'rejected', reason });

function demandEvent<TType extends (typeof DEMAND_CALL_EVENT_TYPES)[number]>(
  command: DemandCallCommand<unknown>,
  nextSequence: number,
  type: TType,
  payload: DemandCallEventPayloadByType[TType],
): Extract<WorldEvent, { readonly type: TType }> {
  // eslint-disable-next-line no-restricted-syntax -- validated envelope boundary: type and payload are tied by DemandCallEventPayloadByType.
  return createEventEnvelope({
    id: `${command.id}:event`,
    simulationId: command.simulationId,
    commandId: command.id,
    type,
    payload,
    occurredAt: command.issuedAt,
    sequence: nextSequence,
  }) as unknown as Extract<WorldEvent, { readonly type: TType }>;
}

export type PublishDemandCallInput = {
  readonly command: DemandCallCommand<{ readonly call: DemandCall }>;
  readonly projection: WorldProjection;
  readonly publicState: DemandCallState;
  readonly recipientIds: readonly string[];
  readonly nextSequence: number;
};

export function handleDemandCallPublish(input: PublishDemandCallInput): DemandCallHandlerResult {
  const decided = decidePublishDemandCall({
    state: input.publicState,
    call: input.command.payload.call,
    now: input.command.issuedAt,
  });
  if (!decided.ok) return rejected(decided.reason);
  const notice = {
    recipientIds: [...new Set(input.recipientIds)].sort(),
    at: input.command.issuedAt,
  };
  return {
    status: 'accepted',
    events: [
      demandEvent(input.command, input.nextSequence, 'DemandCallPublished', {
        version: DEMAND_CALL_EVENT_VERSION,
        call: decided.call,
        notice,
      }),
    ],
    data: {
      demandCallId: decided.call.demandCallId,
      matchedRecipients: notice.recipientIds.length,
    },
  };
}

export type SubmitDemandOfferInput = {
  readonly command: DemandCallCommand<{ readonly offer: DemandOffer }>;
  readonly projection: WorldProjection;
  readonly publicState: DemandCallState;
  readonly nextSequence: number;
};

export function handleDemandOfferSubmit(input: SubmitDemandOfferInput): DemandCallHandlerResult {
  const decided = decideSubmitDemandOffer({
    state: input.publicState,
    offer: input.command.payload.offer,
    now: input.command.issuedAt,
  });
  if (!decided.ok) return rejected(decided.reason);
  return {
    status: 'accepted',
    events: [
      demandEvent(input.command, input.nextSequence, 'DemandOfferSubmitted', {
        version: DEMAND_CALL_EVENT_VERSION,
        offer: decided.offer,
        at: input.command.issuedAt,
      }),
    ],
    data: { offerId: decided.offer.offerId, totalCents: decided.offer.totalCents },
  };
}

export type AcceptDemandOfferInput = {
  readonly command: DemandCallCommand<{
    readonly offerId: string;
    readonly agreementId: string;
    readonly obligationIds: readonly string[];
  }>;
  readonly projection: WorldProjection;
  readonly publicState: DemandCallState;
  readonly nextSequence: number;
};

export function handleDemandOfferAccept(input: AcceptDemandOfferInput): DemandCallHandlerResult {
  const decided = decideAcceptDemandOffer({
    state: input.publicState,
    offerId: input.command.payload.offerId,
    now: input.command.issuedAt,
    agreementId: input.command.payload.agreementId,
    obligationIds: input.command.payload.obligationIds,
  });
  if (!decided.ok) return rejected(decided.reason);
  return {
    status: 'accepted',
    events: [
      demandEvent(input.command, input.nextSequence, 'DemandOfferAccepted', {
        version: DEMAND_CALL_EVENT_VERSION,
        call: decided.call,
        offer: decided.offer,
        at: input.command.issuedAt,
      }),
    ],
    data: {
      offerId: decided.offer.offerId,
      acceptedQuantity: decided.acceptedQuantity,
      acceptedTotalCents: decided.acceptedTotalCents,
      callStatus: decided.call.status,
      agreementId: input.command.payload.agreementId,
      obligationIds: input.command.payload.obligationIds,
    },
  };
}

export function handleDemandOfferDecline(input: {
  readonly command: DemandCallCommand<{ readonly offerId: string }>;
  readonly projection: WorldProjection;
  readonly publicState: DemandCallState;
  readonly nextSequence: number;
}): DemandCallHandlerResult {
  const decided = decideDeclineDemandOffer({
    state: input.publicState,
    offerId: input.command.payload.offerId,
    now: input.command.issuedAt,
  });
  if (!decided.ok) return rejected(decided.reason);
  return {
    status: 'accepted',
    events: [
      demandEvent(input.command, input.nextSequence, 'DemandOfferDeclined', {
        version: DEMAND_CALL_EVENT_VERSION,
        offer: decided.offer,
        at: input.command.issuedAt,
      }),
    ],
  };
}

export function handleDemandOfferWithdraw(input: {
  readonly command: DemandCallCommand<{ readonly offerId: string }>;
  readonly projection: WorldProjection;
  readonly publicState: DemandCallState;
  readonly nextSequence: number;
}): DemandCallHandlerResult {
  const decided = decideWithdrawDemandOffer({
    state: input.publicState,
    offerId: input.command.payload.offerId,
    now: input.command.issuedAt,
  });
  if (!decided.ok) return rejected(decided.reason);
  return {
    status: 'accepted',
    events: [
      demandEvent(input.command, input.nextSequence, 'DemandOfferWithdrawn', {
        version: DEMAND_CALL_EVENT_VERSION,
        offer: decided.offer,
        at: input.command.issuedAt,
      }),
    ],
  };
}

export function handleDemandCallCancel(input: {
  readonly command: DemandCallCommand<{ readonly demandCallId: string }>;
  readonly projection: WorldProjection;
  readonly publicState: DemandCallState;
  readonly nextSequence: number;
}): DemandCallHandlerResult {
  const decided = decideCancelDemandCall({
    state: input.publicState,
    demandCallId: input.command.payload.demandCallId,
    now: input.command.issuedAt,
  });
  if (!decided.ok) return rejected(decided.reason);
  return {
    status: 'accepted',
    events: [
      demandEvent(input.command, input.nextSequence, 'DemandCallCancelled', {
        version: DEMAND_CALL_EVENT_VERSION,
        call: decided.call,
        at: input.command.issuedAt,
      }),
    ],
  };
}

export function handleDemandCallExpire(input: {
  readonly command: DemandCallCommand<{ readonly demandCallId: string }>;
  readonly projection: WorldProjection;
  readonly publicState: DemandCallState;
  readonly nextSequence: number;
}): DemandCallHandlerResult {
  const decided = decideExpireDemandCall({
    state: input.publicState,
    demandCallId: input.command.payload.demandCallId,
    now: input.command.issuedAt,
  });
  if (!decided.ok) return rejected(decided.reason);
  return {
    status: 'accepted',
    events: [
      demandEvent(input.command, input.nextSequence, 'DemandCallExpired', {
        version: DEMAND_CALL_EVENT_VERSION,
        call: decided.call,
        at: input.command.issuedAt,
      }),
    ],
  };
}

/** Every demand call past due that is still open/partial, oldest deadline first. */
export function demandCallsToExpire(
  projection: WorldProjection,
  at: number,
): readonly DemandCall[] {
  return Object.values(demandCallStateOf(projection).calls)
    .filter(
      (call) =>
        (call.status === 'open' || call.status === 'partially-filled') && call.deadline <= at,
    )
    .sort(
      (left, right) =>
        left.deadline - right.deadline || left.demandCallId.localeCompare(right.demandCallId, 'en'),
    );
}

export function nextDemandCallBoundary(projection: WorldProjection): number | undefined {
  let next: number | undefined;
  for (const call of Object.values(demandCallStateOf(projection).calls)) {
    if (call.status !== 'open' && call.status !== 'partially-filled') continue;
    if (next === undefined || call.deadline < next) next = call.deadline;
  }
  return next;
}

export function demandCallExpiryEvents(input: {
  readonly projection: WorldProjection;
  readonly simulationId: string;
  readonly requestId: string;
  readonly at: number;
  readonly nextSequence: number;
}): readonly WorldEvent[] {
  const events: WorldEvent[] = [];
  let sequence = input.nextSequence;
  for (const call of demandCallsToExpire(input.projection, input.at)) {
    const payload: DemandCallEventPayloadByType['DemandCallExpired'] = {
      version: DEMAND_CALL_EVENT_VERSION,
      call: { ...call, status: 'expired', revision: call.revision + 1 },
      at: input.at,
    };
    const command: DemandCallCommand<unknown> = {
      id: `${input.requestId}:${call.demandCallId}`,
      simulationId: input.simulationId,
      issuedAt: input.at,
      payload: {},
    };
    events.push(demandEvent(command, sequence, 'DemandCallExpired', payload));
    sequence += 1;
  }
  return events;
}
