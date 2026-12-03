import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { asLocationId } from '@aivilization/sim-core';
import { commerceEscrowBalance } from '@aivilization/commerce';
import { estateCashBalance } from '@aivilization/economy';
import type { WorldProjection } from '@aivilization/world';
import { digest, verifyOpenSocietyJournal, type OpenSocietyJournalStorage } from './journal';
import { serializableWorldPolicy } from './manifest';
import { dueResidents, planResidentRound } from './roundSchedule';
import { createTownManifest } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { createSocietyMetrics } from './societyMetrics';
import { applyOpenSocietyCommit, initialOpenSocietyState } from './state';
import { builtPremisesFixture } from './testFixtures/builtPremises';
import { openPremisesFixture } from './testFixtures/openPremises';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
type Body = { energy: number; satiety: number; health: number };
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const f of cleanup.reverse()) f();
  cleanup.length = 0;
});

/** A town-interdependent-v1 town with resident-vitality-v1 (unless `vitality: false`). */
function town(input: {
  count: number;
  seed?: string;
  vitality?: boolean;
  bodies?: Readonly<Record<number, Body>>;
  places?: Readonly<Record<number, string>>;
  inventory?: Readonly<Record<number, Readonly<Record<string, number>>>>;
  jobs?: Readonly<Record<number, string>>;
  immigration?: { maxArrivalsPerInterval: number; maxPopulation: number };
  residenceCapacity?: number;
  storage?: OpenSocietyJournalStorage;
}) {
  const root = mkdtempSync(join(tmpdir(), 'vitality-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const m = createTownManifest({
    profile: 'town-interdependent-v1',
    count: input.count,
    seed: input.seed ?? 'vitality',
    initialization: 'settled',
    ...(input.vitality === false ? {} : { vitality: true }),
    ...(input.immigration ? { immigration: input.immigration } : {}),
    ...(input.residenceCapacity ? { residenceCapacity: input.residenceCapacity } : {}),
  });
  const ids = m.residents.map((r) => r.id);
  const agents = { ...m.initialWorld.agents };
  ids.forEach((id, i) => {
    agents[id] = {
      ...agents[id]!,
      physiology: input.bodies?.[i] ?? { energy: 100, satiety: 100, health: 100 },
      ...(input.places?.[i] ? { locationId: asLocationId(input.places[i]) } : {}),
      ...(input.inventory?.[i] ? { inventory: { ...input.inventory[i] } } : {}),
      ...(input.jobs?.[i] ? { job: input.jobs[i] } : {}),
    };
  });
  const initialWorld = { ...m.initialWorld, agents };
  const manifest = {
    ...m,
    initialWorld,
    worldPolicies: serializableWorldPolicy(m.seed, initialWorld, m.rhythm),
  };
  let r = new OpenSocietyRuntime(root, manifest, input.storage);
  cleanup.push(() => r.close());
  let n = 0;
  const t = {
    root,
    ids,
    get r() {
      return r;
    },
    call(actor: string, name: string, args: Record<string, unknown>) {
      r.beginTurn(actor);
      const v = r.invoke(actor, { name, arguments: args, requestId: `v-${++n}` });
      r.finishTurn(actor, { summary: 'scripted' });
      return v;
    },
    ok(actor: string, name: string, args: Record<string, unknown>) {
      const v = t.call(actor, name, args);
      expect(v.ok, `${name}: ${v.error}`).toBe(true);
      return v;
    },
    advance(ms: number) {
      const v = r.advanceTime(ms, `t-${++n}`);
      expect(v.ok, v.error).toBe(true);
      return v;
    },
    /** Advances until the clock reaches `at` (an advance may stop early at a death). */
    advanceTo(at: number, step: number) {
      while (r.state.world.clock.now < at) t.advance(Math.min(step, at - r.state.world.clock.now));
    },
    reopen() {
      r.close();
      r = new OpenSocietyRuntime(root, undefined, input.storage);
      cleanup.push(() => r.close());
      return r;
    },
  };
  return t;
}
const deceased = (t: ReturnType<typeof town>, i: number) =>
  t.r.state.residents[t.ids[i]!]?.deceased;

