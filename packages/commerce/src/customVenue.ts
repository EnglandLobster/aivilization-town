/**
 * `custom-venue-v1`: a resident or enterprise opens any in-person service in a premises it owns or
 * leases (commercial-freedom primitive, merged into W2b block 2).
 *
 * There is no business-type whitelist: the label is free text and the code never compares it to a
 * catalogue. What stays physical is the premises: the seat capacity is derived from floor area, one
 * seat cannot be sold twice in a slot, and the body/mood consequence of a stay is a bounded,
 * diminishing function of the building condition, comfort and stay length. The text has no effect
 * on the physics.
 *
 * Pure decisions only; the commerce package owns the venue aggregate.
 */
import { refusal, type RefusalReason } from '@aivilization/sim-core';
export const CUSTOM_VENUE_VERSION = 'custom-venue-v1' as const;

export type CustomVenueTerms = {
  readonly version: typeof CUSTOM_VENUE_VERSION;
  /** Square metres per seat; the derived capacity is the floor of floorArea / areaPerSeat. */
  readonly areaPerSeat: number;
  readonly maximumSeats: number;
  readonly maximumStayMs: number;
  /** Fraction of the maximum recovery reached per hour, before comfort and condition weights. */
  readonly recoveryRatePerHour: number;
  /** The hard ceiling of wellbeing, mood and fatigue relief one session can add. */
  readonly maximumRecovery: number;
  readonly comfortWeight: number;
  readonly conditionWeight: number;
};

export type CustomVenue = {
  readonly version: typeof CUSTOM_VENUE_VERSION;
  readonly venueId: string;
  readonly ownerId: string;
  readonly premisesId: string;
  /** Free text: a card room, a study room, a story evening, a class, a therapy room, anything. */
  readonly serviceLabel: string;
  readonly unitPrice: number;
  /** How long one visit lasts at most, as whoever runs it set it. */
  readonly stayMs: number;
  readonly capacity: number;
  readonly openedAt: number;
  readonly active: boolean;
};

export type VenueBooking = {
  readonly bookingId: string;
  readonly venueId: string;
  readonly customerId: string;
  readonly seat: number;
  readonly slotStart: number;
  readonly stayMs: number;
  readonly bookedAt: number;
};

/** One session paid for ahead: used by whoever of the buyer's home comes for it. */
export type VenueTicket = {
  readonly ticketId: string;
  readonly venueId: string;
  readonly buyerId: string;
  readonly paid: number;
  readonly boughtAt: number;
};

export type CustomVenueState = {
  readonly venues: Readonly<Record<string, CustomVenue>>;
  readonly bookings: Readonly<Record<string, readonly VenueBooking[]>>;
  /** Those not used yet. */
  readonly tickets: Readonly<Record<string, VenueTicket>>;
};

export const EMPTY_CUSTOM_VENUE_STATE: CustomVenueState = { venues: {}, bookings: {}, tickets: {} };

export type VenueDecision<T> =
  | { readonly accepted: true; readonly value: T }
  | { readonly accepted: false; readonly reason: RefusalReason };

const accepted = <T>(value: T): VenueDecision<T> => ({ accepted: true, value });
const refused = <T>(reason: RefusalReason): VenueDecision<T> => ({ accepted: false, reason });

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

export function assertCustomVenueTerms(terms: CustomVenueTerms): void {
  if (terms.version !== CUSTOM_VENUE_VERSION) throw new Error('invalid-custom-venue-terms:version');
  if (!Number.isFinite(terms.areaPerSeat) || terms.areaPerSeat <= 0)
    throw new Error('invalid-custom-venue-terms:area-per-seat');
  if (!Number.isSafeInteger(terms.maximumSeats) || terms.maximumSeats < 1)
    throw new Error('invalid-custom-venue-terms:maximum-seats');
  if (!Number.isSafeInteger(terms.maximumStayMs) || terms.maximumStayMs < 1)
    throw new Error('invalid-custom-venue-terms:maximum-stay');
  if (!Number.isFinite(terms.recoveryRatePerHour) || terms.recoveryRatePerHour <= 0)
    throw new Error('invalid-custom-venue-terms:recovery-rate');
  if (!isAmount(terms.maximumRecovery) || terms.maximumRecovery <= 0)
    throw new Error('invalid-custom-venue-terms:maximum-recovery');
  if (!isAmount(terms.comfortWeight) || !isAmount(terms.conditionWeight))
    throw new Error('invalid-custom-venue-terms:weights');
}

