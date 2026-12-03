import { PUBLIC_TRANSIT_POLICY } from './publicTransit';
import { TOWN_DEFINITION_V0 } from '@aivilization/content';
import { expect, test } from 'vitest';
import {
  applyPublicTransitChange,
  applyPublicTransitRide,
  applyPublicTransitSettlement,
  assertPublicTransitTerms,
  createPublicTransitState,
  decidePublicTransitRide,
  decidePublicTransitSettlement,
  enactPublicTransit,
  nextPublicTransitDue,
  publicTransitCostFloor,
  upcomingPublicTransitDepartures,
  type PublicTransitState,
  type PublicTransitTerms,
} from './publicTransit';

/** v0's founding terms (the town definition's `institutions.transit`). */
const PUBLIC_TRANSIT_FOUNDING_TERMS = TOWN_DEFINITION_V0.institutions.transit!;

const MIN = 60_000;
const HOUR = 60 * MIN;
const T0 = 1_000;
const source = {
  kind: 'public-decision' as const,
  proposalId: 'p1',
  actorId: 'a',
  procedureRevision: 1,
};
const terms = (t: Partial<PublicTransitTerms>): PublicTransitTerms => ({
  ...PUBLIC_TRANSIT_FOUNDING_TERMS,
  ...t,
});
function ride(s: PublicTransitState, riderId: string, at: number, balance = 100, from = 'a') {
  return decidePublicTransitRide({
    state: s,
    at,
    rideId: `r-${riderId}`,
    riderId,
    fromStopId: from,
    toStopId: from === 'a' ? 'b' : 'a',
    walkSeconds: 900,
    balance,
  });
}

test('terms are bounded in code; the operating cost has a floor that grows with seats and speed', () => {
  expect(() =>
    assertPublicTransitTerms(PUBLIC_TRANSIT_FOUNDING_TERMS, PUBLIC_TRANSIT_POLICY),
  ).not.toThrow();
  expect(publicTransitCostFloor(PUBLIC_TRANSIT_FOUNDING_TERMS)).toBe(10);
  for (const bad of [
    { fare: -1 },
    { fare: 1.5 },
    { fare: 101 },
    { headwayMinutes: 20 },
    { headwayMinutes: 255 },
    { seats: 0 },
    { seats: 41 },
    { speedFactor: 1 },
    { speedFactor: 2.25 },
    { speedFactor: 4.5 },
    { costPerDeparture: 0 },
    { costPerDeparture: 9 },
    { seats: 40, speedFactor: 4, costPerDeparture: 79 },
  ])
    expect(
      () => assertPublicTransitTerms(terms(bad), PUBLIC_TRANSIT_POLICY),
      JSON.stringify(bad),
    ).toThrow('public-transit-terms-outside-bounds');
  expect(() =>
    assertPublicTransitTerms(
      terms({ headwayMinutes: 0, fare: 0, seats: 1, speedFactor: 1.5, costPerDeparture: 1 }),
      PUBLIC_TRANSIT_POLICY,
    ),
  ).not.toThrow();
  expect(() =>
    createPublicTransitState({ at: T0, stops: ['a'], terms: PUBLIC_TRANSIT_FOUNDING_TERMS }),
  ).toThrow('public-transit-needs-two-stops');
});

test('a ride takes the first departure with a free seat in the window, or is refused with the reason', () => {
  const s0 = createPublicTransitState({
    at: T0,
    stops: ['a', 'b'],
    terms: terms({ seats: 1 }),
  });
  expect(s0.nextAt).toBe(T0 + HOUR);
  expect(ride(s0, 'x', T0, 4)).toEqual({ accepted: false, reason: 'transit-fare-unaffordable' });
  const r1 = ride(s0, 'x', T0 + 5 * MIN);
  if (!r1.accepted) throw Error(r1.reason);
  // 900 s of walking at 2.5x is a 360 s ride, leaving at the next hour.
  expect(r1.ride).toMatchObject({
    departureAt: T0 + HOUR,
    rideSeconds: 360,
    arrivesAt: T0 + HOUR + 360_000,
    fare: 5,
  });
  let s = applyPublicTransitRide(s0, r1.ride);
  expect(s.escrow).toBe(5);
  expect(ride(s, 'x', T0 + 6 * MIN)).toMatchObject({ reason: 'transit-ride-already-booked' });
  // The one seat is taken: the next rider waits for the following departure.
  for (const [i, id] of ['y', 'z', 'w'].entries()) {
    const r = ride(s, id, T0 + 6 * MIN);
    if (!r.accepted) throw Error(r.reason);
    expect(r.ride.departureAt).toBe(T0 + (i + 2) * HOUR);
    s = applyPublicTransitRide(s, r.ride);
  }
  expect(upcomingPublicTransitDepartures(s, 'a', T0 + 6 * MIN).map((d) => d.seatsFree)).toEqual([
    0, 0, 0, 0,
  ]);
  expect(ride(s, 'v', T0 + 6 * MIN)).toEqual({
    accepted: false,
    reason: 'transit-departures-full',
  });
  // The other direction has its own departures.
  expect(ride(s, 'v', T0 + 6 * MIN, 100, 'b')).toMatchObject({ accepted: true });
  expect(
    decidePublicTransitRide({
      state: s,
      at: T0,
      rideId: 'q',
      riderId: 'q',
      fromStopId: 'c',
      toStopId: 'a',
      walkSeconds: 1,
      balance: 9,
    }),
  ).toMatchObject({ reason: 'transit-not-at-a-stop' });
  const suspended = applyPublicTransitChange(
    s0,
    enactPublicTransit({
      state: s0,
      at: T0,
      expectedRevision: 1,
      terms: terms({ headwayMinutes: 0 }),
      source,
    }),
  );
  expect(suspended.nextAt).toBeUndefined();
  expect(ride(suspended, 'x', T0)).toMatchObject({ reason: 'transit-service-suspended' });
});