/** Money and goods wherever they are held, including estate custody and escrow. */
function totals(w: WorldProjection) {
  const goods: Record<string, number> = {};
  const add = (items: Readonly<Record<string, number>>) => {
    for (const [k, v] of Object.entries(items)) goods[k] = (goods[k] ?? 0) + v;
  };
  for (const a of Object.values(w.agents)) add(a.inventory);
  for (const e of Object.values(w.enterprises)) add(e.inventory);
  for (const s of Object.values(w.materials?.stocks ?? {})) add(s.inventory);
  for (const o of Object.values(w.residentCommerce?.orders ?? {}))
    add({ [o.commodity]: o.stockHeld });
  for (const c of Object.values(w.residentExits?.materials.records ?? {})) add(c.held);
  const money =
    Object.values(w.agents).reduce((n, a) => n + a.balance, 0) +
    Object.values(w.enterprises).reduce((n, e) => n + e.balance, 0) +
    (w.treasury ?? 0) +
    (w.residentCommerce ? commerceEscrowBalance(w.residentCommerce) : 0) +
    estateCashBalance(w.residentExits?.cash);
  return { money, goods, moneySupply: w.moneySupply };
}

test('a body that never eats loses health only once satiety is 0 and dies at the computed time; one that eats lives', () => {
  // Resident 0 never eats or sleeps; resident 1 eats an Apple whenever satiety is below 60.
  const t = town({ count: 2, inventory: { 0: {}, 1: { Apple: 8 } } });
  const [starving, eater] = t.ids as [string, string];
  const health: [number, number, number][] = [];
  while (t.r.state.world.clock.now < 108 * HOUR) {
    const body = t.r.state.world.agents[eater]!.physiology;
    if (body.satiety < 60) t.ok(eater, 'world.eat', { commodityName: 'Apple', quantity: 1 });
    t.advance(7 * HOUR);
    const a = t.r.state.world.agents[starving];
    if (a) health.push([t.r.state.world.clock.now, a.physiology.satiety, a.physiology.health]);
  }
  // Full until satiety is 0 at 50 h; then hunger costs 2/h, and from 80 h (energy below 20)
  // exhaustion 2/h more: 100 - 60 = 40 left at 80 h, gone 10 h later.
  for (const [at, satiety, h] of health) {
    if (satiety > 0) expect(h).toBe(100);
    if (at <= 80 * HOUR) expect(h).toBeCloseTo(100 - 2 * Math.max(0, at / HOUR - 50), 9);
  }
  expect(deceased(t, 0)).toEqual({ at: 90 * HOUR, cause: 'starvation' });
  expect(t.r.state.world.agents[starving]).toBeUndefined();
  // The advance that crossed 90 h ended there; the death is its own commit at that time.
  const death = t.r.journal.commits.find((c) => c.capability === 'system.death')!;
  expect(death.at).toBe(90 * HOUR);
  expect(death.result.data).toEqual({
    at: 90 * HOUR,
    deaths: [{ residentId: starving, cause: 'starvation' }],
  });
  expect(t.r.state.world.agents[eater]!.physiology.satiety).toBeGreaterThan(0);
  expect(deceased(t, 1)).toBeUndefined();
});

