import { cpSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, beforeAll, afterAll } from 'vitest';

// Legacy gen2 affordance-menu compatibility test; new towns default to toolSet: 'ai-native'.
let __prevToolSet: string | undefined;
beforeAll(() => {
  __prevToolSet = process.env.AIVILIZATION_RESIDENT_TOOL_SET;
  process.env.AIVILIZATION_RESIDENT_TOOL_SET = 'gen2';
});
afterAll(() => {
  if (__prevToolSet === undefined) delete process.env.AIVILIZATION_RESIDENT_TOOL_SET;
  else process.env.AIVILIZATION_RESIDENT_TOOL_SET = __prevToolSet;
});

import { createTownManifest, townV2LifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { digest } from '../jsonCommitments';
import { legalCapacityOf } from '../lifeCourseV2/legalCapacity';
import { residentIdentity } from '../residentIdentity';
import { townDefinitionReference } from '@aivilization/world';
import { snapshotJson } from '../journalStorage';
import type { ResidentRoutine } from './routineTypes';

const HOUR = 3_600_000;
const GOOD = '日用品';
const OFFER_ID = 'hv3-goods';
const roots: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];
afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function makeTown(seed = 'habit-v3-test') {
  const root = mkdtempSync(join(tmpdir(), 'habit-v3-'));
  roots.push(root);
  const manifest = createTownManifest({
    profile: 'county-g2',
    count: 40,
    seed,
    ...townV2LifeFeatures(1),
  });
  const runtime = new OpenSocietyRuntime(root, manifest);
  runtimes.push(runtime);
  let seq = 0;
  const requestId = (name: string) => `hv3-${++seq}-${name.replace(/[^a-z0-9_-]/giu, '_')}`;

  const withTurn = <T>(actor: string, run: () => T): T => {
    runtime.beginTurn(actor);
    try {
      return run();
    } finally {
      runtime.finishTurn(actor, { summary: 'habit-v3 test' });
    }
  };
  const call = (actor: string, name: string, args: Readonly<Record<string, unknown>> = {}) =>
    withTurn(actor, () =>
      runtime.invoke(actor, { name, arguments: args, requestId: requestId(name) }),
    );
  const advance = (ms: number) => {
    const result = runtime.advanceTime(ms, requestId('advance'));
    expect(result.ok, result.error).toBe(true);
  };
  const advanceUntil = (done: () => boolean, maxHours = 36): boolean => {
    for (let hour = 0; hour < maxHours; hour += 1) {
      if (done()) return true;
      advance(HOUR);
    }
    return done();
  };
  const moveTo = (actor: string, target: string) => {
    if (runtime.state.world.agents[actor]?.locationId === target) return;
    const moved = call(actor, 'world.move', { targetLocationId: target });
    expect(moved.ok, moved.error).toBe(true);
    for (let step = 0; step < 96; step += 1) {
      if (runtime.state.world.agents[actor]?.locationId === target) return;
      advance(5 * 60_000);
    }
    expect(runtime.state.world.agents[actor]?.locationId).toBe(target);
  };

  const shop = runtime.state.world.enterprises['supermarket']!;
  const owner = shop.ownerAgentId;
  moveTo(owner, 'county-supermarket');

  const publishGoods = (shelf: number, price = 8) => {
    const published = call(owner, 'offers.publish', {
      id: OFFER_ID,
      kind: 'goods',
      commodity: GOOD,
      description: 'habit-v3 test counter',
      unitPrice: price,
      maxQuantity: Math.max(60, shelf),
      placeId: 'county-supermarket',
      asEnterpriseId: 'supermarket',
      counter: true,
      shelf,
    });
    expect(published.ok, published.error).toBe(true);
  };

  const reprice = (price: number) => {
    const offer = runtime.state.world.residentCommerce!.offers[OFFER_ID]!;
    const repriced = call(owner, 'offers.reprice', {
      id: offer.id,
      expectedRevision: offer.revision,
      unitPrice: price,
    });
    expect(repriced.ok, repriced.error).toBe(true);
  };

  const buyer = Object.values(runtime.state.world.agents)
    .filter(
      (agent) =>
        agent.job === null &&
        agent.balance >= 50_000 &&
        agent.agentId !== owner &&
        legalCapacityOf(runtime.state, agent.agentId) === 'full' &&
        runtime.state.residents[agent.agentId]?.deceased === undefined,
    )
    .sort((a, b) => b.balance - a.balance || a.agentId.localeCompare(b.agentId, 'en'))[0]!;

  const setBuyHabit = (options: {
    readonly maxPrice?: number;
    readonly whenBelow?: number;
    readonly upTo?: number;
    readonly supplier?: string;
    readonly id?: string;
    readonly revision?: number;
  }) => {
    const held = runtime.state.world.agents[buyer.agentId]!.inventory[GOOD] ?? 0;
    const whenBelow = options.whenBelow ?? held + 1;
    const upTo = options.upTo ?? held + 2;
    return call(buyer.agentId, 'habits.set', {
      kind: 'buy',
      commodity: GOOD,
      whenBelow,
      upTo,
      maxUnitPrice: options.maxPrice ?? 10,
      orSamePlace: true,
      ...(options.supplier === undefined ? {} : { supplierId: options.supplier }),
      ...(options.id === undefined ? {} : { id: options.id }),
      ...(options.revision === undefined ? {} : { expectedRevision: options.revision }),
    });
  };

  const routineOf = (id: string): ResidentRoutine | undefined =>
    runtime.state.residents[buyer.agentId]?.routines?.find((routine) => routine.id === id);

  return {
    root,
    runtime,
    owner,
    shopId: 'supermarket',
    buyer: buyer.agentId,
    call,
    advance,
    advanceUntil,
    publishGoods,
    reprice,
    setBuyHabit,
    routineOf,
    withTurn,
    requestId,
  };
}

