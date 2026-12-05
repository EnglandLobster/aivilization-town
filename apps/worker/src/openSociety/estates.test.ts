import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { asLocationId } from '@aivilization/sim-core';
import { commerceEscrowBalance } from '@aivilization/commerce';
import {
  ENTERPRISE_CLOSURE_DIVIDEND_TAX_POLICY,
  assessEnterpriseClosureDividendTax,
} from '@aivilization/enterprise';
import { estateCashBalance } from '@aivilization/economy';
import type { WorldProjection } from '@aivilization/world';
import { digest, verifyOpenSocietyJournal, type OpenSocietyJournalStorage } from './journal';
import { serializableWorldPolicy } from './manifest';
import { createTownManifest } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { createSocietyMetrics } from './societyMetrics';
import { applyOpenSocietyCommit, initialOpenSocietyState } from './state';

/**
 * resident-vitality-v1 estates: what the dead leave is settled in the same commit as the death by
 * one public rule, through the resident command surface. Scripted mechanism evidence only.
 */
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
type Body = { energy: number; satiety: number; health: number };
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const f of cleanup.reverse()) f();
  cleanup.length = 0;
});
const dying = (health: number): Body => ({ energy: 100, satiety: 0, health });

function town(input: {
  count: number;
  /** town-v2 for the phase B commerce/estate regression; interdependent otherwise. */
  profile?: 'town-interdependent-v1' | 'town-v2';
  bodies?: Readonly<Record<number, Body>>;
  places?: Readonly<Record<number, string>>;
  inventory?: Readonly<Record<number, Readonly<Record<string, number>>>>;
  unemployed?: readonly number[];
  immigration?: { maxArrivalsPerInterval: number; maxPopulation: number };
  storage?: OpenSocietyJournalStorage;
}) {
  const root = mkdtempSync(join(tmpdir(), 'estates-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const m = createTownManifest({
    profile: input.profile ?? 'town-interdependent-v1',
    count: input.count,
    seed: 'estates',
    initialization: 'settled',
    vitality: true,
    ...(input.immigration ? { immigration: input.immigration } : {}),
  });
  const ids = m.residents.map((r) => r.id);
  const agents = { ...m.initialWorld.agents };
  ids.forEach((id, i) => {
    agents[id] = {
      ...agents[id]!,
      physiology: input.bodies?.[i] ?? { energy: 100, satiety: 100, health: 100 },
      locationId: asLocationId(input.places?.[i] ?? 'market'),
      ...(input.inventory?.[i] ? { inventory: { ...input.inventory[i] } } : {}),
      ...(input.unemployed?.includes(i) ? { job: null } : {}),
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
    get w() {
      return r.state.world;
    },
    call(actor: string, name: string, args: Record<string, unknown>) {
      r.beginTurn(actor);
      const v = r.invoke(actor, { name, arguments: args, requestId: `e-${++n}` });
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
    advanceTo(at: number, step = 6 * HOUR) {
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
type Town = ReturnType<typeof town>;

/** Money and goods wherever they are held. */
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
  for (const o of Object.values(w.residentCommerce?.offers ?? {}))
    if (o.counter && (o.shelf ?? 0) > 0) add({ [o.commodity]: o.shelf! });
  for (const c of Object.values(w.residentExits?.materials.records ?? {})) add(c.held);
  for (const p of Object.values(w.residentLogistics?.parcels ?? {}))
    if (p.status === 'sent') add({ [p.commodity]: p.quantity });
  const money =
    Object.values(w.agents).reduce((n, a) => n + a.balance, 0) +
    Object.values(w.enterprises).reduce((n, e) => n + e.balance, 0) +
    (w.treasury ?? 0) +
    (w.bank?.balance ?? 0) +
    Object.values(w.commonAccounts?.accounts ?? {}).reduce((n, a) => n + a.balance, 0) +
    (w.residentCommerce ? commerceEscrowBalance(w.residentCommerce) : 0) +
    estateCashBalance(w.residentExits?.cash);
  return { money, goods, moneySupply: w.moneySupply };
}
/** Replays the journal and checks money and goods around every death and every settlement. */
function expectConservedAroundDeathsAndSettlements(t: Town) {
  let state = initialOpenSocietyState(t.r.manifest);
  let checked = 0;
  for (const commit of t.r.journal.commits) {
    const before = totals(state.world);
    state = applyOpenSocietyCommit(state, commit);
    if (commit.capability !== 'system.death') continue;
    const after = totals(state.world);
    expect(after.moneySupply, commit.capability).toBe(before.moneySupply);
    expect(after.money, commit.capability).toBeCloseTo(before.money, 6);
    for (const k of new Set([...Object.keys(before.goods), ...Object.keys(after.goods)]))
      expect(after.goods[k] ?? 0, `${commit.capability} ${k}`).toBeCloseTo(before.goods[k] ?? 0, 9);
    checked++;
  }
  expect(checked).toBeGreaterThan(0);
  expect(digest(state)).toBe(digest(t.r.state));
}
/** The settlement of `id`'s estate, recorded in their death commit. */
function settlement(t: Town, id: string) {
  for (const c of t.r.journal.commits)
    for (const e of c.worldEvents ?? [])
      if (e.type === 'ResidentEstateSettled' && e.payload.residentId === id)
        return { commit: c, payload: e.payload };
  throw Error(`no settlement for ${id}`);
}
const stocksControlledBy = (w: WorldProjection, kind: string, id: string) =>
  Object.values(w.materials!.stocks).filter(
    (s) => s.control.controller.kind === kind && s.control.controller.id === id,
  );

test('at a death the estate passes to the public at once; public governance can then pass it on', () => {
  // Two residents: once a has died, b alone is the living electorate.
  const t = town({
    count: 2,
    bodies: { 0: dying(10) },
    places: { 0: 'workshop', 1: 'workshop' },
    inventory: { 0: { Apple: 4 } },
  });
  const [a, b] = t.ids as [string, string];
  t.ok(a, 'stocks.create', { id: 'pantry', locationId: 'workshop', title: 'mine' });
  t.ok(a, 'stocks.deposit', { id: 'pantry', expectedRevision: 1, items: { Apple: 1 } });
  t.ok(a, 'world.found_enterprise', {
    enterpriseId: 'stall',
    name: 'Stall',
    occupationName: 'Seller',
    initialCapital: 100,
    maxEmployees: 2,
  });
  const cash = t.w.agents[a]!.balance;
  t.advanceTo(6 * HOUR);
  expect(t.r.state.residents[a]!.deceased?.at).toBe(5 * HOUR);
  const { commit, payload } = settlement(t, a);
  expect(commit.capability).toBe('system.death');
  expect(commit.at).toBe(5 * HOUR);
  // The enterprise a wholly owned (nobody employed, nothing owed) closed into the estate; all of
  // the estate's cash went to the treasury.
  expect(t.w.enterprises.stall!.status).toBe('closed');
  expect(payload.closedEnterprises).toEqual(['stall']);
  expect(payload.cash.at(-1)).toMatchObject({ to: { kind: 'treasury' }, reason: 'escheat' });
  expect(payload.cash.at(-1)!.amount).toBeCloseTo(cash + 100, 6);
  const exit = t.w.residentExits!.records[a]!;
  expect(t.w.residentExits!.cash.accounts[exit.cashAccountId]).toMatchObject({
    status: 'closed',
    balance: 0,
  });
  expect(t.w.residentExits!.materials.records[exit.backpackCustodyId]!.status).toBe('distributed');
  // Goods into one public stock where they were; a's own stock to the public controller.
  const pub = stocksControlledBy(t.w, 'public', 'town');
  const goods = pub.find((s) => s.id !== 'pantry')!;
  expect(pub.map((s) => s.id).sort()).toEqual([goods.id, 'pantry'].sort());
  expect(goods).toMatchObject({ locationId: 'workshop', inventory: { Apple: 3 } });
  expect(t.w.materials!.stocks.pantry!.inventory).toEqual({ Apple: 1 });
  expect(payload.kept).toEqual([]);
  // Public governance offers the goods stock to b. The procedure asks for 2 of the listed 2; one
  // has died, so b's ballot is enough.
  const request = {
    resourceKind: 'stock',
    resourceId: goods.id,
    resourceRevision: goods.revision,
    controlVersion: goods.control.version,
    command: {
      type: 'offer',
      target: { kind: 'resident', id: b },
      expiresAt: t.w.clock.now + DAY,
      terms: 'Public stock from an estate, handed to a resident who will use it',
    },
  };
  t.ok(b, 'governance.propose', {
    id: 'give',
    text: 'Give the estate apples to b',
    action: { kind: 'control-resource', expectedRevision: goods.revision, request },
    closesAt: t.w.clock.now + 60_000,
    expectedProcedureRevision: t.w.publicGovernance!.authority.procedureRevision,
  });
  const proposal = () => t.w.publicGovernance!.authority.proposals.give!;
  t.ok(b, 'governance.vote', { id: 'give', expectedRevision: proposal().revision, choice: 'yes' });
  t.advance(60_000);
  t.ok(b, 'governance.close', { id: 'give', expectedRevision: proposal().revision });
  expect(proposal()).toMatchObject({ status: 'approved', procedure: { minimumTurnout: 2 } });
  t.ok(b, 'governance.execute', { id: 'give', expectedRevision: proposal().revision });
  const offered = t.w.materials!.stocks[goods.id]!;
  t.ok(b, 'principals.control', {
    request: {
      resourceKind: 'stock',
      resourceId: goods.id,
      resourceRevision: offered.revision,
      controlVersion: offered.control.version,
      command: { type: 'accept' },
    },
  });
  expect(t.w.materials!.stocks[goods.id]!.control.controller).toEqual({ kind: 'resident', id: b });
  expectConservedAroundDeathsAndSettlements(t);
});

test('what was open with the dead closes by its rule; debts are paid first; the unpayable is a recorded loss', () => {
  const t = town({
    count: 4,
    // a works three hours first; satiety runs out then and health 40 lasts some hours more.
    bodies: { 0: { energy: 100, satiety: 6, health: 40 } },
    places: { 0: 'workshop', 1: 'workshop', 2: 'workshop', 3: 'workshop' },
    inventory: { 0: { Apple: 3 }, 1: { Apple: 3 }, 2: { Apple: 3 } },
    unemployed: [0],
  });
  const [a, b, c, d] = t.ids as [string, string, string, string];
  const offer = (seller: string, id: string) =>
    t.ok(seller, 'offers.publish', {
      id,
      kind: 'goods',
      commodity: 'Apple',
      description: 'fresh',
      unitPrice: 2,
      maxQuantity: 3,
    });
  // a sells to b: delivered; the payment waits for b's confirmation.
  offer(a, 'a-apples');
  t.ok(b, 'orders.create', { id: 'delivered', offerId: 'a-apples', offerRevision: 1, quantity: 1 });
  t.ok(a, 'orders.accept', { id: 'delivered', expectedRevision: 1 });
  t.ok(b, 'orders.pay', { id: 'delivered', expectedRevision: 2 });
  t.ok(a, 'orders.deliver', { id: 'delivered', expectedRevision: 3, content: 'handed over' });
  // a buys from c and disputes before delivery.
  offer(c, 'c-apples');
  t.ok(a, 'orders.create', {
    id: 'undelivered',
    offerId: 'c-apples',
    offerRevision: 1,
    quantity: 1,
  });
  t.ok(c, 'orders.accept', { id: 'undelivered', expectedRevision: 1 });
  t.ok(a, 'orders.pay', { id: 'undelivered', expectedRevision: 2 });
  t.ok(a, 'orders.dispute', { id: 'undelivered', expectedRevision: 3, content: 'not yet' });
  // a buys from b, b delivers, a disputes after delivery.
  offer(b, 'b-apples');
  t.ok(a, 'orders.create', { id: 'contested', offerId: 'b-apples', offerRevision: 1, quantity: 1 });
  t.ok(b, 'orders.accept', { id: 'contested', expectedRevision: 1 });
  t.ok(a, 'orders.pay', { id: 'contested', expectedRevision: 2 });
  t.ok(b, 'orders.deliver', { id: 'contested', expectedRevision: 3, content: 'here' });
  t.ok(a, 'orders.dispute', { id: 'contested', expectedRevision: 4, content: 'bruised' });
  // a locks a deposit for d; b asks a alone to pay; c asks a and d; b proposes a deal to a.
  t.ok(a, 'deposits.lock', { id: 'dep', beneficiaryId: d, amount: 5, purpose: 'security' });
  t.ok(b, 'payments.request', { id: 'ask-a', payers: [a], amountEach: 1, description: 'share' });
  t.ok(c, 'payments.request', {
    id: 'ask-ad',
    payers: [a, d],
    amountEach: 1,
    description: 'share',
  });
  t.ok(b, 'proposals.create', {
    id: 'deal',
    participants: [a],
    terms: 'meet',
    expiresAt: 30 * DAY,
  });
  // a's bank deposit and loan.
  t.ok(a, 'world.deposit', { amount: 4 });
  t.ok(a, 'world.borrow', { amount: 10 });
  // a works for c's enterprise, which cannot pay all of it.
  t.ok(c, 'world.found_enterprise', {
    enterpriseId: 'cfirm',
    name: 'C works',
    occupationName: 'Maker',
    initialCapital: 100,
    maxEmployees: 2,
  });
  t.ok(c, 'world.post_job', { enterpriseId: 'cfirm', wageOffer: 1000, openSlots: 1 });
  t.ok(a, 'world.join_enterprise', { enterpriseId: 'cfirm' });
  t.ok(a, 'world.work', { occupationName: 'Maker', laborSeconds: 3 * 3600, enterpriseId: 'cfirm' });
  const balances = Object.fromEntries([b, c, d].map((id) => [id, t.w.agents[id]!.balance]));
  t.advanceTo(30 * HOUR, 3 * HOUR);
  expect(t.r.state.residents[a]!.deceased?.at).toBeGreaterThan(3 * HOUR);
  const { commit, payload } = settlement(t, a);
  const commerce = t.w.residentCommerce!;
  // Delivered: the seller performed; the payment went to the seller's estate (then the public).
  expect(commerce.orders.delivered).toMatchObject({ status: 'completed', escrow: 0 });
  // Disputed before delivery: undone (payment back to a's estate, the Apple back to c).
  expect(commerce.orders.undelivered).toMatchObject({ status: 'settled', escrow: 0, stockHeld: 0 });
  expect(payload.goods).toContainEqual(
    expect.objectContaining({
      from: { kind: 'escrow' },
      to: { kind: 'resident', id: c },
      quantity: 1,
    }),
  );
  // Disputed after delivery: the seller performed; payment to b.
  expect(commerce.orders.contested).toMatchObject({ status: 'settled', escrow: 0 });
  expect(payload.cash).toContainEqual(
    expect.objectContaining({
      from: { kind: 'escrow' },
      to: { kind: 'resident', id: b },
      amount: 2,
    }),
  );
  // The deposit a held for d returned to a's estate; a request waiting only on a closed.
  expect(commerce.deposits.dep).toMatchObject({ status: 'returned', held: 0 });
  expect(commerce.requests['ask-a']!.closed).toBe(true);
  expect(commerce.requests['ask-ad']!.closed).toBe(false);
  expect(commerceEscrowBalance(commerce)).toBe(0);
  expect(t.r.state.collaboration!.proposals.deal!.status).toBe('withdrawn');
  expect(t.w.agents[b]!.balance).toBeGreaterThanOrEqual(balances[b]! + 2 - 1e-6);
  // The bank: the deposit came into the estate and the loan was repaid from it.
  expect(t.w.bank!.deposits[a]).toBeUndefined();
  expect(Object.values(t.w.bank!.loans).find((l) => l.borrowerAgentId === a)!.status).toBe(
    'repaid',
  );
  // The wage: the firm paid what it had into the estate; the rest is a's recorded loss.
  const claim = Object.values(t.w.enterprises.cfirm!.earnedPayroll!.claims).find(
    (x) => x.actorId === a,
  )!;
  expect(claim.paidMicros).toBeGreaterThan(0);
  expect(claim.writtenOffMicros).toBeGreaterThan(0);
  expect(claim.paidMicros + claim.writtenOffMicros!).toBe(claim.earnedMicros);
  expect(t.w.enterprises.cfirm!.wageArrears).toBe(0);
  expect(payload.losses).toContainEqual(
    expect.objectContaining({ kind: 'earned-wage', creditor: a, debtor: 'cfirm' }),
  );
  // Those whose dealings closed find it in their own record; nobody is woken.
  const owners = commit.experiences!.map((x) => x.ownerId);
  expect(owners).toEqual(expect.arrayContaining([b, c]));
  expect(owners).not.toContain(a);
  expect(commit.residents!.map((r) => r.actorId)).toEqual([a]);
  expectConservedAroundDeathsAndSettlements(t);
});

test('a loan the estate cannot repay is written off as the bank’s recorded loss', () => {
  const t = town({ count: 2, bodies: { 0: dying(10) } });
  const [a, b] = t.ids as [string, string];
  t.ok(a, 'world.borrow', { amount: 20 });
  t.ok(a, 'payments.transfer', { targetId: b, amount: t.w.agents[a]!.balance, note: 'all' });
  t.advanceTo(6 * HOUR);
  const loan = Object.values(t.w.bank!.loans).find((l) => l.borrowerAgentId === a)!;
  expect(loan.status).toBe('written-off');
  expect(settlement(t, a).payload.losses).toContainEqual(
    expect.objectContaining({ kind: 'loan', creditor: 'bank', debtor: a }),
  );
  expectConservedAroundDeathsAndSettlements(t);
});

test('a collective vote reaches quorum only because the dead no longer count; a mandate of the dead is void', () => {
  const t = town({ count: 3, bodies: { 1: dying(2) } });
  const [a, b, c] = t.ids as [string, string, string];
  t.ok(a, 'collectives.create', {
    id: 'club',
    configuration: {
      title: 'Two of us',
      terms: 'both decide',
      members: [a, b],
      voters: [a, b],
      threshold: 2,
      quorum: 2,
      timing: 'deadline',
      revote: true,
    },
    expiresAt: t.w.clock.now + 10_000,
  });
  t.ok(b, 'collectives.respond', { id: 'club', expectedRevision: 1, accept: true });
  t.ok(a, 'collectives.propose', {
    id: 'say',
    collectiveId: 'club',
    expectedVersion: 1,
    terms: 'We say hello',
    action: { kind: 'statement' },
    closesAt: t.w.clock.now + 2 * HOUR,
    executeBefore: t.w.clock.now + 3 * HOUR,
  });
  t.ok(a, 'collectives.vote', { id: 'say', expectedRevision: 1, vote: 'yes' });
  // b gives a mandate for a program a runs, then dies at 1 h.
  t.ok(a, 'programs.publish', {
    id: 'pay',
    title: 'pay',
    purpose: 'b pays c',
    runners: [a],
    definition: {
      steps: [
        {
          principalId: b,
          capability: 'payments.transfer',
          arguments: { targetId: c, amount: 1, note: 'x' },
        },
      ],
    },
  });
  t.ok(b, 'mandates.grant', {
    id: 'b-grant',
    programId: 'pay',
    programRevision: 1,
    runnerId: a,
    maxRuns: 3,
    expiresAt: 10 * DAY,
  });
  t.advanceTo(3 * HOUR, HOUR);
  expect(t.r.state.residents[b]!.deceased?.at).toBe(HOUR);
  // a's yes alone carried it at the deadline: b no longer counts toward quorum or threshold.
  expect(t.r.state.collectives!.decisions.say).toMatchObject({
    status: 'passed',
    voters: [a],
    quorum: 1,
    threshold: 1,
  });
  expect(t.r.state.collectives!.charters.club!.members).toEqual([a]);
  expect(t.r.state.coordination!.mandates['b-grant']!.revoked).toBe(true);
  expect(t.call(a, 'programs.run', { id: 'pay', expectedRevision: 1 }).ok).toBe(false);
  expectConservedAroundDeathsAndSettlements(t);
});

test('an empty town advances and immigration repopulates it; population counts the living', () => {
  const t = town({
    count: 2,
    bodies: { 0: dying(4), 1: dying(6) },
    immigration: { maxArrivalsPerInterval: 2, maxPopulation: 10 },
  });
  t.advanceTo(4 * HOUR, HOUR);
  expect(Object.keys(t.w.agents)).toHaveLength(0);
  // Nobody is alive: time still passes, and the day boundary brings newcomers.
  t.advanceTo(DAY + HOUR);
  const arrived = Object.keys(t.r.state.arrivedResidents ?? {});
  expect(arrived.length).toBeGreaterThan(0);
  expect(Object.keys(t.w.agents).sort()).toEqual(arrived.sort());
  const metrics = createSocietyMetrics(t.r.manifest);
  for (const commit of t.r.journal.commits) metrics.add(commit);
  const result = metrics.result();
  expect(result.population).toBe(arrived.length);
  expect(result.everLived).toBe(2 + arrived.length);
  expect(result.coverage.balancesReconciled).toBe(true);
  const housing = t.ok(arrived[0]!, 'housing.list', { limit: 1 }).data as {
    population: { living: number; died: number };
  };
  expect(housing.population).toMatchObject({ living: arrived.length, died: 2 });
  expectConservedAroundDeathsAndSettlements(t);
});

test('replay and reopening from a snapshot give the same town after settled deaths', () => {
  const t = town({
    count: 3,
    storage: { snapshotBytes: 1 },
    bodies: { 0: dying(4), 1: dying(6) },
    inventory: { 0: { Apple: 2 } },
  });
  const [a, , c] = t.ids as [string, string, string];
  t.ok(a, 'stocks.create', { id: 'pantry', locationId: 'market', title: 'mine' });
  t.advanceTo(10 * HOUR, 2 * HOUR);
  t.ok(c, 'world.observe', { view: 'self' });
  const before = digest(t.r.state);
  const reopened = t.reopen();
  expect(reopened.journal.openedFromSnapshot).toBeGreaterThan(0);
  expect(digest(reopened.state)).toBe(before);
  reopened.close();
  const verified = verifyOpenSocietyJournal(t.root);
  expect(verified.stateDigest).toBe(before);
  expect(verified.snapshots.every((s) => s.status === 'equal')).toBe(true);
  t.reopen();
  expectConservedAroundDeathsAndSettlements(t);
});

test('P1-9: an owner’s death settles the enterprise’s open orders and counter shelf, not orphaning them', () => {
  const t = town({
    count: 2,
    profile: 'town-v2',
    bodies: { 0: dying(10) },
    places: { 0: 'market', 1: 'market' },
  });
  const [a, b] = t.ids as [string, string];
  t.ok(a, 'world.found_enterprise', {
    enterpriseId: 'ent',
    name: 'Ent',
    occupationName: 'Cleaner',
    initialCapital: 100,
    maxEmployees: 2,
  });
  t.ok(a, 'world.trade', {
    side: 'buy',
    commodityName: 'Apple',
    quantity: 5,
    enterpriseId: 'ent',
  });
  t.advance(300_000);
  t.ok(a, 'offers.publish', {
    id: 'normal',
    kind: 'goods',
    commodity: 'Apple',
    description: 'firm apples',
    unitPrice: 5,
    maxQuantity: 3,
    asEnterpriseId: 'ent',
    deliveryMode: 'in-person',
  });
  t.ok(a, 'offers.publish', {
    id: 'shelf',
    kind: 'goods',
    commodity: 'Apple',
    description: 'counter apples',
    unitPrice: 5,
    maxQuantity: 3,
    asEnterpriseId: 'ent',
    placeId: 'market',
    counter: true,
    shelf: 2,
  });
  t.ok(b, 'orders.create', {
    id: 'open-order',
    offerId: 'normal',
    offerRevision: 1,
    quantity: 1,
  });
  t.ok(a, 'orders.accept', { id: 'open-order', expectedRevision: 1 });
  const bBefore = t.w.agents[b]!.balance;
  t.ok(b, 'orders.pay', { id: 'open-order', expectedRevision: 2 });
  const escrow = commerceEscrowBalance(t.w.residentCommerce!);
  expect(escrow).toBeGreaterThan(0);
  t.advanceTo(6 * HOUR);
  const { payload } = settlement(t, a);
  expect(payload.closedEnterprises).toContain('ent');
  expect(t.w.enterprises.ent!.status).toBe('closed');
  expect(t.w.residentCommerce!.orders['open-order']).toMatchObject({
    status: 'refunded',
    escrow: 0,
    stockHeld: 0,
  });
  expect(t.w.residentCommerce!.offers.shelf).toMatchObject({ active: false, shelf: 0 });
  expect(t.w.agents[b]!.balance).toBeCloseTo(bBefore, 6);
  expect(commerceEscrowBalance(t.w.residentCommerce!)).toBeCloseTo(0, 9);
  expect(t.w.enterprises.ent!.inventory).toEqual({});
  expectConservedAroundDeathsAndSettlements(t);
});

test('P1-9: a shipped enterprise order is recalled when its owner dies, so the buyer cannot collect and keep a refund', () => {
  const t = town({
    count: 2,
    profile: 'town-v2',
    bodies: { 0: dying(10) },
    places: { 0: 'market', 1: 'market' },
  });
  const [a, b] = t.ids as [string, string];
  t.ok(a, 'world.found_enterprise', {
    enterpriseId: 'ent',
    name: 'Ent',
    occupationName: 'Cleaner',
    initialCapital: 100,
    maxEmployees: 2,
  });
  t.ok(a, 'world.trade', {
    side: 'buy',
    commodityName: 'Apple',
    quantity: 4,
    enterpriseId: 'ent',
  });
  t.advance(300_000);
  t.ok(a, 'offers.publish', {
    id: 'ship',
    kind: 'goods',
    commodity: 'Apple',
    description: 'shipped apples',
    unitPrice: 5,
    maxQuantity: 2,
    asEnterpriseId: 'ent',
    deliveryMode: 'shipped',
  });
  t.ok(b, 'orders.create', {
    id: 'ship-order',
    offerId: 'ship',
    offerRevision: 1,
    quantity: 1,
    pickupPointId: 'workshop',
  });
  t.ok(a, 'orders.accept', { id: 'ship-order', expectedRevision: 1 });
  const before = t.w.agents[b]!.balance;
  t.ok(b, 'orders.pay', { id: 'ship-order', expectedRevision: 2 });
  t.ok(a, 'parcels.send', { orderId: 'ship-order', expectedRevision: 3, tier: 'standard' });
  const parcel = Object.values(t.w.residentLogistics!.parcels)[0]!;
  t.advanceTo(6 * HOUR);
  const { payload } = settlement(t, a);
  expect(payload.recalledParcels).toContainEqual(
    expect.objectContaining({ id: parcel.id, enterpriseId: 'ent', quantity: 1 }),
  );
  expect(t.w.residentLogistics!.parcels[parcel.id]!.status).toBe('cancelled');
  expect(t.w.agents[b]!.balance).toBeCloseTo(before, 6);
  expect(t.call(b, 'parcels.collect', { id: parcel.id }).ok).toBe(false);
  expect(t.w.enterprises.ent!.status).toBe('closed');
  expectConservedAroundDeathsAndSettlements(t);
});

test('P1-8: a surviving enterprise’s escrow release is revenue, retained earnings and sales', () => {
  const t = town({
    count: 2,
    profile: 'town-v2',
    bodies: { 1: dying(10) },
    places: { 0: 'market', 1: 'market' },
  });
  const [owner, buyer] = t.ids as [string, string];
  t.ok(owner, 'world.found_enterprise', {
    enterpriseId: 'ent',
    name: 'Ent',
    occupationName: 'Cleaner',
    initialCapital: 100,
    maxEmployees: 2,
  });
  t.ok(owner, 'offers.publish', {
    id: 'offer',
    kind: 'service',
    commodity: 'consulting',
    description: 'firm consulting',
    unitPrice: 5,
    maxQuantity: 2,
    asEnterpriseId: 'ent',
    deliveryMode: 'remote',
  });
  t.ok(buyer, 'orders.create', {
    id: 'order',
    offerId: 'offer',
    offerRevision: 1,
    quantity: 1,
  });
  t.ok(owner, 'orders.accept', { id: 'order', expectedRevision: 1 });
  t.ok(buyer, 'orders.pay', { id: 'order', expectedRevision: 2 });
  t.ok(owner, 'orders.deliver', { id: 'order', expectedRevision: 3, content: 'handed over' });
  const before = t.w.enterprises.ent!;
  t.advanceTo(6 * HOUR);
  const after = t.w.enterprises.ent!;
  expect(t.r.state.residents[buyer]!.deceased).toBeDefined();
  expect(after.balance).toBeCloseTo(before.balance + 5, 6);
  expect(after.retainedEarnings ?? 0).toBeCloseTo((before.retainedEarnings ?? 0) + 5, 6);
  expect(after.cumulativeSales).toBeCloseTo(before.cumulativeSales + 5, 6);
  const tax = assessEnterpriseClosureDividendTax({
    enterprise: after,
    dividendTaxRate: 0.1,
    inventoryValue: 0,
    policy: ENTERPRISE_CLOSURE_DIVIDEND_TAX_POLICY,
  });
  expect(tax.taxableProfit).toBeCloseTo(after.retainedEarnings ?? 0, 6);
  expect(tax.tax).toBeGreaterThan(0);
  expectConservedAroundDeathsAndSettlements(t);
});