test('exhaustion and illness can now kill; without the policy the floor at 10 holds', () => {
  const exhausted = { energy: 10, satiety: 100, health: 10 };
  const frail = { energy: 100, satiety: 100, health: 4 };
  const bodies = Object.fromEntries(
    Array.from({ length: 12 }, (_, i) => [i, i === 0 ? exhausted : frail]),
  );
  const on = town({ count: 12, bodies });
  on.advanceTo(40 * HOUR, 6 * HOUR);
  // Exhaustion: 2/h below energy 20, from 10 health.
  expect(deceased(on, 0)).toEqual({ at: 5 * HOUR, cause: 'exhaustion' });
  const ill = on.ids.slice(1).flatMap((_, i) => {
    const d = deceased(on, i + 1);
    return d ? [d] : [];
  });
  expect(ill.length).toBeGreaterThan(0);
  // An illness strikes at an hourly evaluation and costs 5: from 4 that is death on the hour.
  for (const d of ill) {
    expect(d.cause).toBe('illness');
    expect(d.at % HOUR).toBe(0);
  }
  const off = town({ count: 12, bodies, vitality: false });
  off.advanceTo(40 * HOUR, 6 * HOUR);
  expect(Object.keys(off.r.state.world.agents)).toHaveLength(12);
  expect(off.r.state.world.agents[off.ids[0]!]!.physiology.health).toBe(10);
}, 60_000);

test('below the work threshold paid work, gathering and construction are refused; eating, trading and speaking are not', () => {
  const t = town({
    count: 2,
    bodies: { 0: { energy: 100, satiety: 50, health: 15 } },
    places: { 0: 'workshop', 1: 'workshop' },
    jobs: { 0: 'Cleaner', 1: 'Cleaner' },
  });
  const [weak, other] = t.ids as [string, string];
  expect(t.r.context(weak).vitality).toMatchObject({
    unableToWork: true,
    rules: { paidWorkProductionConstructionNeedHealthAtLeast: 20 },
  });
  expect(t.call(weak, 'world.work', { occupationName: 'Cleaner', laborSeconds: 3600 }).error).toBe(
    'public-worker-physically-unavailable',
  );
  t.ok(other, 'world.work', { occupationName: 'Cleaner', laborSeconds: 3600 });
  const sources = t.ok(weak, 'sources.list', {}).data as {
    items: { id: string; revision: number; commodity?: string }[];
  };
  const source = sources.items[0]!;
  t.ok(weak, 'stocks.create', { id: 'own', locationId: 'workshop', title: 'mine' });
  t.ok(weak, 'production.gather', {
    id: 'gather',
    stockId: 'own',
    expectedRevision: t.r.state.world.materials!.stocks.own!.revision,
    sourceId: source.id,
    sourceRevision: source.revision,
    quantity: 1,
    workers: [weak],
    productName: 'x',
    description: 'x',
  });
  const job = t.r.state.world.materials!.productions.gather!;
  expect(
    t.call(weak, 'production.start', {
      id: 'gather',
      expectedRevision: job.revision,
      until: t.r.state.world.clock.now + job.recipe.workMs,
    }).error,
  ).toBe('production-worker-not-capable');
  t.ok(weak, 'world.eat', { commodityName: 'Apple', quantity: 1 });
  t.advance(10 * 60_000);
  t.ok(weak, 'world.trade', { commodityName: 'Apple', quantity: 1, side: 'buy' });
  t.ok(weak, 'messages.send', { recipientId: other, content: 'I am weak' });
});

test('a death inside one long advance and inside many short ones gives the same town', () => {
  const bodies = { 0: { energy: 100, satiety: 0, health: 10 } };
  const facts = (t: ReturnType<typeof town>) => {
    const w = t.r.state.world;
    return {
      now: w.clock.now,
      agents: Object.values(w.agents).map((a) => [a.agentId, a.physiology, a.balance, a.inventory]),
      totals: totals(w),
      exits: Object.values(w.residentExits!.records).map((x) => [x.residentId, x.cause, x.at]),
      estateCash: Object.values(w.residentExits!.cash.accounts).map((c) => [c.ownerId, c.balance]),
      estateGoods: Object.values(w.residentExits!.materials.records).map((c) => [
        c.source.ownerId,
        c.held,
      ]),
      deceased: Object.values(t.r.state.residents).map((r) => [r.actorId, r.deceased ?? null]),
    };
  };
  const long = town({ count: 3, bodies });
  long.advanceTo(6 * HOUR, 6 * HOUR);
  const short = town({ count: 3, bodies });
  short.advanceTo(6 * HOUR, 7 * 60_000);
  expect(deceased(long, 0)).toEqual({ at: 5 * HOUR, cause: 'starvation' });
  expect(facts(short)).toEqual(facts(long));
});

