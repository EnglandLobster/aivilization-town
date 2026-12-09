/**
 * `presence-service-v2` world handlers (Track C).
 *
 * The application edge around the pure presence decision: it checks the committed occupancy
 * ledger (a replayable guard, not a second rule), asks the capacity port to hold the seat/bed and
 * every companion lane atomically, and emits the one fact the projection applies. A later
 * kitchen or staff failure emits the release fact; the port frees the same companion sessions so
 * no dangling occupancy remains (RFC §3 commerce, RFC §4 D9).
 *
 * Nothing here reads a clock or randomness: `at` comes from the command and the definition's
 * service terms come from the caller.
 */
import {
  decidePresenceService,
  releasePresenceService,
  type PresenceCapacityPort,
  type PresenceReservationFact,
  type PresenceServiceOrder,
} from '@aivilization/commerce';
import { createEventEnvelope } from '@aivilization/sim-core';
import { presenceProjectionOf, presenceReservationRecordOf } from '../cApplier';
import type { WorldProjection } from '../projection';
import type { W2AEventOf } from '../w2aEvents';

export type PresenceServiceReserveCommand = {
  readonly id: string;
  readonly simulationId: string;
  readonly issuedAt: number;
  readonly actorId: string;
  readonly order: PresenceServiceOrder;
};

export type PresenceServiceReserveResult =
  | {
      readonly status: 'accepted';
      readonly event: W2AEventOf<'PresenceServiceReserved'>;
      readonly fact: PresenceReservationFact;
    }
  | { readonly status: 'rejected'; readonly reason: string };

/** Reserve one presence interval; the customer must be the actor who placed the order. */
export function handlePresenceServiceReserveCommand(input: {
  readonly command: PresenceServiceReserveCommand;
  readonly projection: WorldProjection;
  readonly port: PresenceCapacityPort;
  readonly nextSequence: number;
}): PresenceServiceReserveResult {
  const { command } = input;
  if (command.order.customerId !== command.actorId)
    return { status: 'rejected', reason: 'presence:customer-identity-mismatch' };
  const ledger = presenceProjectionOf(input.projection);
  if (ledger === undefined) return { status: 'rejected', reason: 'presence-service-not-enabled' };
  const decision = decidePresenceService(command.order, input.port);
  if (!decision.accepted) return { status: 'rejected', reason: decision.reason };
  const fact = decision.fact;
  const event: W2AEventOf<'PresenceServiceReserved'> = createEventEnvelope({
    id: `${command.id}:presence-reserve`,
    simulationId: command.simulationId,
    commandId: command.id,
    type: 'PresenceServiceReserved',
    occurredAt: command.issuedAt,
    sequence: input.nextSequence,
    payload: {
      reservationId: fact.reservationId,
      serviceId: fact.serviceId,
      slotKind: fact.slotKind,
      customerId: fact.customerId,
      at: command.issuedAt,
      change: 'reserved',
      slotIndex: fact.slotIndex,
      processId: fact.processId,
      capacity: fact.capacity,
      from: fact.from,
      to: fact.to,
      price: fact.price,
      companionSessionIds: fact.companionSessionIds,
    },
  });
  return { status: 'accepted', event, fact };
}

export type PresenceServiceReleaseCommand = {
  readonly id: string;
  readonly simulationId: string;
  readonly issuedAt: number;
  readonly actorId: string;
  readonly reservationId: string;
  readonly reason: string;
};

export type PresenceServiceReleaseResult =
  | { readonly status: 'accepted'; readonly event: W2AEventOf<'PresenceServiceReleased'> }
  | { readonly status: 'rejected'; readonly reason: string };

/**
 * Release a held interval after a failed companion step. Only the customer or the service's own
 * staff may release it; the caller passes the authorized actor. The port releases the slot and
 * every companion session named by the committed reservation.
 */
export function handlePresenceServiceReleaseCommand(input: {
  readonly command: PresenceServiceReleaseCommand;
  readonly projection: WorldProjection;
  readonly port: PresenceCapacityPort;
  readonly nextSequence: number;
}): PresenceServiceReleaseResult {
  const { command } = input;
  const record = presenceReservationRecordOf(input.projection, command.reservationId);
  if (record === undefined)
    return { status: 'rejected', reason: `presence-unknown-reservation:${command.reservationId}` };
  if (record.status === 'released')
    return { status: 'rejected', reason: `presence-already-released:${command.reservationId}` };
  releasePresenceService(record, input.port);
  return {
    status: 'accepted',
    event: createEventEnvelope({
      id: `${command.id}:presence-release`,
      simulationId: command.simulationId,
      commandId: command.id,
      type: 'PresenceServiceReleased',
      occurredAt: command.issuedAt,
      sequence: input.nextSequence,
      payload: {
        reservationId: record.reservationId,
        serviceId: record.serviceId,
        slotKind: record.slotKind,
        customerId: record.customerId,
        at: command.issuedAt,
        change: 'released',
        slotIndex: record.slotIndex,
        releasedBecause: command.reason,
      },
    }),
  };
}
