/**
 * `presence-service-v2` decision (Track C): one customer-present service interval, sold once.
 *
 * Dining is one instance of the general shape: the customer holds a seat for an interval, a
 * kitchen or staff lane must also be free for the same interval, and the two reservations are
 * atomic. A tea house sells a seat for a period of the day, an inn sells a bed for a night and a
 * barber sells a personal-service chair; all use the same terms here. If a companion lane is
 * refused, every lane already held is released before returning, so no dangling occupancy is
 * left behind (RFC §3 commerce, RFC §4 D9).
 *
 * The caller supplies a capacity port shaped like the world's process-session port. This module
 * names no concrete service, good, occupation or place.
 */
import type { PresenceSlotKind, PresenceServiceTerms } from '../presenceServiceV2';

/** One capacity lane: the sold slot, a kitchen station or a staff position. */
export type PresenceCapacityRequest = {
  readonly sessionId: string;
  readonly processId: string;
  readonly stationId: string;
  readonly actorId: string;
  readonly slot: number;
  readonly from: number;
  readonly to: number;
};

export type PresenceCapacityDecision =
  | { readonly accepted: true }
  | {
      readonly accepted: false;
      readonly reason: 'station-slot-taken' | 'actor-busy' | 'tool-busy';
    };

/** The one capacity seam a presence service needs. */
export type PresenceCapacityPort = {
  request(request: PresenceCapacityRequest): PresenceCapacityDecision;
  release(sessionId: string): void;
  /** True when the cited companion lanes still hold their reservation. */
  held?(sessionIds: readonly string[]): boolean;
};

/** A companion lane (kitchen station, staff member or tool) needed beside the sold slot. */
export type PresenceCompanionLane = {
  readonly laneId: string;
  readonly stationId: string;
  readonly actorId: string;
  readonly slot: number;
};

/** The written terms of one presence-service order. */
export type PresenceServiceOrder = {
  readonly reservationId: string;
  readonly service: PresenceServiceTerms;
  readonly customerId: string;
  readonly slotIndex: number;
  readonly seatStationId: string;
  readonly from: number;
  readonly to: number;
  readonly companionLanes: readonly PresenceCompanionLane[];
};

/** The fact a successful decision leaves behind; the world wraps it into one event. */
export type PresenceReservationFact = {
  readonly reservationId: string;
  readonly serviceId: string;
  readonly processId: string;
  readonly slotKind: PresenceSlotKind;
  readonly customerId: string;
  readonly slotIndex: number;
  readonly capacity: number;
  readonly from: number;
  readonly to: number;
  readonly price: number;
  readonly companionSessionIds: readonly string[];
};

export type PresenceServiceDecision =
  | {
      readonly accepted: true;
      readonly fact: PresenceReservationFact;
      readonly reservations: readonly PresenceCapacityRequest[];
    }
  | { readonly accepted: false; readonly reason: string };

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

function assertOrder(order: PresenceServiceOrder): void {
  const { service } = order;
  if (!isName(order.reservationId)) throw new Error('invalid-presence:reservation');
  if (!isName(order.customerId)) throw new Error('invalid-presence:customer');
  if (!isName(order.seatStationId)) throw new Error('invalid-presence:seat-station');
  if (!Number.isSafeInteger(order.slotIndex) || order.slotIndex < 0)
    throw new Error('invalid-presence:slot-index');
  if (order.slotIndex >= service.capacity) throw new Error('invalid-presence:slot-out-of-capacity');
  if (!isTime(order.from) || !isTime(order.to) || order.to <= order.from)
    throw new Error('invalid-presence:interval');
  if (order.to - order.from !== service.slotDurationMs)
    throw new Error('invalid-presence:duration-mismatch');
  for (const lane of order.companionLanes) {
    if (!isName(lane.laneId)) throw new Error('invalid-presence:lane');
    if (!isName(lane.stationId)) throw new Error('invalid-presence:lane-station');
    if (!isName(lane.actorId)) throw new Error('invalid-presence:lane-actor');
    if (!Number.isSafeInteger(lane.slot) || lane.slot < 0)
      throw new Error('invalid-presence:lane-slot');
  }
  const lanes = new Set(order.companionLanes.map((lane) => lane.laneId));
  if (lanes.size !== order.companionLanes.length)
    throw new Error('invalid-presence:duplicate-lane');
}

const laneRequest = (
  order: PresenceServiceOrder,
  lane: PresenceCompanionLane,
): PresenceCapacityRequest => ({
  sessionId: `${order.reservationId}:${lane.laneId}`,
  processId: order.service.processId,
  stationId: lane.stationId,
  actorId: lane.actorId,
  slot: lane.slot,
  from: order.from,
  to: order.to,
});