function attentionException(runtime: OpenSocietyRuntime, actorId: string, reason: string) {
  const resident = runtime.state.residents[actorId]!;
  const pending = (resident.attention?.pending ?? []).filter(
    (signal) => signal.type === 'habit-exception',
  );
  expect(pending.length).toBeGreaterThan(0);
  const signal = pending.find((entry) => entry.key.endsWith(`:${reason}`));
  expect(signal, `expected ${reason} in ${pending.map((p) => p.key).join(', ')}`).toBeDefined();
  expect(signal!.summary).toContain(reason);
  expect(signal!.urgency).toBe('immediate');
  expect(signal!.deliverAt).toBe(signal!.detectedAt);
  expect(resident.wakeReason).toMatch(/^interrupt:habit-exception:/u);
  expect(resident.nextWakeAt).toBeLessThanOrEqual(runtime.state.world.clock.now);
  return resident;
}

function completedOrders(runtime: OpenSocietyRuntime, buyerId: string, offerId = OFFER_ID) {
  return Object.values(runtime.state.world.residentCommerce?.orders ?? {}).filter(
    (order) =>
      order.buyerId === buyerId && order.offerId === offerId && order.status === 'completed',
  );
}

type CounterPayment = {
  readonly reason: string;
  readonly entries: readonly {
    readonly account: { readonly accountId: string; readonly sector: string };
    readonly amount: number;
  }[];
};

/** The balanced transaction the commerce commit recorded for one counter order. */
function counterPayment(
  runtime: OpenSocietyRuntime,
  fromSequence: number,
  orderId: string,
): CounterPayment | undefined {
  const commits = runtime.journal.readCommits(
    fromSequence,
    runtime.state.revision - fromSequence + 1,
  );
  for (const commit of commits) {
    for (const event of commit.worldEvents ?? []) {
      if (event.type !== 'ResidentCommerceCommitted') continue;
      const payload = event.payload as unknown as {
        readonly events?: readonly {
          readonly type: string;
          readonly order?: { readonly id?: string };
        }[];
        readonly transactions?: readonly CounterPayment[];
      };
      if (
        !(payload.events ?? []).some(
          (entry) => entry.type === 'OrderChanged' && entry.order?.id === orderId,
        )
      )
        continue;
      const payment = (payload.transactions ?? []).find(
        (entry) => entry.reason === 'orders.buy-now',
      );
      if (payment !== undefined) return payment;
    }
  }
  return undefined;
}

