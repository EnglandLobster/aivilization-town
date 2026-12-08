/**
 * `premises-capacity-v2` code semantics (W1 Track A).
 *
 * The code knows exactly three capacity semantics: a time slot (a stove, a workstation, a dining
 * seat), an area for a season (a field) and a stored quantity (a bay). The facility kinds and their
 * numbers are definition data; this file only enforces the invariants that must hold for any kind
 * (RFC §4 D3). No clock, no randomness, no content names.
 */
import type {
  CapacitySemantics,
  FacilityCapacity,
  PremisesCapacityTermsV2,
  StorageCapacity,
  TimeSlotCapacity,
} from '../premisesCapacityV2';

export type TimeSlotBooking = {
  readonly bookingId: string;
  readonly semantics: 'time-slot';
  readonly kind: string;
  /** First lane used. */
  readonly slot: number;
  /** Number of contiguous lanes used for the whole interval. */
  readonly slots: number;
  readonly from: number;
  readonly to: number;
};

export type AreaSeasonBooking = {
  readonly bookingId: string;
  readonly semantics: 'area-season';
  readonly kind: string;
  readonly season: string;
  readonly areaSqm: number;
  readonly from?: number;
  readonly to?: number;
};

export type StorageBooking = {
  readonly bookingId: string;
  readonly semantics: 'storage';
  readonly kind: string;
  readonly quantity: number;
  readonly kinds: number;
};

export type CapacityBooking = TimeSlotBooking | AreaSeasonBooking | StorageBooking;

export type CapacityLedger = {
  readonly bookings: Readonly<Record<string, CapacityBooking>>;
};

export type CapacityDecision =
  | { readonly accepted: true; readonly ledger: CapacityLedger }
  | { readonly accepted: false; readonly reason: string };

export const emptyCapacityLedger = (): CapacityLedger => ({ bookings: {} });

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const positive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

const nonNegativeInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const overlaps = (a: { from: number; to: number }, b: { from: number; to: number }): boolean =>
  a.from < b.to && b.from < a.to;

const lanesOverlap = (aSlot: number, aSlots: number, bSlot: number, bSlots: number): boolean =>
  aSlot < bSlot + bSlots && bSlot < aSlot + aSlots;

const fail = (reason: string): CapacityDecision => ({ accepted: false, reason });

export function assertCapacityBooking(booking: CapacityBooking): void {
  if (!isRecord(booking)) throw new Error('invalid-capacity-booking:shape');
  if (!isName(booking.bookingId)) throw new Error('invalid-capacity-booking:id');
  if (!isName(booking.kind)) throw new Error('invalid-capacity-booking:kind');
  const semantics: unknown = (booking as { readonly semantics?: unknown }).semantics;
  if (semantics !== 'time-slot' && semantics !== 'area-season' && semantics !== 'storage')
    throw new Error(`invalid-capacity-booking:semantics:${String(semantics)}`);
  switch (booking.semantics) {
    case 'time-slot':
      if (!nonNegativeInteger(booking.slot)) throw new Error('invalid-capacity-booking:slot');
      if (!Number.isSafeInteger(booking.slots) || booking.slots < 1)
        throw new Error('invalid-capacity-booking:slots');
      if (
        !nonNegativeInteger(booking.from) ||
        !nonNegativeInteger(booking.to) ||
        booking.to <= booking.from
      )
        throw new Error('invalid-capacity-booking:interval');
      break;
    case 'area-season':
      if (!isName(booking.season)) throw new Error('invalid-capacity-booking:season');
      if (!positive(booking.areaSqm)) throw new Error('invalid-capacity-booking:area');
      if (
        (booking.from !== undefined && !nonNegativeInteger(booking.from)) ||
        (booking.to !== undefined && !nonNegativeInteger(booking.to)) ||
        (booking.from !== undefined && booking.to !== undefined && booking.to <= booking.from)
      )
        throw new Error('invalid-capacity-booking:interval');
      break;
    case 'storage':
      if (!positive(booking.quantity) || !nonNegativeInteger(booking.kinds))
        throw new Error('invalid-capacity-booking:storage');
      break;
  }
}

const facilityOf = (terms: PremisesCapacityTermsV2, kind: string): FacilityCapacity | undefined =>
  terms.facilities.find((facility) => facility.kind === kind)?.capacity;

const sameTimeSlotConflict = (a: TimeSlotBooking, b: TimeSlotBooking): boolean =>
  a.kind === b.kind &&
  lanesOverlap(a.slot, a.slots, b.slot, b.slots) &&
  overlaps({ from: a.from, to: a.to }, { from: b.from, to: b.to });