test('each due departure is paid from the budget first, then the treasury; unpaid ones are cancelled and refunded', () => {
  let s = createPublicTransitState({
    at: T0,
    stops: ['a', 'b'],
    terms: PUBLIC_TRANSIT_FOUNDING_TERMS,
  });
  const r = ride(s, 'x', T0);
  if (!r.accepted) throw Error(r.reason);
  s = applyPublicTransitRide(s, r.ride);
  const at = nextPublicTransitDue(s)!;
  expect(
    decidePublicTransitSettlement(s, at - 1, { budget: 0, treasury: 0, present: () => true }),
  ).toBeUndefined();
  // Stop a: its fare (5) arrives first, so budget 12 pays 10; stop b: budget 2 + treasury 8.
  const x = decidePublicTransitSettlement(s, at, {
    budget: 12,
    treasury: 3,
    present: () => true,
  })!;
  expect(x.departures).toMatchObject([
    {
      stopId: 'a',
      status: 'ran',
      faresToTreasury: 5,
      fromBudget: 10,
      fromTreasury: 0,
      riders: [{ riderId: 'x', outcome: 'boarded' }],
    },
    { stopId: 'b', status: 'ran', fromBudget: 2, fromTreasury: 8, riders: [] },
  ]);
  expect(x.nextAt).toBe(at + HOUR);
  // The shared public payment order (publicFundsSplit) counts whole micros a balance can pay now.
  const fractional = decidePublicTransitSettlement(s, at, {
    budget: 4.0000004,
    treasury: 10.9999999,
    present: () => true,
  })!;
  expect(fractional.departures).toMatchObject([
    { stopId: 'a', status: 'ran', fromBudget: 4, fromTreasury: 6 },
    { stopId: 'b', status: 'cancelled', cost: 0 },
  ]);
  const s1 = applyPublicTransitSettlement(s, x);
  expect(s1).toMatchObject({ escrow: 0, rides: {}, departures: {}, nextAt: at + HOUR });
  expect(s1.stats).toMatchObject({
    departuresRun: 2,
    ridersCarried: 1,
    fareRevenue: 5,
    operatingCostPaid: 20,
    paidFromBudget: 12,
    paidFromTreasury: 8,
  });
  // Not enough money: both departures cancelled, the rider refunded; nothing is paid or owed.
  const poor = decidePublicTransitSettlement(s, at, {
    budget: 0,
    treasury: 4,
    present: () => true,
  })!;
  expect(poor.departures).toMatchObject([
    { stopId: 'a', status: 'cancelled', cost: 0, riders: [{ outcome: 'refunded' }] },
    { stopId: 'b', status: 'cancelled', cost: 0 },
  ]);
  expect(applyPublicTransitSettlement(s, poor).stats).toMatchObject({
    departuresCancelled: 2,
    ridersRefunded: 1,
    faresRefunded: 5,
    fareRevenue: 0,
  });
  // A booked departure off the new grid still leaves when booked.
  const changed = applyPublicTransitChange(
    s,
    enactPublicTransit({
      state: s,
      at: T0 + MIN,
      expectedRevision: 1,
      terms: terms({ headwayMinutes: 0 }),
      source,
    }),
  );
  expect(changed.nextAt).toBeUndefined();
  expect(nextPublicTransitDue(changed)).toBe(at);
  const only = decidePublicTransitSettlement(changed, at, {
    budget: 100,
    treasury: 0,
    present: () => false,
  })!;
  expect(only.departures).toMatchObject([
    { stopId: 'a', status: 'ran', riders: [{ outcome: 'absent' }] },
  ]);
  expect(only.nextAt).toBeUndefined();
  expect(nextPublicTransitDue(applyPublicTransitSettlement(changed, only))).toBeUndefined();
});
