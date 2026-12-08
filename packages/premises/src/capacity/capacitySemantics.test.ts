import { describe, expect, test } from 'vitest';
import {
  bookCapacity,
  capacityUsage,
  emptyCapacityLedger,
  releaseCapacity,
  type CapacityBooking,
} from './capacitySemantics';
import type { PremisesCapacityTermsV2 } from '../premisesCapacityV2';

const terms: PremisesCapacityTermsV2 = {
  version: 'premises-capacity-v2',
  facilities: [
    {
      kind: 'stove',
      role: 'production',
      capacity: { semantics: 'time-slot', slots: 2, slotMs: 1_000 },
    },
    {
      kind: 'field',
      role: 'production',
      capacity: { semantics: 'area-season', areaSqm: 100, seasons: ['spring', 'autumn'] },
    },
    {
      kind: 'bay',
      role: 'storage',
      capacity: { semantics: 'storage', maxQuantity: 50, maxKinds: 4 },
    },
  ],
};

const slot = (bookingId: string, slot: number, from: number, to: number): CapacityBooking => ({
  bookingId,
  semantics: 'time-slot',
  kind: 'stove',
  slot,
  slots: 1,
  from,
  to,
});

describe('premises-capacity-v2 semantics', () => {
  test('a time slot is exclusive and a different lane is free', () => {
    const first = bookCapacity(terms, emptyCapacityLedger(), slot('a', 0, 0, 10));
    expect(first.accepted).toBe(true);
    if (!first.accepted) throw new Error(first.reason);
    expect(bookCapacity(terms, first.ledger, slot('b', 0, 5, 15))).toEqual({
      accepted: false,
      reason: 'capacity-slot-taken:a',
    });
    expect(bookCapacity(terms, first.ledger, slot('c', 1, 5, 15)).accepted).toBe(true);
    expect(bookCapacity(terms, first.ledger, slot('d', 0, 10, 20)).accepted).toBe(true);
  });

  test('lane ranges and station lanes are bounded', () => {
    expect(
      bookCapacity(terms, emptyCapacityLedger(), {
        bookingId: 'wide',
        semantics: 'time-slot',
        kind: 'stove',
        slot: 1,
        slots: 2,
        from: 0,
        to: 10,
      }),
    ).toEqual({ accepted: false, reason: 'capacity-lane-range' });
    expect(
      bookCapacity(terms, emptyCapacityLedger(), {
        bookingId: 'too-wide',
        semantics: 'time-slot',
        kind: 'stove',
        slot: 0,
        slots: 3,
        from: 0,
        to: 10,
      }),
    ).toEqual({ accepted: false, reason: 'capacity-lanes-required' });
  });

  test('a field is bounded by area and season', () => {
    const ledger = emptyCapacityLedger();
    const first = bookCapacity(terms, ledger, {
      bookingId: 'f1',
      semantics: 'area-season',
      kind: 'field',
      season: 'spring',
      areaSqm: 70,
    });
    expect(first.accepted).toBe(true);
    if (!first.accepted) throw new Error(first.reason);
    expect(
      bookCapacity(terms, first.ledger, {
        bookingId: 'f2',
        semantics: 'area-season',
        kind: 'field',
        season: 'spring',
        areaSqm: 40,
      }),
    ).toEqual({ accepted: false, reason: 'capacity-area-exceeded' });
    expect(
      bookCapacity(terms, first.ledger, {
        bookingId: 'f3',
        semantics: 'area-season',
        kind: 'field',
        season: 'autumn',
        areaSqm: 40,
      }).accepted,
    ).toBe(true);
    expect(
      bookCapacity(terms, first.ledger, {
        bookingId: 'f4',
        semantics: 'area-season',
        kind: 'field',
        season: 'winter',
        areaSqm: 1,
      }),
    ).toEqual({ accepted: false, reason: 'capacity-season-unknown' });
  });

  test('storage is bounded by quantity and kinds, and release frees both', () => {
    const first = bookCapacity(terms, emptyCapacityLedger(), {
      bookingId: 's1',
      semantics: 'storage',
      kind: 'bay',
      quantity: 40,
      kinds: 2,
    });
    expect(first.accepted).toBe(true);
    if (!first.accepted) throw new Error(first.reason);
    expect(
      bookCapacity(terms, first.ledger, {
        bookingId: 's2',
        semantics: 'storage',
        kind: 'bay',
        quantity: 20,
        kinds: 1,
      }),
    ).toEqual({ accepted: false, reason: 'capacity-storage-quantity-exceeded' });
    expect(
      bookCapacity(terms, first.ledger, {
        bookingId: 's3',
        semantics: 'storage',
        kind: 'bay',
        quantity: 10,
        kinds: 3,
      }),
    ).toEqual({ accepted: false, reason: 'capacity-storage-kinds-exceeded' });
    const released = releaseCapacity(first.ledger, 's1');
    expect(capacityUsage(released, 'bay', 'storage')).toBe(0);
    expect(
      bookCapacity(terms, released, {
        bookingId: 's4',
        semantics: 'storage',
        kind: 'bay',
        quantity: 20,
        kinds: 1,
      }).accepted,
    ).toBe(true);
  });

  test('the facility kind is data: an unknown kind or a mismatched semantic is refused', () => {
    expect(
      bookCapacity(terms, emptyCapacityLedger(), {
        ...slot('x', 0, 0, 1),
        kind: 'unknown',
      }),
    ).toEqual({ accepted: false, reason: 'capacity-kind-unknown:unknown' });
    expect(
      bookCapacity(terms, emptyCapacityLedger(), {
        bookingId: 'mismatch',
        semantics: 'storage',
        kind: 'stove',
        quantity: 1,
        kinds: 1,
      }),
    ).toEqual({ accepted: false, reason: 'capacity-kind-mismatch' });
    expect(
      bookCapacity(terms, emptyCapacityLedger(), {
        ...slot('dup', 0, 0, 1),
      }).accepted,
    ).toBe(true);
    expect(
      bookCapacity(terms, emptyCapacityLedger(), {
        bookingId: 'bad',
        semantics: 'time-slot',
        kind: 'stove',
        slot: 0,
        slots: 0,
        from: 0,
        to: 1,
      }),
    ).toEqual({ accepted: false, reason: 'invalid-capacity-booking:slots' });
  });
});