/** The physical seat capacity of a premises; the only bound the label cannot change. */
export function venueCapacity(floorArea: number, terms: CustomVenueTerms): number {
  assertCustomVenueTerms(terms);
  if (!Number.isFinite(floorArea) || floorArea <= 0) return 0;
  return Math.min(terms.maximumSeats, Math.max(0, Math.floor(floorArea / terms.areaPerSeat)));
}

/** The premises holding the opener presents; ownership and a lease are both legal. */
export type VenuePremisesHolding = {
  readonly premisesId: string;
  readonly ownerId: string;
  readonly tenantId?: string;
  readonly floorArea: number;
  readonly condition: number;
  readonly comfort: number;
};

function mayOpen(holding: VenuePremisesHolding, openerId: string): boolean {
  return holding.ownerId === openerId || holding.tenantId === openerId;
}

export function openCustomVenue(input: {
  readonly state: CustomVenueState;
  readonly terms: CustomVenueTerms;
  readonly venue: {
    readonly venueId: string;
    readonly ownerId: string;
    readonly premisesId: string;
    readonly serviceLabel: string;
    readonly unitPrice: number;
    readonly stayMs: number;
    readonly openedAt: number;
  };
  readonly holding: VenuePremisesHolding;
}): VenueDecision<{ readonly state: CustomVenueState; readonly venue: CustomVenue }> {
  try {
    assertCustomVenueTerms(input.terms);
  } catch (error) {
    return refused(error instanceof Error ? error.message : 'invalid-terms');
  }
  const { venue, holding } = input;
  if (!isName(venue.venueId) || !isName(venue.ownerId) || !isName(venue.premisesId))
    return refused('invalid-identity');
  if (typeof venue.serviceLabel !== 'string' || venue.serviceLabel.trim() === '')
    return refused('service-label-required');
  if (!isAmount(venue.unitPrice)) return refused('invalid-price');
  if (!isTime(venue.openedAt)) return refused('invalid-opened-at');
  if (input.state.venues[venue.venueId] !== undefined) return refused('duplicate-venue');
  if (!mayOpen(holding, venue.ownerId)) return refused(refusal('premises-not-held'));
  const capacity = venueCapacity(holding.floorArea, input.terms);
  if (capacity < 1) return refused(refusal('premises-too-small'));
  const opened: CustomVenue = {
    version: CUSTOM_VENUE_VERSION,
    venueId: venue.venueId,
    ownerId: venue.ownerId,
    premisesId: venue.premisesId,
    serviceLabel: venue.serviceLabel,
    unitPrice: venue.unitPrice,
    stayMs: venue.stayMs,
    capacity,
    openedAt: venue.openedAt,
    active: true,
  };
  return accepted({
    state: { ...input.state, venues: { ...input.state.venues, [opened.venueId]: opened } },
    venue: opened,
  });
}

/** The slot key is the venue and the exact start; a booking is exclusive per seat in that slot. */
function bookingsAt(
  state: CustomVenueState,
  venueId: string,
  slotStart: number,
  slotEnd: number,
): readonly VenueBooking[] {
  return (state.bookings[venueId] ?? []).filter(
    (booking) => booking.slotStart < slotEnd && slotStart < booking.slotStart + booking.stayMs,
  );
}

/**
 * Book one seat. Overlapping stays at the same venue cannot exceed the derived capacity, and the
 * same seat cannot be sold twice in an overlapping interval.
 */
