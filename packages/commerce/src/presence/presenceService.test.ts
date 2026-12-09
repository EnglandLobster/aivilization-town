import { describe, expect, test } from 'vitest';
import {
  createPresenceCapacityPort,
  decidePresenceService,
  releasePresenceService,
  type PresenceServiceOrder,
} from './presenceDecision';
import {
  emptyPresenceLedger,
  presenceCoPresentCustomers,
  presenceReservationOf,
  presenceSlotIsFree,
  releasePresenceSlot,
  reservePresenceSlot,
} from './presenceLedger';

const hour = 3_600_000;

const reservation = (id: string, slot: number, from: number, customer = `customer-${id}`) => ({
  reservationId: id,
  serviceId: 'service-1',
  slotKind: 'seat-slot' as const,
  customerId: customer,
  slotIndex: slot,
  capacity: 2,
  from,
  to: from + hour,
  at: from,
});

describe('presence ledger', () => {
  test('one service and slot interval is sold once; another slot or period is free', () => {
    const ledger = reservePresenceSlot(emptyPresenceLedger(), reservation('first', 0, 0));
    expect(
      presenceSlotIsFree(ledger, { serviceId: 'service-1', slotIndex: 0, from: 0, to: hour }),
    ).toBe(false);
    expect(
      presenceSlotIsFree(ledger, { serviceId: 'service-1', slotIndex: 1, from: 0, to: hour }),
    ).toBe(true);
    expect(
      presenceSlotIsFree(ledger, {
        serviceId: 'service-1',
        slotIndex: 0,
        from: hour,
        to: 2 * hour,
      }),
    ).toBe(true);
    expect(() => reservePresenceSlot(ledger, reservation('second', 0, 1_000))).toThrow(
      'presence-slot-taken',
    );
  });

  test('co-present customers are a fact, sorted, without ranking', () => {
    let ledger = reservePresenceSlot(emptyPresenceLedger(), reservation('a', 0, 0, 'customer-a'));
    ledger = reservePresenceSlot(ledger, reservation('b', 1, 0, 'customer-b'));
    expect(presenceCoPresentCustomers(ledger, 'a')).toEqual(['customer-b']);
  });

  test('release is idempotent for replay and frees the interval for a later sale', () => {
    let ledger = reservePresenceSlot(emptyPresenceLedger(), reservation('a', 0, 0));
    ledger = releasePresenceSlot(ledger, { reservationId: 'a', at: 2 });
    expect(presenceReservationOf(ledger, 'a')).toMatchObject({ status: 'released' });
    expect(
      presenceReservationOf(releasePresenceSlot(ledger, { reservationId: 'a', at: 3 }), 'a'),
    ).toEqual(presenceReservationOf(ledger, 'a'));
    expect(() => reservePresenceSlot(ledger, reservation('b', 0, 0))).not.toThrow();
  });

  test('an unknown release is rejected', () => {
    expect(() =>
      releasePresenceSlot(emptyPresenceLedger(), { reservationId: 'missing', at: 0 }),
    ).toThrow('unknown-reservation');
  });
});

describe('presence decision', () => {
  const order = (companions: PresenceServiceOrder['companionLanes']): PresenceServiceOrder => ({
    reservationId: 'reservation-1',
    service: {
      version: 'presence-service-v2',
      serviceId: 'service-1',
      processId: 'process-1',
      slotKind: 'seat-slot',
      slotDurationMs: hour,
      capacity: 2,
      price: 10,
    },
    customerId: 'customer-1',
    slotIndex: 0,
    seatStationId: 'seat-station',
    from: 0,
    to: hour,
    companionLanes: companions,
  });

  test('the sold slot and every companion lane reserve atomically', () => {
    const port = createPresenceCapacityPort();
    const decision = decidePresenceService(
      order([{ laneId: 'kitchen', stationId: 'kitchen-station', actorId: 'chef-1', slot: 0 }]),
      port,
    );
    expect(decision.accepted).toBe(true);
    if (!decision.accepted) return;
    expect(decision.reservations).toHaveLength(2);
    expect(port.held?.(decision.reservations.map((lane) => lane.sessionId))).toBe(true);
  });

  test('a failed companion lane releases the already-held slot', () => {
    const port = createPresenceCapacityPort([], { failLaneIds: ['kitchen'] });
    const decision = decidePresenceService(
      order([{ laneId: 'kitchen', stationId: 'kitchen-station', actorId: 'chef-1', slot: 0 }]),
      port,
    );
    expect(decision).toEqual({ accepted: false, reason: 'presence-lane-tool-busy:kitchen' });
    expect(port.held?.(['reservation-1:slot'])).toBe(false);
  });

  test('a released reservation frees its slot and companion sessions', () => {
    const port = createPresenceCapacityPort();
    const decision = decidePresenceService(
      order([{ laneId: 'kitchen', stationId: 'kitchen-station', actorId: 'chef-1', slot: 0 }]),
      port,
    );
    expect(decision.accepted).toBe(true);
    if (!decision.accepted) return;
    const sessions = releasePresenceService(
      {
        reservationId: decision.fact.reservationId,
        companionSessionIds: decision.fact.companionSessionIds,
      },
      port,
    );
    expect(port.held?.(sessions)).toBe(false);
  });
});
