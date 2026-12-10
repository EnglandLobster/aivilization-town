import { asLocationId } from '@aivilization/sim-core';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { OpenSocietyRuntime } from './runtime';
import { createOpenSocietyManifest, serializableWorldPolicy } from './manifest';
import { OPEN_SOCIETY_TOOLS } from './catalog';

/** Everyday acts in one call: what a resident leaves out is filled without a choice in it. */
const clean: (() => void)[] = [];
afterEach(() => {
  for (const f of clean.reverse()) f();
  clean.length = 0;
});
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'everyday-acts-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const m = createOpenSocietyManifest({
    count: 3,
    continuity: true,
    physicalProduction: true,
    initialization: 'newcomers',
  });
  const initialWorld = {
    ...m.initialWorld,
    agents: Object.fromEntries(
      Object.entries(m.initialWorld.agents).map(([id, a], i) => [
        id,
        {
          ...a,
          locationId: asLocationId('workshop'),
          residentialTier: 1,
          inventory: { Wheat: 3 },
          // The third resident is too tired to work.
          physiology: { energy: i === 2 ? 0 : 100, satiety: 100, health: 100 },
        },
      ]),
    ),
  };
  const r = new OpenSocietyRuntime(root, {
    ...m,
    initialWorld,
    worldPolicies: serializableWorldPolicy(m.seed, initialWorld, m.rhythm),
  });
  clean.push(() => r.close());
  const [a, b, c] = m.residents.map((x) => x.id) as [string, string, string];
  let n = 0;
  const call = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    r.beginTurn(actor);
    const v = r.invoke(actor, { name, arguments: args, requestId: `e${++n}` });
    r.finishTurn(actor, { summary: 'test' });
    return v;
  };
  const ok = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    const v = call(actor, name, args);
    expect(v.ok, `${name}: ${v.error}`).toBe(true);
    return v.data as Record<string, unknown> & { filled: Record<string, unknown> };
  };
  const time = (ms: number) => expect(r.advanceTime(ms, `t${++n}`).ok).toBe(true);
  const replay = () => {
    const before = structuredClone(r.state);
    r.close();
    const next = new OpenSocietyRuntime(root);
    clean.push(() => next.close());
    expect(next.state).toEqual(before);
  };
  return { r, a, b, c, call, ok, time, replay };
}
const materials = (t: ReturnType<typeof fixture>) => t.r.state.world.materials!;

test('gather N of a source and work on it now is one call; taking the goods is one more', () => {
  const t = fixture();
  const source = materials(t).extraction!.sources['source-wheat']!;
  const data = t.ok(t.a, 'production.gather', {
    sourceId: 'source-wheat',
    quantity: 2,
    forSeconds: 3600,
  });
  // The result names everything the system filled in.
  const { id, createdStock } = data.filled as { id: string; createdStock: string };
  expect(data.filled).toEqual({
    id,
    createdStock,
    stockId: createdStock,
    expectedRevision: 1,
    sourceRevision: source.revision,
    workers: [t.a],
    productName: 'Wheat',
    description: '',
  });
  expect((data.receipts as { operation: string }[]).map((r) => r.operation)).toEqual([
    'create-stock',
    'create-extraction',
    'start-production',
  ]);
  // Three explicit material events in one commit.
  const commit = [...t.r.journal.commits]
    .reverse()
    .find((c) => c.capability === 'production.gather')!;
  expect(commit.worldEvents!.map((e) => e.type)).toEqual([
    'ResidentMaterialsCommitted',
    'ResidentMaterialsCommitted',
    'ResidentMaterialsCommitted',
  ]);
  expect(materials(t).stocks[createdStock]).toMatchObject({
    locationId: source.locationId,
    ownerId: t.a,
  });
  expect(materials(t).productions[id]!.session).toMatchObject({ actorId: t.a });
  t.time(3_600_000);
  expect(materials(t).stocks[createdStock]!.inventory).toEqual({ Wheat: 2 });
  // Taking the result: your own stock here holding these goods.
  const taken = t.ok(t.a, 'stocks.withdraw', { items: { Wheat: 2 } });
  expect(taken.filled).toEqual({ id: createdStock });
  expect(t.r.state.world.agents[t.a]!.inventory.Wheat).toBe(5);
  // A second gather uses the same stock instead of making another.
  const again = t.ok(t.a, 'production.gather', { sourceId: 'source-wheat', quantity: 1 });
  expect(again.filled).toMatchObject({ stockId: createdStock });
  expect(again.filled.createdStock).toBeUndefined();
  t.replay();
});

