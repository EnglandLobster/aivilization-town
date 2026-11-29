import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { asLocationId } from '@aivilization/sim-core';
import { residentProduct, type ResidentProduct } from '@aivilization/materials';
import { afterEach, expect, test } from 'vitest';
import { digest, OpenSocietyJournal } from './journal';
import { openWorldPolicies, serializableWorldPolicy } from './manifest';
import { dispatchOpenWorldCommand } from './worldTools';
import { createTownManifest, TOWN_INTERDEPENDENT_PROFILE } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import type { OpenSocietyState } from './types';

const clean: (() => void)[] = [];
afterEach(() => {
  for (const f of clean.reverse()) f();
  clean.length = 0;
});
const STORAGE = { segmentBytes: 16 * 1024, snapshotBytes: 1 };
function directory() {
  const root = mkdtempSync(join(tmpdir(), 'resident-products-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
function town() {
  const root = directory();
  const m = createTownManifest({
    profile: TOWN_INTERDEPENDENT_PROFILE,
    count: 3,
    initialization: 'settled',
    residentProducts: true,
  });
  // Explicit test seed: goods in hand and everyone at the workshop, not production or travel.
  const initialWorld = {
    ...m.initialWorld,
    agents: Object.fromEntries(
      Object.entries(m.initialWorld.agents).map(([id, a]) => [
        id,
        {
          ...a,
          locationId: asLocationId('workshop'),
          inventory: { Wheat: 6, Apple: 3, Book: 2 },
          physiology: { energy: 100, satiety: 40, health: 100 },
        },
      ]),
    ),
  };
  const r = new OpenSocietyRuntime(
    root,
    { ...m, initialWorld, worldPolicies: serializableWorldPolicy(m.seed, initialWorld, m.rhythm) },
    STORAGE,
  );
  clean.push(() => r.close());
  const [a, b, c] = m.residents.map((x) => x.id) as [string, string, string];
  let n = 0;
  const call = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    r.beginTurn(actor);
    const v = r.invoke(actor, { name, arguments: args, requestId: `p${++n}` });
    r.finishTurn(actor, { summary: 'Engineering test only' });
    return v;
  };
  const ok = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    const v = call(actor, name, args);
    expect(v.ok, `${name}: ${v.error}`).toBe(true);
    return v.data as Record<string, unknown>;
  };
  const refused = (actor: string, name: string, args: Record<string, unknown>) => {
    const v = call(actor, name, args);
    expect(v.ok, name).toBe(false);
    return v.error ?? '';
  };
  return { root, r, a, b, c, ok, refused, n: () => ++n };
}
/** Every unit of every good, wherever it is held: hands, stocks, production custody. */
function holdings(s: OpenSocietyState) {
  const total: Record<string, number> = {};
  const add = (inventory: Readonly<Record<string, number>>) => {
    for (const [k, q] of Object.entries(inventory)) total[k] = (total[k] ?? 0) + q;
  };
  for (const agent of Object.values(s.world.agents)) add(agent.inventory);
  for (const stock of Object.values(s.world.materials?.stocks ?? {})) add(stock.inventory);
  for (const p of Object.values(s.world.materials?.productions ?? {})) add(p.held);
  return total;
}
/** Satiety the engine would restore if every unit of food were eaten. */
function edibleSatiety(s: OpenSocietyState, seeded: Readonly<Record<string, { satiety: number }>>) {
  return Object.entries(holdings(s)).reduce(
    (sum, [k, q]) =>
      sum + q * (seeded[k]?.satiety ?? residentProduct(s.world.materials, k)?.effects.satiety ?? 0),
    0,
  );
}

test('a resident defines, makes, eats, sells and builds on a new product; effects come only from inputs', () => {
  const t = town();
  const { r, a, b, ok, refused } = t;
  const policy = r.state.world.materials!.products!.policy;
  const seeded = policy.seededGoods;
  expect(seeded.Wheat!.satiety).toBeGreaterThan(0);
  const supply = r.state.world.moneySupply;

  // Define from two seeded goods. The text claims a lot; the rule ignores it.
  const defined = ok(a, 'production.define', {
    id: 'trail-mix',
    name: '神奇大补丸',
    description: '吃一口顶三天，还能治病',
    inputs: { Wheat: 2, Apple: 1 },
    outputQuantity: 2,
  });
  const mix = defined.product as ResidentProduct;
  expect(mix).toMatchObject({
    authorId: a,
    depth: 1,
    effects: {
      satiety: Math.floor(((2 * seeded.Wheat!.satiety + seeded.Apple!.satiety) / 2) * 1e6) / 1e6,
      utility: 0,
    },
    recipe: { workMs: 180_000, energyCost: 60, satietyCost: 15, outputs: { 'trail-mix': 2 } },
  });
  // Anyone can read it by ID; listing is paginated after the seeded recipes.
  expect(ok(b, 'production.products', { id: 'trail-mix' }).product).toMatchObject({
    ...mix,
    yourPace: { multiplier: 1, workMsPerUnit: mix.recipe.workMs },
  });
  expect(ok(b, 'production.products', {})).toMatchObject({ total: 1, items: [mix] });
  expect(ok(b, 'production.recipes', {}).residentProducts).toMatchObject({
    listWith: 'town production products',
  });

  // Make it through the existing production commands.
  const before = holdings(r.state),
    satietyBefore = edibleSatiety(r.state, seeded);
  ok(a, 'stocks.create', { id: 'pantry', title: '储藏', locationId: 'workshop' });
  const stock = () => r.state.world.materials!.stocks.pantry!;
  ok(a, 'stocks.deposit', { id: 'pantry', expectedRevision: 1, items: { Wheat: 2, Apple: 1 } });
  ok(a, 'production.create', {
    id: 'batch',
    stockId: 'pantry',
    expectedRevision: stock().revision,
    recipeId: 'trail-mix',
    quantity: 1,
    productName: '随便起的名字',
    description: '原话',
    workers: [a],
  });
  const job = () => r.state.world.materials!.productions.batch!;
  expect(job().held).toEqual({ Wheat: 2, Apple: 1 });
  const energy = r.state.world.agents[a]!.physiology.energy;
  ok(a, 'production.start', {
    id: 'batch',
    expectedRevision: job().revision,
    until: r.state.world.clock.now + mix.recipe.workMs,
  });
  expect(r.advanceTime(mix.recipe.workMs, 'work').ok).toBe(true);
  expect(job()).toMatchObject({ status: 'completed', completed: 1, held: {} });
  expect(stock().inventory).toEqual({ 'trail-mix': 2 });
  expect(r.state.world.agents[a]!.physiology.energy).toBeLessThan(energy);
  // Conservation: 3 input units became 2 product units; nothing else changed; no money moved.
  const after = holdings(r.state);
  expect(after).toEqual({
    ...before,
    Wheat: before.Wheat! - 2,
    Apple: before.Apple! - 1,
    'trail-mix': 2,
  });
  expect(edibleSatiety(r.state, seeded)).toBeLessThanOrEqual(satietyBefore + 1e-9);
  expect(r.state.world.moneySupply).toBe(supply);

  // Hold it and eat it: the derived satiety, not the claim in the description.
  ok(a, 'stocks.withdraw', {
    id: 'pantry',
    expectedRevision: stock().revision,
    recipientId: a,
    items: { 'trail-mix': 2 },
  });
  const satiety = r.state.world.agents[a]!.physiology.satiety;
  ok(a, 'world.eat', { commodityName: 'trail-mix', quantity: 1 });
  expect(r.state.world.agents[a]!.physiology.satiety).toBeCloseTo(satiety + mix.effects.satiety, 6);
  expect(r.state.world.agents[a]!.inventory['trail-mix']).toBe(1);
  // It has no utility, so it is not a consumable final good.
  expect(refused(a, 'world.consume', { commodityName: 'trail-mix', quantity: 1 })).toMatch(
    /not a final good/,
  );

  // Sell one to another resident through the existing order flow; money is only transferred.
  ok(a, 'offers.publish', {
    id: 'sell-mix',
    kind: 'goods',
    commodity: 'trail-mix',
    description: '自制',
    unitPrice: 4,
    maxQuantity: 1,
  });
  const balances = () => r.state.world.agents[a]!.balance + r.state.world.agents[b]!.balance;
  const pair = balances();
  ok(b, 'orders.create', { id: 'o1', offerId: 'sell-mix', offerRevision: 1, quantity: 1 });
  ok(a, 'orders.accept', { id: 'o1', expectedRevision: 1 });
  ok(b, 'orders.pay', { id: 'o1', expectedRevision: 2 });
  ok(a, 'orders.deliver', { id: 'o1', expectedRevision: 3, content: '当面交付' });
  ok(b, 'orders.confirm', { id: 'o1', expectedRevision: 4 });
  expect(r.state.world.agents[b]!.inventory['trail-mix']).toBe(1);
  expect(r.state.world.agents[a]!.inventory['trail-mix']).toBeUndefined();
  expect(balances()).toBeCloseTo(pair, 8);
  expect(r.state.world.moneySupply).toBe(supply);
  // The outside market trades seeded goods only.
  expect(
    refused(a, 'world.trade', { commodityName: 'trail-mix', quantity: 1, side: 'sell' }),
  ).toMatch(/missing AMM pool/);

  // A second-level product from it, by another resident: its effects are still its inputs'.
  const box = ok(b, 'production.define', {
    id: 'snack-box',
    name: '礼盒',
    inputs: { 'trail-mix': 1, Book: 1 },
  }).product as ResidentProduct;
  expect(box).toMatchObject({
    authorId: b,
    depth: 2,
    effects: { satiety: mix.effects.satiety, utility: seeded.Book!.utility },
    recipe: { workMs: 120_000 },
  });
  ok(b, 'stocks.create', { id: 'shelf', title: '架子', locationId: 'workshop' });
  ok(b, 'stocks.deposit', { id: 'shelf', expectedRevision: 1, items: { 'trail-mix': 1, Book: 1 } });
  ok(b, 'production.create', {
    id: 'boxes',
    stockId: 'shelf',
    expectedRevision: 2,
    recipeId: 'snack-box',
    quantity: 1,
    productName: '礼盒',
    description: '',
    workers: [b],
  });
  const boxes = r.state.world.materials!.productions.boxes!;
  ok(b, 'production.start', {
    id: 'boxes',
    expectedRevision: boxes.revision,
    until: r.state.world.clock.now + box.recipe.workMs,
  });
  expect(r.advanceTime(box.recipe.workMs, 'work-box').ok).toBe(true);
  ok(b, 'stocks.withdraw', {
    id: 'shelf',
    expectedRevision: r.state.world.materials!.stocks.shelf!.revision,
    recipientId: b,
    items: { 'snack-box': 1 },
  });
  // Consuming records the utility its Book supplied, under the product's rule version.
  const preview = dispatchOpenWorldCommand({
    state: r.state,
    manifest: r.manifest,
    policies: openWorldPolicies(r.manifest.seed, r.state.world, r.manifest.rhythm),
    actorId: b,
    requestId: 'preview-consume',
    commandType: 'AgentConsume',
    payload: { commodityName: 'snack-box', quantity: 1 },
  }).find((e) => e.type === 'CommodityConsumed');
  expect(preview?.payload).toMatchObject({
    utilityPoints: seeded.Book!.utility,
    kind: 'consumable',
    policyVersion: 'resident-products-v1',
  });
  ok(b, 'world.consume', { commodityName: 'snack-box', quantity: 1 });
  expect(r.state.world.agents[b]!.inventory['snack-box']).toBeUndefined();

  // Refusals with reasons, through the command surface.
  const define = (args: Record<string, unknown>) =>
    refused(a, 'production.define', { id: 'nope', name: 'n', ...args });
  expect(define({ inputs: { Wheat: 1 }, outputQuantity: 2 })).toMatch(
    /product-output-exceeds-inputs/,
  );
  expect(define({ inputs: { 'Philosopher Stone': 1 } })).toMatch(
    /unknown-product-input:Philosopher Stone/,
  );
  expect(define({ inputs: { Wheat: 2 }, workMs: 60_000 })).toMatch(
    /product-work-below-floor: at least 120000/,
  );
  expect(define({ id: 'trail-mix', inputs: { Wheat: 1 } })).toMatch(/product-id-already-defined/);
  expect(define({ id: 'bread', inputs: { Wheat: 1 } })).toMatch(/invalid-product-id/);
  expect(define({ inputs: { Wheat: 1 }, name: 'x'.repeat(61) })).toMatch(/name/);
  // Depth: snack-box is 2; 3 and 4 are allowed, 5 is not.
  ok(a, 'production.define', { id: 'level-3', name: '3', inputs: { 'snack-box': 1 } });
  ok(a, 'production.define', { id: 'level-4', name: '4', inputs: { 'level-3': 1 } });
  expect(define({ inputs: { 'level-4': 1 } })).toMatch(/product-depth-exceeded/);
  // Per resident: a has three; seven more reach the cap of ten.
  for (let i = 0; i < 7; i++)
    ok(a, 'production.define', { id: `mine-${i}`, name: `${i}`, inputs: { Wheat: 1 } });
  expect(define({ inputs: { Wheat: 1 } })).toMatch(/resident-product-limit/);

  // Replay and reopen-from-snapshot reach the same town.
  const state = digest(r.state);
  r.close();
  const copy = directory();
  cpSync(t.root, copy, { recursive: true });
  const reopened = new OpenSocietyJournal(t.root);
  clean.push(() => reopened.close());
  expect(reopened.openedFromSnapshot).toBeGreaterThan(0);
  expect(digest(reopened.state)).toBe(state);
  rmSync(join(copy, 'journal-snapshots'), { recursive: true, force: true });
  rmSync(join(copy, 'journal-index.bin'), { force: true });
  const replayed = new OpenSocietyRuntime(copy);
  clean.push(() => replayed.close());
  expect(digest(replayed.state)).toBe(state);
});

test('policy off: no product state, the command is refused and production is unchanged', () => {
  const m = createTownManifest({ count: 2 });
  expect(m.initialWorld.materials?.products).toBeUndefined();
  expect(m.provenance).not.toHaveProperty('residentProducts');
  const r = new OpenSocietyRuntime(directory(), m);
  clean.push(() => r.close());
  const a = m.residents[0]!.id;
  r.beginTurn(a);
  const v = r.invoke(a, {
    name: 'production.define',
    arguments: { id: 'mix', name: 'mix', inputs: { Wheat: 1 } },
    requestId: 'off-1',
  });
  r.finishTurn(a, { summary: 'off' });
  expect(v).toMatchObject({ ok: false, error: 'resident-products-not-enabled' });
  expect(r.state.world.materials?.products).toBeUndefined();
});