export function bookVenueSession(input: {
  readonly state: CustomVenueState;
  readonly terms: CustomVenueTerms;
  readonly booking: VenueBooking;
  /** The committed building condition and comfort readings at the booked premises. */
  readonly buildingCondition: number;
  readonly comfort: number;
}): VenueDecision<{
  readonly state: CustomVenueState;
  readonly booking: VenueBooking;
  readonly recovery: VenueRecovery;
}> {
  const venue = input.state.venues[input.booking.venueId];
  if (venue === undefined || !venue.active) return refused('unknown-venue');
  const booking = input.booking;
  if (!isName(booking.bookingId) || !isName(booking.customerId)) return refused('invalid-booking');
  if (!isTime(booking.slotStart) || !isTime(booking.bookedAt))
    return refused('invalid-booking-time');
  if (!Number.isSafeInteger(booking.stayMs) || booking.stayMs < 1)
    return refused(refusal('invalid-stay'));
  if (booking.stayMs > input.terms.maximumStayMs) return refused(refusal('stay-too-long'));
  if (!Number.isSafeInteger(booking.seat) || booking.seat < 1 || booking.seat > venue.capacity)
    return refused('seat-out-of-range');
  const existing = input.state.bookings[booking.venueId] ?? [];
  if (existing.some((candidate) => candidate.bookingId === booking.bookingId))
    return refused('duplicate-booking');
  const overlapping = bookingsAt(
    input.state,
    booking.venueId,
    booking.slotStart,
    booking.slotStart + booking.stayMs,
  );
  const mine = overlapping.find((candidate) => candidate.customerId === booking.customerId);
  if (mine !== undefined)
    return refused(refusal('already-in-session', { until: mine.slotStart + mine.stayMs }));
  if (overlapping.some((candidate) => candidate.seat === booking.seat))
    return refused(refusal('seat-already-sold'));
  if (overlapping.length >= venue.capacity) return refused(refusal('venue-full'));
  return accepted({
    state: {
      ...input.state,
      bookings: { ...input.state.bookings, [booking.venueId]: [...existing, booking] },
    },
    booking,
    recovery: venueSessionRecovery({
      terms: input.terms,
      stayMs: booking.stayMs,
      buildingCondition: input.buildingCondition,
      comfort: input.comfort,
    }),
  });
}

export type VenueRecovery = {
  readonly wellbeingDelta: number;
  readonly moodDelta: number;
  readonly fatigueRelief: number;
  readonly boundedBy: number;
};

/**
 * The general bounded law: `maximumRecovery × (1 − e^(−rate × hours)) × weighted condition` with
 * comfort and building condition clamped to [0, 1] and the stay clamped to the clause maximum. The
 * service label is not an input, so two venues with different names and identical physics agree.
 */
export function venueSessionRecovery(input: {
  readonly terms: CustomVenueTerms;
  readonly stayMs: number;
  readonly buildingCondition: number;
  readonly comfort: number;
}): VenueRecovery {
  assertCustomVenueTerms(input.terms);
  const hours = Math.min(Math.max(0, input.stayMs), input.terms.maximumStayMs) / 3_600_000;
  const condition = Math.min(1, Math.max(0, input.buildingCondition));
  const comfort = Math.min(1, Math.max(0, input.comfort));
  const weightSum = input.terms.conditionWeight + input.terms.comfortWeight;
  const weighted =
    weightSum === 0
      ? 0
      : (condition * input.terms.conditionWeight + comfort * input.terms.comfortWeight) / weightSum;
  const value =
    input.terms.maximumRecovery *
    (1 - Math.exp(-input.terms.recoveryRatePerHour * hours)) *
    weighted;
  const bounded = Math.min(input.terms.maximumRecovery, Math.max(0, value));
  return {
    wellbeingDelta: bounded,
    moodDelta: bounded / 2,
    fatigueRelief: bounded / 3,
    boundedBy: input.terms.maximumRecovery,
  };
}

/** Fold a committed booking; a duplicate id is ignored. */
export function applyVenueBooking(
  state: CustomVenueState,
  booking: VenueBooking,
): CustomVenueState {
  const existing = state.bookings[booking.venueId] ?? [];
  if (state.venues[booking.venueId] === undefined) return state;
  if (existing.some((candidate) => candidate.bookingId === booking.bookingId)) return state;
  return {
    ...state,
    bookings: { ...state.bookings, [booking.venueId]: [...existing, booking] },
  };
}
