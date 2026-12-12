import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import type { OpenSocietyManifest } from '../types';
import { createTownManifest, TOWN_INTERDEPENDENT_PROFILE } from '../runProfile';
import { serializableWorldPolicy } from '../manifest';
import { OpenSocietyRuntime } from '../runtime';
import { digest, OpenSocietyJournal } from '../journal';
import { bindLegTerms, checkLegTerms, resolveTownTime } from './bodyTerms';
import { runDueBody } from './bodyExecutor';
import { fireDueRoutines } from '../routines/routineScheduler';
import { consumeDeliveredInterrupts, withInterruptSignals } from '../interrupts/interruptDelivery';
import { residentActivityStage } from './activityStage';
import { compileGo } from './bodyRoute';
import type { BodyIntent } from './bodyTypes';

const clean: (() => void)[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const f of clean.reverse()) f();
  clean.length = 0;
});
const dir = (prefix: string) => {
  const root = mkdtempSync(join(tmpdir(), prefix));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  return root;
};

type TownInput = {
  count?: number;
  districts?: number;
  at?: string;
  inventory?: Record<string, number>;
  body?: unknown;
  routines?: boolean;
  publicServices?: boolean;
  townFacilities?: boolean;
  market?: boolean;
  treasury?: number;
};

function manifestFor(input: TownInput = {}): OpenSocietyManifest {
  const districts = input.districts ?? 1;
  const m = createTownManifest({
    profile: TOWN_INTERDEPENDENT_PROFILE,
    count: input.count ?? 4,
    districts,
    body: (input.body ?? true) as never,
    interrupts: true,
    ...(input.routines ? { routines: true } : {}),
    ...(input.publicServices ? { publicServices: true } : {}),
    ...(input.townFacilities ? { townFacilities: true } : {}),
    ammExecution: true,
    ...(districts >= 2 ? { transit: true, transitRideCancel: true } : {}),
    ...(input.market ? { marketStreet: true, counterSales: true, publicRegistries: true } : {}),
  });
  const agents = { ...m.initialWorld.agents };
  for (const { id } of m.residents)
    agents[id] = {
      ...agents[id]!,
      locationId: (input.at ?? 'workshop') as never,
      inventory: input.inventory ?? { Wheat: 6 },
      physiology: { energy: 100, satiety: 100, health: 100 },
    };
  const base = { ...m.initialWorld, agents };
  const initialWorld =
    input.treasury === undefined
      ? base
      : {
          ...base,
          treasury: input.treasury,
          moneySupply: (base.moneySupply ?? 0) - (base.treasury ?? 0) + input.treasury,
        };
  return {
    ...m,
    initialWorld,
    worldPolicies: serializableWorldPolicy(m.seed, initialWorld, m.rhythm),
  };
}

function open(manifest: OpenSocietyManifest, root = dir('body-')) {
  const r = new OpenSocietyRuntime(root, manifest);
  clean.push(() => r.close());
  const ids = manifest.residents.map((x) => x.id);
  let n = 0;
  const call = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    r.beginTurn(actor);
    const v = r.invoke(actor, { name, arguments: args, requestId: `b${++n}` });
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
      const v = r.advanceTime(Math.min(86_400_000, at - r.state.world.clock.now), `a-${at}-${++n}`);
      expect(v.ok, v.error).toBe(true);
    }
  };
  const nextBoundary = () => {
    const now = r.state.world.clock.now;
    const times = [
      ...Object.values(r.state.residents).map((x) => x.nextWakeAt),
      ...Object.values(r.state.world.activityTimeByAgent).map((x) => x.availableAt),
      ...Object.values(r.state.world.publicTransit?.rides ?? {}).map((x) => x.departureAt),
      ...Object.values(r.state.world.transitByAgent ?? {}).map((x) => x.arrivesAt),
      ...(r.state.world.publicTransit ? [r.state.world.publicTransit.nextAt ?? Infinity] : []),
    ].filter((at) => at > now);
    return times.length ? Math.min(...times) : Number.POSITIVE_INFINITY;
  };
  const run = (steps = 20) => {
    for (let i = 0; i < steps; i++) {
      const at = nextBoundary();
      if (!Number.isFinite(at)) break;
      advanceTo(at);
    }
  };
  const body = (actor: string) => r.state.residents[actor]?.body?.intent;
  return { r, root, ids, call, ok, advanceTo, nextBoundary, run, body };
}

const plan = (over: Record<string, unknown> = {}) => ({
  note: 'test intent',
  validUntil: 10_000_000_000,
  legs: [{ kind: 'go', to: 'market', travel: { mode: 'walk' } }],
  ...over,
});

test('incomplete intents list every missing required field at once', () => {
  const t = open(manifestFor());
  const a = t.ids[0]!;
  const result = t.call(a, 'body.plan', {
    note: 'x',
    validUntil: t.r.state.world.clock.now + 3_600_000,
    legs: [
      { kind: 'go' },
      { kind: 'buy-counter', quantity: 1 },
      { kind: 'sell-outside', commodity: 'Wheat', quantity: 1 },
      { kind: 'work', until: t.r.state.world.clock.now + 1000 },
    ],
  });
  expect(result.ok).toBe(false);
  expect(result.error).toBe('body-intent-incomplete');
  const missing = (result.data as { missing: string[] }).missing;
  expect(missing).toEqual(
    expect.arrayContaining([
      'legs[0].to',
      'legs[0].travel',
      'legs[1].offerId',
      'legs[1].offerRevision',
      'legs[1].maxTotal',
      'legs[2].minCurrencyOut',
    ]),
  );
});

test('every leg kind reports all of its missing required fields at once', () => {
  const t = open(manifestFor());
  const a = t.ids[0]!;
  const cases: [Record<string, unknown>, string[]][] = [
    [{ kind: 'go' }, ['legs[0].to', 'legs[0].travel']],
    [{ kind: 'fetch' }, ['legs[0].stockId', 'legs[0].commodity', 'legs[0].quantity']],
    [{ kind: 'stash' }, ['legs[0].commodity', 'legs[0].quantity']],
    [{ kind: 'sell-outside' }, ['legs[0].commodity', 'legs[0].quantity', 'legs[0].minCurrencyOut']],
    [{ kind: 'buy-outside' }, ['legs[0].commodity', 'legs[0].quantity', 'legs[0].maxCurrencyIn']],
    [
      { kind: 'buy-counter' },
      ['legs[0].offerId', 'legs[0].offerRevision', 'legs[0].quantity', 'legs[0].maxTotal'],
    ],
    [{ kind: 'deliver' }, ['legs[0].orderId', 'legs[0].orderRevision']],
    [{ kind: 'give' }, ['legs[0].to', 'legs[0].commodity', 'legs[0].quantity']],
    [{ kind: 'eat' }, ['legs[0].commodity', 'legs[0].quantity']],
    [{ kind: 'sleep' }, ['legs[0].until']],
    [{ kind: 'work' }, ['legs[0].occupationName', 'legs[0].until']],
    [{ kind: 'study' }, ['legs[0].until']],
    [{ kind: 'gather' }, ['legs[0].sourceId', 'legs[0].forSeconds']],
    [{ kind: 'produce' }, ['legs[0].productionId']],
    [{ kind: 'raw' }, ['legs[0].step']],
  ];
  for (const [leg, missing] of cases) {
    const result = t.call(a, 'body.plan', {
      note: 'missing',
      validUntil: t.r.state.world.clock.now + 3_600_000,
      legs: [leg],
    });
    expect(result.error, JSON.stringify(leg)).toBe('body-intent-incomplete');
    expect((result.data as { missing: string[] }).missing, JSON.stringify(leg)).toEqual(
      expect.arrayContaining(missing),
    );
  }
});

test('validUntil must be future and within the lifetime; expiry between steps stops before the next step', () => {
  const t = open(manifestFor());
  const a = t.ids[0]!;
  t.advanceTo(1_000);
  const now = t.r.state.world.clock.now;
  expect(t.call(a, 'body.plan', plan({ validUntil: now })).error).toBe('body-intent-invalid');
  expect(t.call(a, 'body.plan', plan({ validUntil: now + 3 * 86_400_000 })).error).toBe(
    'body-intent-invalid',
  );
  const ok = t.call(a, 'body.plan', {
    note: 'expires on the way',
    validUntil: now + 240_000,
    legs: [
      { kind: 'go', to: 'market', travel: { mode: 'walk' } },
      { kind: 'go', to: 'workshop', travel: { mode: 'walk' } },
    ],
  });
  expect(ok.ok, ok.error).toBe(true);
  t.run();
  const intent = t.body(a)!;
  expect(intent.status).toBe('stopped');
  expect(intent.stop?.reason).toBe('expired');
  expect(t.r.state.world.agents[a]!.locationId).toBe('market');
});

test('a walk leg longer than maxWalkLegMs is refused before anything is committed', () => {
  const short = {
    version: 'resident-body-v1',
    maxLegs: 12,
    maxIntentLifetimeMs: 2 * 86_400_000,
    maxWalkLegMs: 60_000,
  };
  const m = manifestFor({ body: short });
  if (m.policy.body === undefined) throw new Error('body policy missing');
  const t = open(m);
  const a = t.ids[0]!;
  const result = t.call(
    a,
    'body.plan',
    plan({ validUntil: t.r.state.world.clock.now + 3_600_000 }),
  );
  expect(result.error).toBe('walk-leg-exceeds-checkpoint-bound');
  expect((result.data as { maxWalkLegMs: number }).maxWalkLegMs).toBe(60_000);
});

test('transit in a one-district town is refused with the town fact', () => {
  const t = open(manifestFor());
  const a = t.ids[0]!;
  const result = t.call(
    a,
    'body.plan',
    plan({
      validUntil: t.r.state.world.clock.now + 3_600_000,
      legs: [
        {
          kind: 'go',
          to: 'market',
          travel: { mode: 'transit', maxFare: 5, ifUnavailable: 'stop' },
        },
      ],
    }),
  );
  expect(result.error).toBe('transit-not-in-this-town');
});

test('preview compiles without committing and an active intent cannot be replaced silently', () => {
  const t = open(manifestFor());
  const a = t.ids[0]!;
  const before = digest(t.r.state.world);
  const preview = t.call(
    a,
    'body.preview',
    plan({ validUntil: t.r.state.world.clock.now + 3_600_000 }),
  );
  expect(preview.ok, preview.error).toBe(true);
  expect(digest(t.r.state.world)).toBe(before);
  expect(t.body(a)).toBeUndefined();
  expect(
    t.call(a, 'body.plan', plan({ validUntil: t.r.state.world.clock.now + 3_600_000 })).ok,
  ).toBe(true);
  const second = t.call(
    a,
    'body.plan',
    plan({ validUntil: t.r.state.world.clock.now + 3_600_000 }),
  );
  expect(second.error).toBe('body-intent-active');
});

test('retrying the same body.plan returns the journaled result and makes no second intent', () => {
  const t = open(manifestFor());
  const a = t.ids[0]!;
  t.r.beginTurn(a);
  const args = plan({ validUntil: t.r.state.world.clock.now + 3_600_000 });
  const first = t.r.invoke(a, { name: 'body.plan', arguments: args, requestId: 'same-plan' });
  const second = t.r.invoke(a, { name: 'body.plan', arguments: args, requestId: 'same-plan' });
  expect(first.ok).toBe(true);
  expect(second).toEqual(first);
  expect(t.body(a)?.id).toBe((first.data as { intent: BodyIntent }).intent.id);
  t.r.finishTurn(a, { summary: 'test' });
});