const areasOverlap = (a: AreaSeasonBooking, b: AreaSeasonBooking): boolean => {
  if (a.kind !== b.kind || a.season !== b.season) return false;
  if (a.from === undefined || a.to === undefined || b.from === undefined || b.to === undefined)
    return true;
  return overlaps({ from: a.from, to: a.to }, { from: b.from, to: b.to });
};

function timeSlotDecision(
  capacity: TimeSlotCapacity,
  ledger: CapacityLedger,
  booking: TimeSlotBooking,
): CapacityDecision {
  if (booking.slots > capacity.slots) return fail('capacity-lanes-required');
  if (booking.slot + booking.slots > capacity.slots) return fail('capacity-lane-range');
  for (const other of Object.values(ledger.bookings))
    if (other.semantics === 'time-slot' && sameTimeSlotConflict(other, booking))
      return fail(`capacity-slot-taken:${other.bookingId}`);
  return {
    accepted: true,
    ledger: { bookings: { ...ledger.bookings, [booking.bookingId]: booking } },
  };
}

function areaSeasonDecision(
  capacity: FacilityCapacity & { readonly semantics: 'area-season' },
  ledger: CapacityLedger,
  booking: AreaSeasonBooking,
): CapacityDecision {
  if (!capacity.seasons.includes(booking.season)) return fail('capacity-season-unknown');
  let used = 0;
  for (const other of Object.values(ledger.bookings))
    if (other.semantics === 'area-season' && areasOverlap(other, booking)) used += other.areaSqm;
  if (used + booking.areaSqm > capacity.areaSqm) return fail('capacity-area-exceeded');
  return {
    accepted: true,
    ledger: { bookings: { ...ledger.bookings, [booking.bookingId]: booking } },
  };
}

function storageDecision(
  capacity: StorageCapacity,
  ledger: CapacityLedger,
  booking: StorageBooking,
): CapacityDecision {
  let quantity = 0;
  let kinds = 0;
  for (const other of Object.values(ledger.bookings))
    if (other.semantics === 'storage' && other.kind === booking.kind) {
      quantity += other.quantity;
      kinds += other.kinds;
    }
  if (quantity + booking.quantity > capacity.maxQuantity)
    return fail('capacity-storage-quantity-exceeded');
  if (kinds + booking.kinds > capacity.maxKinds) return fail('capacity-storage-kinds-exceeded');
  return {
    accepted: true,
    ledger: { bookings: { ...ledger.bookings, [booking.bookingId]: booking } },
  };
}

/** Book one capacity block against a town's facility terms. */
export function bookCapacity(
  terms: PremisesCapacityTermsV2,
  ledger: CapacityLedger,
  booking: CapacityBooking,
): CapacityDecision {
  try {
    assertCapacityBooking(booking);
  } catch (error) {
    return fail(error instanceof Error ? error.message : 'invalid-capacity-booking');
  }
  if (ledger.bookings[booking.bookingId] !== undefined)
    return fail(`capacity-booking-exists:${booking.bookingId}`);
  const capacity = facilityOf(terms, booking.kind);
  if (capacity === undefined) return fail(`capacity-kind-unknown:${booking.kind}`);
  if (capacity.semantics !== booking.semantics) return fail('capacity-kind-mismatch');
  switch (capacity.semantics) {
    case 'time-slot':
      return timeSlotDecision(capacity, ledger, booking as TimeSlotBooking);
    case 'area-season':
      return areaSeasonDecision(capacity, ledger, booking as AreaSeasonBooking);
    case 'storage':
      return storageDecision(capacity, ledger, booking as StorageBooking);
  }
}

export function releaseCapacity(ledger: CapacityLedger, bookingId: string): CapacityLedger {
  if (ledger.bookings[bookingId] === undefined) return ledger;
  const bookings = { ...ledger.bookings };
  delete bookings[bookingId];
  return { bookings };
}

/** Total used quantity or area for one kind; the caller names the semantic it is asking about. */
export function capacityUsage(
  ledger: CapacityLedger,
  kind: string,
  semantics: CapacitySemantics,
): number {
  let used = 0;
  for (const booking of Object.values(ledger.bookings))
    if (booking.kind === kind && booking.semantics === semantics)
      used +=
        booking.semantics === 'area-season'
          ? booking.areaSqm
          : booking.semantics === 'storage'
            ? booking.quantity
            : booking.slots;
  return used;
}