function expectCounterPayment(
  payment: CounterPayment | undefined,
  buyerId: string,
  shopId: string,
  total: number,
): void {
  expect(payment).toBeDefined();
  if (payment === undefined) throw new Error('expected a counter payment transaction');
  expect(payment.entries.reduce((sum, entry) => sum + entry.amount, 0)).toBe(0);
  const debits = payment.entries.filter((entry) => entry.amount < 0);
  const credits = payment.entries.filter((entry) => entry.amount > 0);
  expect(debits).toHaveLength(1);
  expect(credits).toHaveLength(1);
  expect(debits[0]!.amount).toBe(-total);
  expect(debits[0]!.account).toMatchObject({ accountId: `agent:${buyerId}`, sector: 'agent' });
  expect(credits[0]!.amount).toBe(total);
  expect(credits[0]!.account).toMatchObject({
    accountId: `enterprise:${shopId}`,
    sector: 'enterprise',
  });
}

test('habit-v3 buys from the named supplier, conserves money and goods, replays identically, and cancel stops it', () => {
  const t = makeTown('habit-v3-normal');
  t.publishGoods(8, 8);
  const heldBefore = t.runtime.state.world.agents[t.buyer]!.inventory[GOOD] ?? 0;
  const displayName = residentIdentity(t.runtime.state, t.runtime.manifest, t.owner)!.displayName;
  // Resolve the supplier by display name, not only by raw ID.
  const set = t.setBuyHabit({ supplier: displayName });
  expect(set.ok, set.error).toBe(true);
  const routine = (set.data as { routine: ResidentRoutine }).routine;
  expect(routine.revision).toBe(1);
  expect(routine.spec.kind).toBe('buy');
  if (routine.spec.kind !== 'buy') throw new Error('expected buy spec');
  expect(routine.spec.supplierId).toBe(t.owner);
  expect(routine.spec.offerId).toBe(OFFER_ID);

  const sequenceBefore = t.runtime.state.revision;
  const shopCashBefore = t.runtime.state.world.enterprises[t.shopId]!.balance;
  const shelfBefore = t.runtime.state.world.residentCommerce!.offers[OFFER_ID]!.shelf!;
  const orderIdsBefore = new Set(completedOrders(t.runtime, t.buyer).map((order) => order.id));
  expect(
    t.advanceUntil(
      () => (t.runtime.state.world.agents[t.buyer]!.inventory[GOOD] ?? 0) > heldBefore,
    ),
  ).toBe(true);
  const bought = (t.runtime.state.world.agents[t.buyer]!.inventory[GOOD] ?? 0) - heldBefore;
  const newOrders = completedOrders(t.runtime, t.buyer).filter(
    (order) => !orderIdsBefore.has(order.id),
  );
  const shopGain = t.runtime.state.world.enterprises[t.shopId]!.balance - shopCashBefore;
  const shelfAfter = t.runtime.state.world.residentCommerce!.offers[OFFER_ID]!.shelf!;
  expect(newOrders).toHaveLength(1);
  const order = newOrders[0]!;
  expect(order).toMatchObject({
    sellerId: t.owner,
    quantity: 2,
    total: 1_600,
    commodity: GOOD,
    status: 'completed',
  });
  expect(bought).toBe(order.quantity);
  expect(shopGain).toBe(order.total);
  expect(shelfBefore - shelfAfter).toBe(order.quantity);
  expectCounterPayment(
    counterPayment(t.runtime, sequenceBefore, order.id),
    t.buyer,
    t.shopId,
    order.total,
  );

  const live = digest(t.runtime.state);
  const liveSnapshot = snapshotJson(t.runtime.state);
  replayCopy(t.root, live, liveSnapshot);

  // Changing the habit keeps the supplier even when the change does not name it again.
  const modifiedHeld = t.runtime.state.world.agents[t.buyer]!.inventory[GOOD] ?? 0;
  const modified = t.setBuyHabit({
    id: routine.id,
    revision: routine.revision,
    whenBelow: modifiedHeld + 2,
    upTo: modifiedHeld + 5,
    maxPrice: 10,
  });
  expect(modified.ok, modified.error).toBe(true);
  const changed = (modified.data as { routine: ResidentRoutine }).routine;
  expect(changed.revision).toBe(2);
  if (changed.spec.kind !== 'buy') throw new Error('expected buy spec');
  expect(changed.spec.supplierId).toBe(t.owner);

  const cancelled = t.call(t.buyer, 'routines.cancel', {
    id: routine.id,
    expectedRevision: changed.revision,
  });
  expect(cancelled.ok, cancelled.error).toBe(true);
  expect(t.routineOf(routine.id)?.status).toBe('cancelled');
  const beforeCancelAdvance = t.runtime.state.world.agents[t.buyer]!.inventory[GOOD] ?? 0;
  t.advance(24 * HOUR);
  t.advance(2 * HOUR);
  expect(t.runtime.state.world.agents[t.buyer]!.inventory[GOOD] ?? 0).toBe(beforeCancelAdvance);
  expect(
    (t.runtime.state.residents[t.buyer]?.attention?.pending ?? []).some(
      (signal) => signal.type === 'habit-exception',
    ),
  ).toBe(false);
}, 60_000);

