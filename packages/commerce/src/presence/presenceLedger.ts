/**
 * `presence-service-v2` occupancy ledger (Track C).
 *
 * A presence service sells one seat, bed or personal-service interval while the customer is
 * present. The ledger is the committed answer to "who holds this slot": one service, one slot
 * index and one interval are sold at most once. It is rebuilt only from committed
 * `PresenceServiceReserved` / `PresenceServiceReleased` facts (RFC §4 D9, AGENTS.md §4), so a
 * replay cannot invent an occupancy and a release is always the fact that freed it.
 *
 * The ledger names no concrete service or good: the definition supplies the service table, this
 * module only compares ids and intervals. It holds no clock, randomness or I/O.
 */
import type { PresenceSlotKind } from '../presenceServiceV2';

export const PRESENCE_LEDGER_VERSION = 'presence-ledger-v1' as const;
export type PresenceLedgerVersion = typeof PRESENCE_LEDGER_VERSION;

export type PresenceReservationRecord = {
  readonly reservationId: string;
  readonly serviceId: string;
  readonly processId?: string;
  readonly slotKind: PresenceSlotKind;
  readonly customerId: string;
  /** Zero-based slot inside the service's capacity; a seat, bed or personal-service chair. */
  readonly slotIndex: number;
  readonly capacity: number;
  readonly from: number;
  readonly to: number;
  readonly price?: number;
  /** Companion lanes (kitchen, staff) reserved with the slot; freed with it. */
  readonly companionSessionIds?: readonly string[];
  readonly reservedAt: number;
  readonly status: 'reserved' | 'released';
  readonly releasedAt?: number;
  readonly releasedBecause?: string;
};

export type PresenceLedger = {
  readonly version: PresenceLedgerVersion;
  readonly reservations: Readonly<Record<string, PresenceReservationRecord>>;
};

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const overlap = (
  left: { from: number; to: number },
  right: { from: number; to: number },
): boolean => left.from < right.to && right.from < left.to;

export function emptyPresenceLedger(): PresenceLedger {
  return { version: PRESENCE_LEDGER_VERSION, reservations: {} };
}

export type PresenceReservationInput = {
  readonly reservationId: string;
  readonly serviceId: string;
  readonly processId?: string;
  readonly slotKind: PresenceSlotKind;
  readonly customerId: string;
  readonly slotIndex: number;
  readonly capacity: number;
  readonly from: number;
  readonly to: number;
  readonly price?: number;
  readonly companionSessionIds?: readonly string[];
  readonly at: number;
};

function assertReservationInput(input: PresenceReservationInput): void {
  if (!isName(input.reservationId)) throw new Error('invalid-presence:reservation');
  if (!isName(input.serviceId)) throw new Error('invalid-presence:service');
  if (!isName(input.customerId)) throw new Error('invalid-presence:customer');
  if (!Number.isSafeInteger(input.slotIndex) || input.slotIndex < 0)
    throw new Error('invalid-presence:slot-index');
  if (!Number.isSafeInteger(input.capacity) || input.capacity <= 0)
    throw new Error('invalid-presence:capacity');
  if (input.slotIndex >= input.capacity) throw new Error('invalid-presence:slot-out-of-capacity');
  if (!isTime(input.from) || !isTime(input.to) || input.to <= input.from)
    throw new Error('invalid-presence:interval');
  if (!isTime(input.at)) throw new Error('invalid-presence:at');
  if (input.price !== undefined && (!Number.isFinite(input.price) || input.price < 0))
    throw new Error('invalid-presence:price');
}

/**
 * True when no committed reservation of the same service and slot index overlaps the interval.
 * A released reservation never blocks a later sale; a different slot index is independent even
 * on the same service.
 */
export function presenceSlotIsFree(
  ledger: PresenceLedger,
  input: {
    readonly serviceId: string;
    readonly slotIndex: number;
    readonly from: number;
    readonly to: number;
    readonly exceptReservationId?: string;
  },
): boolean {
  if (!isName(input.serviceId)) throw new Error('invalid-presence:service');
  if (!Number.isSafeInteger(input.slotIndex) || input.slotIndex < 0)
    throw new Error('invalid-presence:slot-index');
  if (!isTime(input.from) || !isTime(input.to) || input.to <= input.from)
    throw new Error('invalid-presence:interval');
  for (const record of Object.values(ledger.reservations)) {
    if (record.status !== 'reserved') continue;
    if (record.reservationId === input.exceptReservationId) continue;
    if (record.serviceId !== input.serviceId) continue;
    if (record.slotIndex !== input.slotIndex) continue;
    if (overlap(record, input)) return false;
  }
  return true;
}

