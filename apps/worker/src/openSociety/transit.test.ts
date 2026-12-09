import { stableJson } from './journal';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import type { PublicTransitSettledPayload, WorldEvent } from '@aivilization/world';
import { createEconomicCompositionPayload } from '../marketMetrics';
import { digest, OpenSocietyJournal } from './journal';
import { createOpenSocietyManifest, serializableWorldPolicy } from './manifest';
import { createTownManifest, TOWN_INTERDEPENDENT_PROFILE } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { createSocietyMetrics } from './societyMetrics';
import type { OpenSocietyState } from './types';

/**
 * town-transit-v1 through the resident command surface. Scripted mechanism evidence only: it says
 * nothing about whether model residents ride, walk, or what terms they set.
 */
const clean: (() => void)[] = [];
afterEach(() => {
  for (const f of clean.reverse()) f();
  clean.length = 0;
});
const STORAGE = { segmentBytes: 16 * 1024, snapshotBytes: 1 };
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const A = 'town-square';
const B = 'town-square-d02';
function directory() {
  const root = mkdtempSync(join(tmpdir(), 'transit-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
function totalMoney(s: OpenSocietyState) {
  const c = createEconomicCompositionPayload({
    projection: s.world,
    recordedAt: s.world.clock.now,
  }).composition;
  return (
    c.agents +
    c.enterprises +
    c.treasury +
    c.bank +
    (c.collectives ?? 0) +
    (c.estates ?? 0) +
    (c.publicServices ?? 0)
  );
}
/** Every unit is held somewhere; operating costs left the town, so the supply fell by them. */
function expectMoneyConserved(s: OpenSocietyState) {
  expect(totalMoney(s)).toBeCloseTo(s.world.moneySupply ?? Number.NaN, 6);
}
function town(
  input: {
    transit?: boolean;
    offices?: boolean;
    /** Founded with no public budget, so nothing reaches the infrastructure account. */
    spending?: boolean;
    /** public-services-v1 on too: the same payment order, recorded in its spending counters. */
    publicServices?: boolean;
    treasury?: number;
  } = {},
) {
  const root = directory();
  const m = createTownManifest({
    profile: TOWN_INTERDEPENDENT_PROFILE,
    count: 5,
    districts: 2,
    ...(input.transit === false ? {} : { transit: true }),
    ...(input.offices ? { publicPayments: true, publicOffices: true } : {}),
    ...(input.spending ? { residentSpending: true } : {}),
    ...(input.publicServices ? { publicServices: true } : {}),
  });
  // Everyone starts fed and rested at the district-1 square, a transit stop.
  const agents = { ...m.initialWorld.agents };
  for (const { id } of m.residents)
    agents[id] = {
      ...agents[id]!,
      locationId: A as never,
      physiology: { energy: 100, satiety: 100, health: 100 },
    };
  const base = m.initialWorld;
  const initialWorld = {
    ...base,
    agents,
    ...(input.treasury === undefined
      ? {}
      : {
          treasury: input.treasury,
          moneySupply: (base.moneySupply ?? 0) - (base.treasury ?? 0) + input.treasury,
        }),
  };
  const manifest = {
    ...m,
    initialWorld,
    worldPolicies: serializableWorldPolicy(m.seed, initialWorld, m.rhythm),
  };
  const r = new OpenSocietyRuntime(root, manifest, STORAGE);
  clean.push(() => r.close());
  const ids = m.residents.map((x) => x.id);
  let n = 0;
  const call = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    r.beginTurn(actor);
    const v = r.invoke(actor, { name, arguments: args, requestId: `tr${++n}` });
    r.finishTurn(actor, { summary: 'Engineering test only' });
    return v;
  };
  const ok = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    const v = call(actor, name, args);
    expect(v.ok, `${name}: ${v.error}`).toBe(true);
    return v.data as Record<string, unknown>;
  };
  const gov = () => r.state.world.publicGovernance!.authority;
  const rev = (id: string) => gov().proposals[id]!.revision;
  const decide = (id: string, action: Record<string, unknown>) => {
    ok(ids[4]!, 'governance.propose', {
      id,
      text: '由全体居民直接决定。',
      action,
      closesAt: r.state.world.clock.now + gov().procedure.minimumVotingMs,
      expectedProcedureRevision: gov().procedureRevision,
    });
    for (const voter of ids.slice(1, 1 + gov().procedure.minimumYes))
      ok(voter, 'governance.vote', { id, expectedRevision: rev(id), choice: 'yes' });
    expect(r.advanceTime(gov().procedure.minimumVotingMs, `close-${id}`).ok).toBe(true);
    ok(ids[3]!, 'governance.close', { id, expectedRevision: rev(id) });
    return ok(ids[4]!, 'governance.execute', { id, expectedRevision: rev(id) });
  };
  const advanceTo = (at: number) => {
    while (r.state.world.clock.now < at) {
      const v = r.advanceTime(
        Math.min(DAY, at - r.state.world.clock.now),
        `to-${at}-${r.state.revision}`,
      );
      expect(v.ok, v.error).toBe(true);
    }
  };
  const events = (type: string): WorldEvent[] =>
    r.journal.commits.flatMap((c) => (c.worldEvents ?? []).filter((e) => e.type === type));
  const transit = () => r.state.world.publicTransit!;
  const settlements = (): PublicTransitSettledPayload[] =>
    events('PublicTransitDeparturesSettled').flatMap((e) =>
      e.type === 'PublicTransitDeparturesSettled' ? [e.payload] : [],
    );
  return { root, r, ids, call, ok, gov, decide, advanceTo, events, transit, settlements };
}
function metricsOf(r: OpenSocietyRuntime) {
  const metrics = createSocietyMetrics(r.manifest);
  for (const commit of r.journal.commits) metrics.add(commit);
  const result = metrics.result();
  expect(result.coverage.balancesReconciled).toBe(true);
  expect(result.coverage.unattributedMoney).toEqual({});
  expect(result.coverage.unclassifiedWorldEvents).not.toHaveProperty('PublicTransitRideBooked');
  return result;
}
function expectReplayExact(t: ReturnType<typeof town>) {
  const live = stableJson(t.r.state);
  const state = digest(t.r.state);
  t.r.close();
  const copy = directory();
  cpSync(t.root, copy, { recursive: true });
  rmSync(join(copy, 'journal-snapshots'), { recursive: true, force: true });
  rmSync(join(copy, 'journal-index.bin'), { force: true });
  const replayed = new OpenSocietyJournal(copy);
  clean.push(() => replayed.close());
  expect(replayed.openedFromSnapshot).toBe(0);
  expect(stableJson(replayed.state)).toBe(live);
  expect(digest(replayed.state)).toBe(state);
}
const FOUNDING = { fare: 5, headwayMinutes: 60, seats: 8, speedFactor: 2.5, costPerDeparture: 10 };

test('policy off: walking only; the flag needs public governance and two districts', () => {
  const t = town({ transit: false });
  expect(t.r.state.world.publicTransit).toBeUndefined();
  expect(t.r.manifest.provenance).not.toHaveProperty('transit');
  expect(t.call(t.ids[0]!, 'transit.ride', { toStopId: B }).error).toBe(
    'public-transit-not-enabled',
  );
  expect(t.gov().grant.actions).not.toContain('set-transit');
  expect(t.r.townReference().text).not.toContain('TRANSIT');
  expect(() =>
    createOpenSocietyManifest({ count: 3, publicGovernance: true, transit: true }),
  ).toThrow('transit-requires-two-districts');
  expect(() => createOpenSocietyManifest({ count: 3, districts: 2, transit: true })).toThrow(
    'transit-requires-public-governance',
  );
});

test('main path: a vote sets the terms; seats run out; riders wait, pay, board and arrive; costs are paid budget first', () => {
  const t = town();
  const [r0, r1, r2, r3, r4] = t.ids as [string, string, string, string, string];
  expect(t.r.manifest.provenance).toMatchObject({ transit: 'town-transit-v1' });
  expect(t.transit()).toMatchObject({
    stops: [A, B],
    current: { revision: 1, terms: FOUNDING, source: { kind: 'founding' } },
  });
  const founded = t.transit().foundedAt;
  expect(t.transit().nextAt).toBe(founded + HOUR);
  const reference = t.r.townReference().text;
  expect(reference).toContain(
    'TRANSIT [transit_departures, transit_ride] (town-transit-v1 revision 1)',
  );
  expect(reference).toContain('Each departure costs 10 to run (48 departures, 480 a day)');
  // Terms are bounded in code: a cost under the floor for its seats and speed is refused.
  expect(
    t.call(r4, 'governance.propose', {
      id: 'cheap',
      text: '便宜点',
      action: {
        kind: 'set-transit',
        expectedRevision: 1,
        terms: { ...FOUNDING, costPerDeparture: 9 },
      },
      closesAt: t.r.state.world.clock.now + t.gov().procedure.minimumVotingMs,
      expectedProcedureRevision: t.gov().procedureRevision,
    }).error,
  ).toBe('public-action-outside-grant-or-invalid');
  // Residents vote one seat per departure.
  t.decide('one-seat', {
    kind: 'set-transit',
    expectedRevision: 1,
    terms: { ...FOUNDING, seats: 1 },
  });
  expect(t.transit().current).toMatchObject({
    revision: 2,
    terms: { seats: 1 },
    source: { kind: 'public-decision', proposalId: 'one-seat' },
  });
  // Seats go first come, first served; four departures are in the window, then refused.
  const balance = t.r.state.world.agents[r0]!.balance;
  const booked = [r0, r1, r2, r3].map((id) => t.ok(id, 'transit.ride', { toStopId: B }).ride);
  expect(booked.map((b) => (b as { departureAt: number }).departureAt)).toEqual([
    founded + HOUR,
    founded + 2 * HOUR,
    founded + 3 * HOUR,
    founded + 4 * HOUR,
  ]);
  expect(t.call(r4, 'transit.ride', { toStopId: B }).error).toBe('transit-departures-full');
  expect(t.call(r4, 'transit.ride', { toStopId: A }).error).toBe('transit-already-at-this-stop');
  // The fare is held; the rider's time is reserved through the wait and the ride (900 s / 2.5).
  expect(t.r.state.world.agents[r0]!.balance).toBeCloseTo(balance - 5, 6);
  expect(t.transit().escrow).toBe(20);
  const ride0 = booked[0] as { arrivesAt: number; rideSeconds: number };
  expect(ride0.rideSeconds).toBe(360);
  expect(t.r.state.world.activityTimeByAgent[r0]).toMatchObject({
    commandType: 'ResidentTransitRide',
    availableAt: ride0.arrivesAt,
  });
  expect(t.call(r0, 'world.move', { targetLocationId: 'restaurant' }).ok).toBe(false);
  // Walking stays available to anyone not waiting.
  expect(t.call(r4, 'world.move', { targetLocationId: 'restaurant' }).ok).toBe(true);
  // My ride shows in my context while I wait; the timetable shows seats and the costs.
  expect((t.r.context(r0) as { action: { ride: unknown } }).action.ride).toMatchObject({
    status: 'waiting',
    toStopId: B,
    departureAt: founded + HOUR,
  });
  const timetable = t.ok(r1, 'transit.departures', {});
  expect(timetable).toMatchObject({
    stopId: A,
    departuresPerDay: 48,
    operatingCostPerDay: 480,
    departures: [{ seatsFree: 0 }, { seatsFree: 0 }, { seatsFree: 0 }, { seatsFree: 0 }],
    rides: { items: [{ toStopId: B, walkSeconds: 900, rideSeconds: 360 }] },
    yourRide: { status: 'waiting', departureAt: founded + 2 * HOUR },
  });
  // The first departure: fares to the treasury, cost from the infrastructure account first.
  const treasuryBefore = t.r.state.world.treasury!;
  t.advanceTo(founded + HOUR);
  const [first] = t.settlements();
  const budgetPaid = first!.settlement.departures.reduce((a, d) => a + d.fromBudget, 0);
  expect(first!.settlement).toMatchObject({
    at: founded + HOUR,
    revision: 2,
    source: { proposalId: 'one-seat' },
    departures: [
      {
        stopId: A,
        status: 'ran',
        faresToTreasury: 5,
        cost: 10,
        riders: [{ riderId: r0, outcome: 'boarded' }],
      },
      { stopId: B, status: 'ran', faresToTreasury: 0, cost: 10, riders: [] },
    ],
    nextAt: founded + 2 * HOUR,
  });
  // The seeded hourly budget had moved 30 from the treasury (10 each to education, healthcare and
  // infrastructure): the infrastructure 10 paid stop A, the treasury paid stop B, after the fare.
  expect(budgetPaid).toBe(10);
  expect(first!.settlement.departures.map((x) => [x.fromBudget, x.fromTreasury])).toEqual([
    [10, 0],
    [0, 10],
  ]);
  expect(t.r.state.world.treasury!).toBeCloseTo(treasuryBefore - 30 + 5 - 10, 6);
  // Without public services there are no spending counters; transit pays the same way.
  expect(t.r.state.world.publicServices).toBeUndefined();
  expect(t.r.state.world.transitByAgent?.[r0]).toMatchObject({
    toLocationId: B,
    arrivesAt: ride0.arrivesAt,
    reason: 'public-transit',
  });
  expect((t.r.context(r0) as { action: { ride: unknown } }).action.ride).toMatchObject({
    status: 'riding',
  });
  const commit = t.r.journal.commits.find((c) => c.capability === 'system.transit')!;
  expect(commit.actorId).toBe('system');
  // Arrival is a journey ending, and wakes the rider when it is due.
  t.advanceTo(ride0.arrivesAt);
  expect(t.r.state.world.agents[r0]!.locationId).toBe(B);
  expect(t.r.state.residents[r0]).toMatchObject({
    nextWakeAt: ride0.arrivesAt,
    wakeReason: 'activity-completed',
  });
  expectMoneyConserved(t.r.state);
  // Everyone rides in turn.
  t.advanceTo(founded + 5 * HOUR);
  expect(t.transit().stats).toMatchObject({
    ridesBooked: 4,
    ridersCarried: 4,
    departuresRun: 10,
    departuresCancelled: 0,
    fareRevenue: 20,
    operatingCostPaid: 100,
  });
  expect(t.transit().escrow).toBe(0);
  for (const id of [r1, r2, r3]) expect(t.r.state.world.agents[id]!.locationId).toBe(B);
  const m = metricsOf(t.r);
  expect(m.transit).toMatchObject({
    ridesBooked: 4,
    ridersCarried: 4,
    departuresRun: 10,
    faresToTreasury: 20,
    operatingCostPaid: 100,
    faresHeld: 0,
  });
  expect(m.economy.byResident[r0]!.outflow).toMatchObject({
    'public-service:public-transit-fare': 5,
  });
  const d = m.drivers;
  expect(d.byType.resident).toHaveProperty('PublicTransitRideBooked', 4);
  expect(d.byType.authorised).toHaveProperty('PublicTransitDeparturesSettled', 5);
  expect(d.byType.authorised).toHaveProperty('AgentTravelStarted', 4);
  expect(d.attributedTo.PublicTransitDeparturesSettled).toEqual({ 'one-seat': 5 });
  expect(d.changes).toBe(Object.values(d.counts).reduce((a, b) => a + b, 0));
  expectMoneyConserved(t.r.state);
  expectReplayExact(t);
});

test('a departure the town cannot pay is cancelled: riders refunded, freed and told; never debt', () => {
  const t = town({ spending: true, treasury: 0 });
  const [r0, r1] = t.ids as [string, string];
  const founded = t.transit().foundedAt;
  const balance = t.r.state.world.agents[r0]!.balance;
  t.ok(r0, 'transit.ride', { toStopId: B });
  t.advanceTo(founded + HOUR);
  const [x] = t.settlements();
  // Its own fare (5) does not cover the cost (10) and the treasury and budget are empty.
  expect(x!.settlement.departures).toMatchObject([
    { stopId: A, status: 'cancelled', cost: 0, riders: [{ riderId: r0, outcome: 'refunded' }] },
    { stopId: B, status: 'cancelled', cost: 0, riders: [] },
  ]);
  expect(x!.transactions).toMatchObject([
    {
      reason: 'public-transit-refund',
      entries: [
        { account: { accountId: 'public-service:public-transit-fares' }, amount: -5 },
        { account: { accountId: `agent:${r0}` }, amount: 5 },
      ],
    },
  ]);
  expect(t.r.state.world.agents[r0]!.balance).toBeCloseTo(balance, 6);
  expect(t.r.state.world.treasury).toBe(0);
  expect(t.r.state.world.agents[r0]!.locationId).toBe(A);
  expect(t.r.state.world.transitByAgent?.[r0]).toBeUndefined();
  expect(t.r.state.world.activityTimeByAgent[r0]!.availableAt).toBe(founded + HOUR);
  expect(t.r.state.residents[r0]!.nextWakeAt).toBe(founded + HOUR);
  expect(t.r.state.residents[r0]!.wakeReason).toMatch(/^transit-cancelled:/);
  expect(
    t.r
      .experiences(r0)
      .map((e) => e.summary)
      .join('\n'),
  ).toContain(
    'was cancelled: the town could not pay its operating cost. Your fare of 5 was refunded',
  );
  // The rider is free: they can walk at once, or book again.
  expect(t.ok(r0, 'transit.ride', { toStopId: B }).ride).toMatchObject({
    departureAt: founded + 2 * HOUR,
  });
  expect(t.call(r1, 'transit.departures', {}).ok).toBe(true);
  t.advanceTo(founded + 3 * HOUR);
  expect(t.transit().stats).toMatchObject({
    departuresRun: 0,
    departuresCancelled: 6,
    ridersRefunded: 2,
    operatingCostPaid: 0,
  });
  const d = metricsOf(t.r).drivers;
  // Under the founding terms no resident set, the service running its course is physics.
  expect(d.byType.physics).toHaveProperty('PublicTransitDeparturesSettled', 3);
  expectMoneyConserved(t.r.state);
  expectReplayExact(t);
});

test('with offices, the mayor suspends service by act; invalidating the act restores it', () => {
  const t = town({ offices: true });
  const [r0, mayor] = t.ids as [string, string];
  const seats = t.gov().offices!.offices;
  expect(seats.find((o) => o.id === 'mayor')!.actions).toContain('set-transit');
  expect(seats.find((o) => o.id === 'treasurer')!.actions).not.toContain('set-transit');
  t.ok(mayor, 'governance.stand', { office: 'mayor', statement: '我来管交通。' });
  for (const voter of t.ids) t.ok(voter, 'governance.elect', { office: 'mayor', candidate: mayor });
  t.advanceTo(t.transit().foundedAt + DAY);
  expect(t.gov().offices!.seats.mayor!.holder?.residentId).toBe(mayor);
  const acted = t.ok(mayor, 'governance.act', {
    office: 'mayor',
    action: {
      kind: 'set-transit',
      expectedRevision: 1,
      terms: { ...FOUNDING, headwayMinutes: 0 },
    },
    text: '先停运省钱。',
  });
  const actId = acted.id as string;
  expect(t.transit()).toMatchObject({
    current: { terms: { headwayMinutes: 0 }, source: { proposalId: actId, actorId: mayor } },
  });
  expect(t.transit().nextAt).toBeUndefined();
  expect(t.call(r0, 'transit.ride', { toStopId: B }).error).toBe('transit-service-suspended');
  const runBefore = t.transit().stats.departuresRun;
  t.advanceTo(t.r.state.world.clock.now + 3 * HOUR);
  expect(t.transit().stats.departuresRun).toBe(runBefore);
  const act = t.gov().offices!.acts[actId]!;
  t.decide('undo', {
    kind: 'invalidate-decision',
    proposalId: actId,
    expectedRevision: act.revision,
    reason: '交通应当照常运行。',
  });
  expect(t.transit().current.terms).toEqual(FOUNDING);
  const now = t.r.state.world.clock.now;
  expect(t.transit().nextAt).toBeGreaterThan(now);
  expect(t.transit().nextAt! - now).toBeLessThanOrEqual(HOUR);
  expect(t.ok(r0, 'transit.ride', { toStopId: B }).ride).toMatchObject({
    departureAt: t.transit().nextAt,
  });
  metricsOf(t.r);
  expectMoneyConserved(t.r.state);
  expectReplayExact(t);
});

test('with public services on too, transit operating cost is paid infrastructure account first, then the treasury, and counted in the public spending', () => {
  const t = town({ publicServices: true });
  const [r0] = t.ids as [string];
  expect(t.r.manifest.provenance).toMatchObject({
    transit: 'town-transit-v1',
    publicServices: 'public-services-v1',
  });
  const founded = t.transit().foundedAt;
  t.ok(r0, 'transit.ride', { toStopId: B });
  t.advanceTo(founded + HOUR);
  const [first] = t.settlements();
  // The seeded hourly budget put 10 in the infrastructure account: it pays stop A, the treasury B.
  expect(first!.settlement.departures.map((d) => [d.fromBudget, d.fromTreasury])).toEqual([
    [10, 0],
    [0, 10],
  ]);
  expect(
    first!.transactions
      .filter((x) => x.reason === 'public-transit-operating-cost')
      .map((x) => x.entries.find((e) => e.amount < 0)!.account.accountId),
  ).toEqual(['public-service:infrastructure', 'treasury:public-treasury']);
  expect(t.r.state.world.publicServices!.spending).toMatchObject({
    infrastructure: { transit: 10 },
    treasury: { transit: 10 },
  });
  t.advanceTo(founded + 4 * HOUR);
  const departures = t.settlements().flatMap((x) => x.settlement.departures);
  const fromBudget = departures.reduce((a, d) => a + d.fromBudget, 0);
  const fromTreasury = departures.reduce((a, d) => a + d.fromTreasury, 0);
  const spending = t.r.state.world.publicServices!.spending;
  expect(spending.infrastructure?.transit ?? 0).toBeCloseTo(fromBudget, 9);
  expect(spending.treasury?.transit ?? 0).toBeCloseTo(fromTreasury, 9);
  expect(fromBudget + fromTreasury).toBe(t.transit().stats.operatingCostPaid);
  expect(t.transit().stats).toMatchObject({
    paidFromBudget: fromBudget,
    paidFromTreasury: fromTreasury,
  });
  metricsOf(t.r);
  expectMoneyConserved(t.r.state);
  expectReplayExact(t);
});