test('fetch checks personal control and stock quantity; a control transfer stops at the guard', () => {
  const t = open(manifestFor());
  const a = t.ids[0]!;
  t.ok(a, 'stocks.create', { id: 'shed', locationId: 'workshop' });
  t.ok(a, 'stocks.deposit', { id: 'shed', items: { Wheat: 4 } });
  const submitted = t.call(a, 'body.plan', {
    note: '取货',
    validUntil: t.r.state.world.clock.now + 3_600_000,
    legs: [{ kind: 'fetch', stockId: 'shed', commodity: 'Wheat', quantity: 2 }],
  });
  expect(submitted.ok, submitted.error).toBe(true);
  expect(t.body(a)?.status).toBe('completed');
  expect(t.r.state.world.materials!.stocks['shed']!.inventory['Wheat']).toBe(2);
  expect(t.r.state.world.agents[a]!.inventory['Wheat']).toBe(4);
  // A second intent over the same stock still binds no revision until the step runs.
  const intent = t.body(a)!;
  const guard = checkLegTerms(
    t.r.state,
    a,
    intent.legs[0]!,
    intent.bound[0] ?? null,
    t.r.state.world.clock.now,
    t.r.state.world.clock.now + 1000,
    { maxWalkLegMs: 3_600_000 },
  );
  expect(guard.ok).toBe(true);
});

test('a counter restock is not a new term, but a withdrawal and unaffordable total stop the buy', () => {
  const restock = open(manifestFor({ market: true, at: 'market' }));
  const [ra, rb] = restock.ids as [string, string, string, string];
  restock.ok(rb, 'offers.publish', {
    id: 'counter',
    commodity: 'Wheat',
    description: '小麦',
    unitPrice: 2,
    maxQuantity: 5,
    placeId: 'market',
    counter: true,
    shelf: 2,
  });
  restock.r.beginTurn(ra);
  const planRequest = restock.r.invoke(ra, {
    name: 'body.plan',
    arguments: {
      note: '买',
      validUntil: restock.r.state.world.clock.now + 3_600_000,
      legs: [
        {
          kind: 'buy-counter',
          offerId: 'counter',
          offerRevision: restock.r.state.world.residentCommerce!.offers['counter']!.revision,
          quantity: 1,
          maxTotal: 5,
        },
      ],
    },
    requestId: 'counter-plan',
  });
  expect(planRequest.ok, planRequest.error).toBe(true);
  restock.call(rb, 'offers.restock', { id: 'counter', quantity: 1 });
  restock.r.finishTurn(ra, { summary: 'test' });
  expect(restock.body(ra)?.status).toBe('completed');

  const withdrawn = open(manifestFor({ market: true, at: 'market' }));
  const [wa, wb] = withdrawn.ids as [string, string, string, string];
  withdrawn.ok(wb, 'offers.publish', {
    id: 'counter',
    commodity: 'Wheat',
    description: '小麦',
    unitPrice: 2,
    maxQuantity: 5,
    placeId: 'market',
    counter: true,
    shelf: 2,
  });
  withdrawn.r.beginTurn(wa);
  withdrawn.r.invoke(wa, {
    name: 'body.plan',
    arguments: {
      note: '买',
      validUntil: withdrawn.r.state.world.clock.now + 3_600_000,
      legs: [
        {
          kind: 'buy-counter',
          offerId: 'counter',
          offerRevision: withdrawn.r.state.world.residentCommerce!.offers['counter']!.revision,
          quantity: 1,
          maxTotal: 5,
        },
      ],
    },
    requestId: 'counter-plan',
  });
  withdrawn.call(wb, 'offers.withdraw', {
    id: 'counter',
    expectedRevision: withdrawn.r.state.world.residentCommerce!.offers['counter']!.revision,
  });
  withdrawn.r.finishTurn(wa, { summary: 'test' });
  expect(withdrawn.body(wa)?.status).toBe('stopped');
  expect(withdrawn.body(wa)?.stop?.reason).toBe('state-drifted');

  const expensive = open(manifestFor({ market: true, at: 'market' }));
  const [ea, eb] = expensive.ids as [string, string, string, string];
  expensive.ok(eb, 'offers.publish', {
    id: 'counter',
    commodity: 'Wheat',
    description: '小麦',
    unitPrice: 1_000_000,
    maxQuantity: 1,
    placeId: 'market',
    counter: true,
    shelf: 1,
  });
  const refused = expensive.call(ea, 'body.plan', {
    note: '买不起',
    validUntil: expensive.r.state.world.clock.now + 3_600_000,
    legs: [
      {
        kind: 'buy-counter',
        offerId: 'counter',
        offerRevision: expensive.r.state.world.residentCommerce!.offers['counter']!.revision,
        quantity: 1,
        maxTotal: 2_000_000,
      },
    ],
  });
  expect(refused.error).toBe('insufficient-funds');
});

test('the guard refuses a stock whose control moved or whose quantity fell short', () => {
  const t = open(manifestFor());
  const [a, b] = t.ids as [string, string, string, string];
  t.ok(a, 'stocks.create', { id: 'shed', locationId: 'workshop' });
  t.ok(a, 'stocks.deposit', { id: 'shed', items: { Wheat: 3 } });
  const preview = t.call(a, 'body.preview', {
    note: '取货',
    validUntil: t.r.state.world.clock.now + 3_600_000,
    legs: [{ kind: 'fetch', stockId: 'shed', commodity: 'Wheat', quantity: 2 }],
  });
  expect(preview.ok, preview.error).toBe(true);
  const leg = (preview.data as { legs: { bound: BodyIntent['bound'][number] }[] }).legs[0]!;
  const intentLeg = { kind: 'fetch' as const, stockId: 'shed', commodity: 'Wheat', quantity: 2 };
  // Shortage: what the stock holds now is below the bound quantity.
  const short = structuredClone(t.r.state);
  const shortStocks = short.world.materials!.stocks as Record<string, unknown>;
  shortStocks['shed'] = {
    ...(short.world.materials!.stocks['shed'] as object),
    inventory: { Wheat: 1 },
  };
  expect(
    checkLegTerms(
      short,
      a,
      intentLeg,
      leg.bound,
      short.world.clock.now,
      short.world.clock.now + 1000,
      { maxWalkLegMs: 3_600_000 },
    ),
  ).toMatchObject({ ok: false, reason: 'out-of-stock' });
  // Control moved: the stock is no longer personally controlled by the resident.
  const stock = t.r.state.world.materials!.stocks['shed']!;
  t.ok(a, 'stocks.offer', {
    id: 'shed',
    expectedRevision: stock.revision,
    expectedControlVersion: stock.control.version,
    targetKind: 'resident',
    targetId: b,
    expiresAt: t.r.state.world.clock.now + 3_600_000,
    terms: '交给另一个人保管',
  });
  t.ok(b, 'stocks.accept', {
    id: 'shed',
    expectedRevision: t.r.state.world.materials!.stocks['shed']!.revision,
    expectedControlVersion: t.r.state.world.materials!.stocks['shed']!.control.version,
  });
  expect(
    checkLegTerms(
      t.r.state,
      a,
      intentLeg,
      leg.bound,
      t.r.state.world.clock.now,
      t.r.state.world.clock.now + 1000,
      { maxWalkLegMs: 3_600_000 },
    ),
  ).toMatchObject({ ok: false, reason: 'state-drifted' });
});

test('a counter offer binds unit price and revision; a changed term is refused by the guard', () => {
  const m = manifestFor({ market: true, at: 'market' });
  const t = open(m);
  const [a, b] = t.ids as [string, string, string, string];
  t.ok(b, 'offers.publish', {
    id: 'counter',
    commodity: 'Wheat',
    description: '小麦',
    unitPrice: 2,
    maxQuantity: 5,
    placeId: 'market',
    counter: true,
    shelf: 3,
  });
  const offer = t.r.state.world.residentCommerce!.offers['counter']!;
  const submitted = t.call(a, 'body.plan', {
    note: '买',
    validUntil: t.r.state.world.clock.now + 3_600_000,
    legs: [
      {
        kind: 'buy-counter',
        offerId: 'counter',
        offerRevision: offer.revision,
        quantity: 1,
        maxTotal: 5,
      },
    ],
  });
  expect(submitted.ok, submitted.error).toBe(true);
  expect(t.body(a)?.status).toBe('completed');
  expect(t.r.state.world.residentCommerce!.offers['counter']!.shelf).toBe(2);
  const intent = t.body(a)!;
  const assembly = intent.legs[0]!;
  const bound = intent.bound[0] ?? null;
  if (bound === null) throw new Error('counter terms not bound');
  const changed = {
    ...bound,
    exact: { ...bound.exact, unitPrice: 3 },
  };
  const refused = checkLegTerms(
    t.r.state,
    a,
    assembly,
    changed,
    t.r.state.world.clock.now,
    t.r.state.world.clock.now + 1000,
    { maxWalkLegMs: 3_600_000 },
  );
  expect(refused).toMatchObject({ ok: false, reason: 'terms-changed' });
  expect(
    (refused as unknown as { facts: { changed: { field: string }[] } }).facts.changed[0]?.field,
  ).toBe('unitPrice');
});

test('a sale below the resident floor is refused by the world and stops the chain', () => {
  const t = open(manifestFor({ at: 'market', inventory: { Wheat: 2 } }));
  const a = t.ids[0]!;
  const balance = t.r.state.world.agents[a]!.balance;
  expect(
    t.call(a, 'body.plan', {
      note: '卖',
      validUntil: t.r.state.world.clock.now + 3_600_000,
      legs: [{ kind: 'sell-outside', commodity: 'Wheat', quantity: 1, minCurrencyOut: 1_000_000 }],
    }).ok,
  ).toBe(true);
  t.run();
  expect(t.body(a)?.status).toBe('stopped');
  expect(t.body(a)?.stop?.reason).toBe('price-out-of-bounds');
  expect(t.r.state.world.agents[a]!.inventory['Wheat']).toBe(2);
  expect(t.r.state.world.agents[a]!.balance).toBeCloseTo(balance, 6);
});

test('a paid order cancelled after binding is refused as changed terms', () => {
  const t = open(manifestFor({ market: true, at: 'market' }));
  const [a, b] = t.ids as [string, string, string, string];
  t.ok(a, 'offers.publish', {
    id: 'offer',
    commodity: 'Wheat',
    description: '小麦',
    unitPrice: 2,
    maxQuantity: 5,
    placeId: 'market',
  });
  const offer = t.r.state.world.residentCommerce!.offers['offer']!;
  t.ok(b, 'orders.create', {
    id: 'order',
    offerId: 'offer',
    offerRevision: offer.revision,
    quantity: 1,
  });
  t.ok(a, 'orders.accept', {
    id: 'order',
    expectedRevision: t.r.state.world.residentCommerce!.orders['order']!.revision,
  });
  t.ok(b, 'orders.pay', {
    id: 'order',
    expectedRevision: t.r.state.world.residentCommerce!.orders['order']!.revision,
  });
  t.r.beginTurn(a);
  t.r.invoke(a, {
    name: 'body.plan',
    arguments: {
      note: '交付',
      validUntil: t.r.state.world.clock.now + 3_600_000,
      legs: [
        {
          kind: 'deliver',
          orderId: 'order',
          orderRevision: t.r.state.world.residentCommerce!.orders['order']!.revision,
        },
      ],
    },
    requestId: 'deliver-plan',
  });
  t.ok(b, 'orders.cancel', {
    id: 'order',
    expectedRevision: t.r.state.world.residentCommerce!.orders['order']!.revision,
  });
  t.r.finishTurn(a, { summary: 'test' });
  expect(t.body(a)?.status).toBe('stopped');
  expect(t.body(a)?.stop?.reason).toBe('terms-changed');
});

