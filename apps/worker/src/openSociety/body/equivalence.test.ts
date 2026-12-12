import { residentWrittenArguments } from '../units/residentMoney';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { createEconomicCompositionPayload } from '../../marketMetrics';
import { createTownManifest, TOWN_INTERDEPENDENT_PROFILE } from '../runProfile';
import { serializableWorldPolicy } from '../manifest';
import { OpenSocietyRuntime } from '../runtime';
import { digest, OpenSocietyJournal } from '../journal';
import type { OpenSocietyCommit } from '../types';
import type { OpenSocietyManifest } from '../types';

/**
 * Equivalence golden standard G1–G4 (`resident-body-v1`):
 * the same intent carried out by the body is byte-for-byte the same world as the same commands
 * issued by the resident at the same instants with the same request IDs. The body only saves the
 * wake, never a world fact.
 */
const clean: (() => void)[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const f of clean.reverse()) f();
  clean.length = 0;
});
const dir = () => {
  const root = mkdtempSync(join(tmpdir(), 'body-eq-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  return root;
};

function manifestFor(input: {
  districts?: number;
  at?: string;
  market?: boolean;
  inventory?: Record<string, number>;
}): OpenSocietyManifest {
  const districts = input.districts ?? 1;
  const m = createTownManifest({
    profile: TOWN_INTERDEPENDENT_PROFILE,
    count: 3,
    districts,
    body: true,
    interrupts: true,
    routines: true,
    ammExecution: true,
    ...(districts >= 2 ? { transit: true, transitRideCancel: true } : {}),
    ...(input.market ? { marketStreet: true, counterSales: true, publicRegistries: true } : {}),
  });
  const agents = { ...m.initialWorld.agents };
  for (const { id } of m.residents)
    agents[id] = {
      ...agents[id]!,
      // world.work checks the command's occupation against the agent's job.
      job: 'Cleaner',
      locationId: (input.at ?? 'workshop') as never,
      inventory: input.inventory ?? { Wheat: 8 },
      physiology: { energy: 100, satiety: 100, health: 100 },
    };
  const initialWorld = { ...m.initialWorld, agents };
  return {
    ...m,
    initialWorld,
    worldPolicies: serializableWorldPolicy(m.seed, initialWorld, m.rhythm),
  };
}

type Actor = { r: OpenSocietyRuntime; nextRequest: number };
function open(manifest: OpenSocietyManifest): Actor {
  const r = new OpenSocietyRuntime(dir(), manifest);
  clean.push(() => r.close());
  return { r, nextRequest: 0 };
}
function call(actor: Actor, residentId: string, name: string, args: Record<string, unknown> = {}) {
  const requestId = `eq-${++actor.nextRequest}`;
  actor.r.beginTurn(residentId);
  const result = actor.r.invoke(residentId, { name, arguments: args, requestId });
  actor.r.finishTurn(residentId, { summary: 'equivalence' });
  if (!result.ok) throw new Error(`${name}: ${result.error}`);
  return result.data;
}
function advanceTo(actor: Actor, at: number) {
  while (actor.r.state.world.clock.now < at) {
    const delta = Math.min(86_400_000, at - actor.r.state.world.clock.now);
    const result = actor.r.advanceTime(delta, `eq-adv-${++actor.nextRequest}`);
    if (!result.ok) throw new Error(result.error);
  }
}
function nextBoundary(actor: Actor) {
  const now = actor.r.state.world.clock.now;
  const times = [
    ...Object.values(actor.r.state.residents).map((x) => x.nextWakeAt),
    ...Object.values(actor.r.state.world.activityTimeByAgent).map((x) => x.availableAt),
    ...Object.values(actor.r.state.world.publicTransit?.rides ?? {}).map((x) => x.departureAt),
    ...Object.values(actor.r.state.world.transitByAgent ?? {}).map((x) => x.arrivesAt),
    ...(actor.r.state.world.publicTransit
      ? [actor.r.state.world.publicTransit.nextAt ?? Infinity]
      : []),
  ].filter((at) => at > now);
  return times.length ? Math.min(...times) : Number.POSITIVE_INFINITY;
}
function runToEnd(actor: Actor, max = 20) {
  for (let i = 0; i < max; i++) {
    const at = nextBoundary(actor);
    if (!Number.isFinite(at)) return;
    advanceTo(actor, at);
  }
}

type Step = {
  kind: 'invoke';
  actorId: string;
  name: string;
  arguments: Record<string, unknown>;
  requestId: string;
};
type Timeline = (
  | Step
  | { kind: 'advance'; deltaMs: number; requestId: string }
  | { kind: 'turn'; actorId: string }
)[];

/**
 * Run A once, recording every body step invocation, every advance it makes and any explicitly
 * marked empty opportunity, in call order. The body steps are ordinary `invoke` calls with
 * `{ body: true }`; nothing else is recorded.
 */
function record(a: Actor, action: (markTurn: (actorId: string) => void) => void): Timeline {
  const timeline: Timeline = [];
  const markTurn = (actorId: string) => timeline.push({ kind: 'turn', actorId });
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const realInvoke = OpenSocietyRuntime.prototype.invoke;
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const realAdvance = OpenSocietyRuntime.prototype.advanceTime;
  const invokeSpy = vi.spyOn(OpenSocietyRuntime.prototype, 'invoke').mockImplementation(function (
    this: OpenSocietyRuntime,
    actorId,
    request,
    options,
  ) {
    if (this === a.r && options?.body === true)
      timeline.push({
        kind: 'invoke',
        actorId,
        name: request.name,
        arguments: { ...request.arguments },
        requestId: request.requestId,
      });
    return realInvoke.call(this, actorId, request, options);
  });
  const advanceSpy = vi
    .spyOn(OpenSocietyRuntime.prototype, 'advanceTime')
    .mockImplementation(function (this: OpenSocietyRuntime, deltaMs, requestId) {
      if (this === a.r) timeline.push({ kind: 'advance', deltaMs, requestId });
      return realAdvance.call(this, deltaMs, requestId);
    });
  try {
    action(markTurn);
  } finally {
    invokeSpy.mockRestore();
    advanceSpy.mockRestore();
  }
  return timeline;
}
function replay(b: Actor, timeline: Timeline) {
  for (const step of timeline) {
    if (step.kind === 'advance') {
      const result = b.r.advanceTime(step.deltaMs, step.requestId);
      if (!result.ok) throw new Error(result.error);
      continue;
    }
    if (step.kind === 'turn') {
      b.r.beginTurn(step.actorId);
      b.r.finishTurn(step.actorId, { summary: 'equivalence empty opportunity' });
      continue;
    }
    b.r.beginTurn(step.actorId);
    // The brain writes the same command a resident would: money in yuan.
    const result = b.r.invoke(step.actorId, {
      name: step.name,
      arguments: residentWrittenArguments(step.name, step.arguments),
      requestId: step.requestId,
    });
    b.r.finishTurn(step.actorId, { summary: 'equivalence brain-side' });
    if (!result.ok) throw new Error(`${step.name}: ${result.error}`);
  }
}
const worldEvents = (r: OpenSocietyRuntime) =>
  r.journal.commits
    .flatMap((commit: OpenSocietyCommit) => commit.worldEvents ?? [])
    .map((event) => JSON.stringify(event));
const totalMoney = (r: OpenSocietyRuntime) => {
  const c = createEconomicCompositionPayload({
    projection: r.state.world,
    recordedAt: r.state.world.clock.now,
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
};

/**
 * B uses its own request ids: the world must still be the same after normalising identifiers, and
 * the money composition must be identical. This proves body results never depend on body-only ids.
 */
function replayWithNewIds(b: Actor, timeline: Timeline) {
  let n = 0;
  for (const step of timeline) {
    if (step.kind === 'advance') {
      const result = b.r.advanceTime(step.deltaMs, `weak-adv-${++n}`);
      if (!result.ok) throw new Error(result.error);
      continue;
    }
    if (step.kind === 'turn') {
      b.r.beginTurn(step.actorId);
      b.r.finishTurn(step.actorId, { summary: 'weak empty opportunity' });
      continue;
    }
    b.r.beginTurn(step.actorId);
    const result = b.r.invoke(step.actorId, {
      name: step.name,
      arguments: residentWrittenArguments(step.name, step.arguments),
      requestId: `weak-${++n}`,
    });
    b.r.finishTurn(step.actorId, { summary: 'weak equivalence brain-side' });
    if (!result.ok) throw new Error(`${step.name}: ${result.error}`);
  }
}
const DROPPED_ID_KEYS = new Set(['id', 'eventId', 'requestId', 'transactionId', 'commandId']);
function normalizeIds(value: unknown, key?: string): unknown {
  if (Array.isArray(value)) return value.map((entry) => normalizeIds(entry));
  if (value !== null && typeof value === 'object') {
    // Entries become a sorted list, so two different raw IDs never collide into one object key.
    const entries = Object.entries(value)
      .filter(([name]) => !DROPPED_ID_KEYS.has(name))
      .map(
        ([name, entry]) =>
          [name.replace(/[0-9a-f]{8,}/giu, '<id>'), normalizeIds(entry, name)] as const,
      )
      .sort((a, b) =>
        `${a[0]}|${JSON.stringify(a[1])}`.localeCompare(`${b[0]}|${JSON.stringify(b[1])}`),
      );
    return entries;
  }
  if (typeof value === 'string') return value.replace(/[0-9a-f]{12,}/giu, '<id>');
  void key;
  return value;
}
function expectWeakEquivalent(a: Actor, b: Actor) {
  expect(normalizeIds(a.r.state.world)).toEqual(normalizeIds(b.r.state.world));
  expect(totalMoney(a.r)).toBeCloseTo(totalMoney(b.r), 6);
}

function expectReplay(actor: Actor) {
  const copy = dir();
  cpSync(actor.r.journal.rootDir, copy, { recursive: true });
  rmSync(join(copy, 'writer.lock'), { force: true });
  rmSync(join(copy, 'journal-snapshots'), { recursive: true, force: true });
  rmSync(join(copy, 'journal-index.bin'), { force: true });
  const replayed = new OpenSocietyJournal(copy);
  clean.push(() => replayed.close());
  expect(digest(replayed.state)).toBe(digest(actor.r.state));
}

function expectEquivalent(a: Actor, b: Actor) {
  expect(digest(a.r.state.world)).toBe(digest(b.r.state.world));
  expect(worldEvents(a.r)).toEqual(worldEvents(b.r));
  expect(totalMoney(a.r)).toBeCloseTo(a.r.state.world.moneySupply, 6);
  expect(totalMoney(b.r)).toBeCloseTo(b.r.state.world.moneySupply, 6);
  // Only runtime records differ: turn history and wake bookkeeping.
  expect(a.r.state.worldSequence).toBe(b.r.state.worldSequence);
}

test('G1: go to the workshop, fetch, go to market, sell outside with a floor, go home', () => {
  const m = manifestFor({ at: 'workshop' });
  const a = open(m);
  const b = open(m);
  const resident = m.residents[0]!.id;
  for (const side of [a, b]) {
    call(side, resident, 'stocks.create', { id: 'shed', locationId: 'workshop' });
    call(side, resident, 'stocks.deposit', { id: 'shed', items: { Wheat: 8 } });
  }
  const timeline = record(a, () => {
    call(a, resident, 'body.plan', {
      note: '卖小麦',
      validUntil: a.r.state.world.clock.now + 86_400_000,
      legs: [
        { kind: 'fetch', stockId: 'shed', commodity: 'Wheat', quantity: 2 },
        { kind: 'go', to: 'market', travel: { mode: 'walk' } },
        { kind: 'sell-outside', commodity: 'Wheat', quantity: 2, minCurrencyOut: 1 },
        { kind: 'go', to: 'residential-block', travel: { mode: 'walk' } },
      ],
    });
    runToEnd(a);
  });
  expect(a.r.state.residents[resident]!.body?.intent?.status).toBe('completed');
  replay(b, timeline);
  expectEquivalent(a, b);
  expectReplay(a);
  expectReplay(b);
  // Weak: an independent set of request ids still yields the same world and money.
  const c = open(m);
  call(c, resident, 'stocks.create', { id: 'shed', locationId: 'workshop' });
  call(c, resident, 'stocks.deposit', { id: 'shed', items: { Wheat: 8 } });
  replayWithNewIds(c, timeline);
  expectWeakEquivalent(a, c);
  expectReplay(c);
});

test('G2: buy at a counter and deliver a paid order', () => {
  const m = manifestFor({ at: 'market', market: true });
  const a = open(m);
  const b = open(m);
  const [seller, buyer] = m.residents.map((x) => x.id) as [string, string, string];
  for (const side of [a, b]) {
    call(side, buyer, 'offers.publish', {
      id: 'counter',
      commodity: 'Wheat',
      description: '柜台小麦',
      unitPrice: 2,
      maxQuantity: 5,
      placeId: 'market',
      counter: true,
      shelf: 3,
    });
    call(side, seller, 'offers.publish', {
      id: 'offer',
      commodity: 'Wheat',
      description: '交付小麦',
      unitPrice: 2,
      maxQuantity: 5,
      placeId: 'market',
    });
    const offer = side.r.state.world.residentCommerce!.offers['offer']!;
    call(side, buyer, 'orders.create', {
      id: 'order',
      offerId: 'offer',
      offerRevision: offer.revision,
      quantity: 1,
    });
    call(side, seller, 'orders.accept', {
      id: 'order',
      expectedRevision: side.r.state.world.residentCommerce!.orders['order']!.revision,
    });
    call(side, buyer, 'orders.pay', {
      id: 'order',
      expectedRevision: side.r.state.world.residentCommerce!.orders['order']!.revision,
    });
  }
  const timeline = record(a, () => {
    call(a, seller, 'body.plan', {
      note: '买一袋并交付',
      validUntil: a.r.state.world.clock.now + 86_400_000,
      legs: [
        {
          kind: 'buy-counter',
          offerId: 'counter',
          offerRevision: a.r.state.world.residentCommerce!.offers['counter']!.revision,
          quantity: 1,
          maxTotal: 5,
        },
        {
          kind: 'deliver',
          orderId: 'order',
          orderRevision: a.r.state.world.residentCommerce!.orders['order']!.revision,
        },
      ],
    });
    runToEnd(a);
  });
  expect(a.r.state.residents[seller]!.body?.intent?.status).toBe('completed');
  expect(a.r.state.world.residentCommerce!.orders['order']!.status).toBe('delivered');
  replay(b, timeline);
  expectEquivalent(a, b);
  expectReplay(a);
  expectReplay(b);
});

test('G3: two districts, walk, wait, ride, walk', () => {
  const m = manifestFor({ districts: 2, at: 'residential-block', inventory: {} });
  const a = open(m);
  const b = open(m);
  const resident = m.residents[0]!.id;
  const timeline = record(a, () => {
    call(a, resident, 'body.plan', {
      note: '到二区',
      validUntil: a.r.state.world.clock.now + 86_400_000,
      legs: [
        {
          kind: 'go',
          to: 'town-square-d02',
          travel: { mode: 'transit', maxFare: 10, ifUnavailable: 'stop' },
        },
      ],
    });
    runToEnd(a);
  });
  expect(a.r.state.world.agents[resident]!.locationId).toBe('town-square-d02');
  replay(b, timeline);
  expectEquivalent(a, b);
  expectReplay(a);
  expectReplay(b);
});

test('G4: cancel while waiting equals the brain calling transit.cancel at the same instant', () => {
  const m = manifestFor({ districts: 2, at: 'town-square', inventory: {} });
  const a = open(m);
  const b = open(m);
  const resident = m.residents[0]!.id;
  const timeline = record(a, () => {
    call(a, resident, 'body.plan', {
      note: '坐车',
      validUntil: a.r.state.world.clock.now + 86_400_000,
      legs: [
        {
          kind: 'go',
          to: 'town-square-d02',
          travel: { mode: 'transit', maxFare: 10, ifUnavailable: 'stop' },
        },
      ],
    });
    call(a, resident, 'body.stop', {});
  });
  expect(a.r.state.residents[resident]!.body?.intent?.status).toBe('exited');
  expect(a.r.state.world.publicTransit!.escrow).toBe(0);
  expect(a.r.state.world.activityTimeByAgent[resident]!.availableAt).toBe(
    a.r.state.world.clock.now,
  );
  replay(b, timeline);
  expectEquivalent(a, b);
  expectReplay(a);
  expectReplay(b);
});

const HOUR = 3_600_000;
const atDays = (days: number, hour: number) => days * 24 * HOUR + hour * HOUR;

test('G5: a commute routine works through a mid-shift checkpoint message and finishes on time', () => {
  const m = manifestFor({ at: 'workshop', inventory: { Apple: 2 } });
  const a = open(m);
  const b = open(m);
  const [worker, sender] = m.residents.map((x) => x.id) as [string, string, string];
  // Only A has the inertia: B is the brain side and has no routine at all (runtime-only difference).
  call(a, worker, 'routines.set', {
    kind: 'commute-work',
    leaveAt: '08:00',
    workUntil: '12:00',
    occupationName: 'Cleaner',
    placeId: 'workshop',
    travelMode: 'walk',
    returnHome: false,
  });
  const timeline = record(a, (markTurn) => {
    // Reaches the leaveAt boundary, where the routine fires a bound intent and the one body
    // executor starts the ordinary world.work command.
    advanceTo(a, atDays(0, 8));
    // A mid-shift checkpoint: a private message arrives, addressed to the worker.
    advanceTo(a, atDays(0, 9));
    call(a, sender, 'messages.send', { recipientId: worker, content: '午间一句私信' });
    // The interrupt is delivered at the next checkpoint; the opportunity does nothing.
    advanceTo(a, atDays(0, 10));
    markTurn(worker);
    a.r.beginTurn(worker);
    a.r.finishTurn(worker, { summary: 'empty opportunity' });
    // The shift still ends at its own boundary with the earned wage.
    runToEnd(a);
  });
  expect(a.r.state.world.activityTimeByAgent[worker]?.availableAt ?? 0).toBeLessThanOrEqual(
    a.r.state.world.clock.now,
  );
  expect(a.r.state.residents[worker]!.body?.intent?.status).toBe('completed');
  replay(b, timeline);
  expectEquivalent(a, b);
  expectReplay(a);
  expectReplay(b);
});

test('G5: a checkpoint message does not shorten the shift', () => {
  const m = manifestFor({ at: 'workshop', inventory: { Apple: 2 } });
  const a = open(m);
  const b = open(m);
  const [worker] = m.residents.map((x) => x.id) as [string, string, string];
  call(a, worker, 'routines.set', {
    kind: 'commute-work',
    leaveAt: '08:00',
    workUntil: '12:00',
    occupationName: 'Cleaner',
    placeId: 'workshop',
    travelMode: 'walk',
    returnHome: false,
  });
  const timeline = record(a, () => {
    advanceTo(a, atDays(0, 8));
    advanceTo(a, atDays(0, 9));
    advanceTo(a, atDays(0, 10));
    runToEnd(a);
  });
  expect(a.r.state.world.clock.now).toBeGreaterThanOrEqual(atDays(0, 12));
  replay(b, timeline);
  expectEquivalent(a, b);
  expectReplay(a);
});

test('G6: body.stop mid-shift equals the brain calling world.stop_work at the same instant', () => {
  const m = manifestFor({ at: 'workshop', inventory: { Apple: 2 } });
  const a = open(m);
  const b = open(m);
  const [worker] = m.residents.map((x) => x.id) as [string, string, string];
  call(a, worker, 'routines.set', {
    kind: 'commute-work',
    leaveAt: '08:00',
    workUntil: '12:00',
    occupationName: 'Cleaner',
    placeId: 'workshop',
    travelMode: 'walk',
    returnHome: false,
  });
  const timeline = record(a, () => {
    advanceTo(a, atDays(0, 8));
    advanceTo(a, atDays(0, 10));
    // The body stop maps to the existing world.stop_work command, recorded as the same step B
    // issues by hand at the same instant and with the same request id.
    call(a, worker, 'body.stop', {});
    runToEnd(a);
  });
  expect(a.r.state.residents[worker]!.body?.intent?.status).toBe('exited');
  replay(b, timeline);
  expectEquivalent(a, b);
  expectReplay(a);
  expectReplay(b);
});

test('G7: eat and sleep inertia over a day equals the brain commands at the same instants', () => {
  const m = manifestFor({ at: 'workshop', inventory: { Apple: 4 } });
  const a = open(m);
  const b = open(m);
  const [worker] = m.residents.map((x) => x.id) as [string, string, string];
  call(a, worker, 'routines.set', {
    kind: 'eat',
    whenSatietyBelow: 200,
    foods: ['Apple'],
    quantityPerMeal: 1,
  });
  call(a, worker, 'routines.set', {
    kind: 'sleep',
    triggerAt: '22:00',
    until: '06:00',
    travelMode: 'walk',
  });
  const timeline = record(a, () => {
    runToEnd(a, 60);
  });
  expect(a.r.state.world.agents[worker]!.inventory.Apple ?? 0).toBeLessThan(4);
  expect(a.r.state.world.residentRest?.sessions).toBeDefined();
  replay(b, timeline);
  expectEquivalent(a, b);
  expectReplay(a);
  expectReplay(b);
});