test('after a death: no opportunity, messages refused, the home vacant and filled, orders released, totals unchanged', () => {
  // Four homes for four residents: a newcomer can arrive only into a home a death vacated.
  const t = town({
    count: 4,
    residenceCapacity: 4,
    immigration: { maxArrivalsPerInterval: 2, maxPopulation: 10 },
    bodies: { 0: { energy: 100, satiety: 0, health: 30 } },
    places: { 0: 'market', 1: 'market', 2: 'market', 3: 'market' },
  });
  const [a, b, c, d] = t.ids as [string, string, string, string];
  const home = t.r.state.world.agents[a]!.residenceLocationId;
  // a sells Apples; b's order is paid (escrow holds b's money and a's Apples), d's is delivered.
  t.ok(a, 'offers.publish', {
    id: 'apples',
    kind: 'goods',
    commodity: 'Apple',
    description: 'fresh',
    unitPrice: 3,
    maxQuantity: 2,
  });
  t.ok(b, 'orders.create', { id: 'paid', offerId: 'apples', offerRevision: 1, quantity: 1 });
  t.ok(a, 'orders.accept', { id: 'paid', expectedRevision: 1 });
  t.ok(b, 'orders.pay', { id: 'paid', expectedRevision: 2 });
  t.ok(d, 'orders.create', { id: 'done', offerId: 'apples', offerRevision: 1, quantity: 1 });
  t.advance(10 * 60_000);
  t.ok(a, 'orders.accept', { id: 'done', expectedRevision: 1 });
  t.ok(d, 'orders.pay', { id: 'done', expectedRevision: 2 });
  t.advance(10 * 60_000);
  t.ok(a, 'orders.deliver', { id: 'done', expectedRevision: 3, content: 'handed over' });
  // c locks a deposit for a; a asks c for money; a owns an enterprise b works for.
  t.ok(c, 'deposits.lock', { id: 'dep', beneficiaryId: a, amount: 5, purpose: 'security' });
  t.ok(a, 'payments.request', { id: 'ask', payers: [c], amountEach: 2, description: 'share' });
  t.ok(a, 'world.found_enterprise', {
    enterpriseId: 'firm',
    name: 'Stall',
    occupationName: 'Seller',
    initialCapital: 100,
    maxEmployees: 2,
  });
  const balances = Object.fromEntries(
    [b, c, d].map((id) => [id, t.r.state.world.agents[id]!.balance]),
  );
  const aCash = t.r.state.world.agents[a]!.balance;
  const aApples = t.r.state.world.agents[a]!.inventory.Apple ?? 0;
  t.advanceTo(20 * HOUR, 6 * HOUR);
  // 30 health at satiety 0, 2/h: 15 h.
  const at = 15 * HOUR;
  expect(deceased(t, 0)).toEqual({ at, cause: 'starvation' });
  const w = t.r.state.world;
  expect(w.agents[a]).toBeUndefined();
  // Not destroyed: the death commit keeps the totals; a's estate is settled in it and passes to
  // the public (estates.test.ts has the rules in detail).
  let replayed = initialOpenSocietyState(t.r.manifest);
  let before: ReturnType<typeof totals> | undefined;
  for (const commit of t.r.journal.commits) {
    if (commit.capability === 'system.death') before = totals(replayed.world);
    replayed = applyOpenSocietyCommit(replayed, commit);
    if (before) break;
  }
  const after = totals(replayed.world);
  if (!before) throw Error('no death commit');
  expect(after.moneySupply).toBe(before.moneySupply);
  expect(after.money).toBeCloseTo(before.money, 6);
  for (const [k, v] of Object.entries(before.goods)) expect(after.goods[k] ?? 0).toBeCloseTo(v, 9);
  const exit = w.residentExits!.records[a]!;
  expect(w.residentExits!.cash.accounts[exit.cashAccountId]).toMatchObject({
    status: 'closed',
    balance: 0,
  });
  // The paid order was cancelled: a's Apple returned to a (then to the public stock), b refunded.
  expect(w.residentCommerce!.orders.paid!.status).toBe('cancelled');
  expect(w.agents[b]!.balance).toBeCloseTo(balances[b]! + 3, 6);
  const estateStock = Object.values(w.materials!.stocks).find((s) => s.ownerId === a)!;
  expect(estateStock.control.controller).toEqual({ kind: 'public', id: 'town' });
  expect(estateStock.inventory.Apple).toBeCloseTo(aApples + 1, 9);
  // The deposit held for a went back to c; a's request is closed; the offer withdrawn.
  expect(w.residentCommerce!.deposits.dep!.status).toBe('returned');
  expect(w.agents[c]!.balance).toBeCloseTo(balances[c]! + 5, 6);
  expect(w.residentCommerce!.requests.ask!.closed).toBe(true);
  expect(w.residentCommerce!.offers.apples!.active).toBe(false);
  // The delivered order completed: a delivered, so the payment went to a's estate.
  expect(w.residentCommerce!.orders.done!.status).toBe('completed');
  expect(t.call(d, 'orders.confirm', { id: 'done', expectedRevision: 4 }).error).toBe(
    'revision-conflict',
  );
  // a's enterprise, with nobody employed, closed into the estate (its cash to the treasury).
  expect(w.enterprises.firm).toMatchObject({ ownerAgentId: a, balance: 0, status: 'closed' });
  expect(w.residentExits!.cash.accounts[exit.cashAccountId]!.balance).toBe(0);
  void aCash;
  // Nobody schedules a, nobody can write to a, a cannot act.
  expect(dueResidents(t.r.state, t.r.manifest.policy)).not.toContain(a);
  expect(t.call(b, 'messages.send', { recipientId: a, content: 'hello?' }).error).toBe(
    'recipient-deceased',
  );
  expect(() => t.r.beginTurn(a)).toThrow('resident-deceased');
  // The home is vacant at the day boundary, and a newcomer takes it.
  t.advanceTo(DAY + HOUR, 6 * HOUR);
  const newcomer = Object.keys(t.r.state.arrivedResidents ?? {});
  expect(newcomer).toHaveLength(1);
  expect(t.r.state.world.agents[newcomer[0]!]!.residenceLocationId).toBe(home);
  expect(planResidentRound(t.r.state, t.r.manifest.policy, 10).kind).toBe('round');
  t.advanceTo(2 * DAY + HOUR, 6 * HOUR);
  // Metrics report the death with its time and cause, and money still reconciles.
  const metrics = createSocietyMetrics(t.r.manifest);
  for (const commit of t.r.journal.commits) metrics.add(commit);
  const result = metrics.result();
  expect(result.deaths).toEqual({
    total: 1,
    byCause: { starvation: 1 },
    items: [{ residentId: a, at, cause: 'starvation' }],
  });
  expect(result.coverage.balancesReconciled).toBe(true);
});