test('a paid order binds status and follows a revision-only change', () => {
  const m = manifestFor({ market: true, at: 'market' });
  const t = open(m);
  const [a, b] = t.ids as [string, string, string, string];
  t.ok(a, 'offers.publish', {
    id: 'offer',
    commodity: 'Wheat',
    description: '小麦',
    unitPrice: 2,
    maxQuantity: 5,
    placeId: 'market',
  });
  const offer = t.r.state.world.residentCommerce!.offers['offer']!;
  t.ok(b, 'orders.create', {
    id: 'order',
    offerId: 'offer',
    offerRevision: offer.revision,
    quantity: 1,
  });
  t.ok(a, 'orders.accept', {
    id: 'order',
    expectedRevision: t.r.state.world.residentCommerce!.orders['order']!.revision,
  });
  t.ok(b, 'orders.pay', {
    id: 'order',
    expectedRevision: t.r.state.world.residentCommerce!.orders['order']!.revision,
  });
  const order = t.r.state.world.residentCommerce!.orders['order']!;
  const submitted = t.call(a, 'body.plan', {
    note: '交付小麦',
    validUntil: t.r.state.world.clock.now + 3_600_000,
    legs: [{ kind: 'deliver', orderId: 'order', orderRevision: order.revision }],
  });
  expect(submitted.ok, submitted.error).toBe(true);
  expect(t.body(a)?.status).toBe('completed');
  expect(t.r.state.world.residentCommerce!.orders['order']!.status).toBe('delivered');
});

test('a time leg is checked before every step: an expired binding stops without acting', () => {
  const t = open(manifestFor());
  const a = t.ids[0]!;
  const intent = t.body(a);
  void intent;
  const submitted = t.call(a, 'body.plan', {
    note: '起床',
    validUntil: t.r.state.world.clock.now + 3_600_000,
    legs: [{ kind: 'sleep', until: t.r.state.world.clock.now + 600_000 }],
  });
  expect(submitted.ok, submitted.error).toBe(true);
  const intentNow = t.body(a)!;
  const guard = checkLegTerms(
    t.r.state,
    a,
    intentNow.legs[0]!,
    intentNow.bound[0] ?? null,
    t.r.state.world.clock.now + 700_000,
    t.r.state.world.clock.now + 3_600_000,
    { maxWalkLegMs: 3_600_000 },
  );
  expect(guard).toMatchObject({ ok: false, reason: 'expired' });
});

test('the schedule.plan adapter compiles raw legs through the same executor', () => {
  const t = open(manifestFor());
  const a = t.ids[0]!;
  t.ok(a, 'schedule.plan', {
    id: 'sched',
    note: '去市场',
    steps: ['town travel go --target-location-id market'],
  });
  expect(t.body(a)?.origin).toEqual({ kind: 'schedule-plan' });
  t.run();
  expect(t.body(a)?.status).toBe('completed');
  expect(t.r.state.world.agents[a]!.locationId).toBe('market');
});

test('crash after prepared and after invoke both recover to the same world with no request conflict', () => {
  const m = manifestFor();
  const a = m.residents[0]!.id;
  const control = open(m);
  control.call(a, 'body.plan', {
    note: 'x',
    validUntil: control.r.state.world.clock.now + 3_600_000,
    legs: [{ kind: 'go', to: 'market', travel: { mode: 'walk' } }],
  });
  control.run();
  const expected = digest(control.r.state.world);

  // (a) crash after body.prepared, before the step's invoke.
  const before = open(m);
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const realInvoke = OpenSocietyRuntime.prototype.invoke;
  vi.spyOn(OpenSocietyRuntime.prototype, 'invoke').mockImplementation(function (
    this: OpenSocietyRuntime,
    actorId,
    request,
    options,
  ) {
    if (options?.body) throw new Error('simulated-crash-before-invoke');
    return realInvoke.call(this, actorId, request, options);
  });
  expect(() =>
    before.call(a, 'body.plan', {
      note: 'x',
      validUntil: before.r.state.world.clock.now + 3_600_000,
      legs: [{ kind: 'go', to: 'market', travel: { mode: 'walk' } }],
    }),
  ).toThrow('simulated-crash-before-invoke');
  expect(before.body(a)?.pending).toBeDefined();
  vi.restoreAllMocks();
  before.r.runDueBody();
  before.run();
  expect(digest(before.r.state.world)).toBe(expected);

  // (b) crash after the step's invoke committed, before body.progressed.
  const after = open(m);
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const real = OpenSocietyRuntime.prototype.invoke;
  let bodyCalls = 0;
  const spy = vi.spyOn(OpenSocietyRuntime.prototype, 'invoke').mockImplementation(function (
    this: OpenSocietyRuntime,
    actorId,
    request,
    options,
  ) {
    const result = real.call(this, actorId, request, options);
    if (options?.body && ++bodyCalls === 1) throw new Error('simulated-crash-after-invoke');
    return result;
  });
  expect(() =>
    after.call(a, 'body.plan', {
      note: 'x',
      validUntil: after.r.state.world.clock.now + 3_600_000,
      legs: [{ kind: 'go', to: 'market', travel: { mode: 'walk' } }],
    }),
  ).toThrow('simulated-crash-after-invoke');
  expect(after.body(a)?.pending).toBeDefined();
  spy.mockRestore();
  after.advanceTo(after.nextBoundary());
  after.r.runDueBody();
  after.run();
  expect(digest(after.r.state.world)).toBe(expected);
});

test('closing and reopening replays the same state', () => {
  const m = manifestFor();
  const a = m.residents[0]!.id;
  const t = open(m);
  t.ok(a, 'body.plan', {
    id: 'reuse',
    note: 'x',
    validUntil: t.r.state.world.clock.now + 3_600_000,
    legs: [{ kind: 'go', to: 'market', travel: { mode: 'walk' } }],
  });
  t.run();
  const live = digest(t.r.state);
  t.r.close();
  const copy = dir('body-replay-');
  cpSync(t.root, copy, { recursive: true });
  rmSync(join(copy, 'journal-snapshots'), { recursive: true, force: true });
  rmSync(join(copy, 'journal-index.bin'), { force: true });
  const replayed = new OpenSocietyJournal(copy);
  clean.push(() => replayed.close());
  expect(digest(replayed.state)).toBe(live);
});

test('the same intent id under a new createdRevision gets new request ids', () => {
  const m = manifestFor();
  const a = m.residents[0]!.id;
  const t = open(m);
  t.ok(a, 'body.plan', {
    id: 'reuse',
    note: 'x',
    validUntil: t.r.state.world.clock.now + 3_600_000,
    legs: [{ kind: 'go', to: 'market', travel: { mode: 'walk' } }],
  });
  t.run();
  const firstRevision = t.body(a)!.createdRevision;
  t.ok(a, 'body.plan', {
    id: 'reuse',
    note: 'again',
    validUntil: t.r.state.world.clock.now + 3_600_000,
    legs: [{ kind: 'go', to: 'workshop', travel: { mode: 'walk' } }],
  });
  expect(t.body(a)?.id).toBe('reuse');
  expect(t.body(a)?.createdRevision).not.toBe(firstRevision);
});

test('transit chain, waiting cancel, and riding stop', () => {
  const t = open(manifestFor({ districts: 2, at: 'residential-block', inventory: {} }));
  const a = t.ids[0]!;
  t.ok(a, 'body.plan', {
    note: '去二区',
    validUntil: t.r.state.world.clock.now + 86_400_000,
    legs: [
      {
        kind: 'go',
        to: 'town-square-d02',
        travel: { mode: 'transit', maxFare: 10, ifUnavailable: 'stop' },
      },
    ],
  });
  t.run();
  const intent = t.body(a)!;
  expect(intent.status, JSON.stringify(intent.stop ?? null)).toBe('completed');
  expect(t.r.state.world.agents[a]!.locationId).toBe('town-square-d02');

  // Waiting cancellation releases the seat and the reserved time.
  const cancel = open(manifestFor({ districts: 2, at: 'town-square', inventory: {} }));
  const c = cancel.ids[0]!;
  cancel.ok(c, 'body.plan', {
    note: '坐车',
    validUntil: cancel.r.state.world.clock.now + 86_400_000,
    legs: [
      {
        kind: 'go',
        to: 'town-square-d02',
        travel: { mode: 'transit', maxFare: 10, ifUnavailable: 'stop' },
      },
    ],
  });
  cancel.advanceTo(cancel.nextBoundary());
  const ride = cancel.r.state.world.publicTransit!.rides[c]!;
  const balance = cancel.r.state.world.agents[c]!.balance;
  expect(cancel.call(c, 'body.stop', {}).ok).toBe(true);
  expect(cancel.r.state.world.publicTransit!.rides[c]).toBeUndefined();
  expect(cancel.r.state.world.agents[c]!.balance).toBeCloseTo(balance + ride.fare, 6);
  expect(cancel.r.state.world.activityTimeByAgent[c]!.availableAt).toBe(
    cancel.r.state.world.clock.now,
  );
  expect(cancel.r.state.world.publicTransit!.stats).not.toHaveProperty('ridesCancelled');
  expect(cancel.body(c)?.status).toBe('exited');
});

test('a rider already aboard cannot cancel and gets off at the stop', () => {
  const t = open(manifestFor({ districts: 2, at: 'town-square', inventory: {} }));
  const a = t.ids[0]!;
  t.ok(a, 'body.plan', {
    note: '坐车',
    validUntil: t.r.state.world.clock.now + 86_400_000,
    legs: [
      {
        kind: 'go',
        to: 'town-square-d02',
        travel: { mode: 'transit', maxFare: 10, ifUnavailable: 'stop' },
      },
    ],
  });
  const departureAt = t.r.state.world.publicTransit!.rides[a]!.departureAt;
  t.advanceTo(departureAt);
  expect(t.r.state.world.transitByAgent?.[a]?.reason).toBe('public-transit');
  expect(t.call(a, 'transit.cancel', {}).error).toBe('transit-riding');
  expect(t.call(a, 'body.stop', {}).ok).toBe(true);
  expect(t.body(a)?.status).toBe('active');
  expect(t.body(a)?.stopAfterCurrent).toBe('exit');
  t.run();
  expect(t.body(a)?.status).toBe('exited');
  expect(t.r.state.world.agents[a]!.locationId).toBe('town-square-d02');
});

function setTransit(t: ReturnType<typeof open>, terms: Record<string, unknown>) {
  const gov = t.r.state.world.publicGovernance!.authority;
  const id = `set-transit-${Math.round(t.r.state.world.clock.now)}-${gov.proposals ? Object.keys(gov.proposals).length : 0}`;
  const proposer = t.ids[t.ids.length - 1]!;
  t.ok(proposer, 'governance.propose', {
    id,
    text: '设定公交条款',
    action: {
      kind: 'set-transit',
      expectedRevision: t.r.state.world.publicTransit!.current.revision,
      terms: { ...t.r.state.world.publicTransit!.current.terms, ...terms },
    },
    closesAt: t.r.state.world.clock.now + gov.procedure.minimumVotingMs,
    expectedProcedureRevision: gov.procedureRevision,
  });
  const revision = () => t.r.state.world.publicGovernance!.authority.proposals[id]!.revision;
  for (const voter of t.ids.slice(0, gov.procedure.minimumYes))
    t.ok(voter, 'governance.vote', { id, expectedRevision: revision(), choice: 'yes' });
  t.advanceTo(t.r.state.world.clock.now + gov.procedure.minimumVotingMs);
  t.ok(t.ids[1]!, 'governance.close', { id, expectedRevision: revision() });
  t.ok(t.ids[0]!, 'governance.execute', { id, expectedRevision: revision() });
}

function transitPlan(validUntil: number) {
  return {
    note: '坐车',
    validUntil,
    legs: [
      {
        kind: 'go' as const,
        to: 'town-square-d02',
        travel: { mode: 'transit' as const, maxFare: 10, ifUnavailable: 'stop' as const },
      },
    ],
  };
}

