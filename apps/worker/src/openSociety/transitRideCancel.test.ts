import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { createTownManifest, TOWN_INTERDEPENDENT_PROFILE } from './runProfile';
import { serializableWorldPolicy } from './manifest';
import { OpenSocietyRuntime } from './runtime';

/**
 * `town-transit-ride-cancel-v1`: a waiting rider may cancel before departure. This is a physical
 * rule of the network, not a body privilege: it works in a town without `resident-body-v1`.
 */
const clean: (() => void)[] = [];
afterEach(() => {
  for (const f of clean.reverse()) f();
  clean.length = 0;
});
const A = 'town-square';
const B = 'town-square-d02';
function town(cancel = true) {
  const root = mkdtempSync(join(tmpdir(), 'transit-cancel-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const m = createTownManifest({
    profile: TOWN_INTERDEPENDENT_PROFILE,
    count: 3,
    districts: 2,
    transit: true,
    ...(cancel ? { transitRideCancel: true } : {}),
  });
  const agents = { ...m.initialWorld.agents };
  for (const { id } of m.residents)
    agents[id] = {
      ...agents[id]!,
      locationId: A as never,
      physiology: { energy: 100, satiety: 100, health: 100 },
    };
  const initialWorld = { ...m.initialWorld, agents };
  const r = new OpenSocietyRuntime(root, {
    ...m,
    initialWorld,
    worldPolicies: serializableWorldPolicy(m.seed, initialWorld, m.rhythm),
  });
  clean.push(() => r.close());
  const ids = m.residents.map((x) => x.id);
  let n = 0;
  const call = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    r.beginTurn(actor);
    const v = r.invoke(actor, { name, arguments: args, requestId: `tc${++n}` });
    r.finishTurn(actor, { summary: 'test' });
    return v;
  };
  const ok = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    const v = call(actor, name, args);
    expect(v.ok, `${name}: ${v.error}`).toBe(true);
    return v.data as Record<string, unknown>;
  };
  const advanceTo = (at: number) => {
    while (r.state.world.clock.now < at) {
      const v = r.advanceTime(Math.min(86_400_000, at - r.state.world.clock.now), `ta-${at}`);
      expect(v.ok, v.error).toBe(true);
    }
  };
  const transit = () => r.state.world.publicTransit!;
  const events = (type: string) =>
    r.journal.commits.flatMap((c) => (c.worldEvents ?? []).filter((e) => e.type === type));
  return { r, ids, call, ok, advanceTo, transit, events };
}

test('a waiting rider cancels: seat freed, fare refunded, time released, statistics keys unchanged', () => {
  const t = town();
  const [a, b] = t.ids as [string, string, string];
  const balance = t.r.state.world.agents[a]!.balance;
  const ride = t.ok(a, 'transit.ride', { toStopId: B }).ride as {
    fare: number;
    departureAt: number;
    fromStopId: string;
  };
  // The result reads in yuan; the escrow is cents.
  expect(t.transit().escrow).toBe(ride.fare * 100);
  const statsAfterBooking = { ...t.transit().stats };
  const cancelled = t.ok(a, 'transit.cancel');
  expect(cancelled).toMatchObject({ refund: ride.fare, ride: { riderId: a } });
  expect(t.transit().rides[a]).toBeUndefined();
  expect(t.transit().escrow).toBe(0);
  expect(t.r.state.world.agents[a]!.balance).toBeCloseTo(balance, 6);
  expect(t.r.state.world.activityTimeByAgent[a]).toMatchObject({
    commandType: 'ResidentTransitRide',
    availableAt: t.r.state.world.clock.now,
  });
  expect(t.transit().stats).toEqual(statsAfterBooking);
  expect(t.transit().stats).not.toHaveProperty('ridesCancelled');
  const seat = Object.values(t.transit().departures).find((d) => d.riderIds.length === 0);
  void seat;
  // The freed seat is bookable again by another resident, on the same first departure.
  const again = t.ok(b, 'transit.ride', { toStopId: B }).ride as { departureAt: number };
  expect(again.departureAt).toBe(ride.departureAt);
  expect(t.events('PublicTransitRideCancelled')).toHaveLength(1);
});

test('the capability is separate: without its version the command refuses and keeps the ride', () => {
  const t = town(false);
  const a = t.ids[0]!;
  t.ok(a, 'transit.ride', { toStopId: B });
  expect(t.call(a, 'transit.cancel').error).toBe('transit-ride-cancel-not-enabled');
  expect(t.transit().rides[a]).toBeDefined();
});

test('a rider already aboard cannot get off between stops', () => {
  const t = town();
  const a = t.ids[0]!;
  const ride = t.ok(a, 'transit.ride', { toStopId: B }).ride as { departureAt: number };
  t.advanceTo(ride.departureAt);
  expect(t.r.state.world.transitByAgent?.[a]?.reason).toBe('public-transit');
  expect(t.call(a, 'transit.cancel').error).toBe('transit-riding');
  expect(t.call(t.ids[1]!, 'transit.cancel').error).toBe('transit-no-booked-ride');
});

test('the departure settles at its instant before a cancellation issued then', () => {
  const t = town();
  const a = t.ids[0]!;
  const ride = t.ok(a, 'transit.ride', { toStopId: B }).ride as { departureAt: number };
  // The settlement is processed at the start of any advance to the departure instant.
  t.advanceTo(ride.departureAt);
  expect(t.events('PublicTransitDeparturesSettled')).toHaveLength(1);
  expect(t.transit().rides[a]).toBeUndefined();
  expect(t.call(a, 'transit.cancel').error).toBe('transit-riding');
});