function replayCopy(sourceDir: string, expectedDigest: string, expectedSnapshot: string): void {
  const copy = mkdtempSync(join(tmpdir(), 'habit-v3-replay-'));
  roots.push(copy);
  cpSync(sourceDir, copy, { recursive: true });
  for (const name of readdirSync(copy))
    if (/lock/iu.test(name)) rmSync(join(copy, name), { force: true });
  const replayed = new OpenSocietyRuntime(copy);
  try {
    expect(digest(replayed.state)).toBe(expectedDigest);
    expect(snapshotJson(replayed.state)).toBe(expectedSnapshot);
    expect(replayed.journal.verifyFromGenesis().commits).toBe(replayed.state.revision);
  } finally {
    replayed.close();
  }
}

test('habit-v3 price rise stops, names the exception, wakes the resident, and a raised cap buys next day', () => {
  const t = makeTown('habit-v3-price');
  t.publishGoods(8, 8);
  const heldBefore = t.runtime.state.world.agents[t.buyer]!.inventory[GOOD] ?? 0;
  const set = t.setBuyHabit({ supplier: t.owner, maxPrice: 10 });
  expect(set.ok, set.error).toBe(true);
  const routine = (set.data as { routine: ResidentRoutine }).routine;
  t.reprice(12);

  const shopBefore = t.runtime.state.world.enterprises[t.shopId]!.balance;
  const shelfBefore = t.runtime.state.world.residentCommerce!.offers[OFFER_ID]!.shelf!;
  const ordersBefore = completedOrders(t.runtime, t.buyer).length;
  t.advance(HOUR);
  const resident = attentionException(t.runtime, t.buyer, 'price-out-of-bounds');
  expect(resident.attention!.pending.at(-1)!.summary).toContain('unitPrice=1200');
  expect(t.runtime.state.world.agents[t.buyer]!.inventory[GOOD] ?? 0).toBe(heldBefore);
  expect(completedOrders(t.runtime, t.buyer)).toHaveLength(ordersBefore);
  expect(t.runtime.state.world.enterprises[t.shopId]!.balance).toBe(shopBefore);
  expect(t.runtime.state.world.residentCommerce!.offers[OFFER_ID]!.shelf).toBe(shelfBefore);
  expect(t.routineOf(routine.id)?.lastOccurrence).toMatchObject({
    outcome: 'skipped',
    reason: 'price-out-of-bounds',
  });

  // The resident decides to raise the written cap; the supplier stays the one they named.
  const modified = t.setBuyHabit({
    id: routine.id,
    revision: routine.revision,
    maxPrice: 12,
  });
  expect(modified.ok, modified.error).toBe(true);
  const changed = (modified.data as { routine: ResidentRoutine }).routine;
  expect(changed.revision).toBe(2);
  if (changed.spec.kind !== 'buy') throw new Error('expected buy spec');
  expect(changed.spec.supplierId).toBe(t.owner);

  const sequenceBeforeBuy = t.runtime.state.revision;
  const orderIdsBeforeBuy = new Set(completedOrders(t.runtime, t.buyer).map((order) => order.id));
  expect(
    t.advanceUntil(() =>
      completedOrders(t.runtime, t.buyer).some((order) => !orderIdsBeforeBuy.has(order.id)),
    ),
  ).toBe(true);
  const bought = (t.runtime.state.world.agents[t.buyer]!.inventory[GOOD] ?? 0) - heldBefore;
  const newOrders = completedOrders(t.runtime, t.buyer).filter(
    (order) => !orderIdsBeforeBuy.has(order.id),
  );
  expect(newOrders).toHaveLength(1);
  const order = newOrders[0]!;
  expect(order).toMatchObject({
    sellerId: t.owner,
    quantity: 2,
    total: 2_400,
    commodity: GOOD,
    status: 'completed',
  });
  expect(bought).toBe(order.quantity);
  expectCounterPayment(
    counterPayment(t.runtime, sequenceBeforeBuy, order.id),
    t.buyer,
    t.shopId,
    order.total,
  );
}, 60_000);