test('seats full, suspended service and a fare above the bound stop the chain with facts', () => {
  const full = open(manifestFor({ districts: 2, at: 'town-square', inventory: {}, count: 5 }));
  setTransit(full, { seats: 1 });
  for (const id of full.ids.slice(1, 5))
    expect(full.call(id, 'transit.ride', { toStopId: 'town-square-d02' }).ok).toBe(true);
  const planResult = full.call(
    full.ids[0]!,
    'body.plan',
    transitPlan(full.r.state.world.clock.now + 86_400_000),
  );
  expect(planResult.ok, planResult.error).toBe(true);
  full.run();
  expect(full.body(full.ids[0]!)?.stop?.reason, JSON.stringify(full.body(full.ids[0]!)?.stop)).toBe(
    'seats-full',
  );

  const suspended = open(manifestFor({ districts: 2, at: 'town-square', inventory: {} }));
  setTransit(suspended, { headwayMinutes: 0 });
  expect(
    suspended.call(
      suspended.ids[0]!,
      'body.plan',
      transitPlan(suspended.r.state.world.clock.now + 86_400_000),
    ).ok,
  ).toBe(true);
  suspended.run();
  expect(suspended.body(suspended.ids[0]!)?.stop?.reason).toBe('service-suspended');

  const pricey = open(manifestFor({ districts: 2, at: 'town-square', inventory: {} }));
  setTransit(pricey, { fare: 12 });
  expect(
    pricey.call(
      pricey.ids[0]!,
      'body.plan',
      transitPlan(pricey.r.state.world.clock.now + 86_400_000),
    ).ok,
  ).toBe(true);
  pricey.run();
  expect(pricey.body(pricey.ids[0]!)?.stop?.reason).toBe('price-out-of-bounds');
});

test('the activity stage timeline runs leaving, walking, waiting, riding, walking, idle', () => {
  const t = open(manifestFor({ districts: 2, at: 'residential-block', inventory: {} }));
  const a = t.ids[0]!;
  t.r.beginTurn(a);
  t.r.invoke(a, {
    name: 'body.plan',
    arguments: {
      note: '到工坊',
      validUntil: t.r.state.world.clock.now + 86_400_000,
      legs: [
        {
          kind: 'go',
          to: 'workshop',
          travel: { mode: 'transit', maxFare: 10, ifUnavailable: 'stop' },
        },
      ],
    },
    requestId: 'stage-plan',
  });
  expect(residentActivityStage(t.r.state, a).stage).toBe('leaving');
  t.r.finishTurn(a, { summary: 'test' });
  expect(residentActivityStage(t.r.state, a).stage).toBe('walking');
  const seen = new Set<string>(['leaving', residentActivityStage(t.r.state, a).stage]);
  for (let i = 0; i < 20; i++) {
    const at = t.nextBoundary();
    if (!Number.isFinite(at)) break;
    t.advanceTo(at);
    seen.add(residentActivityStage(t.r.state, a).stage);
    if (t.body(a)?.status !== 'active') break;
  }
  expect([...seen]).toEqual(
    expect.arrayContaining(['leaving', 'walking', 'waiting-transit', 'riding']),
  );
  expect(t.body(a)?.status).toBe('completed');
  expect(residentActivityStage(t.r.state, a).stage).toBe('idle');
});

test('ifUnavailable: walk takes over when every departure is full', () => {
  const t = open(manifestFor({ districts: 2, at: 'town-square', inventory: {}, count: 5 }));
  setTransit(t, { seats: 1 });
  for (const id of t.ids.slice(1, 5))
    expect(t.call(id, 'transit.ride', { toStopId: 'town-square-d02' }).ok).toBe(true);
  const a = t.ids[0]!;
  expect(
    t.call(a, 'body.plan', {
      note: '走也要去',
      validUntil: t.r.state.world.clock.now + 86_400_000,
      legs: [
        {
          kind: 'go',
          to: 'town-square-d02',
          travel: { mode: 'transit', maxFare: 10, ifUnavailable: 'walk' },
        },
      ],
    }).ok,
  ).toBe(true);
  t.run();
  expect(t.body(a)?.status).toBe('completed');
  expect(t.r.state.world.agents[a]!.locationId).toBe('town-square-d02');
  const ownBookings = t.r.journal.commits
    .flatMap((c) => c.worldEvents ?? [])
    .filter((e) => e.type === 'PublicTransitRideBooked' && e.payload.ride.riderId === a);
  expect(ownBookings).toHaveLength(0);
});

test('a restart after a progressed step continues without a second effect', () => {
  const m = manifestFor();
  const a = m.residents[0]!.id;
  const control = open(m);
  control.ok(a, 'body.plan', {
    note: '两站',
    validUntil: control.r.state.world.clock.now + 3_600_000,
    legs: [
      { kind: 'go', to: 'market', travel: { mode: 'walk' } },
      { kind: 'go', to: 'residential-block', travel: { mode: 'walk' } },
    ],
  });
  control.run();
  const expected = digest(control.r.state.world);

  const part = open(m);
  part.ok(a, 'body.plan', {
    note: '两站',
    validUntil: part.r.state.world.clock.now + 3_600_000,
    legs: [
      { kind: 'go', to: 'market', travel: { mode: 'walk' } },
      { kind: 'go', to: 'residential-block', travel: { mode: 'walk' } },
    ],
  });
  part.advanceTo(part.nextBoundary());
  expect(part.body(a)?.leg).toBe(1);
  const root = part.root;
  const manifest = part.r.manifest;
  part.r.close();
  const again = new OpenSocietyRuntime(root, manifest);
  clean.push(() => again.close());
  again.runDueBody();
  for (let i = 0; i < 10; i++) {
    const now = again.state.world.clock.now;
    const times = [
      ...Object.values(again.state.residents).map((x) => x.nextWakeAt),
      ...Object.values(again.state.world.activityTimeByAgent).map((x) => x.availableAt),
      ...Object.values(again.state.world.transitByAgent ?? {}).map((x) => x.arrivesAt),
    ].filter((at) => at > now);
    if (!times.length) break;
    expect(again.advanceTime(Math.min(...times) - now, `resume-${i}`).ok).toBe(true);
  }
  expect(digest(again.state.world)).toBe(expected);
});

test('a departure the town cannot pay is cancelled and the chain stops at the origin', () => {
  const t = open(manifestFor({ districts: 2, at: 'town-square', inventory: {}, treasury: 0 }));
  const a = t.ids[0]!;
  const balance = t.r.state.world.agents[a]!.balance;
  expect(t.call(a, 'body.plan', transitPlan(t.r.state.world.clock.now + 86_400_000)).ok).toBe(true);
  t.run();
  const intent = t.body(a)!;
  expect(intent.status).toBe('stopped');
  expect(intent.stop?.reason).toBe('departure-cancelled');
  expect(t.r.state.world.agents[a]!.locationId).toBe('town-square');
  expect(t.r.state.world.publicTransit!.escrow).toBe(0);
  expect(t.r.state.world.agents[a]!.balance).toBeCloseTo(balance, 6);
});

test('body.stop sleeps only as long as the resident asked and releases the session at once', () => {
  const t = open(manifestFor());
  const a = t.ids[0]!;
  t.ok(a, 'body.plan', {
    note: '小睡',
    validUntil: t.r.state.world.clock.now + 3_600_000,
    legs: [{ kind: 'sleep', until: t.r.state.world.clock.now + 600_000 }],
  });
  const now = t.r.state.world.clock.now;
  expect(t.r.state.world.residentRest?.activeByActor[a]).toBeDefined();
  const stopped = t.call(a, 'body.stop', {});
  expect(stopped.ok, stopped.error).toBe(true);
  expect(t.r.state.world.residentRest?.activeByActor[a]).toBeUndefined();
  expect(t.r.state.world.activityTimeByAgent[a]?.availableAt ?? 0).toBeLessThanOrEqual(
    t.r.state.world.clock.now,
  );
  expect(t.body(a)?.status).toBe('exited');
  expect(t.r.state.world.clock.now).toBe(now);
});

test('body.cancel gives up the remaining legs without stopping the activity in hand', () => {
  const t = open(manifestFor());
  const a = t.ids[0]!;
  t.ok(a, 'body.plan', {
    note: '两站',
    validUntil: t.r.state.world.clock.now + 3_600_000,
    legs: [
      { kind: 'go', to: 'market', travel: { mode: 'walk' } },
      { kind: 'go', to: 'workshop', travel: { mode: 'walk' } },
    ],
  });
  expect(t.call(a, 'body.cancel', {}).ok).toBe(true);
  expect(t.body(a)?.status).toBe('active');
  expect(t.body(a)?.stopAfterCurrent).toBe('cancel');
  t.run();
  expect(t.body(a)?.status).toBe('cancelled');
  expect(t.r.state.world.agents[a]!.locationId).toBe('market');
});

test('reopening drains a prepared step at its own time, never at the later advance instant', () => {
  const m = manifestFor();
  const a = m.residents[0]!.id;
  const root = dir('body-reopen-pending-');
  const first = open(m, root);
  // Crash after body.prepared, before the step's invoke.
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const realInvoke = OpenSocietyRuntime.prototype.invoke;
  const spy = vi.spyOn(OpenSocietyRuntime.prototype, 'invoke').mockImplementation(function (
    this: OpenSocietyRuntime,
    actorId,
    request,
    options,
  ) {
    if (options?.body) throw new Error('crash-before-invoke');
    return realInvoke.call(this, actorId, request, options);
  });
  expect(() =>
    first.call(a, 'body.plan', {
      note: 'x',
      validUntil: first.r.state.world.clock.now + 10,
      legs: [{ kind: 'go', to: 'market', travel: { mode: 'walk' } }],
    }),
  ).toThrow('crash-before-invoke');
  expect(first.body(a)?.pending).toBeDefined();
  spy.mockRestore();
  first.r.close();

  const reopened = new OpenSocietyRuntime(root);
  clean.push(() => reopened.close());
  // The recovery barrier drains the pending step before this advance moves the clock.
  const advance = reopened.advanceTime(300_000, 'reopen-advance');
  expect(advance.ok).toBe(true);
  expect(reopened.state.residents[a]!.body?.intent?.pending).toBeUndefined();
  expect(reopened.state.world.agents[a]!.locationId).toBe('market');
  const started = reopened.journal.commits
    .flatMap((commit) => commit.worldEvents ?? [])
    .find((event) => event.type === 'AgentTravelStarted');
  expect(started?.occurredAt).toBe(0);
});

test('an expired, never-invoked pending step is stopped without calling its command', () => {
  const m = manifestFor();
  const a = m.residents[0]!.id;
  const t = open(m);
  t.ok(a, 'body.plan', plan({ id: 'expired-pending', validUntil: 1_000 }));
  const intent = t.body(a)!;
  const state = {
    ...t.r.state,
    world: { ...t.r.state.world, clock: { ...t.r.state.world.clock, now: 100 } },
    residents: {
      ...t.r.state.residents,
      [a]: {
        ...t.r.state.residents[a]!,
        body: {
          ...t.r.state.residents[a]!.body,
          intent: {
            ...intent,
            pending: {
              leg: 0,
              step: 0,
              request: {
                name: 'world.move',
                arguments: { targetLocationId: 'market' },
                requestId: 'expired-pending-step',
              },
            },
            validUntil: 50,
          },
        },
      },
    },
  };
  const invoked: string[] = [];
  const commits: string[] = [];
  let committed = t.body(a)!;
  const commit = (
    _actorId: string,
    requestId: string,
    capability: string,
    effects: { residents?: readonly { actorId: string; body?: { intent?: unknown } }[] },
  ) => {
    commits.push(capability);
    committed =
      (effects.residents?.find((entry) => entry.actorId === a)?.body?.intent as typeof committed) ??
      committed;
    return { capability, requestId };
  };
  runDueBody({
    get state() {
      return state;
    },
    manifest: t.r.manifest,
    invoke: (_actorId, request) => {
      invoked.push(request.requestId);
      return { ok: true, data: null, revision: 1, simulationTime: 100 };
    },
    receipt: () => undefined,
    commit,
  });
  expect(invoked).toEqual([]);
  expect(commits).toContain('body.stopped');
  expect(committed.status).toBe('stopped');
  expect(committed.pending).toBeUndefined();
  expect(committed.stop?.reason).toBe('expired');
  expect(committed.validUntil).toBe(50);

  // A second executor pass over the committed stopped intent must not finalize it again.
  const stoppedState = {
    ...state,
    residents: {
      ...state.residents,
      [a]: { ...state.residents[a]!, body: { ...state.residents[a]!.body, intent: committed } },
    },
  };
  const again: string[] = [];
  runDueBody({
    get state() {
      return stoppedState;
    },
    manifest: t.r.manifest,
    invoke: () => {
      throw new Error('must not invoke a stopped intent');
    },
    receipt: () => undefined,
    commit: (_actorId, requestId, capability) => {
      again.push(capability);
      return { capability, requestId };
    },
  });
  expect(again).toEqual([]);
});