test('the short gather commits the same material facts as the full form written by hand', () => {
  const short = fixture(),
    full = fixture();
  const filled = short.ok(short.a, 'production.gather', {
    sourceId: 'source-wheat',
    quantity: 2,
    forSeconds: 600,
  }).filled as { id: string; createdStock: string };
  full.ok(full.a, 'stocks.create', {
    id: filled.createdStock,
    title: 'Stock at workshop',
    locationId: 'workshop',
  });
  full.ok(full.a, 'production.gather', {
    id: filled.id,
    stockId: filled.createdStock,
    expectedRevision: 1,
    sourceId: 'source-wheat',
    sourceRevision: materials(full).extraction!.sources['source-wheat']!.revision,
    quantity: 2,
    productName: 'Wheat',
    description: '',
    workers: [full.a],
  });
  full.ok(full.a, 'production.start', {
    id: filled.id,
    expectedRevision: 1,
    until: full.r.state.world.clock.now + 600_000,
  });
  expect(materials(short).stocks).toEqual(materials(full).stocks);
  expect(materials(short).productions).toEqual(materials(full).productions);
  expect(materials(short).extraction).toEqual(materials(full).extraction);
});

test('the call is atomic: a refused start leaves no stock, batch or reservation behind', () => {
  const t = fixture();
  const before = structuredClone(materials(t));
  const refused = t.call(t.c, 'production.gather', {
    sourceId: 'source-wheat',
    quantity: 1,
    forSeconds: 3600,
  });
  expect(refused.ok).toBe(false);
  expect(refused.error).toBe('insufficient-production-effort-budget');
  expect(materials(t)).toEqual(before);
  // Starting your own work needs you among the workers.
  expect(
    t.call(t.a, 'production.gather', {
      sourceId: 'source-wheat',
      quantity: 1,
      workers: [t.b],
      forSeconds: 60,
    }).error,
  ).toBe('for-seconds-starts-your-own-work: list yourself among the workers');
  expect(t.call(t.a, 'production.gather', { sourceId: 'nowhere', quantity: 1 }).error).toBe(
    'material-source-not-found',
  );
});

test('create, deposit, start and stocks create in their short forms', () => {
  const t = fixture();
  // No stock of yours here: create says what to do first.
  expect(t.call(t.a, 'production.create', { recipeId: 'flour', quantity: 1 }).error).toBe(
    'no-own-stock-here: deposit the inputs into your stock at workshop first; stocks.deposit without an id makes it (the deposit operation of the stocks group)',
  );
  const deposit = t.ok(t.a, 'stocks.deposit', { items: { Wheat: 3 } });
  const stockId = deposit.filled.createdStock as string;
  expect(deposit.filled).toMatchObject({ id: stockId, expectedRevision: 1 });
  expect(materials(t).stocks[stockId]!.inventory).toEqual({ Wheat: 3 });
  const batch = t.ok(t.a, 'production.create', { recipeId: 'flour', quantity: 1 });
  expect(batch.filled).toMatchObject({
    stockId,
    workers: [t.a],
    productName: 'Flour',
    description: '',
  });
  const id = batch.filled.id as string;
  const started = t.ok(t.a, 'production.start', { id, forSeconds: 60 });
  expect(started.filled).toEqual({ expectedRevision: 1 });
  // A stock with nothing said: a new one here.
  t.time(3_600_000);
  const made = t.ok(t.a, 'stocks.create');
  expect(Object.keys(made.filled).sort()).toEqual(['id', 'locationId', 'title']);
  expect(made.filled).toMatchObject({ locationId: 'workshop', title: 'Stock at workshop' });
  expect(made.filled.id).toMatch(/^stock-[0-9a-f]{12}$/);
  t.replay();
});