test('the context states the decline and when health reaches 0; others see the death', () => {
  const t = town({
    count: 3,
    bodies: { 0: { energy: 100, satiety: 0, health: 50 } },
  });
  const [a, b] = t.ids as [string, string];
  const v = t.r.context(a).vitality!;
  expect(v).toMatchObject({
    ratesNow: { satietyPerHour: -2, energyPerHour: -1, healthLossPerHour: 2 },
    healthReaches0At: 25 * HOUR,
    energyFallsBelowExhaustionAt: 80 * HOUR,
  });
  expect(v).not.toHaveProperty('satietyReaches0At');
  expect(t.r.context(b).vitality).not.toHaveProperty('healthReaches0At');
  t.advanceTo(26 * HOUR, 12 * HOUR);
  expect(deceased(t, 0)).toEqual({ at: 25 * HOUR, cause: 'starvation' });
  const housing = t.ok(b, 'housing.list', { limit: 1 }).data as { population: unknown };
  expect(housing.population).toMatchObject({ living: 2, died: 1 });
});

test('replay and reopening from a snapshot give the same town after deaths', () => {
  const t = town({
    count: 4,
    storage: { snapshotBytes: 1 },
    bodies: {
      0: { energy: 100, satiety: 0, health: 6 },
      1: { energy: 10, satiety: 100, health: 6 },
    },
  });
  t.advanceTo(10 * HOUR, 2 * HOUR);
  expect(deceased(t, 0)?.cause).toBe('starvation');
  expect(deceased(t, 1)?.cause).toBe('exhaustion');
  t.ok(t.ids[2]!, 'world.observe', { view: 'self' });
  const before = digest(t.r.state);
  const reopened = t.reopen();
  expect(reopened.journal.openedFromSnapshot).toBeGreaterThan(0);
  expect(digest(reopened.state)).toBe(before);
  reopened.close();
  const verified = verifyOpenSocietyJournal(t.root);
  expect(verified.stateDigest).toBe(before);
  expect(verified.snapshots.every((s) => s.status === 'equal')).toBe(true);
  t.reopen();
});