test('a cached receipt is acknowledged on reopen even while its activity still runs', () => {
  const m = manifestFor();
  const a = m.residents[0]!.id;
  const root = dir('body-reopen-receipt-');
  const first = open(m, root);
  // Crash after the step's invoke committed, before body.progressed.
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const real = OpenSocietyRuntime.prototype.invoke;
  let bodyCalls = 0;
  const spy = vi.spyOn(OpenSocietyRuntime.prototype, 'invoke').mockImplementation(function (
    this: OpenSocietyRuntime,
    actorId,
    request,
    options,
  ) {
    const result = real.call(this, actorId, request, options);
    if (options?.body && ++bodyCalls === 1) throw new Error('crash-after-invoke');
    return result;
  });
  expect(() =>
    first.call(a, 'body.plan', {
      note: '睡一会',
      validUntil: first.r.state.world.clock.now + 3_600_000,
      legs: [{ kind: 'sleep', until: first.r.state.world.clock.now + 600_000 }],
    }),
  ).toThrow('crash-after-invoke');
  expect(first.body(a)?.pending).toBeDefined();
  spy.mockRestore();
  first.r.close();

  const reopened = new OpenSocietyRuntime(root);
  clean.push(() => reopened.close());
  // A one-millisecond advance must first consume the receipt; the sleep activity stays running.
  expect(reopened.advanceTime(1, 'reopen-receipt-advance').ok).toBe(true);
  const intent = reopened.state.residents[a]!.body?.intent;
  expect(intent?.pending).toBeUndefined();
  expect(reopened.state.world.activityTimeByAgent[a]?.commandType).toBe('AgentSleep');
  expect(intent?.status).toBe('completed');
  expect(intent?.started?.kind).toBe('rest');
});

test('reusing one intent id for a second completed chain has no request-id conflict', () => {
  const t = open(manifestFor({ inventory: { Wheat: 6 } }));
  const a = t.ids[0]!;
  for (const note of ['first', 'second']) {
    t.ok(a, 'body.plan', {
      id: 'reuse-done',
      note,
      validUntil: t.r.state.world.clock.now + 3_600_000,
      legs: [{ kind: 'eat', commodity: 'Wheat', quantity: 1 }],
    });
    t.run(4);
    expect(t.body(a)?.status).toBe('completed');
  }
});

test('the terminal wake is written in the same commit as the final progress', () => {
  const t = open(manifestFor({ inventory: { Wheat: 6 } }));
  const a = t.ids[0]!;
  t.ok(a, 'body.plan', {
    id: 'one-commit',
    note: 'x',
    validUntil: t.r.state.world.clock.now + 3_600_000,
    legs: [{ kind: 'eat', commodity: 'Wheat', quantity: 1 }],
  });
  t.run(4);
  const completion = t.r.journal.commits.find(
    (commit) => commit.capability === 'body.completed' && commit.actorId === a,
  );
  expect(completion).toBeDefined();
  expect(completion!.residents?.[0]?.wakeReason).toBe('body-completed');
  expect(t.r.journal.commits.filter((commit) => commit.capability === 'body.wake').length).toBe(0);
});

test('body.preview is side-effect free: it never writes the interrupt detector', () => {
  const t = open(manifestFor({ routines: true, inventory: {} }));
  const a = t.ids[0]!;
  t.ok(a, 'routines.set', {
    kind: 'eat',
    whenSatietyBelow: 200,
    foods: ['Wheat'],
    quantityPerMeal: 1,
  });
  const mutable = t.r.state as unknown as {
    world: { agents: Record<string, { physiology: Record<string, number> }> };
    residents: Record<string, Record<string, unknown>>;
  };
  const agent = mutable.world.agents[a]!;
  mutable.world.agents[a] = {
    ...agent,
    physiology: { ...agent.physiology, satiety: 10 },
  };
  // The routine itself is a real state commit and may detect the condition; clear its notice so
  // this test observes only what the read-only preview does.
  const { attention: _attention, ...withoutAttention } = t.r.state.residents[a]!;
  void _attention;
  mutable.residents[a] = withoutAttention;
  const before = JSON.stringify(t.r.state.residents[a]!.attention ?? null);
  const preview = t.call(a, 'body.preview', {
    note: 'preview only',
    validUntil: t.r.state.world.clock.now + 3_600_000,
    legs: [{ kind: 'eat', commodity: 'Wheat', quantity: 1 }],
  });
  expect(preview.ok, preview.error).toBe(true);
  expect(JSON.stringify(t.r.state.residents[a]!.attention ?? null)).toBe(before);
  expect(t.r.state.residents[a]!.attention?.pending ?? []).toEqual([]);
});

test('a counter purchase refuses an offer revision the resident did not read', () => {
  const t = open(manifestFor({ market: true, at: 'market' }));
  const [a, b] = t.ids as [string, string, string, string];
  t.ok(b, 'offers.publish', {
    id: 'counter',
    commodity: 'Wheat',
    description: '小麦',
    unitPrice: 2,
    maxQuantity: 5,
    placeId: 'market',
    counter: true,
    shelf: 3,
  });
  const offer = t.r.state.world.residentCommerce!.offers['counter']!;
  const result = t.call(a, 'body.plan', {
    note: '买',
    validUntil: t.r.state.world.clock.now + 3_600_000,
    legs: [
      {
        kind: 'buy-counter',
        offerId: 'counter',
        offerRevision: offer.revision + 5,
        quantity: 1,
        maxTotal: 5,
      },
    ],
  });
  expect(result.ok).toBe(false);
  expect(result.error).toBe('terms-changed');
  expect(t.r.state.world.residentCommerce!.offers['counter']!.shelf).toBe(3);
});

test('delivering refuses an order revision the resident did not read', () => {
  const t = open(manifestFor({ market: true, at: 'market' }));
  const [a, b] = t.ids as [string, string, string, string];
  t.ok(a, 'offers.publish', {
    id: 'offer',
    commodity: 'Wheat',
    description: '小麦',
    unitPrice: 2,
    maxQuantity: 5,
    placeId: 'market',
  });
  const offer = t.r.state.world.residentCommerce!.offers['offer']!;
  t.ok(b, 'orders.create', {
    id: 'order',
    offerId: 'offer',
    offerRevision: offer.revision,
    quantity: 1,
  });
  t.ok(a, 'orders.accept', {
    id: 'order',
    expectedRevision: t.r.state.world.residentCommerce!.orders['order']!.revision,
  });
  t.ok(b, 'orders.pay', {
    id: 'order',
    expectedRevision: t.r.state.world.residentCommerce!.orders['order']!.revision,
  });
  const order = t.r.state.world.residentCommerce!.orders['order']!;
  const result = t.call(a, 'body.plan', {
    note: '交付',
    validUntil: t.r.state.world.clock.now + 3_600_000,
    legs: [{ kind: 'deliver', orderId: 'order', orderRevision: order.revision + 1 }],
  });
  expect(result.ok).toBe(false);
  expect(result.error).toBe('terms-changed');
  expect(t.r.state.world.residentCommerce!.orders['order']!.status).toBe('paid');
});

test('a raw trade without an amount bound is refused instead of debiting silently', () => {
  const t = open(manifestFor());
  const a = t.ids[0]!;
  const result = t.call(a, 'schedule.plan', {
    id: 'raw-trade',
    note: '没有上限',
    steps: ['town market trade --commodity-name Wheat --quantity 1 --side buy'],
  });
  expect(result.ok).toBe(false);
  expect(result.error).toMatch(/raw-trade-needs-max-currency-in/);
});

test('a raw step keeps an explicit revision and never refills it', () => {
  const t = open(manifestFor());
  const a = t.ids[0]!;
  t.ok(a, 'stocks.create', { id: 'shed', locationId: 'workshop' });
  const stock = t.r.state.world.materials!.stocks['shed']!;
  const leg = {
    kind: 'raw' as const,
    step: {
      command: 'town stocks withdraw --id shed --items {"Wheat":1}',
      capability: 'stocks.withdraw',
      arguments: { id: 'shed', items: { Wheat: 1 }, expectedRevision: stock.revision + 999 },
    },
  };
  const now = t.r.state.world.clock.now;
  const bound = bindLegTerms(t.r.state, a, leg, now, undefined, { maxWalkLegMs: 3_600_000 });
  if (!bound.ok) throw new Error(bound.reason);
  const checked = checkLegTerms(t.r.state, a, leg, bound.terms, now, now + 3_600_000, {
    maxWalkLegMs: 3_600_000,
  });
  expect(checked).toMatchObject({ ok: true, fill: {} });
});

test('an auto transit leg keeps its chosen route through arrival and takes the final walk', () => {
  const t = open(manifestFor({ districts: 2, at: 'town-square', inventory: {} }));
  const a = t.ids[0]!;
  t.ok(a, 'body.plan', {
    note: '自动去二区市场',
    validUntil: t.r.state.world.clock.now + 86_400_000,
    legs: [
      {
        kind: 'go',
        to: 'market-d02',
        travel: { mode: 'auto', walkUpToMinutes: 1, maxFare: 10, ifUnavailable: 'stop' },
      },
    ],
  });
  expect(t.body(a)?.bound[0]).toMatchObject({ exact: { mode: 'transit' } });
  t.run(40);
  const intent = t.body(a)!;
  expect(intent.status, JSON.stringify(intent.stop ?? null)).toBe('completed');
  expect(t.r.state.world.agents[a]!.locationId).toBe('market-d02');
});

test('a completed intent never stops a later independent booking', () => {
  const t = open(manifestFor({ districts: 2, at: 'town-square', inventory: {} }));
  const a = t.ids[0]!;
  t.ok(a, 'body.plan', {
    note: '原地不动',
    validUntil: t.r.state.world.clock.now + 3_600_000,
    legs: [{ kind: 'go', to: 'town-square', travel: { mode: 'walk' } }],
  });
  expect(t.body(a)?.status).toBe('completed');
  t.ok(a, 'transit.ride', { toStopId: 'town-square-d02' });
  const ride = t.r.state.world.publicTransit!.rides[a]!;
  const stopped = t.call(a, 'body.stop', {});
  expect(stopped.ok, stopped.error).toBe(true);
  expect((stopped.data as { stopped: string }).stopped).toBe('other-activity');
  expect(t.body(a)?.status).toBe('completed');
  expect(t.r.state.world.publicTransit!.rides[a]?.departureAt).toBe(ride.departureAt);
});

function commuteManifest() {
  const m = manifestFor({ count: 1, at: 'school', inventory: {}, routines: true });
  const id = m.residents[0]!.id;
  const agents = { ...m.initialWorld.agents };
  agents[id] = {
    ...agents[id]!,
    job: 'Teacher',
    residenceLocationId: 'residential-block' as never,
  };
  return { ...m, initialWorld: { ...m.initialWorld, agents } };
}

