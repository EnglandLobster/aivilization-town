import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import type { OpenSocietyManifest } from '../types';
import { createTownManifest, TOWN_INTERDEPENDENT_PROFILE } from '../runProfile';
import { serializableWorldPolicy } from '../manifest';
import { OpenSocietyRuntime } from '../runtime';
import { digest, OpenSocietyJournal } from '../journal';
import { checkLegTerms } from './bodyTerms';
import { residentActivityStage } from './activityStage';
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
      const v = r.advanceTime(Math.min(86_400_000, at - r.state.world.clock.now), `a-${at}`);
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