test('without the policy nothing changes: no vitality state, the safety net and the floors', () => {
  const on = createTownManifest({ count: 2, seed: 'x', vitality: true });
  const off = createTownManifest({ count: 2, seed: 'x' });
  expect(off.initialWorld.residentVitality).toBeUndefined();
  expect(off.initialWorld.residentExits).toBeUndefined();
  expect(off.provenance).not.toHaveProperty('vitality');
  expect(off.worldPolicies).toMatchObject({
    physiologicalSafetyNet: { policyVersion: 'physiological-safety-net-v1' },
    sleepDeprivation: { minHealth: 10 },
    stochasticIllness: { minHealth: 10 },
    criticalThresholds: { health: 1 },
  });
  expect(on.worldPolicies).not.toHaveProperty('physiologicalSafetyNet');
  expect(on.worldPolicies).toMatchObject({
    sleepDeprivation: { minHealth: 0, hungerHealthDecayPerSecond: 2 / 3600 },
    stochasticIllness: { minHealth: 0 },
    criticalThresholds: { health: 20 },
  });
  expect(on.provenance).toMatchObject({
    vitality: 'resident-vitality-v1',
    exitPreservation: 'resident-exit-preservation-v1',
  });
});

test('construction needs a capable body; a building whose controller died passes to the public', () => {
  const weak = openPremisesFixture(
    true,
    true,
    {},
    {
      elapsedRest: true,
      manifest: { vitality: true },
      bodies: { 2: { energy: 100, satiety: 100, health: 15 } },
    },
  );
  weak.reserve();
  weak.create();
  expect(
    weak.call(weak.c, 'construction.start', {
      id: 'p',
      expectedRevision: 1,
      until: weak.r.state.world.clock.now + weak.project().plan.workMs,
    }).error,
  ).toBe('construction-worker-unavailable');

  // b commissions and controls the building, c builds it; b, starving, dies afterwards.
  const t = builtPremisesFixture({
    elapsedRest: true,
    principals: true,
    manifest: { vitality: true, premisesPrincipals: true },
    bodies: { 1: { energy: 100, satiety: 0, health: 40 } },
  });
  expect(t.building().control.controller).toEqual({ kind: 'resident', id: t.b });
  while (t.r.state.world.agents[t.b]) t.time(4 * HOUR);
  expect(t.r.state.residents[t.b]!.deceased?.cause).toBe('starvation');
  // At the death control passed to the public controller; nobody else may change it by themselves.
  expect(t.building().control.controller).toEqual({ kind: 'public', id: 'town' });
  const control = structuredClone(t.building().control);
  const configure = t.call(t.c, 'premises.configure', {
    id: 'home',
    expectedRevision: t.building().revision,
    title: 'mine now',
    entry: 'public',
    visitors: [],
    operators: [t.c],
    residents: [],
  });
  expect(configure.ok).toBe(false);
  expect(configure.error).toMatch(/control|authori/);
  t.time(DAY);
  const replayed = t.replay();
  expect(replayed.state.world.premises!.buildings.home!.control).toEqual(control);
});