/**
 * Reserve the sold slot and every companion lane atomically. The sold slot is requested first so
 * the definition's capacity is consumed before any kitchen or staff work is reserved; any later
 * refusal releases every session this decision already requested.
 */
export function decidePresenceService(
  order: PresenceServiceOrder,
  port: PresenceCapacityPort,
): PresenceServiceDecision {
  try {
    assertOrder(order);
  } catch (error) {
    return { accepted: false, reason: error instanceof Error ? error.message : String(error) };
  }
  const slotRequest: PresenceCapacityRequest = {
    sessionId: `${order.reservationId}:slot`,
    processId: order.service.processId,
    stationId: order.seatStationId,
    actorId: order.customerId,
    slot: order.slotIndex,
    from: order.from,
    to: order.to,
  };
  const reservations: PresenceCapacityRequest[] = [slotRequest];
  const slotDecision = port.request(slotRequest);
  if (!slotDecision.accepted) {
    if (slotDecision.reason === 'actor-busy')
      return { accepted: false, reason: 'presence-customer-busy' };
    return { accepted: false, reason: 'presence-slot-taken' };
  }
  for (const lane of order.companionLanes) {
    const request = laneRequest(order, lane);
    reservations.push(request);
    const decision = port.request(request);
    if (decision.accepted) continue;
    for (const held of reservations) port.release(held.sessionId);
    if (decision.reason === 'actor-busy')
      return { accepted: false, reason: `presence-lane-busy:${lane.laneId}` };
    if (decision.reason === 'tool-busy')
      return { accepted: false, reason: `presence-lane-tool-busy:${lane.laneId}` };
    return { accepted: false, reason: `presence-lane-taken:${lane.laneId}` };
  }
  return {
    accepted: true,
    reservations,
    fact: {
      reservationId: order.reservationId,
      serviceId: order.service.serviceId,
      processId: order.service.processId,
      slotKind: order.service.slotKind,
      customerId: order.customerId,
      slotIndex: order.slotIndex,
      capacity: order.service.capacity,
      from: order.from,
      to: order.to,
      price: order.service.price,
      companionSessionIds: reservations.slice(1).map((request) => request.sessionId),
    },
  };
}

/**
 * Release a committed reservation and its companion lanes. The slot release is the fact the
 * applier records; the port release frees the kitchen/staff calendar. Returns the session ids it
 * asked the port to release, so a caller can assert no occupancy remains.
 */
export function releasePresenceService(
  reservation: {
    readonly reservationId: string;
    readonly companionSessionIds?: readonly string[];
  },
  port: PresenceCapacityPort,
): readonly string[] {
  if (!isName(reservation.reservationId)) throw new Error('invalid-presence:reservation');
  const sessions = [
    `${reservation.reservationId}:slot`,
    ...(reservation.companionSessionIds ?? []),
  ];
  for (const sessionId of sessions) port.release(sessionId);
  return sessions;
}

/**
 * A deterministic capacity port for one order run. It enforces interval exclusivity the same way
 * a real process calendar does: the same actor (customer/staff) cannot hold two overlapping
 * lanes and the same station slot cannot be sold twice. It is not a second ledger; the committed
 * projection remains the replayable record.
 */
export function createPresenceCapacityPort(
  initial: readonly PresenceCapacityRequest[] = [],
  options: { readonly failLaneIds?: readonly string[] } = {},
): PresenceCapacityPort {
  const held = new Map<string, PresenceCapacityRequest>(
    initial.map((item) => [item.sessionId, item]),
  );
  const failLaneIds = new Set(options.failLaneIds ?? []);
  const overlaps = (left: PresenceCapacityRequest, right: PresenceCapacityRequest): boolean =>
    left.from < right.to && right.from < left.to;
  return {
    request: (request) => {
      if (failLaneIds.has(request.sessionId.split(':').at(-1) ?? ''))
        return { accepted: false, reason: 'tool-busy' };
      for (const existing of held.values()) {
        if (existing.sessionId === request.sessionId) continue;
        if (!overlaps(existing, request)) continue;
        if (
          existing.stationId === request.stationId &&
          existing.slot === request.slot &&
          existing.processId === request.processId
        )
          return { accepted: false, reason: 'station-slot-taken' };
        if (existing.actorId === request.actorId) return { accepted: false, reason: 'actor-busy' };
      }
      held.set(request.sessionId, request);
      return { accepted: true };
    },
    release: (sessionId) => {
      held.delete(sessionId);
    },
    held: (sessionIds) => sessionIds.every((sessionId) => held.has(sessionId)),
  };
}