/**
 * Record a reservation. Throws `presence-slot-taken` when the same service and slot interval was
 * already sold, and `presence-duplicate-reservation` for a repeated id. Same-id idempotence is not
 * offered: a duplicate id is a replay bug, not a second sale.
 */
export function reservePresenceSlot(
  ledger: PresenceLedger,
  input: PresenceReservationInput,
): PresenceLedger {
  assertReservationInput(input);
  if (ledger.reservations[input.reservationId] !== undefined)
    throw new Error(`presence-duplicate-reservation:${input.reservationId}`);
  if (
    !presenceSlotIsFree(ledger, {
      serviceId: input.serviceId,
      slotIndex: input.slotIndex,
      from: input.from,
      to: input.to,
    })
  )
    throw new Error(`presence-slot-taken:${input.serviceId}:${input.slotIndex}`);
  const record: PresenceReservationRecord = {
    reservationId: input.reservationId,
    serviceId: input.serviceId,
    ...(input.processId === undefined ? {} : { processId: input.processId }),
    slotKind: input.slotKind,
    customerId: input.customerId,
    slotIndex: input.slotIndex,
    capacity: input.capacity,
    from: input.from,
    to: input.to,
    ...(input.price === undefined ? {} : { price: input.price }),
    ...(input.companionSessionIds === undefined
      ? {}
      : { companionSessionIds: input.companionSessionIds }),
    reservedAt: input.at,
    status: 'reserved',
  };
  return {
    ...ledger,
    reservations: { ...ledger.reservations, [input.reservationId]: record },
  };
}

/**
 * Release a committed reservation. Idempotent for replay: releasing an already released record
 * changes nothing, so a duplicate fact cannot resurrect or re-free a slot.
 */
export function releasePresenceSlot(
  ledger: PresenceLedger,
  input: { readonly reservationId: string; readonly at: number; readonly releasedBecause?: string },
): PresenceLedger {
  if (!isName(input.reservationId)) throw new Error('invalid-presence:reservation');
  if (!isTime(input.at)) throw new Error('invalid-presence:at');
  const record = ledger.reservations[input.reservationId];
  if (record === undefined) throw new Error(`presence-unknown-reservation:${input.reservationId}`);
  if (record.status === 'released') return ledger;
  return {
    ...ledger,
    reservations: {
      ...ledger.reservations,
      [input.reservationId]: {
        ...record,
        status: 'released',
        releasedAt: input.at,
        ...(input.releasedBecause === undefined ? {} : { releasedBecause: input.releasedBecause }),
      },
    },
  };
}

/** The committed reservation, or undefined. */
export function presenceReservationOf(
  ledger: PresenceLedger,
  reservationId: string,
): PresenceReservationRecord | undefined {
  return ledger.reservations[reservationId];
}

/**
 * The other customers present on the same service over the same interval: the fact a third space
 * leaves behind ("who else was here"). It never ranks them and never filters by score.
 */
export function presenceCoPresentCustomers(
  ledger: PresenceLedger,
  reservationId: string,
): readonly string[] {
  const record = ledger.reservations[reservationId];
  if (record === undefined || record.status !== 'reserved') return [];
  const customers = new Set<string>();
  for (const other of Object.values(ledger.reservations)) {
    if (other.status !== 'reserved') continue;
    if (other.reservationId === reservationId) continue;
    if (other.serviceId !== record.serviceId) continue;
    if (!overlap(other, record)) continue;
    if (other.customerId !== record.customerId) customers.add(other.customerId);
  }
  return [...customers].sort();
}

/** Every still-held reservation for one customer, ordered deterministically. */
export function presenceReservationsOfCustomer(
  ledger: PresenceLedger,
  customerId: string,
): readonly PresenceReservationRecord[] {
  return Object.values(ledger.reservations)
    .filter((record) => record.status === 'reserved' && record.customerId === customerId)
    .sort((left, right) => left.reservationId.localeCompare(right.reservationId, 'en'));
}