test('a full commute shift keeps the return leg inside its own deadline', () => {
  const H = 3_600_000;
  const t = open(commuteManifest());
  const a = t.ids[0]!;
  t.ok(a, 'routines.set', {
    kind: 'commute-work',
    leaveAt: '08:00',
    workUntil: '12:00',
    occupationName: 'Teacher',
    placeId: 'school',
    travelMode: 'walk',
    returnHome: true,
  });
  const state = t.r.state as unknown as {
    world: { clock: { now: number } };
    residents: Record<string, { activeTurnId?: string }>;
  };
  state.world.clock.now = 8 * H;
  const intents: { validUntil: number; legs: { kind: string; until?: unknown }[] }[] = [];
  fireDueRoutines({
    get state() {
      return t.r.state;
    },
    manifest: t.r.manifest,
    invoke: () => {
      throw new Error('the scheduler never executes intents');
    },
    commit: (actorId, _requestId, _capability, effects) => {
      const intent = effects.residents?.find((resident) => resident.actorId === actorId)?.body
        ?.intent;
      if (intent) intents.push(intent as never);
      return { actorId };
    },
  });
  expect(intents).toHaveLength(1);
  expect(intents[0]!.legs[1]).toMatchObject({ kind: 'work', until: 12 * H });
  expect(intents[0]!.validUntil).toBeGreaterThan(12 * H);
});

test('a deferred commute start still keeps its return deadline', () => {
  const H = 3_600_000;
  const t = open(commuteManifest());
  const a = t.ids[0]!;
  t.ok(a, 'routines.set', {
    kind: 'commute-work',
    leaveAt: '08:00',
    workUntil: '12:00',
    occupationName: 'Teacher',
    placeId: 'school',
    travelMode: 'walk',
    returnHome: true,
  });
  const state = t.r.state as unknown as {
    world: { clock: { now: number } };
    residents: Record<string, { activeTurnId?: string }>;
  };
  t.r.beginTurn(a);
  state.world.clock.now = 8 * H;
  const deferred: string[] = [];
  fireDueRoutines({
    get state() {
      return t.r.state;
    },
    manifest: t.r.manifest,
    invoke: () => {
      throw new Error('no execution');
    },
    commit: (_actorId, _requestId, capability) => {
      deferred.push(capability);
      return {};
    },
  });
  expect(deferred).toContain('routine.deferred');
  t.r.finishTurn(a, { summary: 'free at nine' });
  state.world.clock.now = 9 * H;
  const intents: { validUntil: number; legs: { kind: string; until?: unknown }[] }[] = [];
  fireDueRoutines({
    get state() {
      return t.r.state;
    },
    manifest: t.r.manifest,
    invoke: () => {
      throw new Error('no execution');
    },
    commit: (actorId, _requestId, _capability, effects) => {
      const intent = effects.residents?.find((resident) => resident.actorId === actorId)?.body
        ?.intent;
      if (intent) intents.push(intent as never);
      return {};
    },
  });
  expect(intents).toHaveLength(1);
  expect(intents[0]!.legs[1]).toMatchObject({ kind: 'work', until: 12 * H });
  expect(intents[0]!.validUntil).toBeGreaterThan(12 * H);
});

test('a study leg binds its place, provider and tuition ceiling', () => {
  const t = open(manifestFor({ at: 'school', publicServices: true, inventory: {} }));
  const a = t.ids[0]!;
  expect(t.r.state.world.residentStudy).toBeDefined();
  const now = t.r.state.world.clock.now;
  const leg = { kind: 'study' as const, until: now + 3_600_000 };
  const bound = bindLegTerms(t.r.state, a, leg, now, 86_400_000, { maxWalkLegMs: 3_600_000 });
  expect(bound.ok, bound.ok ? undefined : bound.reason).toBe(true);
  if (!bound.ok || bound.terms === null) throw new Error('study terms not bound');
  expect(bound.terms.exact).toMatchObject({ locationId: 'school' });
  expect(typeof bound.terms.bounds.maxTuition).toBe('number');
  expect(bound.terms.exact.provider).toBe(
    t.r.state.world.residentStudy!.configuration.source.sourceId,
  );
});

test('boarding goes back to the bound stop instead of riding from wherever the resident is', () => {
  const t = open(manifestFor({ districts: 2, at: 'town-square', inventory: {} }));
  const a = t.ids[0]!;
  const leg = {
    kind: 'go' as const,
    to: 'market-d02',
    travel: { mode: 'transit' as const, maxFare: 10, ifUnavailable: 'stop' as const },
  };
  const now = t.r.state.world.clock.now;
  const bound = bindLegTerms(t.r.state, a, leg, now, 86_400_000, { maxWalkLegMs: 86_400_000 });
  if (!bound.ok || bound.terms === null) throw new Error('transit terms not bound');
  const fromStopId = bound.terms.exact.fromStopId;
  const mutable = t.r.state as unknown as {
    world: { agents: Record<string, { locationId: string }> };
  };
  mutable.world.agents[a] = { ...mutable.world.agents[a]!, locationId: 'town-square-d02' };
  const plan = compileGo(t.r.state, a, 0, leg, bound.terms, 1, { maxWalkLegMs: 86_400_000 });
  expect('plan' in plan && plan.plan?.name).toBe('world.move');
  if ('plan' in plan && plan.plan) expect(plan.plan.arguments.targetLocationId).toBe(fromStopId);
});

test('raw world.work uses the authoritative laborSeconds argument', () => {
  const t = open(manifestFor());
  const a = t.ids[0]!;
  const result = t.call(a, 'schedule.plan', {
    id: 'raw-work',
    note: '上班',
    steps: [
      {
        tool: 'business_work',
        arguments: { occupationName: 'Teacher', laborSeconds: 3600 },
      },
    ],
  });
  expect(result.ok, result.error).toBe(true);
  expect(t.body(a)?.legs[0]).toMatchObject({ kind: 'raw' });
});

test('go school then study binds the planned destination, not the submission location', () => {
  const t = open(manifestFor({ at: 'workshop', publicServices: true, inventory: {} }));
  const a = t.ids[0]!;
  const now = t.r.state.world.clock.now;
  const result = t.call(a, 'body.plan', {
    note: '去学校学习',
    validUntil: now + 86_400_000,
    legs: [
      { kind: 'go', to: 'school', travel: { mode: 'walk' } },
      { kind: 'study', until: now + 3_600_000 },
    ],
  });
  expect(result.ok, result.error).toBe(true);
  const intent = t.body(a)!;
  expect(intent.bound[1]).toMatchObject({ exact: { locationId: 'school' } });
  expect(t.r.state.world.agents[a]!.locationId).toBe('workshop');
});

test('a multi-leg auto round trip binds each leg against its planned origin', () => {
  const t = open(manifestFor({ districts: 2, at: 'town-square', inventory: {} }));
  const a = t.ids[0]!;
  const now = t.r.state.world.clock.now;
  const travel = {
    mode: 'auto' as const,
    walkUpToMinutes: 0,
    maxFare: 10,
    ifUnavailable: 'stop' as const,
  };
  const result = t.call(a, 'body.plan', {
    note: '去二区再回家',
    validUntil: now + 86_400_000,
    legs: [
      { kind: 'go', to: 'market-d02', travel },
      { kind: 'go', to: 'town-square', travel },
    ],
  });
  expect(result.ok, result.error).toBe(true);
  const intent = t.body(a)!;
  expect(intent.bound[0]).toMatchObject({ exact: { mode: 'transit' } });
  expect(intent.bound[1]).toMatchObject({ exact: { mode: 'transit' } });
  const out = (intent.bound[0] as unknown as { exact: { fromStopId: string } }).exact;
  const back = (intent.bound[1] as unknown as { exact: { fromStopId: string } }).exact;
  expect(back.fromStopId).not.toBe(out.fromStopId);
  t.run(60);
  expect(t.r.state.world.agents[a]!.locationId).toBe('town-square');
});

test('eating the last apple keeps the food-out immediate stop it just triggered', () => {
  const t = open(manifestFor({ routines: true, inventory: { Apple: 1 } }));
  const a = t.ids[0]!;
  const mutable = t.r.state as unknown as {
    world: { agents: Record<string, { physiology: Record<string, number> }> };
  };
  mutable.world.agents[a] = {
    ...mutable.world.agents[a]!,
    physiology: { ...mutable.world.agents[a]!.physiology, satiety: 10 },
  };
  t.ok(a, 'routines.set', {
    kind: 'eat',
    whenSatietyBelow: 200,
    foods: ['Apple'],
    quantityPerMeal: 1,
  });
  t.call(a, 'body.plan', {
    note: '吃掉最后一个再出门',
    validUntil: t.r.state.world.clock.now + 3_600_000,
    legs: [
      { kind: 'eat', commodity: 'Apple', quantity: 1 },
      { kind: 'go', to: 'market', travel: { mode: 'walk' } },
    ],
  });
  const intent = t.body(a)!;
  expect(intent.status).toBe('stopped');
  expect(intent.stop?.reason).toBe('interrupted');
  expect(intent.pending).toBeUndefined();
  expect(t.r.state.world.agents[a]!.locationId).toBe('workshop');
  expect(t.r.state.world.agents[a]!.inventory.Apple ?? 0).toBe(0);
});

test('a regular opportunity consuming a suppressed notice does not spend checkpoint budget', () => {
  const t = open(manifestFor());
  const a = t.ids[0]!;
  const state = t.r.state as unknown as { residents: Record<string, { attention?: unknown }> };
  const attention = {
    pending: [
      {
        type: 'addressed',
        key: 'message:m1',
        urgency: 'next-checkpoint' as const,
        detectedAt: 0,
        deliverAt: 0,
        summary: 'notice',
        sourceIds: ['m1'],
      },
    ],
    suppressed: 1,
    delivered: [],
    deliveredToday: { day: 0, count: 12 },
    reflection: { dayFraction: 20 / 24 },
  };
  state.residents[a] = { ...state.residents[a]!, attention };
  const out = consumeDeliveredInterrupts(
    t.r.state,
    a,
    0,
    t.r.manifest.policy,
    'turn-cap',
    { dayLengthMs: 86_400_000 },
    'free-activity',
  );
  expect(out?.attention.deliveredToday.count).toBe(12);
  expect(out?.delivered).toHaveLength(1);
});

test('an independent sleep started after the chain is not stopped by body.stop', () => {
  const t = open(manifestFor({ at: 'residential-block', inventory: {} }));
  const a = t.ids[0]!;
  const now = t.r.state.world.clock.now;
  t.ok(a, 'body.plan', {
    note: '睡一会',
    validUntil: now + 3_600_000,
    legs: [{ kind: 'sleep', until: now + 600_000 }],
  });
  const restId = t.r.state.world.residentRest!.activeByActor[a]!;
  const rest = t.r.state.world.residentRest!.sessions[restId]!;
  t.ok(a, 'world.stop_rest', { id: rest.id, expectedRevision: rest.revision });
  // An independent sleep at the same instant and for the same duration.
  t.ok(a, 'world.sleep', { durationSeconds: 600 });
  const independentId = t.r.state.world.residentRest!.activeByActor[a]!;
  const result = t.call(a, 'body.stop', {});
  expect(result.ok, result.error).toBe(true);
  expect((result.data as { stopped: string }).stopped).toBe('other-activity');
  expect(t.r.state.world.residentRest!.activeByActor[a]).toBe(independentId);
});

test('a legacy intent without a booking ID does not claim the visible booking', () => {
  const t = open(manifestFor({ districts: 2, at: 'town-square', inventory: {} }));
  const a = t.ids[0]!;
  t.ok(a, 'body.plan', {
    note: '坐车',
    validUntil: t.r.state.world.clock.now + 86_400_000,
    legs: [
      {
        kind: 'go',
        to: 'town-square-d02',
        travel: { mode: 'transit', maxFare: 10, ifUnavailable: 'stop' },
      },
    ],
  });
  const mutable = t.r.state as unknown as {
    residents: Record<string, { body?: { intent?: Record<string, unknown> } }>;
  };
  const intent = mutable.residents[a]!.body!.intent!;
  const { started: _started, ...legacy } = intent;
  void _started;
  mutable.residents[a]!.body!.intent = legacy;
  const ride = t.r.state.world.publicTransit!.rides[a]!;
  const result = t.call(a, 'body.stop', {});
  expect(result.ok, result.error).toBe(true);
  expect((result.data as { stopped: string }).stopped).toBe('other-activity');
  expect(t.r.state.world.publicTransit!.rides[a]?.id).toBe(ride.id);
});