test('habit-v3 sold-out supplier shelf stops and hands back facts without buying', () => {
  const t = makeTown('habit-v3-stock');
  const heldBefore = t.runtime.state.world.agents[t.buyer]!.inventory[GOOD] ?? 0;
  t.publishGoods(1, 8);
  const set = t.setBuyHabit({ supplier: t.owner, maxPrice: 10 });
  expect(set.ok, set.error).toBe(true);
  const routine = (set.data as { routine: ResidentRoutine }).routine;
  const shopBefore = t.runtime.state.world.enterprises[t.shopId]!.balance;
  const ordersBefore = completedOrders(t.runtime, t.buyer).length;

  t.advance(HOUR);
  const resident = attentionException(t.runtime, t.buyer, 'out-of-stock');
  expect(resident.attention!.pending.at(-1)!.summary).toContain('available=1');
  expect(resident.attention!.pending.at(-1)!.summary).toContain('requested=2');
  expect(t.runtime.state.world.agents[t.buyer]!.inventory[GOOD] ?? 0).toBe(heldBefore);
  expect(completedOrders(t.runtime, t.buyer)).toHaveLength(ordersBefore);
  expect(t.runtime.state.world.enterprises[t.shopId]!.balance).toBe(shopBefore);
  expect(t.runtime.state.world.residentCommerce!.offers[OFFER_ID]!.shelf).toBe(1);
  expect(t.routineOf(routine.id)?.lastOccurrence).toMatchObject({
    outcome: 'skipped',
    reason: 'out-of-stock',
  });
}, 60_000);

