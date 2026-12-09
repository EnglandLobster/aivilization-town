import { stableJson } from './journal';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { asLocationId } from '@aivilization/sim-core';
import type { WorldCommandPolicies } from '@aivilization/world';
import { createEconomicCompositionPayload } from '../marketMetrics';
import { digest, OpenSocietyJournal } from './journal';
import { serializableWorldPolicy } from './manifest';
import { createTownManifest } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { createSocietyMetrics } from './societyMetrics';
import { buildTownReference } from './townReference';
import type { OpenSocietyState } from './types';

/**
 * town-logistics-v1 through the resident command surface. Scripted mechanism evidence only: it
 * shows the parcel network, shipped orders and the public terms work and conserve; it says nothing
 * about whether model residents will ship, or what terms they will set.
 */
const clean: (() => void)[] = [];
afterEach(() => {
  for (const f of clean.reverse()) f();
  clean.length = 0;
});
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
function directory() {
  const root = mkdtempSync(join(tmpdir(), 'logistics-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
/**
 * a sells apples at the workshop; b lives at the residential block (13 minutes away by the school);
 * c is at the market; d and e are at the town square.
 */
function town(
  input: { logistics?: boolean; offices?: boolean; addressedWake?: boolean; stock?: boolean } = {},
) {
  const root = directory();
  const m = createTownManifest({
    count: 5,
    seed: 'logistics',
    initialization: 'settled',
    publicRegistries: true,
    marketStreet: true,
    ...(input.logistics === false ? {} : { logistics: true }),
    ...(input.offices ? { publicPayments: true, publicOffices: true } : {}),
    ...(input.addressedWake ? { addressedWake: true } : {}),
  });
  const ids = m.residents.map((x) => x.id) as [string, string, string, string, string];
  const [a, b, c] = ids;
  const place: Record<string, string> = {
    [a]: 'workshop',
    [b]: 'residential-block',
    [c]: 'market',
  };
  const issued = Object.values(m.initialWorld.agents).reduce((n, x) => n + 500 - x.balance, 0);
  const initialWorld = {
    ...m.initialWorld,
    moneySupply: m.initialWorld.moneySupply + issued,
    agents: Object.fromEntries(
      Object.entries(m.initialWorld.agents).map(([id, agent]) => [
        id,
        {
          ...agent,
          locationId: asLocationId(place[id] ?? 'town-square'),
          balance: 500,
          physiology: { energy: 100, satiety: 100, health: 100 },
          inventory: id === a ? { Apple: 20, Wood: 5, Book: 10 } : {},
        },
      ]),
    ),
  };
  const manifest = {
    ...m,
    initialWorld,
    worldPolicies: serializableWorldPolicy(m.seed, initialWorld, m.rhythm),
  };
  const r = new OpenSocietyRuntime(root, manifest, { segmentBytes: 16 * 1024, snapshotBytes: 1 });
  clean.push(() => r.close());
  let n = 0;
  const call = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    r.beginTurn(actor);
    const v = r.invoke(actor, { name, arguments: args, requestId: `l${++n}` });
    r.finishTurn(actor, { summary: 'scripted' });
    return v;
  };
  const ok = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    const v = call(actor, name, args);
    expect(v.ok, `${name}: ${v.error}`).toBe(true);
    return v.data as Record<string, unknown>;
  };
  const refused = (actor: string, name: string, args: Record<string, unknown>) => {
    const v = call(actor, name, args);
    expect(v.ok, `${name} should be refused`).toBe(false);
    return v.error!;
  };
  const advanceTo = (at: number) => {
    while (r.state.world.clock.now < at) {
      const v = r.advanceTime(Math.min(DAY, at - r.state.world.clock.now), `to-${++n}`);
      expect(v.ok, v.error).toBe(true);
    }
  };
  const gov = () => r.state.world.publicGovernance!.authority;
  const rev = (id: string) => gov().proposals[id]!.revision;
  /** The direct procedure: propose, a majority of yes ballots, close after the minimum, execute. */
  const decide = (id: string, action: Record<string, unknown>) => {
    ok(ids[4], 'governance.propose', {
      id,
      text: '由全体居民直接决定。',
      action,
      closesAt: r.state.world.clock.now + gov().procedure.minimumVotingMs,
      expectedProcedureRevision: gov().procedureRevision,
    });
    for (const voter of ids.slice(0, gov().procedure.minimumYes))
      ok(voter, 'governance.vote', { id, expectedRevision: rev(id), choice: 'yes' });
    advanceTo(r.state.world.clock.now + gov().procedure.minimumVotingMs);
    ok(ids[3], 'governance.close', { id, expectedRevision: rev(id) });
    return ok(ids[4], 'governance.execute', { id, expectedRevision: rev(id) });
  };
  const logistics = () => r.state.world.residentLogistics!;
  const agent = (id: string) => r.state.world.agents[id]!;
  return { root, r, ids, call, ok, refused, advanceTo, gov, decide, logistics, agent };
}
type Town = ReturnType<typeof town>;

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
/** Units of one good held anywhere: hands, enterprises, stocks, order escrow and parcels. */
function totalGoods(s: OpenSocietyState, commodity: string) {
  const w = s.world;
  let n = 0;
  for (const a of Object.values(w.agents)) n += a.inventory[commodity] ?? 0;
  for (const e of Object.values(w.enterprises)) n += e.inventory[commodity] ?? 0;
  for (const st of Object.values(w.materials?.stocks ?? {})) n += st.inventory[commodity] ?? 0;
  for (const o of Object.values(w.residentCommerce?.orders ?? {}))
    if (o.commodity === commodity) n += o.stockHeld;
  n += w.residentLogistics?.custody[commodity] ?? 0;
  return n;
}
function expectConserved(t: Town, commodity = 'Apple', units = 20) {
  expect(totalMoney(t.r.state)).toBeCloseTo(t.r.state.world.moneySupply, 6);
  expect(totalGoods(t.r.state, commodity)).toBeCloseTo(units, 9);
}
function metricsOf(r: OpenSocietyRuntime) {
  const metrics = createSocietyMetrics(r.manifest);
  for (const commit of r.journal.commits) metrics.add(commit);
  const result = metrics.result();
  expect(result.coverage.balancesReconciled).toBe(true);
  expect(result.coverage.unattributedMoney).toEqual({});
  expect(result.coverage.unclassifiedWorldEvents).not.toHaveProperty('ResidentLogisticsCommitted');
  return result;
}
function expectReplayExact(t: Town) {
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
const policiesOf = (r: OpenSocietyRuntime) =>
  (r as unknown as { policies(): WorldCommandPolicies }).policies();

test('policy off: no parcel network, no shipped delivery, no logistics lever; nothing else changes', () => {
  const t = town({ logistics: false });
  const [a, b] = t.ids;
  expect(t.r.state.world.residentLogistics).toBeUndefined();
  expect(t.r.manifest.provenance).not.toHaveProperty('logistics');
  expect(t.gov().grant.actions).not.toContain('set-logistics');
  expect(t.refused(a, 'parcels.quote', { pickupPointId: 'market', quantity: 1 })).toBe(
    'logistics-not-enabled',
  );
  expect(
    t.refused(a, 'parcels.send', {
      tier: 'standard',
      recipientId: b,
      pickupPointId: 'residential-block',
      commodity: 'Apple',
      quantity: 1,
    }),
  ).toBe('logistics-not-enabled');
  expect(
    t.refused(a, 'offers.publish', {
      id: 'apples',
      kind: 'goods',
      deliveryMode: 'shipped',
      commodity: 'Apple',
      description: '寄送苹果',
      unitPrice: 10,
      maxQuantity: 5,
    }),
  ).toBe('logistics-not-enabled');
  expect(buildTownReference(t.r.state.world, policiesOf(t.r)).text).not.toContain('LOGISTICS');
  expect(t.r.context(a)).not.toHaveProperty('parcels');
});

test('a shipped order end to end: list, order with escrow, ship, wait at the pickup point, collect, confirm, review; replay is exact', () => {
  const t = town({ addressedWake: true });
  const [a, b] = t.ids;
  expect(t.r.manifest.provenance).toMatchObject({ logistics: 'town-logistics-v1' });
  const reference = buildTownReference(t.r.state.world, policiesOf(t.r)).text;
  expect(reference).toContain('LOGISTICS [parcels_quote, parcels_list; governance_status]');
  expect(reference).toContain('standard: 2 + 0.05/min + 0.2/unit, transit x3, 200 units/day');
  t.ok(a, 'offers.publish', {
    id: 'apples',
    kind: 'goods',
    deliveryMode: 'shipped',
    commodity: 'Apple',
    description: '苹果，寄到你指定的驿站，运费我出。',
    unitPrice: 10,
    maxQuantity: 10,
  });
  // A shipped offer is ordered with the pickup point to send it to.
  expect(
    t.refused(b, 'orders.create', { id: 'o1', offerId: 'apples', offerRevision: 1, quantity: 5 }),
  ).toBe('shipped-order-needs-pickup-point-id');
  t.ok(b, 'orders.create', {
    id: 'o1',
    offerId: 'apples',
    offerRevision: 1,
    quantity: 5,
    pickupPointId: 'residential-block',
  });
  t.ok(a, 'orders.accept', { id: 'o1', expectedRevision: 1 });
  t.ok(b, 'orders.pay', { id: 'o1', expectedRevision: 2 });
  // In-person delivery is not how a shipped order is fulfilled.
  expect(t.refused(a, 'orders.deliver', { id: 'o1', expectedRevision: 3, content: '给你' })).toBe(
    'shipped-order-goes-by-parcel:town parcels send --order-id o1',
  );
  const quote = t.ok(a, 'parcels.quote', { pickupPointId: 'residential-block', quantity: 5 });
  // workshop -> school -> residential block: 420 + 360 s, 13 minutes.
  expect(quote).toMatchObject({
    travelSeconds: 780,
    tiers: [
      { tier: 'standard', fee: 3.65, transitSeconds: 2340 },
      { tier: 'express', fee: 9.45, transitSeconds: 780 },
    ],
  });
  // The buyer chose to wait a day; a parcel arriving for them brings that wake forward.
  t.ok(b, 'schedule.wait', { until: t.r.state.world.clock.now + DAY, summary: '等苹果' });
  const treasury = t.r.state.world.treasury!;
  const sellerBalance = t.agent(a).balance;
  const shipped = t.ok(a, 'parcels.send', {
    orderId: 'o1',
    expectedRevision: 3,
    tier: 'standard',
    note: '五个苹果',
  });
  const sentAt = t.r.state.world.clock.now;
  expect(shipped).toMatchObject({
    parcel: {
      id: 'parcel-1',
      from: a,
      to: b,
      commodity: 'Apple',
      quantity: 5,
      originId: 'workshop',
      destinationId: 'residential-block',
      fee: 3.65,
      status: 'in-transit',
      arrivesAt: sentAt + 2340_000,
      holdUntil: sentAt + 2340_000 + 3 * DAY,
      orderId: 'o1',
    },
    order: { status: 'shipped', stockHeld: 0, escrow: 50, parcelId: 'parcel-1' },
  });
  // The seller pays the parcel to the treasury; the payment stays in escrow; the goods are in custody.
  expect(t.agent(a).balance).toBeCloseTo(sellerBalance - 3.65, 9);
  expect(t.r.state.world.treasury).toBeCloseTo(treasury + 3.65, 9);
  expect(t.logistics().custody).toEqual({ Apple: 5 });
  expect(t.agent(a).inventory.Apple).toBe(15);
  expectConserved(t);
  // The buyer is woken when it arrives, not before; their context shows it under way.
  expect(t.r.state.residents[b]!.nextWakeAt).toBe(sentAt + 2340_000);
  expect(t.r.state.residents[b]!.wakeReason).toBe('addressed-parcel:parcel-1');
  expect(t.r.context(b)).toMatchObject({
    parcels: {
      waitingForYou: [],
      underWay: [
        { id: 'parcel-1', status: 'in-transit', from: a, to: b, place: 'residential-block' },
      ],
    },
  });
  expect(t.refused(b, 'parcels.collect', { id: 'parcel-1' })).toBe(
    `parcel-in-transit:arrives-at:${sentAt + 2340_000}`,
  );
  t.advanceTo(sentAt + 2340_000);
  // Pushed context and the reference stay small: one parcel is a few hundred bytes.
  const pushed = JSON.stringify((t.r.context(b) as Record<string, unknown>).parcels).length;
  const section = reference.slice(reference.indexOf('LOGISTICS'), reference.indexOf('\n\nBODY'));
  expect(pushed).toBeLessThan(400);
  expect(section.length).toBeLessThan(2000);
  if (process.env.PRINT_LOGISTICS) console.log(JSON.stringify({ pushed, section: section.length }));
  expect(t.r.context(b)).toMatchObject({
    parcels: {
      waitingForYou: [
        { id: 'parcel-1', at: 'residential-block', from: a, until: sentAt + 2340_000 + 3 * DAY },
      ],
    },
  });
  // Only the recipient, only there.
  expect(t.refused(a, 'parcels.collect', { id: 'parcel-1' })).toBe(
    `parcel-waits-for-its-recipient-until:${sentAt + 2340_000 + 3 * DAY}`,
  );
  const collected = t.ok(b, 'parcels.collect', { id: 'parcel-1' });
  expect(collected).toMatchObject({
    parcel: { status: 'collected', collectedBy: b },
    order: { status: 'delivered', delivered: true },
  });
  expect(t.agent(b).inventory.Apple).toBe(5);
  expect(t.logistics().custody).toEqual({});
  expect(t.r.context(b)).not.toHaveProperty('parcels');
  // Then the existing order flow: confirm releases the escrow; the buyer may review.
  t.ok(b, 'orders.confirm', { id: 'o1', expectedRevision: 5 });
  expect(t.r.state.world.residentCommerce!.orders.o1).toMatchObject({
    status: 'completed',
    escrow: 0,
  });
  t.ok(b, 'orders.review', { orderId: 'o1', stars: 5, content: '寄到楼下，很方便。' });
  expect(t.ok(b, 'parcels.list', {})).toMatchObject({
    total: 1,
    items: [{ id: 'parcel-1', status: 'collected', orderId: 'o1' }],
  });
  expectConserved(t);
  const m = metricsOf(t.r);
  expect(m.logistics).toMatchObject({
    parcelsSent: 1,
    byTier: { standard: 1 },
    feesPaid: 3.65,
    shippedOrders: 1,
    collectedByRecipient: 1,
    parcelsInCustody: 0,
    unitsInCustody: {},
  });
  expect(m.economy.byResident[a]!.outflow).toMatchObject({ 'treasury:parcel-fee': 3.65 });
  expect(m.social.channels).toHaveProperty('parcel', 1);
  expect(m.drivers.byType.resident).toHaveProperty('ResidentLogisticsCommitted', 2);
  expectReplayExact(t);
});

test('a gift from a stock, at once to the same place; an uncollected parcel goes back free and waits for its sender', () => {
  const t = town();
  const [a, , c] = t.ids;
  // a keeps a stock at the workshop with the wood in it.
  t.ok(a, 'stocks.create', { id: 'shed', title: '木棚', locationId: 'workshop' });
  t.ok(a, 'stocks.deposit', { id: 'shed', expectedRevision: 1, items: { Wood: 5 } });
  // Left here for c: no travel, so it waits at once; the fee is the base plus the units.
  const here = t.ok(a, 'parcels.send', {
    tier: 'standard',
    recipientId: c,
    pickupPointId: 'workshop',
    stockId: 'shed',
    commodity: 'Wood',
    quantity: 2,
  });
  const at = t.r.state.world.clock.now;
  expect(here).toMatchObject({
    parcel: { id: 'parcel-1', fee: 2.4, status: 'waiting', arrivesAt: at, waitsAt: 'workshop' },
  });
  expect(t.r.state.world.materials!.stocks.shed!.inventory).toEqual({ Wood: 3 });
  expect(t.agent(a).inventory.Wood ?? 0).toBe(0);
  // An apple gift to c at the market, express; c never comes for it.
  const gift = t.ok(a, 'parcels.send', {
    tier: 'express',
    recipientId: c,
    pickupPointId: 'market',
    commodity: 'Book',
    quantity: 3,
  });
  const p = gift.parcel as { arrivesAt: number; holdUntil: number; returnsAt: number };
  // workshop -> market: 300 s at x1; back the same.
  expect(p.arrivesAt).toBe(at + 300_000);
  expect(p.returnsAt - p.holdUntil).toBe(300_000);
  t.advanceTo(p.holdUntil);
  expect(t.refused(c, 'parcels.collect', { id: 'parcel-2' })).toBe(
    `parcel-returning-to-sender:back-at:workshop:at:${p.returnsAt}`,
  );
  t.advanceTo(p.returnsAt);
  expect(t.refused(c, 'parcels.collect', { id: 'parcel-2' })).toBe('parcel-returned-to-its-sender');
  // c came for neither: both wait for a back at the workshop, the older first.
  expect(t.r.context(a)).toMatchObject({
    parcels: {
      waitingForYou: [
        { id: 'parcel-1', at: 'workshop', cameBack: true, until: null, commodity: 'Wood' },
        { id: 'parcel-2', at: 'workshop', cameBack: true, until: null, commodity: 'Book' },
      ],
      total: { waitingForYou: 2, underWay: 0 },
    },
  });
  t.ok(a, 'parcels.collect', { id: 'parcel-2' });
  expect(t.agent(a).inventory.Book).toBe(10);
  expect(t.logistics().totals).toMatchObject({ collectedBySender: 1, sent: 2 });
  expect(t.logistics().custody).toEqual({ Wood: 2 });
  expectConserved(t, 'Book', 10);
  expectConserved(t, 'Wood', 5);
  metricsOf(t.r);
  expectReplayExact(t);
});

test('residents set the terms by vote within code bounds; a full tier refuses with when capacity returns', () => {
  const t = town();
  const [a, b] = t.ids;
  const current = t.logistics().current;
  const terms = {
    ...current.terms,
    standard: { ...current.terms.standard, dailyCapacityUnits: 4, baseFee: 1 },
  };
  // Out of bounds is refused at the proposal.
  const outside = t.call(t.ids[4], 'governance.propose', {
    id: 'too-slow',
    text: '慢一点',
    action: {
      kind: 'set-logistics',
      expectedRevision: 1,
      terms: { ...terms, standard: { ...terms.standard, speedFactor: 50 } },
    },
    closesAt: t.r.state.world.clock.now + t.gov().procedure.minimumVotingMs,
    expectedProcedureRevision: t.gov().procedureRevision,
  });
  expect(outside.error).toBe('public-action-outside-grant-or-invalid');
  t.decide('cheap-small', { kind: 'set-logistics', expectedRevision: 1, terms });
  expect(t.logistics().current).toMatchObject({
    revision: 2,
    terms: { standard: { dailyCapacityUnits: 4, baseFee: 1 } },
    source: { kind: 'public-decision', proposalId: 'cheap-small' },
  });
  expect(t.ok(b, 'governance.status')).toMatchObject({
    enacted: { logistics: { current: { revision: 2 } } },
  });
  expect(buildTownReference(t.r.state.world, policiesOf(t.r)).text).toContain(
    'standard: 1 + 0.05/min + 0.2/unit, transit x3, 4 units/day',
  );
  const send = (quantity: number) =>
    t.call(a, 'parcels.send', {
      tier: 'standard',
      recipientId: b,
      pickupPointId: 'residential-block',
      commodity: 'Apple',
      quantity,
    });
  expect(send(3).ok).toBe(true);
  const day = Math.floor(t.r.state.world.clock.now / DAY);
  expect(send(2).error).toBe(
    `logistics-capacity-full:standard:1-of-4-units-left-today:resets-at:${(day + 1) * DAY}`,
  );
  expect(send(1).ok).toBe(true);
  t.advanceTo((day + 1) * DAY);
  expect(send(2).ok).toBe(true);
  expectConserved(t);
  metricsOf(t.r);
  expectReplayExact(t);
});

test('with offices, the mayor sets the terms by act; invalidating the act restores them', () => {
  const t = town({ offices: true });
  const [a, mayor] = t.ids;
  const seats = t.gov().offices!.offices;
  expect(seats.find((o) => o.id === 'mayor')!.actions).toContain('set-logistics');
  t.ok(mayor, 'governance.stand', { office: 'mayor', statement: '我来管驿站。' });
  for (const voter of t.ids) t.ok(voter, 'governance.elect', { office: 'mayor', candidate: mayor });
  t.advanceTo(DAY);
  expect(t.gov().offices!.seats.mayor!.holder?.residentId).toBe(mayor);
  const before = t.logistics().current.terms;
  const closed = { ...before, express: { ...before.express, dailyCapacityUnits: 0 } };
  const acted = t.ok(mayor, 'governance.act', {
    office: 'mayor',
    action: { kind: 'set-logistics', expectedRevision: 1, terms: closed },
    text: '加急先停一停。',
  });
  const actId = acted.id as string;
  expect(t.logistics().current).toMatchObject({
    revision: 2,
    source: { proposalId: actId, actorId: mayor },
  });
  expect(
    t.refused(a, 'parcels.send', {
      tier: 'express',
      recipientId: mayor,
      pickupPointId: 'market',
      commodity: 'Apple',
      quantity: 1,
    }),
  ).toBe('logistics-tier-closed:express');
  t.decide('reopen', {
    kind: 'invalidate-decision',
    proposalId: actId,
    expectedRevision: t.gov().offices!.acts[actId]!.revision,
    reason: '加急应该开着。',
  });
  expect(t.logistics().current).toMatchObject({ revision: 3, terms: before });
  t.ok(a, 'parcels.send', {
    tier: 'express',
    recipientId: mayor,
    pickupPointId: 'market',
    commodity: 'Apple',
    quantity: 1,
  });
  expectConserved(t);
  metricsOf(t.r);
  expectReplayExact(t);
});

test('a shipped order whose parcel goes back uncollected can be cancelled: the payment returns, the goods go back', () => {
  const t = town();
  const [a, b] = t.ids;
  t.ok(a, 'offers.publish', {
    id: 'apples',
    kind: 'goods',
    deliveryMode: 'shipped',
    commodity: 'Book',
    description: '寄送苹果',
    unitPrice: 10,
    maxQuantity: 10,
  });
  t.ok(b, 'orders.create', {
    id: 'o1',
    offerId: 'apples',
    offerRevision: 1,
    quantity: 2,
    pickupPointId: 'market',
  });
  t.ok(a, 'orders.accept', { id: 'o1', expectedRevision: 1 });
  t.ok(b, 'orders.pay', { id: 'o1', expectedRevision: 2 });
  const sent = t.ok(a, 'parcels.send', { orderId: 'o1', expectedRevision: 3, tier: 'express' });
  const p = sent.parcel as { holdUntil: number; returnsAt: number };
  // Under way the order cannot be undone.
  expect(t.refused(b, 'orders.cancel', { id: 'o1', expectedRevision: 4 })).toBe(
    'shipped-order-parcel-still-on-its-way',
  );
  t.advanceTo(p.holdUntil);
  const buyerBalance = t.agent(b).balance;
  t.ok(b, 'orders.cancel', { id: 'o1', expectedRevision: 4 });
  expect(t.r.state.world.residentCommerce!.orders.o1).toMatchObject({
    status: 'cancelled',
    escrow: 0,
    refunded: 20,
  });
  expect(t.agent(b).balance).toBeCloseTo(buyerBalance + 20, 9);
  t.advanceTo(p.returnsAt);
  t.ok(a, 'parcels.collect', { id: 'parcel-1' });
  expect(t.agent(a).inventory.Book).toBe(10);
  expectConserved(t, 'Book', 10);
  metricsOf(t.r);
  expectReplayExact(t);
});