test('a numeric string validUntil works without a town calendar', () => {
  expect(resolveTownTime('3600000', 0, undefined)).toBe(3_600_000);
  expect(resolveTownTime('not-a-time', 0, undefined)).toBeUndefined();
});

test('a crash after eating the last apple recovers the same interrupted stop', () => {
  const m = manifestFor({ routines: true, inventory: { Apple: 1 } });
  const a = m.residents[0]!.id;
  const root = dir('body-food-out-crash-');
  const first = open(m, root);
  const mutable = first.r.state as unknown as {
    world: { agents: Record<string, { physiology: Record<string, number> }> };
  };
  mutable.world.agents[a] = {
    ...mutable.world.agents[a]!,
    physiology: { ...mutable.world.agents[a]!.physiology, satiety: 10 },
  };
  first.ok(a, 'routines.set', {
    kind: 'eat',
    whenSatietyBelow: 200,
    foods: ['Apple'],
    quantityPerMeal: 1,
  });
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const real = OpenSocietyRuntime.prototype.invoke;
  let bodyCalls = 0;
  const spy = vi.spyOn(OpenSocietyRuntime.prototype, 'invoke').mockImplementation(function (
    this: OpenSocietyRuntime,
    actorId,
    request,
    options,
  ) {
    const result = real.call(this, actorId, request, options);
    if (options?.body && ++bodyCalls === 1) throw new Error('crash-after-eat');
    return result;
  });
  expect(() =>
    first.call(a, 'body.plan', {
      note: '吃掉最后一个再出门',
      validUntil: first.r.state.world.clock.now + 3_600_000,
      legs: [
        { kind: 'eat', commodity: 'Apple', quantity: 1 },
        { kind: 'go', to: 'market', travel: { mode: 'walk' } },
      ],
    }),
  ).toThrow('crash-after-eat');
  spy.mockRestore();
  first.r.close();

  const reopened = new OpenSocietyRuntime(root);
  clean.push(() => reopened.close());
  expect(reopened.advanceTime(1, 'food-out-reopen').ok).toBe(true);
  const intent = reopened.state.residents[a]!.body?.intent;
  expect(intent?.status).toBe('stopped');
  expect(intent?.stop?.reason).toBe('interrupted');
  expect(intent?.pending).toBeUndefined();
  expect(reopened.state.world.agents[a]!.locationId).toBe('workshop');
});

test('body.stop settles a production session started by a gather leg', () => {
  const t = open(manifestFor({ inventory: {} }));
  const a = t.ids[0]!;
  const now = t.r.state.world.clock.now;
  t.ok(a, 'body.plan', {
    note: '采苹果',
    validUntil: now + 3_600_000,
    legs: [{ kind: 'gather', sourceId: 'source-apple', forSeconds: 120 }],
  });
  const production = Object.values(t.r.state.world.materials!.productions).find(
    (job) => job.session?.actorId === a,
  );
  expect(production).toBeDefined();
  const result = t.call(a, 'body.stop', {});
  expect(result.ok, result.error).toBe(true);
  expect((result.data as { stopped: string }).stopped).toBe('producing');
  const after = Object.values(t.r.state.world.materials!.productions).find(
    (job) => job.id === production!.id,
  );
  expect(after?.session?.actorId).not.toBe(a);
});

test('an immediate stop in the invoke commit keeps the started production generation', () => {
  const t = open(manifestFor({ routines: true, inventory: {} }));
  const a = t.ids[0]!;
  const now = t.r.state.world.clock.now;
  const mutable = t.r.state as unknown as {
    world: {
      agents: Record<string, { physiology: Record<string, number> }>;
      materials: { productions: Record<string, unknown> };
    };
    residents: Record<string, { body?: { intent?: Record<string, unknown> } }>;
    interruptClock?: unknown;
  };
  const beforeAgent = mutable.world.agents[a]!;
  mutable.world.agents[a] = {
    ...beforeAgent,
    physiology: { ...beforeAgent.physiology, satiety: 100 },
  };
  mutable.residents[a]!.body = {
    intent: {
      version: 'resident-body-v1',
      id: 'atomic-production',
      origin: { kind: 'resident' },
      note: 'x',
      createdAt: now,
      createdRevision: t.r.state.revision,
      validUntil: now + 3_600_000,
      legs: [
        { kind: 'raw', step: { capability: 'production.create', command: 'x', arguments: {} } },
      ],
      bound: [null],
      leg: 0,
      step: 0,
      status: 'active',
      stage: 'producing',
      stageSince: now,
      pending: {
        leg: 0,
        step: 0,
        request: {
          name: 'production.create',
          arguments: { recipeId: 'r', quantity: 1 },
          requestId: 'atomic-production-step',
        },
      },
    },
  };
  const after = {
    ...t.r.state,
    world: {
      ...t.r.state.world,
      agents: {
        ...t.r.state.world.agents,
        [a]: {
          ...t.r.state.world.agents[a]!,
          physiology: { ...t.r.state.world.agents[a]!.physiology, satiety: 10 },
        },
      },
      materials: {
        ...t.r.state.world.materials!,
        productions: {
          'flour-batch': {
            id: 'flour-batch',
            status: 'open',
            session: { actorId: a, startedAt: now, until: now + 60_000 },
          },
        },
      },
    },
  } as unknown as typeof t.r.state;
  const out = withInterruptSignals(t.r.state, t.r.manifest.policy, {}, 'system', now, after, {});
  const stopped = out.residents!.find((entry) => entry.actorId === a)!;
  expect(stopped.body?.intent?.status).toBe('stopped');
  expect(stopped.body?.intent?.stop?.reason).toBe('interrupted');
  expect(stopped.body?.intent?.pending).toBeUndefined();
  expect(stopped.body?.intent?.started).toMatchObject({
    kind: 'production',
    id: 'flour-batch',
    startedAt: now,
  });
});

test('townFacilities study binds the planned school, then studies there', () => {
  const t = open(
    manifestFor({ at: 'workshop', publicServices: true, townFacilities: true, inventory: {} }),
  );
  const a = t.ids[0]!;
  const now = t.r.state.world.clock.now;
  const result = t.call(a, 'body.plan', {
    note: '去学校',
    validUntil: now + 86_400_000,
    legs: [
      { kind: 'go', to: 'school', travel: { mode: 'walk' } },
      { kind: 'study', until: now + 3_600_000 },
    ],
  });
  expect(result.ok, result.error).toBe(true);
  expect(t.body(a)?.bound[1]).toMatchObject({ exact: { locationId: 'school' } });
  t.run(60);
  expect(t.r.state.world.agents[a]!.locationId).toBe('school');
  const intent = t.body(a)!;
  expect(JSON.stringify(intent.stop ?? null)).not.toContain('terms-changed');
});

test('raw world.move advances the planned location for a following raw study', () => {
  const t = open(
    manifestFor({ at: 'workshop', publicServices: true, townFacilities: true, inventory: {} }),
  );
  const a = t.ids[0]!;
  const result = t.call(a, 'schedule.plan', {
    id: 'raw-study',
    note: '走到学校再上课',
    steps: [
      'town travel go --target-location-id school',
      'town education study --duration-seconds 600',
    ],
  });
  expect(result.ok, result.error).toBe(true);
  t.run(60);
  expect(t.r.state.world.agents[a]!.locationId).toBe('school');
  const intent = t.body(a)!;
  expect(JSON.stringify(intent.stop ?? null)).not.toContain('terms-changed');
});

test('an auto walk does not cross districts after the start location changed', () => {
  const t = open(manifestFor({ districts: 2, at: 'town-square', inventory: {} }));
  const a = t.ids[0]!;
  const now = t.r.state.world.clock.now;
  t.r.beginTurn(a);
  const plan = t.r.invoke(a, {
    name: 'body.plan',
    arguments: {
      note: '原地',
      validUntil: now + 86_400_000,
      legs: [
        {
          kind: 'go',
          to: 'town-square',
          travel: { mode: 'auto', walkUpToMinutes: 0, maxFare: 10, ifUnavailable: 'stop' },
        },
      ],
    },
    requestId: 'auto-origin-plan',
  });
  expect(plan.ok, plan.error).toBe(true);
  const move = t.r.invoke(a, {
    name: 'world.move',
    arguments: { targetLocationId: 'town-square-d02' },
    requestId: 'manual-cross-district',
  });
  expect(move.ok, move.error).toBe(true);
  t.r.finishTurn(a, { summary: 'manual move before body runs' });
  t.run(30);
  expect(t.r.state.world.agents[a]!.locationId).toBe('town-square-d02');
  expect(t.body(a)?.stop?.reason).toBe('state-drifted');
});

test('body.stop does not cancel an independent rebooking of the same departure', () => {
  const t = open(manifestFor({ districts: 2, at: 'town-square', inventory: {} }));
  const a = t.ids[0]!;
  t.ok(a, 'body.plan', {
    note: '坐车',
    validUntil: t.r.state.world.clock.now + 86_400_000,
    legs: [
      {
        kind: 'go',
        to: 'town-square-d02',
        travel: { mode: 'transit', maxFare: 10, ifUnavailable: 'stop' },
      },
    ],
  });
  const first = t.r.state.world.publicTransit!.rides[a]!;
  t.ok(a, 'transit.cancel', {});
  t.ok(a, 'transit.ride', { toStopId: 'town-square-d02' });
  const second = t.r.state.world.publicTransit!.rides[a]!;
  expect(second.id).not.toBe(first.id);
  const result = t.call(a, 'body.stop', {});
  expect(result.ok, result.error).toBe(true);
  expect((result.data as { stopped: string }).stopped).toBe('other-activity');
  expect(t.r.state.world.publicTransit!.rides[a]?.id).toBe(second.id);
});

test('body.stop never claims a ride booked directly before the body ran', () => {
  const t = open(manifestFor({ districts: 2, at: 'town-square', inventory: {} }));
  const a = t.ids[0]!;
  const now = t.r.state.world.clock.now;
  t.r.beginTurn(a);
  expect(
    t.r.invoke(a, {
      name: 'body.plan',
      arguments: {
        note: '稍后坐车',
        validUntil: now + 86_400_000,
        legs: [
          {
            kind: 'go',
            to: 'town-square-d02',
            travel: { mode: 'transit', maxFare: 10, ifUnavailable: 'stop' },
          },
        ],
      },
      requestId: 'zero-step-plan',
    }).ok,
  ).toBe(true);
  expect(
    t.r.invoke(a, {
      name: 'transit.ride',
      arguments: { toStopId: 'town-square-d02' },
      requestId: 'direct-ride',
    }).ok,
  ).toBe(true);
  const ride = t.r.state.world.publicTransit!.rides[a]!;
  const stopped = t.r.invoke(a, {
    name: 'body.stop',
    arguments: {},
    requestId: 'stop-zero-step',
  });
  t.r.finishTurn(a, { summary: 'stop before body ran' });
  expect(stopped.ok, stopped.error).toBe(true);
  expect((stopped.data as { stopped: string }).stopped).toBe('other-activity');
  expect(t.r.state.world.publicTransit!.rides[a]?.id).toBe(ride.id);
});

test('body.stop does not end a production session restarted independently on the same batch', () => {
  const t = open(manifestFor({ inventory: {} }));
  const a = t.ids[0]!;
  const now = t.r.state.world.clock.now;
  t.ok(a, 'body.plan', {
    note: '采苹果',
    validUntil: now + 3_600_000,
    legs: [{ kind: 'gather', sourceId: 'source-apple', forSeconds: 120 }],
  });
  const batch = Object.values(t.r.state.world.materials!.productions).find(
    (job) => job.session?.actorId === a,
  )!;
  const bodyStartedAt = batch.session!.startedAt;
  t.ok(a, 'production.leave', {
    id: batch.id,
    expectedRevision: t.r.state.world.materials!.productions[batch.id]!.revision,
  });
  expect(t.r.advanceTime(1000, 'one-second-later').ok).toBe(true);
  const revision = t.r.state.world.materials!.productions[batch.id]!.revision;
  t.ok(a, 'production.start', {
    id: batch.id,
    expectedRevision: revision,
    forSeconds: 1,
  });
  const restarted = t.r.state.world.materials!.productions[batch.id]!.session!;
  expect(restarted.startedAt).not.toBe(bodyStartedAt);
  const result = t.call(a, 'body.stop', {});
  expect(result.ok, result.error).toBe(true);
  expect(t.r.state.world.materials!.productions[batch.id]!.session?.actorId).toBe(a);
});