describe('premises-capacity-v2 validation', () => {
  test('malformed bookings are refused with stable details', () => {
    const bad = (booking: unknown, reason: string) =>
      expect(bookCapacity(terms, emptyCapacityLedger(), booking as never)).toEqual({
        accepted: false,
        reason,
      });
    bad(null, 'invalid-capacity-booking:shape');
    bad({ ...slot('', 0, 0, 1) }, 'invalid-capacity-booking:id');
    bad({ ...slot('x', 0, 0, 1), kind: '' }, 'invalid-capacity-booking:kind');
    bad(
      { ...slot('x', 0, 0, 1), semantics: 'unknown' },
      'invalid-capacity-booking:semantics:unknown',
    );
    bad({ ...slot('x', -1, 0, 1) }, 'invalid-capacity-booking:slot');
    bad({ ...slot('x', 0, 0, 1), slots: 0 }, 'invalid-capacity-booking:slots');
    bad({ ...slot('x', 0, 1, 1) }, 'invalid-capacity-booking:interval');
    bad(
      { bookingId: 'x', semantics: 'area-season', kind: 'field', season: '', areaSqm: 1 },
      'invalid-capacity-booking:season',
    );
    bad(
      { bookingId: 'x', semantics: 'area-season', kind: 'field', season: 'spring', areaSqm: 0 },
      'invalid-capacity-booking:area',
    );
    bad(
      {
        bookingId: 'x',
        semantics: 'area-season',
        kind: 'field',
        season: 'spring',
        areaSqm: 1,
        from: 10,
        to: 5,
      },
      'invalid-capacity-booking:interval',
    );
    bad(
      { bookingId: 'x', semantics: 'storage', kind: 'bay', quantity: 0, kinds: 1 },
      'invalid-capacity-booking:storage',
    );
    bad(
      { bookingId: 'x', semantics: 'storage', kind: 'bay', quantity: 1, kinds: -1 },
      'invalid-capacity-booking:storage',
    );
  });

  test('a booking id is unique and an unrelated kind is independent', () => {
    const first = bookCapacity(terms, emptyCapacityLedger(), slot('dup', 0, 0, 1));
    expect(first.accepted).toBe(true);
    if (!first.accepted) throw new Error(first.reason);
    expect(bookCapacity(terms, first.ledger, slot('dup', 1, 0, 1))).toEqual({
      accepted: false,
      reason: 'capacity-booking-exists:dup',
    });
    expect(releaseCapacity(first.ledger, 'missing')).toBe(first.ledger);
    expect(
      bookCapacity(terms, first.ledger, {
        bookingId: 'bay-1',
        semantics: 'storage',
        kind: 'bay',
        quantity: 1,
        kinds: 1,
      }).accepted,
    ).toBe(true);
  });

  test('usage reports the named semantic and a field can repeat across time', () => {
    const fieldOne = bookCapacity(terms, emptyCapacityLedger(), {
      bookingId: 'f1',
      semantics: 'area-season',
      kind: 'field',
      season: 'spring',
      areaSqm: 60,
      from: 0,
      to: 10,
    });
    expect(fieldOne.accepted).toBe(true);
    if (!fieldOne.accepted) throw new Error(fieldOne.reason);
    expect(capacityUsage(fieldOne.ledger, 'field', 'area-season')).toBe(60);
    const fieldTwo = bookCapacity(terms, fieldOne.ledger, {
      bookingId: 'f2',
      semantics: 'area-season',
      kind: 'field',
      season: 'spring',
      areaSqm: 60,
      from: 10,
      to: 20,
    });
    expect(fieldTwo.accepted).toBe(true);
  });
});