test('a revision of someone else’s resource is never filled in for you', () => {
  const t = fixture();
  const stockId = t.ok(t.a, 'stocks.create').filled.id as string;
  t.ok(t.a, 'stocks.configure', {
    id: stockId,
    expectedRevision: 1,
    contributors: [t.b],
    readers: [],
  });
  expect(t.call(t.b, 'stocks.deposit', { id: stockId, items: { Wheat: 1 } }).error).toBe(
    'expectedRevision-required: it may be left out only for your own stock; read it and give its revision',
  );
  t.ok(t.b, 'stocks.deposit', { id: stockId, expectedRevision: 2, items: { Wheat: 1 } });
});

test('offers, orders and plans made without an ID get one, named in the result', () => {
  const t = fixture();
  const offer = t.ok(t.a, 'offers.publish', {
    commodity: 'Wheat',
    description: '小麦',
    unitPrice: 3,
    maxQuantity: 10,
  });
  const offerId = offer.filled.id as string;
  expect(offerId).toMatch(/^offer-[0-9a-f]{12}$/);
  expect(t.r.state.world.residentCommerce!.offers[offerId]).toMatchObject({ kind: 'goods' });
  const order = t.ok(t.b, 'orders.create', { offerId, offerRevision: 1, quantity: 2 });
  expect(t.r.state.world.residentCommerce!.orders[order.filled.id as string]).toMatchObject({
    offerId,
    quantity: 2,
  });
  // A service offer is a service without saying so.
  const service = t.ok(t.a, 'offers.publish', {
    commodity: 'service',
    description: '修理',
    unitPrice: 5,
    maxQuantity: 1,
  });
  expect(t.r.state.world.residentCommerce!.offers[service.filled.id as string]).toMatchObject({
    kind: 'service',
  });
  // The full form keeps its own ID and reports nothing filled.
  const named = t.ok(t.a, 'offers.publish', {
    id: 'mine',
    kind: 'goods',
    commodity: 'Wheat',
    description: '小麦',
    unitPrice: 3,
    maxQuantity: 10,
  });
  expect(named.filled).toBeUndefined();
});

test('every argument left optional by a short form says what happens when it is left out', () => {
  const short = {
    'production.gather': [
      'id',
      'stockId',
      'expectedRevision',
      'sourceRevision',
      'productName',
      'description',
      'workers',
    ],
    'production.create': [
      'id',
      'stockId',
      'expectedRevision',
      'productName',
      'description',
      'workers',
    ],
    'production.start': ['expectedRevision'],
    'stocks.create': ['id', 'title', 'locationId'],
    'stocks.deposit': ['id', 'expectedRevision'],
    'stocks.withdraw': ['id'],
    'offers.publish': ['id', 'kind'],
    'orders.create': ['id'],
    'payments.request': ['id'],
    'deposits.lock': ['id'],
    'schedule.plan': ['id'],
    'schedule.remind': ['id'],
  };
  for (const [name, args] of Object.entries(short)) {
    const tool = OPEN_SOCIETY_TOOLS.find((x) => x.name === name)!;
    for (const arg of args) {
      expect(tool.inputSchema.required, `${name} ${arg}`).not.toContain(arg);
      expect(tool.inputSchema.properties[arg]!.description, `${name} ${arg}`).toMatch(
        /[Ll]eft out/,
      );
    }
  }
});
