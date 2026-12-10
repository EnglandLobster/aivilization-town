import { describe, expect, test } from 'vitest';
import {
  bookVenueSession,
  EMPTY_CUSTOM_VENUE_STATE,
  openCustomVenue,
  venueCapacity,
  venueSessionRecovery,
  type CustomVenueTerms,
  type VenueBooking,
} from './customVenue';

const terms: CustomVenueTerms = {
  version: 'custom-venue-v1',
  areaPerSeat: 10,
  maximumSeats: 20,
  maximumStayMs: 4 * 3_600_000,
  recoveryRatePerHour: 0.5,
  maximumRecovery: 50,
  comfortWeight: 1,
  conditionWeight: 1,
};

const holding = {
  premisesId: 'premises-1',
  ownerId: 'r-owner',
  floorArea: 75,
  condition: 0.9,
  comfort: 0.8,
};

const booking = (overrides: Partial<VenueBooking> = {}): VenueBooking => ({
  bookingId: 'booking-1',
  venueId: 'venue-1',
  customerId: 'r-customer',
  seat: 1,
  slotStart: 0,
  stayMs: 3_600_000,
  bookedAt: 0,
  ...overrides,
});

function opened() {
  const result = openCustomVenue({
    state: EMPTY_CUSTOM_VENUE_STATE,
    terms,
    venue: {
      venueId: 'venue-1',
      ownerId: 'r-owner',
      premisesId: 'premises-1',
      serviceLabel: '任意自由命名的在场服务',
      unitPrice: 12,
      openedAt: 0,
    },
    holding,
  });
  if (!result.accepted) throw new Error(result.reason);
  return result.value;
}

describe('custom-venue-v1', () => {
  test('any label is accepted and the capacity comes from the floor area, not the name', () => {
    expect(venueCapacity(75, terms)).toBe(7);
    const openedVenue = opened();
    expect(openedVenue.venue.serviceLabel).toBe('任意自由命名的在场服务');
    expect(openedVenue.venue.capacity).toBe(7);
    const notHeld = openCustomVenue({
      state: EMPTY_CUSTOM_VENUE_STATE,
      terms,
      venue: {
        venueId: 'venue-2',
        ownerId: 'r-other',
        premisesId: 'premises-1',
        serviceLabel: '棋牌室',
        unitPrice: 1,
        openedAt: 0,
      },
      holding,
    });
    expect(notHeld).toEqual({ accepted: false, reason: 'premises-not-held' });
  });

  test('a seat cannot be sold twice in the same slot and capacity is enforced', () => {
    let state = opened().state;
    const first = bookVenueSession({
      state,
      terms,
      booking: booking(),
      buildingCondition: holding.condition,
      comfort: holding.comfort,
    });
    if (!first.accepted) throw new Error(first.reason);
    state = first.value.state;
    const sameSeat = bookVenueSession({
      state,
      terms,
      booking: booking({ bookingId: 'booking-2' }),
      buildingCondition: holding.condition,
      comfort: holding.comfort,
    });
    expect(sameSeat).toEqual({ accepted: false, reason: 'seat-already-sold' });
    for (let seat = 2; seat <= 7; seat += 1) {
      const next = bookVenueSession({
        state,
        terms,
        booking: booking({ bookingId: `booking-${seat}`, seat }),
        buildingCondition: holding.condition,
        comfort: holding.comfort,
      });
      if (!next.accepted) throw new Error(next.reason);
      state = next.value.state;
    }
    const overCapacity = bookVenueSession({
      state,
      terms,
      booking: booking({ bookingId: 'booking-8', seat: 1, slotStart: 1_000 }),
      buildingCondition: holding.condition,
      comfort: holding.comfort,
    });
    expect(overCapacity).toEqual({ accepted: false, reason: 'seat-already-sold' });
  });

  test('the stay effect is bounded, diminishing and independent of the service label', () => {
    const short = venueSessionRecovery({
      terms,
      stayMs: 3_600_000,
      buildingCondition: 0.9,
      comfort: 0.2,
    });
    const long = venueSessionRecovery({
      terms,
      stayMs: 2 * 3_600_000,
      buildingCondition: 0.9,
      comfort: 0.2,
    });
    const longer = venueSessionRecovery({
      terms,
      stayMs: 4 * 3_600_000,
      buildingCondition: 0.9,
      comfort: 0.2,
    });
    expect(long.wellbeingDelta).toBeGreaterThan(short.wellbeingDelta);
    expect(longer.wellbeingDelta - long.wellbeingDelta).toBeLessThan(
      long.wellbeingDelta - short.wellbeingDelta,
    );
    expect(longer.wellbeingDelta).toBeLessThanOrEqual(terms.maximumRecovery);
    const clamped = venueSessionRecovery({
      terms,
      stayMs: 100 * 3_600_000,
      buildingCondition: 1,
      comfort: 1,
    });
    expect(clamped.wellbeingDelta).toBeLessThanOrEqual(terms.maximumRecovery);
    expect(
      venueSessionRecovery({ terms, stayMs: 3_600_000, buildingCondition: 0, comfort: 0 })
        .wellbeingDelta,
    ).toBe(0);
  });
});