test('a death on the road, in sleep, at school or after work ends what the body was doing', () => {
  const dying = (health: number) => ({ energy: 100, satiety: 0, health });
  const t = town({
    count: 5,
    bodies: { 0: dying(0.05), 1: dying(2), 2: dying(2), 3: dying(21) },
    places: { 0: 'market', 1: 'residential-block', 2: 'school', 3: 'workshop' },
    jobs: { 3: 'Cleaner' },
  });
  const [traveller, sleeper, student, worker] = t.ids as [string, string, string, string];
  t.ok(traveller, 'world.move', { targetLocationId: 'school' });
  t.ok(sleeper, 'world.sleep', { durationSeconds: 8 * 3600 });
  t.ok(student, 'world.study', { durationSeconds: 3 * 3600 });
  t.ok(worker, 'world.work', { occupationName: 'Cleaner', laborSeconds: 4 * 3600 });
  expect(t.r.state.world.transitByAgent?.[traveller]).toBeDefined();
  t.advanceTo(12 * HOUR, 3 * HOUR);
  const w = t.r.state.world;
  expect(deceased(t, 0)).toEqual({ at: 90_000, cause: 'starvation' });
  expect(deceased(t, 1)).toEqual({ at: HOUR, cause: 'starvation' });
  expect(deceased(t, 2)).toEqual({ at: HOUR, cause: 'starvation' });
  expect(deceased(t, 3)).toEqual({ at: 10.5 * HOUR, cause: 'starvation' });
  expect(Object.keys(w.agents)).toEqual([t.ids[4]]);
  expect(w.transitByAgent?.[traveller]).toBeUndefined();
  expect(w.residentRest!.activeByActor).toEqual({});
  expect(w.residentStudy!.process.activeByActor).toEqual({});
  expect(w.publicLabor!.process.activeByActor).toEqual({});
  // The work stopped at the last millisecond health was above the threshold, hours before death.
  const session = Object.values(w.publicLabor!.process.sessions)[0]!;
  expect(session.status).not.toBe('active');
  expect(session.settledAt).toBe(0.5 * HOUR - 1);
  expect(dueResidents(t.r.state, t.r.manifest.policy)).toEqual([t.ids[4]]);
});

test('the death instant is the first millisecond a body is dead: alive one millisecond before', () => {
  // Hunger from the start, from part-way (satiety runs out) and with exhaustion as well, with
  // health that does not divide the hour: the instant falls between whole seconds.
  const cases: Body[][] = [
    [{ energy: 100, satiety: 0, health: 10.0001 }],
    [{ energy: 100, satiety: 3, health: 9.99 }],
    [
      { energy: 10, satiety: 0, health: 7.3 },
      { energy: 100, satiety: 0, health: 3.65 },
    ],
  ];
  for (const bodies of cases) {
    const indexed = Object.fromEntries(bodies.map((b, i) => [i, b]));
    const found = town({ count: bodies.length + 1, bodies: indexed });
    found.advanceTo(20 * HOUR, 20 * HOUR);
    const first = Math.min(
      ...bodies.flatMap((_, i) => {
        const d = deceased(found, i);
        return d ? [d.at] : [];
      }),
    );
    expect(Number.isFinite(first)).toBe(true);
    const before = town({ count: bodies.length + 1, bodies: indexed });
    before.advance(first - 1);
    expect(bodies.map((_, i) => deceased(before, i))).toEqual(bodies.map(() => undefined));
    const at = town({ count: bodies.length + 1, bodies: indexed });
    at.advance(first);
    expect(bodies.some((_, i) => deceased(at, i)?.at === first)).toBe(true);
  }
});