test('habit-v3 short account stops and hands back instead of buying on credit', () => {
  const t = makeTown('habit-v3-funds');
  t.publishGoods(100, 8);
  const balance = t.runtime.state.world.agents[t.buyer]!.balance;
  const recipient = Object.keys(t.runtime.state.world.agents)
    .filter(
      (id) =>
        id !== t.buyer &&
        id !== t.owner &&
        t.runtime.state.residents[id]?.deceased === undefined &&
        legalCapacityOf(t.runtime.state, id) === 'full',
    )
    .sort()[0]!;
  const drain = t.call(t.buyer, 'payments.transfer', {
    targetId: recipient,
    amount: (balance - 500) / 100,
    note: 'leave 5 yuan for the habit test',
  });
  expect(drain.ok, drain.error).toBe(true);
  expect(t.runtime.state.world.agents[t.buyer]!.balance).toBe(500);
  const heldBefore = t.runtime.state.world.agents[t.buyer]!.inventory[GOOD] ?? 0;
  const set = t.setBuyHabit({
    supplier: t.owner,
    maxPrice: 10,
    whenBelow: heldBefore + 99,
    upTo: heldBefore + 100,
  });
  expect(set.ok, set.error).toBe(true);
  const routine = (set.data as { routine: ResidentRoutine }).routine;
  const shelfBefore = t.runtime.state.world.residentCommerce!.offers[OFFER_ID]!.shelf!;
  const shopBefore = t.runtime.state.world.enterprises[t.shopId]!.balance;
  const ordersBefore = completedOrders(t.runtime, t.buyer).length;

  t.advance(HOUR);
  const resident = attentionException(t.runtime, t.buyer, 'insufficient-funds');
  const summary = resident.attention!.pending.at(-1)!.summary;
  expect(summary).toContain('supplierId=');
  expect(summary).toContain('total=80000');
  const balanceFact = Number(/balance=(\d+)/u.exec(summary)?.[1]);
  const totalFact = Number(/total=(\d+)/u.exec(summary)?.[1]);
  expect(Number.isFinite(balanceFact)).toBe(true);
  expect(balanceFact).toBeLessThan(totalFact);
  expect(t.runtime.state.world.agents[t.buyer]!.inventory[GOOD] ?? 0).toBe(heldBefore);
  expect(completedOrders(t.runtime, t.buyer)).toHaveLength(ordersBefore);
  expect(t.runtime.state.world.enterprises[t.shopId]!.balance).toBe(shopBefore);
  expect(t.runtime.state.world.residentCommerce!.offers[OFFER_ID]!.shelf).toBe(shelfBefore);
  expect(t.routineOf(routine.id)?.lastOccurrence).toMatchObject({
    outcome: 'skipped',
    reason: 'insufficient-funds',
  });
}, 60_000);

test('a habit-v2 manifest keeps the old schema and has no v3 exception handback', () => {
  const root = mkdtempSync(join(tmpdir(), 'habit-v2-archive-'));
  roots.push(root);
  const current = createTownManifest({
    profile: 'county-g2',
    count: 40,
    seed: 'habit-v2-archive',
    ...townV2LifeFeatures(1),
  });
  const definition = current.townDefinition;
  if (definition?.gen2?.habits === undefined) throw new Error('expected habits terms');
  const oldDefinition = {
    ...definition,
    gen2: {
      ...definition.gen2,
      habits: { ...definition.gen2.habits, version: 'habit-v2' as const },
    },
  };
  const manifest = {
    ...current,
    townDefinition: oldDefinition,
    provenance: {
      ...current.provenance,
      townDefinition: townDefinitionReference(oldDefinition),
    },
    enabledG2Features: (current.enabledG2Features ?? []).filter((key) => key !== 'habit-v3'),
  };
  const runtime = new OpenSocietyRuntime(root, manifest);
  runtimes.push(runtime);
  expect(runtime.state.habitTerms?.version).toBe('habit-v2');
  const tools = runtime.discover('habits.set').tools;
  const habitTool = tools.find((tool) => tool.name === 'habits.set');
  expect(habitTool).toBeDefined();
  const props = (habitTool!.inputSchema.properties ?? {}) as Record<string, unknown>;
  expect(props).not.toHaveProperty('supplierId');
  expect(runtime.state.world.residentCommerce).toBeDefined();
}, 60_000);
