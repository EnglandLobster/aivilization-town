import { expect, test } from 'vitest';
import {
  applyPublicTransitRide,
  applyPublicTransitSettlement,
  createPublicTransitState,
  decidePublicTransitRide,
  decidePublicTransitSettlement,
  nextPublicTransitDue,
  PUBLIC_TRANSIT_DEMAND_VERSION,
  PUBLIC_TRANSIT_POLICY,
  publicTransitPolicy,
  publicTransitScaleOf,
  type PublicTransitState,
  type PublicTransitTerms,
} from './publicTransit';

const MIN = 60_000;
const T0 = 0;
const TERMS: PublicTransitTerms = {
  fare: 2,
  headwayMinutes: 30,
  seats: 10,
  speedFactor: 2,
  costPerDeparture: 10,
};
const facts = { budget: 0, treasury: 1_000, present: () => true };
const found = (version?: typeof PUBLIC_TRANSIT_DEMAND_VERSION, scale?: { maxFare: number }) =>
  createPublicTransitState({
    at: T0,
    stops: ['a', 'b'],
    terms: TERMS,
    ...(scale ? { scale } : {}),
    ...(version ? { version } : {}),
  });
function settle(s: PublicTransitState) {
  const at = nextPublicTransitDue(s)!;
  const x = decidePublicTransitSettlement(s, at, facts)!;
  return { x, s: applyPublicTransitSettlement(s, x) };
}

test('v1 and v2 reproduce the leak: an empty departure still costs its operating cost', () => {
  for (const s of [found(), found(undefined, { maxFare: 50 })]) {
    const { x, s: after } = settle(s);
    expect(x.at).toBe(30 * MIN);
    expect(x.departures.map((d) => [d.stopId, d.status, d.riders.length, d.cost])).toEqual([
      ['a', 'ran', 0, 10],
      ['b', 'ran', 0, 10],
    ]);
    expect(after.stats).toMatchObject({ departuresRun: 2, operatingCostPaid: 20 });
  }
});

test('v3: nobody booked, nothing runs and nothing is paid; the schedule moves on', () => {
  const s = found(PUBLIC_TRANSIT_DEMAND_VERSION);
  expect(s.policy.version).toBe('town-transit-v3');
  const { x, s: after } = settle(s);
  expect(x).toMatchObject({ policyVersion: 'town-transit-v3', at: 30 * MIN, nextAt: 60 * MIN });
  expect(x.departures).toEqual([]);
  expect(after.stats).toMatchObject({ departuresRun: 0, operatingCostPaid: 0, fareRevenue: 0 });
  expect(nextPublicTransitDue(after)).toBe(60 * MIN);
});

test('v3: a departure with a rider runs, is paid for and carries them; the empty one does not', () => {
  let s = found(PUBLIC_TRANSIT_DEMAND_VERSION);
  const r = decidePublicTransitRide({
    state: s,
    at: 10 * MIN,
    rideId: 'r1',
    riderId: 'rider',
    fromStopId: 'a',
    toStopId: 'b',
    walkSeconds: 900,
    balance: 100,
  });
  if (!r.accepted) throw Error(r.reason);
  s = applyPublicTransitRide(s, r.ride);
  const { x, s: after } = settle(s);
  expect(x.departures).toEqual([
    {
      stopId: 'a',
      status: 'ran',
      riders: [expect.objectContaining({ riderId: 'rider', outcome: 'boarded' })],
      faresToTreasury: 2,
      cost: 10,
      fromBudget: 0,
      fromTreasury: 10,
    },
  ]);
  expect(after.stats).toMatchObject({
    departuresRun: 1,
    ridersCarried: 1,
    operatingCostPaid: 10,
    fareRevenue: 2,
  });
  expect(after.escrow).toBe(0);
  expect(after.rides).toEqual({});
});

test('v3 is opt-in; its fare bound is the scale, or v1’s without one', () => {
  expect(publicTransitPolicy()).toBe(PUBLIC_TRANSIT_POLICY);
  expect(publicTransitPolicy({ maxFare: 50 }).version).toBe('town-transit-v2');
  const v3 = publicTransitPolicy(undefined, PUBLIC_TRANSIT_DEMAND_VERSION);
  expect(v3).toMatchObject({ version: 'town-transit-v3', maxFare: 100 });
  expect(publicTransitScaleOf(v3)).toEqual({ maxFare: 100 });
  expect(publicTransitPolicy({ maxFare: 50 }, PUBLIC_TRANSIT_DEMAND_VERSION).maxFare).toBe(50);
  expect(() => publicTransitPolicy(undefined, 'town-transit-v9' as never)).toThrow(
    'invalid-public-transit-version',
  );
});