test('body.stop does not end a same-instant independent restart of the same batch', () => {
  const t = open(manifestFor({ inventory: {} }));
  const a = t.ids[0]!;
  const now = t.r.state.world.clock.now;
  t.ok(a, 'body.plan', {
    note: '采苹果',
    validUntil: now + 3_600_000,
    legs: [{ kind: 'gather', sourceId: 'source-apple', forSeconds: 120 }],
  });
  const batch = Object.values(t.r.state.world.materials!.productions).find(
    (job) => job.session?.actorId === a,
  )!;
  t.ok(a, 'production.leave', {
    id: batch.id,
    expectedRevision: t.r.state.world.materials!.productions[batch.id]!.revision,
  });
  const revision = t.r.state.world.materials!.productions[batch.id]!.revision;
  t.ok(a, 'production.start', { id: batch.id, expectedRevision: revision, forSeconds: 1 });
  expect(t.r.state.world.materials!.productions[batch.id]!.session?.actorId).toBe(a);
  const result = t.call(a, 'body.stop', {});
  expect(result.ok, result.error).toBe(true);
  expect((result.data as { stopped: string }).stopped).toBe('other-activity');
  expect(t.r.state.world.materials!.productions[batch.id]!.session?.actorId).toBe(a);
});

test('a zero-fare body intent that stopped before any step cannot cancel a manual ride', () => {
  const t = open(manifestFor({ districts: 2, at: 'town-square', inventory: {} }));
  const a = t.ids[0]!;
  const now = t.r.state.world.clock.now;
  t.ok(a, 'body.plan', {
    note: '坐不起',
    validUntil: now + 86_400_000,
    legs: [
      {
        kind: 'go',
        to: 'town-square-d02',
        travel: { mode: 'transit', maxFare: 0, ifUnavailable: 'stop' },
      },
    ],
  });
  expect(t.body(a)?.stop?.reason).toBe('price-out-of-bounds');
  expect(t.body(a)?.started).toBeUndefined();
  t.ok(a, 'transit.ride', { toStopId: 'town-square-d02' });
  const ride = t.r.state.world.publicTransit!.rides[a]!;
  const result = t.call(a, 'body.stop', {});
  expect(result.ok, result.error).toBe(true);
  expect((result.data as { stopped: string }).stopped).toBe('other-activity');
  expect(t.r.state.world.publicTransit!.rides[a]?.id).toBe(ride.id);
});

test('an old started record without bookingId never claims a same-departure replacement', () => {
  const t = open(manifestFor({ districts: 2, at: 'town-square', inventory: {} }));
  const a = t.ids[0]!;
  t.ok(a, 'body.plan', {
    note: '坐车',
    validUntil: t.r.state.world.clock.now + 86_400_000,
    legs: [
      {
        kind: 'go',
        to: 'town-square-d02',
        travel: { mode: 'transit', maxFare: 10, ifUnavailable: 'stop' },
      },
    ],
  });
  const mutable = t.r.state as unknown as {
    residents: Record<string, { body?: { intent?: { started?: Record<string, unknown> } } }>;
  };
  const started = mutable.residents[a]!.body!.intent!.started!;
  delete started.bookingId;
  const first = t.r.state.world.publicTransit!.rides[a]!;
  t.ok(a, 'transit.cancel', {});
  t.ok(a, 'transit.ride', { toStopId: 'town-square-d02' });
  const second = t.r.state.world.publicTransit!.rides[a]!;
  expect(second.id).not.toBe(first.id);
  const result = t.call(a, 'body.stop', {});
  expect(result.ok, result.error).toBe(true);
  expect((result.data as { stopped: string }).stopped).toBe('other-activity');
  expect(t.r.state.world.publicTransit!.rides[a]?.id).toBe(second.id);
});

test('an atomic immediate stop reaches the same revision on the crash-recovery path', () => {
  const m = manifestFor({ routines: true, inventory: { Apple: 1 } });
  const a = m.residents[0]!.id;
  const prepare = (runtime: OpenSocietyRuntime) => {
    const mutable = runtime.state as unknown as {
      world: { agents: Record<string, { physiology: Record<string, number> }> };
    };
    mutable.world.agents[a] = {
      ...mutable.world.agents[a]!,
      physiology: { ...mutable.world.agents[a]!.physiology, satiety: 10 },
    };
    runtime.beginTurn(a);
    expect(
      runtime.invoke(a, {
        name: 'routines.set',
        arguments: {
          kind: 'eat',
          whenSatietyBelow: 200,
          foods: ['Apple'],
          quantityPerMeal: 1,
        },
        requestId: 'revision-routine',
      }).ok,
    ).toBe(true);
    runtime.finishTurn(a, { summary: 'setup' });
  };
  const planArgs = {
    note: '吃掉最后一个再出门',
    validUntil: 3_600_000,
    legs: [
      { kind: 'eat', commodity: 'Apple', quantity: 1 },
      { kind: 'go', to: 'market', travel: { mode: 'walk' } },
    ],
  };
  const normal = open(m, dir('body-revision-normal-'));
  prepare(normal.r);
  normal.r.beginTurn(a);
  expect(
    normal.r.invoke(a, { name: 'body.plan', arguments: planArgs, requestId: 'revision-plan' }).ok,
  ).toBe(true);
  normal.r.finishTurn(a, { summary: 'done' });
  const normalRevision = normal.r.state.revision;
  const normalDigest = digest(normal.r.state);

  const crashRoot = dir('body-revision-crash-');
  const crash = open(m, crashRoot);
  prepare(crash.r);
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const real = OpenSocietyRuntime.prototype.invoke;
  let bodyCalls = 0;
  const spy = vi.spyOn(OpenSocietyRuntime.prototype, 'invoke').mockImplementation(function (
    this: OpenSocietyRuntime,
    actorId,
    request,
    options,
  ) {
    const result = real.call(this, actorId, request, options);
    if (options?.body && ++bodyCalls === 1) throw new Error('crash-after-atomic-stop');
    return result;
  });
  crash.r.beginTurn(a);
  expect(
    crash.r.invoke(a, { name: 'body.plan', arguments: planArgs, requestId: 'revision-plan' }).ok,
  ).toBe(true);
  expect(() => crash.r.finishTurn(a, { summary: 'done' })).toThrow('crash-after-atomic-stop');
  spy.mockRestore();
  crash.r.close();
  const reopened = new OpenSocietyRuntime(crashRoot);
  clean.push(() => reopened.close());
  reopened.runDueBody();
  expect(reopened.state.revision).toBe(normalRevision);
  expect(digest(reopened.state)).toBe(normalDigest);
});

test('a cancelled departure clears provenance before a later preview reads it', () => {
  const t = open(manifestFor({ districts: 2, at: 'town-square', inventory: {}, treasury: 0 }));
  const a = t.ids[0]!;
  const now = t.r.state.world.clock.now;
  t.ok(a, 'body.plan', {
    note: '坐车',
    validUntil: now + 86_400_000,
    legs: [
      {
        kind: 'go',
        to: 'town-square-d02',
        travel: { mode: 'transit', maxFare: 10, ifUnavailable: 'stop' },
      },
    ],
  });
  const ride = t.r.state.world.publicTransit!.rides[a]!;
  t.advanceTo(ride.departureAt);
  expect(t.r.state.world.publicTransit!.rides[a]).toBeUndefined();
  expect(t.body(a)?.started).toBeUndefined();
  const before = JSON.stringify({
    body: t.r.state.residents[a]!.body,
    attention: t.r.state.residents[a]!.attention ?? null,
  });
  const preview = t.call(a, 'body.preview', {
    note: '看看',
    validUntil: t.r.state.world.clock.now + 3_600_000,
    legs: [{ kind: 'go', to: 'market', travel: { mode: 'walk' } }],
  });
  expect(preview.ok, preview.error).toBe(true);
  expect(
    JSON.stringify({
      body: t.r.state.residents[a]!.body,
      attention: t.r.state.residents[a]!.attention ?? null,
    }),
  ).toBe(before);
});

test('a coincident independent walk is not claimed after a departure refund', () => {
  const t = open(manifestFor({ districts: 2, at: 'town-square', inventory: {}, treasury: 0 }));
  const a = t.ids[0]!;
  const now = t.r.state.world.clock.now;
  t.ok(a, 'body.plan', {
    note: '坐车',
    validUntil: now + 86_400_000,
    legs: [
      {
        kind: 'go',
        to: 'town-square-d02',
        travel: { mode: 'transit', maxFare: 10, ifUnavailable: 'stop' },
      },
    ],
  });
  const ride = t.r.state.world.publicTransit!.rides[a]!;
  t.advanceTo(ride.departureAt);
  expect(t.r.state.world.publicTransit!.rides[a]).toBeUndefined();
  // A 360-second walk from the town square to the residential block arrives at exactly the
  // cancelled bus's would-be arrival instant.
  t.ok(a, 'world.move', { targetLocationId: 'residential-block' });
  const journey = t.r.state.world.transitByAgent?.[a];
  expect(journey).toBeDefined();
  const result = t.call(a, 'body.stop', {});
  expect(result.ok, result.error).toBe(true);
  expect((result.data as { stopped: string }).stopped).toBe('other-activity');
  expect(t.body(a)?.stopAfterCurrent).toBeUndefined();
  expect(t.r.state.world.transitByAgent?.[a]?.arrivesAt).toBe(journey!.arrivesAt);
});

test('habit-v2: a written tolerance buys within its price, or the same good next door; never beyond', () => {
  const t = open(manifestFor({ market: true, at: 'market' }));
  const [buyer, first, second] = t.ids as [string, string, string, string];
  const publish = (seller: string, id: string, unitPrice: number) =>
    t.ok(seller, 'offers.publish', {
      id,
      commodity: 'Wheat',
      description: '小麦',
      unitPrice,
      maxQuantity: 5,
      placeId: 'market',
      counter: true,
      shelf: 2,
    });
  publish(first, 'noodle-a', 2);
  publish(second, 'noodle-b', 3);
  t.call(first, 'offers.withdraw', {
    id: 'noodle-a',
    expectedRevision: t.r.state.world.residentCommerce!.offers['noodle-a']!.revision,
  });
  const leg = (maxUnitPrice: number) => ({
    kind: 'buy-counter' as const,
    offerId: 'noodle-a',
    offerRevision: 1,
    quantity: 1,
    maxTotal: 5,
    maxUnitPrice,
    orSamePlace: true,
  });
  const now = t.r.state.world.clock.now;
  const check = (state: typeof t.r.state, maxUnitPrice: number) =>
    checkLegTerms(state, buyer, leg(maxUnitPrice), null, now, now + 1000, {
      maxWalkLegMs: 3_600_000,
    });
  const habits = {
    ...t.r.state,
    habitTerms: {
      version: 'habit-v2' as const,
      maxHabits: 12,
      maxPriceRisePercent: 50,
      maxNearbyWalkMinutes: 20,
    },
  };
  // The first counter closed; the written "or the same good here" reaches the next one in price.
  expect(check(habits, 3)).toEqual({ ok: true, fill: { offerId: 'noodle-b', offerRevision: 1 } });
  // Beyond the written price it stops and hands back; without habit-v2 no tolerance exists.
  expect(check(habits, 2.5)).toMatchObject({ ok: false, reason: 'price-out-of-bounds' });
  expect(check(t.r.state, 3)).toMatchObject({ ok: false, facts: { tolerance: 'needs-habit-v2' } });
});
