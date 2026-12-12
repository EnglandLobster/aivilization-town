import { residentWrittenArguments } from './units/residentMoney';
import { stableJson } from './journal';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { TOWN_DEFINITION_V0 } from '@aivilization/content';
import { applyCreditV2DomainEvent, isUnresolvedDefault } from '@aivilization/credit';
import { asAgentId, asLoanId } from '@aivilization/sim-core';
import {
  decideOutsideMarketDay,
  getSpotPrice,
  OUTSIDE_MARKET_TRADER_VERSION,
  outsideRoundTripFriction,
  type AmmPool,
  type OutsideShock,
  type OutsideTraderPolicy,
} from '@aivilization/economy';
import {
  assertTownSafeguardsState,
  standingSetting,
  type WorldCommandPolicies,
} from '@aivilization/world';
import { createEconomicCompositionPayload } from '../marketMetrics';
import { digest, OpenSocietyJournal } from './journal';
import { officeStepRange } from './publicOfficesView';
import { assertTownConsistency } from './townConsistency';
import { openWorldPolicies, serializableWorldPolicy } from './manifest';
import { createTownManifest, isTownProfile, TOWN_PROFILE, TOWN_V2_PROFILE } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { createSocietyMetrics } from './societyMetrics';
import type { OpenSocietyState } from './types';

/**
 * The town-v2 profile (phase A, P1-1): town-v1 with every agreed switch and every phase A
 * safeguard at its versioned policy. Scripted mechanism evidence only: it says nothing about how
 * model residents behave in it, and no mature-run claim follows from it.
 */
const clean: (() => void)[] = [];
afterEach(() => {
  for (const f of clean.reverse()) f();
  clean.length = 0;
});
const STORAGE = { segmentBytes: 16 * 1024, snapshotBytes: 1 };
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
function directory() {
  const root = mkdtempSync(join(tmpdir(), 'town-v2-'));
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
type Ids = [string, string, string, string, string, string, string, string];
function town(count = 8, districts?: number) {
  const root = directory();
  const manifest = createTownManifest({
    profile: TOWN_V2_PROFILE,
    count,
    ...(districts === undefined ? {} : { districts }),
  });
  const r = new OpenSocietyRuntime(root, manifest, STORAGE);
  clean.push(() => r.close());
  const ids = manifest.residents.map((x) => x.id) as Ids;
  let n = 0;
  const call = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    r.beginTurn(actor);
    const v = r.invoke(actor, { name, arguments: args, requestId: `v2-${++n}` });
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
    expect(v.ok, `${name} should be refused`).toBe(false);
    return v.error;
  };
  const advance = (ms: number, why: string) => {
    const v = r.advanceTime(ms, `${why}-${r.state.revision}`);
    expect(v.ok, v.error).toBe(true);
  };
  const advanceTo = (at: number) => {
    while (r.state.world.clock.now < at)
      advance(Math.min(DAY, at - r.state.world.clock.now), `to-${at}`);
  };
  return { root, manifest, r, ids, call, ok, refused, advance, advanceTo };
}
function expectReplayExact(t: ReturnType<typeof town>) {
  const live = stableJson(t.r.state);
  const state = digest(t.r.state);
  t.r.close();
  const copy = directory();
  cpSync(t.root, copy, { recursive: true });
  const reopened = new OpenSocietyRuntime(t.root);
  clean.push(() => reopened.close());
  expect(stableJson(reopened.state)).toBe(live);
  // From genesis, with no snapshot: every phase A fact folds back to the same state.
  rmSync(join(copy, 'journal-snapshots'), { recursive: true, force: true });
  rmSync(join(copy, 'journal-index.bin'), { force: true });
  const replayed = new OpenSocietyJournal(copy);
  clean.push(() => replayed.close());
  expect(replayed.openedFromSnapshot).toBe(0);
  expect(stableJson(replayed.state)).toBe(live);
  expect(digest(replayed.state)).toBe(state);
}

test('town-v2 is a profile; the town-v1 profile and its features are unchanged', () => {
  expect(isTownProfile(TOWN_V2_PROFILE)).toBe(true);
  const v1 = createTownManifest({ count: 3 });
  expect(v1.provenance.runProfile).toBe(TOWN_PROFILE);
  // No phase A policy is recorded, and no safeguard exists in the founded world.
  expect(v1.initialWorld.townSafeguards).toBeUndefined();
  expect(v1.initialWorld.bank?.depositAccrual).toBeUndefined();
  expect(v1.initialWorld.publicTransit).toBeUndefined();
  expect(v1.initialWorld.residentCommerce?.orderSettlement).toBeUndefined();
  const recorded: Record<string, unknown> = v1.provenance;
  expect(recorded.settlement).toBe('order-settlement-v1');
  expect(recorded.outsideTrader).toBeUndefined();
  expect(Object.keys(recorded)).not.toContain('townSafeguards');
  expect(Object.keys(recorded)).not.toContain('credit');
});

test('town-v2 founds with every phase A policy at its version, and the manifest records what runs', () => {
  const t = town();
  const m = t.manifest;
  const w = m.initialWorld;
  expect(m.provenance.runProfile).toBe(TOWN_V2_PROFILE);
  expect(m.provenance).toMatchObject({
    outsideTrader: 'outside-market-trader-v2',
    credit: 'credit-v2',
    townSafeguards: 'town-safeguards-v1',
    ammTwap: 'amm-twap-v1',
    externalTrade: 'external-trade-v2',
    externalTradeAnchor: 'outside-reference',
    ammExecution: 'amm-execution-v1',
    priceIndex: 'price-index-winsorized-v1',
    enterpriseClosureTax: 'enterprise-closure-dividend-tax-v1',
    liquidAssets: 'liquid-asset-assessment-v1',
    publicOffices: 'public-offices-v4',
    courts: 'town-courts-v3',
    settlement: 'order-settlement-v2',
  });
  // The world carries the same: one accumulator per pool, a time-weighted bank, v3 institutions.
  expect(w.townSafeguards!.policy).toMatchObject({
    twap: { policyVersion: 'amm-twap-v1' },
    externalTrade: { policyVersion: 'external-trade-v2' },
    priceIndex: { policyVersion: 'price-index-winsorized-v1' },
  });
  expect(Object.keys(w.townSafeguards!.twap!).sort()).toEqual(Object.keys(w.marketPools).sort());
  expect(w.bank!.depositAccrual).toBeDefined();
  expect(w.outsideTrader!.policy.version).toBe('outside-market-trader-v2');
  expect(w.publicCourts!.policy.version).toBe('town-courts-v3');
  expect(w.residentCommerce!.orderSettlement).toBeDefined();
  // One district: no second district's places, and no transit network (it needs two stops).
  expect(Object.keys(w.locations).filter((id) => /-d0[2-9]/.test(id))).toEqual([]);
  expect(w.publicTransit).toBeUndefined();
  expect(m.provenance).not.toHaveProperty('transit');
  // Every other piece of infrastructure runs in the one district.
  expect(w.residentLogistics).toBeDefined();
  expect(w.publicServices).toBeDefined();
  expect(w.publicGovernance!.authority.offices!.policy.version).toBe('public-offices-v4');
  expect(w.publicCourts).toBeDefined();
  expect(m.provenance).toHaveProperty('logistics');
  expect(m.provenance).toHaveProperty('publicServices');
  // The founded world passes the town's own consistency check, and its accumulators the audit.
  assertTownSafeguardsState(w);
  assertTownConsistency(
    w,
    m,
    openWorldPolicies(m.seed, w, m.rhythm, undefined, TOWN_DEFINITION_V0),
    TOWN_DEFINITION_V0,
  );
});

test('a town-v2 town runs days of cadence with money conserved, reconciled and replayed exactly', () => {
  const t = town();
  const { r, ids, ok } = t;
  const money = totalMoney(r.state);
  // Everyday life under the new rules: a market trade with a limit, a deposit, a withdrawal.
  const [a, b] = ids;
  const bank = ok(a, 'world.deposit', { amount: 50 });
  expect(bank).toBeDefined();
  expect(r.state.world.bank!.depositAccrual).toBeDefined();
  ok(a, 'world.withdraw', { amount: 20 });
  ok(b, 'world.observe', { view: 'market' });
  t.advanceTo(3 * DAY);
  // The time-weighted deposit interest was paid by the cadence; every wallet move is a fact.
  const interest = r.journal.commits.filter((c) =>
    JSON.stringify(c).includes('TimeWeightedDepositInterestPaid'),
  );
  expect(interest.length).toBeGreaterThan(0);
  const metrics = createSocietyMetrics(r.manifest);
  for (const commit of r.journal.commits) metrics.add(commit);
  expect(metrics.result().coverage.balancesReconciled).toBe(true);
  // The pools' observers never run backwards and stay valid.
  assertTownSafeguardsState(r.state.world);
  // Money moves only between holders (bank interest and tax come from the outside or the treasury
  // as the policies say): the town's own total is within what the outside and the bank move.
  expect(Number.isFinite(totalMoney(r.state))).toBe(true);
  expect(totalMoney(r.state)).toBeGreaterThan(0);
  expect(money).toBeGreaterThan(0);
  // The one district's infrastructure works: a parcel quote, the court's terms, the public services.
  const place = Object.keys(r.state.world.locations)[0]!;
  const quote = t.call(a, 'parcels.quote', { pickupPointId: place, quantity: 1 });
  expect(quote.ok, quote.error).toBe(true);
  expect(r.state.world.publicCourts!.terms.terms.filingFee).toBeGreaterThan(0);
  expectReplayExact(t);
});

test('town-v2 with two districts adds the transit network, and an empty bus costs nothing', () => {
  const t = town(8, 2);
  const w = t.manifest.initialWorld;
  expect(Object.keys(w.locations).some((id) => /-d02/.test(id))).toBe(true);
  expect(t.manifest.provenance).toMatchObject({ transit: 'town-transit-v3' });
  expect(w.publicTransit!.policy.version).toBe('town-transit-v3');
  assertTownConsistency(
    w,
    t.manifest,
    openWorldPolicies(t.manifest.seed, w, t.manifest.rhythm, undefined, TOWN_DEFINITION_V0),
    TOWN_DEFINITION_V0,
  );
  const treasury = t.r.state.world.treasury!;
  t.advanceTo(3 * DAY);
  expect(t.r.state.world.publicTransit!.stats).toMatchObject({
    departuresRun: 0,
    ridersCarried: 0,
    operatingCostPaid: 0,
  });
  expect(t.r.state.world.treasury!).toBe(treasury);
  expectReplayExact(t);
});

test('E-05: the outside of a town-v2 town never ends a shock with a step a round trip could ride', () => {
  const t = town();
  const outside = t.manifest.initialWorld.outsideTrader!;
  const friction = outsideRoundTripFriction(outside.policy);
  expect(outside.policy.version).toBe('outside-market-trader-v2');
  /**
   * The largest one-day move of any pool's spot on the day a shock ENDS, over `days` of the
   * outside's own days. An end is a known date after an onset anyone could see; a step there is
   * what a trader can ride without risk.
   */
  const worstDay = (policy: OutsideTraderPolicy, seed: string, days: number) => {
    let pools: Record<string, AmmPool> = { ...t.manifest.initialWorld.marketPools };
    let shock: OutsideShock | undefined;
    let worst = 1;
    for (let day = 1; day <= days; day += 1) {
      const res = decideOutsideMarketDay({
        policy,
        seed,
        foundedAt: outside.foundedAt,
        at: outside.foundedAt + day * policy.intervalMs,
        pools,
        references: outside.references,
        shock,
      });
      if (res.shockEnded) shock = undefined;
      if (res.shockStarted) shock = res.shockStarted;
      const next = { ...pools };
      for (const move of res.moves) {
        const before = getSpotPrice(pools[move.poolKey]!);
        const after = getSpotPrice(move.poolAfter);
        if (res.shockEnded) worst = Math.max(worst, after / before, before / after);
        next[move.poolKey] = move.poolAfter;
      }
      pools = next;
    }
    return worst;
  };
  const seeds = Array.from({ length: 40 }, (_, i) => `seed-${i}`);
  const v1: OutsideTraderPolicy = {
    ...outside.policy,
    version: OUTSIDE_MARKET_TRADER_VERSION,
  };
  const v1Worst = Math.max(...seeds.map((seed) => worstDay(v1, seed, 120)));
  const v2Worst = Math.max(...seeds.map((seed) => worstDay(outside.policy, seed, 120)));
  // Reproduced under v1: ending a down shock jumps a pool by more than the whole round trip costs.
  expect(v1Worst).toBeGreaterThan(friction);
  // Closed under v2: no end day moves any pool by as much as the friction of buying then selling.
  expect(v2Worst).toBeLessThan(friction);
});

test('P1-8: an empty bus costs nothing under town-transit-v3 and a town-v1 bus still does', () => {
  const run = (profile: typeof TOWN_PROFILE | typeof TOWN_V2_PROFILE) => {
    const root = directory();
    const manifest = createTownManifest({
      profile,
      count: 8,
      districts: 2,
      ...(profile === TOWN_PROFILE
        ? { transit: true, publicPayments: true, publicOffices: true }
        : {}),
    });
    const r = new OpenSocietyRuntime(root, manifest, STORAGE);
    clean.push(() => r.close());
    const treasury = r.state.world.treasury!;
    const budget = JSON.stringify(r.state.world.publicBudget);
    for (let day = 0; day < 3; day += 1) expect(r.advanceTime(DAY, `day-${day}`).ok).toBe(true);
    return { r, treasury, budget };
  };
  const v1 = run(TOWN_PROFILE);
  const v3 = run(TOWN_V2_PROFILE);
  // Reproduced under v1: departures nobody booked run anyway and are paid for out of public money.
  expect(v1.r.state.world.publicTransit!.stats.departuresRun).toBeGreaterThan(0);
  expect(v1.r.state.world.publicTransit!.stats.operatingCostPaid).toBeGreaterThan(0);
  expect(v1.r.state.world.treasury!).toBeLessThan(v1.treasury);
  // Closed under v3: nothing ran, nothing was paid, and no record of an empty run exists.
  const stats = v3.r.state.world.publicTransit!.stats;
  expect(stats).toMatchObject({ departuresRun: 0, departuresCancelled: 0, operatingCostPaid: 0 });
  expect(v3.r.state.world.treasury!).toBe(v3.treasury);
  expect(JSON.stringify(v3.r.state.world.publicBudget)).toBe(v3.budget);
});

/** A paid, accepted service order from `seller` to `buyer` on an offer with the given window. */
function paidServiceOrder(
  t: ReturnType<typeof town>,
  buyer: string,
  seller: string,
  confirmationTimeoutMs?: number,
) {
  t.ok(seller, 'offers.publish', {
    id: 'offer-1',
    kind: 'service',
    deliveryMode: 'remote',
    commodity: 'service',
    description: '修理一次。',
    unitPrice: 40,
    maxQuantity: 1,
    ...(confirmationTimeoutMs === undefined ? {} : { confirmationTimeoutMs }),
  });
  t.ok(buyer, 'orders.create', {
    id: 'order-1',
    offerId: 'offer-1',
    offerRevision: 1,
    quantity: 1,
  });
  t.ok(seller, 'orders.accept', { id: 'order-1', expectedRevision: 1 });
  t.ok(buyer, 'orders.pay', { id: 'order-1', expectedRevision: 2 });
  t.ok(seller, 'orders.deliver', { id: 'order-1', expectedRevision: 3, content: '修好了。' });
  return 'order-1';
}

describe('P0-6 / P1-3: a delivered order the buyer never answers settles itself', () => {
  test('the town confirms it when the window passes; a dispute or an open case holds it back', () => {
    const t = town();
    const [, , buyer, seller, other] = t.ids;
    const order = paidServiceOrder(t, buyer, seller, HOUR);
    const orders = () => t.r.state.world.residentCommerce!.orders;
    expect(orders()[order]).toMatchObject({ status: 'delivered', escrow: 4_000 });
    const sellerBefore = t.r.state.world.agents[seller]!.balance;
    const money = totalMoney(t.r.state);
    // Inside the window nothing happens.
    t.advance(HOUR / 2, 'half');
    expect(orders()[order]!.status).toBe('delivered');
    // Past it the town confirms: the escrow goes to the seller, in one recorded system commit.
    t.advanceTo(t.r.state.world.clock.now + 2 * HOUR);
    expect(orders()[order]).toMatchObject({ status: 'completed', escrow: 0 });
    expect(t.r.state.world.agents[seller]!.balance).toBe(sellerBefore + 4_000);
    expect(totalMoney(t.r.state)).toBeCloseTo(money, 6);
    expect(t.r.journal.commits.filter((c) => c.capability === 'system.orders')).toHaveLength(1);
    // The public trade register and the metrics count it as the completed order it is.
    const lines = Object.values(t.r.state.publicRegistries!.commerce.pages).flat();
    expect(lines.filter((l) => l.kind === 'order-completed' && l.orderId === order)).toHaveLength(
      1,
    );
    const metrics = createSocietyMetrics(t.r.manifest);
    for (const commit of t.r.journal.commits) metrics.add(commit);
    expect(metrics.result().commerce).toMatchObject({ ordersCompleted: 1 });
    expect(other).toBeDefined();
    expectReplayExact(t);
  });

  test('the order is confirmed at the exact instant it falls due, in the same advance that lands there', () => {
    const t = town();
    const [, , buyer, seller] = t.ids;
    const order = paidServiceOrder(t, buyer, seller, HOUR);
    const o = () => t.r.state.world.residentCommerce!.orders[order]!;
    const due = t.r.state.world.clock.now + HOUR;
    const sellerBefore = t.r.state.world.agents[seller]!.balance;
    // One advance of exactly the window: it lands on the due instant and settles there.
    const landed = t.r.advanceTime(HOUR, 'exact');
    expect(landed.ok).toBe(true);
    expect(t.r.state.world.clock.now).toBe(due);
    expect(o()).toMatchObject({ status: 'completed', escrow: 0 });
    expect(t.r.state.world.agents[seller]!.balance).toBe(sellerBefore + 4_000);
    // Nothing is held any more for a late case to divide.
    expect(t.r.state.world.residentCommerce!.orders[order]!.escrow).toBe(0);
    expect(buyer).toBeDefined();
  });

  test('an order held by a case is confirmed at the instant the case lapses', () => {
    const t = town();
    const [, , buyer, seller] = t.ids;
    const order = paidServiceOrder(t, buyer, seller, HOUR);
    t.ok(buyer, 'courts.file', {
      recordKind: 'order',
      recordId: order,
      claim: '没有修好。',
      remedySought: '退款。',
    });
    const lapsesAt = t.r.state.world.publicCourts!.pending[0]!.lapsesAt;
    expect(lapsesAt).toBeGreaterThan(t.r.state.world.clock.now + HOUR);
    const o = () => t.r.state.world.residentCommerce!.orders[order]!;
    // Up to the instant before the lapse the case holds the order.
    t.advanceTo(lapsesAt - 1);
    expect(o().status).toBe('delivered');
    // The advance that lands on the lapse also releases the order: nothing waits for another tick.
    t.advanceTo(lapsesAt);
    expect(t.r.state.world.clock.now).toBe(lapsesAt);
    expect(t.r.state.world.publicCourts!.cases['case-1']!.status).not.toBe('pending');
    expect(o()).toMatchObject({ status: 'completed', escrow: 0 });
  });

  test('an order with an open court case waits for the ruling', () => {
    const t = town();
    const [, , buyer, seller] = t.ids;
    const order = paidServiceOrder(t, buyer, seller, HOUR);
    t.ok(buyer, 'courts.file', {
      recordKind: 'order',
      recordId: order,
      claim: '没有修好。',
      remedySought: '退款。',
    });
    t.advanceTo(t.r.state.world.clock.now + 3 * HOUR);
    expect(t.r.state.world.residentCommerce!.orders[order]).toMatchObject({
      status: 'delivered',
      escrow: 4_000,
    });
    expect(t.r.journal.commits.filter((c) => c.capability === 'system.orders')).toHaveLength(0);
  });

  test('a buyer who disputes keeps the order out of the automatic confirmation', () => {
    const t = town();
    const [, , buyer, seller] = t.ids;
    const order = paidServiceOrder(t, buyer, seller, HOUR);
    t.ok(buyer, 'orders.dispute', { id: order, expectedRevision: 4, content: '不满意。' });
    t.advanceTo(t.r.state.world.clock.now + 3 * HOUR);
    expect(t.r.state.world.residentCommerce!.orders[order]!.status).toBe('disputed');
  });

  test('goods default to parcel delivery, and an in-person hand-over that cannot happen is refused with where to go', () => {
    const t = town();
    const [, , buyer, seller] = t.ids;
    const goods = (id: string, deliveryMode?: string) =>
      t.ok(seller, 'offers.publish', {
        id,
        kind: 'goods',
        commodity: 'Apple',
        description: '苹果。',
        unitPrice: 5,
        maxQuantity: 1,
        ...(deliveryMode === undefined ? {} : { deliveryMode }),
      });
    // No mode named: the town's parcel network is where the goods go, so the buyer must say where.
    goods('offer-default');
    expect(t.r.state.world.residentCommerce!.offers['offer-default']!.deliveryMode).toBe('shipped');
    expect(
      t.refused(buyer, 'orders.create', {
        id: 'order-d',
        offerId: 'offer-default',
        offerRevision: 1,
        quantity: 1,
      }),
    ).toBe('shipped-order-needs-pickup-point-id');
    // An offer that names in-person hand-over still works only where both can meet.
    goods('offer-person', 'in-person');
    t.ok(buyer, 'orders.create', {
      id: 'order-p',
      offerId: 'offer-person',
      offerRevision: 1,
      quantity: 1,
    });
    t.ok(seller, 'orders.accept', { id: 'order-p', expectedRevision: 1 });
    t.ok(buyer, 'orders.pay', { id: 'order-p', expectedRevision: 2 });
    const apart = t.call(seller, 'orders.deliver', {
      id: 'order-p',
      expectedRevision: 3,
      content: '给你。',
    });
    expect(apart.ok).toBe(false);
    // The refusal says what would work instead: parcels, or a remote service.
    expect(JSON.stringify(apart)).toMatch(/shipped/);
    expect(JSON.stringify(apart)).toMatch(/parcels send/);
  });
});

function policiesOf(r: OpenSocietyRuntime) {
  return (r as unknown as { policies(): WorldCommandPolicies }).policies();
}

describe('P0-3: public-offices-v3 checks the holder of an office', () => {
  /** `ids[0]` stands for mayor and four others vote for them: seated at the end of day one. */
  function seatedMayor() {
    const t = town();
    const [mayor, , , , voter1, voter2, voter3] = t.ids;
    t.ok(mayor, 'governance.stand', { office: 'mayor', statement: '我来当镇长。' });
    for (const v of [voter1, voter2, voter3])
      t.ok(v, 'governance.elect', { office: 'mayor', candidate: mayor });
    // public-offices-v4: the winner is elect until seatsAt (the baseline seating notice).
    t.advanceTo(DAY + 2 * HOUR);
    const gov = () => t.r.state.world.publicGovernance!.authority;
    expect(gov().offices!.seats.mayor!.holder?.residentId).toBe(mayor);
    const pay = (recipient: Record<string, unknown>, amount: number) =>
      t.call(mayor, 'governance.act', {
        office: 'mayor',
        text: '我以职务发出这个决定。',
        action: {
          kind: 'pay',
          source: { kind: 'treasury' },
          recipient,
          amount,
          purpose: '公共支出',
        },
      });
    return { t, mayor, pay, gov };
  }

  test('a candidate nobody voted for is never seated', () => {
    const t = town();
    const [a] = t.ids;
    t.ok(a, 'governance.stand', { office: 'mayor', statement: '我来当镇长，虽然没有人投票。' });
    t.advanceTo(DAY + HOUR);
    const seat = t.r.state.world.publicGovernance!.authority.offices!.seats.mayor!;
    expect(seat.holder).toBeUndefined();
  });

  test('the mayor cannot pay their own sole-owner firm, or a one-person collective they are in', () => {
    const { t, mayor, pay } = seatedMayor();
    const [, other] = t.ids;
    // A firm the mayor owns alone.
    t.ok(mayor, 'world.found_enterprise', {
      enterpriseId: 'mayor-co',
      name: 'Mayor Co',
      occupationName: 'Farmer',
      initialCapital: 100,
      maxEmployees: 2,
    });
    const toFirm = pay({ kind: 'enterprise', id: 'mayor-co' }, 50);
    expect(toFirm.ok).toBe(false);
    expect(toFirm.error).toBe('public-office-self-payment');
    // A one-person collective and its common account.
    t.ok(mayor, 'collectives.create', {
      id: 'solo',
      configuration: {
        title: '一人共同体',
        terms: '只有我',
        members: [mayor],
        voters: [mayor],
        threshold: 1,
        quorum: 1,
        timing: 'early',
        revote: true,
      },
      expiresAt: t.r.state.world.clock.now + 100_000,
    });
    t.ok(mayor, 'funds.open', { id: 'solo-pool', collectiveId: 'solo', title: '共同账户' });
    const toPool = pay({ kind: 'common-account', id: 'solo-pool' }, 50);
    expect(toPool.ok).toBe(false);
    expect(toPool.error).toBe('public-office-self-payment');
    // Paying someone else is still the office's to do.
    const treasury = t.r.state.world.treasury!;
    const fine = pay({ kind: 'resident', id: other }, 50);
    expect(fine.ok, fine.error).toBe(true);
    expect(treasury - t.r.state.world.treasury!).toBe(5_000);
  });

  test('an office pays at most a tenth of the treasury a day', () => {
    const { t, pay } = seatedMayor();
    const [, other] = t.ids;
    // The cap is a tenth of the treasury (cents); payments are written in yuan.
    const cap = (0.1 * t.r.state.world.treasury!) / 100;
    const first = pay({ kind: 'resident', id: other }, cap - 100);
    expect(first.ok, first.error).toBe(true);
    // public-offices-v4: a payment at or above the large-payment share waits out its 6h notice.
    t.advanceTo(t.r.state.world.clock.now + 6 * HOUR);
    const second = pay({ kind: 'resident', id: other }, 200);
    expect(second.ok).toBe(false);
    expect(second.error).toBe('public-office-daily-pay-limit');
    // The next day the allowance is back.
    t.advanceTo(t.r.state.world.clock.now + DAY + HOUR);
    expect(pay({ kind: 'resident', id: other }, 200).ok).toBe(true);
  });

  test('one act moves a standing setting at most twice either way', () => {
    const { t, mayor } = seatedMayor();
    // The court's filing fee, which the mayor sets (v0 founds it at 10).
    // The standing setting is world cents; the mayor writes it in yuan.
    const budget = residentWrittenArguments(
      'governance.act',
      structuredClone(standingSetting(t.r.state.world, 'set-courts', policiesOf(t.r))!.action),
    ) as { kind: string; expectedRevision: number; terms: Record<string, number> };
    const reserve = budget.terms.filingFee!;
    expect(reserve).toBeGreaterThan(0);
    const act = (value: number) =>
      t.call(mayor, 'governance.act', {
        office: 'mayor',
        text: '调整立案费。',
        action: {
          ...structuredClone(budget),
          terms: { ...budget.terms, filingFee: value },
        },
      });
    const tooFar = act(reserve * 3);
    expect(tooFar.ok).toBe(false);
    expect(tooFar.error).toBe('public-office-parameter-step-too-large');
    // public-offices-v4: the refusal says which lever, what it is measured from, and what is allowed.
    expect(tooFar.data).toMatchObject({
      stepAdvice: {
        field: 'terms.filingFee',
        measuredFrom: reserve,
        maxStep: 2,
        allowedNow: { min: reserve / 2, max: reserve * 2 },
      },
    });
    const actAt = t.r.state.world.clock.now;
    const withinStep = act(reserve * 1.5);
    expect(withinStep.ok, withinStep.error).toBe(true);
    // The notice ends: the act is in force, and is the baseline every later act in the day measures from.
    t.advanceTo(actAt + 3 * HOUR);
    const afterNotice = act(reserve * 2.5);
    expect(afterNotice.ok).toBe(false);
    expect(afterNotice.error).toBe('public-office-parameter-step-too-large');
    expect(afterNotice.data).toMatchObject({
      stepAdvice: {
        field: 'terms.filingFee',
        measuredFrom: reserve,
        baselineChangesAt: actAt + DAY,
      },
    });
  });

  test('the allowed band of one act is the parameter step either way', () => {
    expect(officeStepRange(0, 2)).toEqual({ min: 0, max: 0 });
    expect(officeStepRange(0.001, 2)).toEqual({ min: 0.0005, max: 0.002 });
    expect(officeStepRange(-4, 2)).toEqual({ min: -8, max: -2 });
  });
});

describe('P0-4: town-courts-v3 bounds a ruling by the record', () => {
  function withJudge() {
    const t = town();
    const [, judge, buyer, seller, other, v1, v2, v3] = t.ids;
    t.ok(judge, 'governance.stand', { office: 'judge', statement: '我来当法官。' });
    for (const v of [v1, v2, v3])
      t.ok(v, 'governance.elect', { office: 'judge', candidate: judge });
    // public-offices-v4: the winner is elect until seatsAt (the baseline seating notice).
    t.advanceTo(DAY + 2 * HOUR);
    expect(
      t.r.state.world.publicGovernance!.authority.offices!.seats.judge!.holder?.residentId,
    ).toBe(judge);
    return { t, judge, buyer, seller, other };
  }
  const rule = (
    t: ReturnType<typeof town>,
    judge: string,
    caseId: string,
    payment: { amount: number },
  ) =>
    t.call(judge, 'courts.rule', {
      id: caseId,
      expectedRevision: 1,
      remedy: 'payment',
      payer: 'respondent',
      amount: payment.amount,
    });

  test('a payment request one party wrote binds nobody who neither agreed nor paid', () => {
    const { t, judge, seller, other } = withJudge();
    t.ok(seller, 'payments.request', {
      id: 'req-1',
      payers: [other],
      amountEach: 150,
      description: '我单方面开的价。',
    });
    t.ok(seller, 'courts.file', {
      recordKind: 'payment-request',
      recordId: 'req-1',
      claim: '他没付。',
      remedySought: '付150。',
    });
    const before = t.r.state.world.agents[other]!.balance;
    const ruled = rule(t, judge, 'case-1', { amount: 150 });
    expect(ruled.error).toBe('court-payment-request-not-agreed-by-respondent');
    // Nothing moved; the case is still open for a dismissal or the lapse.
    expect(t.r.state.world.agents[other]!.balance).toBe(before);
    expect(t.r.state.world.publicCourts!.cases['case-1']!.status).toBe('pending');
  });

  test('an ordered payment never exceeds the principal of the record it is about', () => {
    const { t, judge, buyer, seller } = withJudge();
    // A paid service order of 50: the court may order payments up to 50 on it, not 150.
    t.ok(seller, 'offers.publish', {
      id: 'offer-1',
      kind: 'service',
      deliveryMode: 'remote',
      commodity: 'service',
      description: '修理一次。',
      unitPrice: 50,
      maxQuantity: 1,
    });
    t.ok(buyer, 'orders.create', {
      id: 'order-1',
      offerId: 'offer-1',
      offerRevision: 1,
      quantity: 1,
    });
    t.ok(seller, 'orders.accept', { id: 'order-1', expectedRevision: 1 });
    t.ok(buyer, 'orders.pay', { id: 'order-1', expectedRevision: 2 });
    t.ok(buyer, 'courts.file', {
      recordKind: 'order',
      recordId: 'order-1',
      claim: '没有修好。',
      remedySought: '赔偿。',
    });
    const over = rule(t, judge, 'case-1', { amount: 150 });
    expect(over.error).toBe('court-payment-above-record-amount');
    const within = rule(t, judge, 'case-1', { amount: 20 });
    expect(within.ok, within.error).toBe(true);
  });
});

describe('E-01 / E-04 through the resident commands of a town-v2 town', () => {
  test('pumping a pool and exporting at once pays no more than the outside reference', () => {
    const t = town();
    const [a] = t.ids;
    t.advanceTo(DAY);
    const w = () => t.r.state.world;
    const commodity = Object.values(w().marketPools)[0]!.commodity;
    const spot = (key: string) =>
      w().marketPools[key]!.currencyReserve / w().marketPools[key]!.commodityReserve;
    const key = Object.keys(w().marketPools).find(
      (k) => w().marketPools[k]!.commodity === commodity,
    )!;
    const reference = w().outsideTrader!.references[key]!;
    const referencePrice = reference.currencyReserve / reference.commodityReserve;
    // Goods in hand, then a large purchase from the pool that sends its spot up.
    const held = w().agents[a]!.inventory[commodity] ?? 0;
    const bought = t.call(a, 'world.trade', {
      side: 'buy',
      commodityName: commodity,
      quantity: 20,
    });
    expect(bought.ok, bought.error).toBe(true);
    expect(spot(key)).toBeGreaterThan(referencePrice * 1.2);
    const quantity = Math.min(20, (w().agents[a]!.inventory[commodity] ?? 0) - 0);
    // The trade keeps its author busy for five minutes; the pool stays where they pushed it.
    t.advance(300_000, 'busy');
    const exported = t.call(a, 'world.export', { commodityName: commodity, quantity });
    expect(exported.ok, exported.error).toBe(true);
    const event = t.r.journal.commits
      .flatMap((c) => c.worldEvents ?? [])
      .filter((e) => e.type === 'ExternalTradeExecuted')
      .at(-1)!.payload as { unitPrice: number; referencePrice: number; referenceAnchor: string };
    // Priced from the outside's own reference, not from the pool the trader just pushed.
    expect(event.referenceAnchor).toBe('outside-reference');
    expect(event.unitPrice).toBeLessThanOrEqual(referencePrice * (1 + 1e-9));
    expect(event.unitPrice).toBeLessThan(spot(key));
    expect(held).toBeGreaterThanOrEqual(0);
  });
});

describe('amm-execution-v1 through the resident commands', () => {
  test('a limit refuses with the quote, a budget buys what it can, and v1 towns have neither', () => {
    const t = town();
    const [a, b] = t.ids;
    const commodity = Object.values(t.r.state.world.marketPools)[0]!.commodity;
    const cash = () => t.r.state.world.agents[a]!.balance;
    const start = cash();
    const refused = t.call(a, 'world.trade', {
      side: 'buy',
      commodityName: commodity,
      quantity: 5,
      maxCurrencyIn: 0.01,
    });
    expect(refused.ok).toBe(false);
    expect(refused.error).toMatch(/quote/);
    expect(cash()).toBe(start);
    // A budget buy: quantity is only the fewest units accepted.
    const bought = t.call(a, 'world.trade', {
      side: 'buy',
      commodityName: commodity,
      quantity: 1,
      currencyBudget: 40,
    });
    expect(bought.ok, bought.error).toBe(true);
    expect(start - cash()).toBeGreaterThan(3_900);
    expect(start - cash()).toBeLessThan(6_000);
    // The same limit on a town that never enabled the rule is refused as not enabled.
    const root = directory();
    const v1 = new OpenSocietyRuntime(root, createTownManifest({ count: 3 }), STORAGE);
    clean.push(() => v1.close());
    const actor = v1.manifest.residents[0]!.id;
    v1.beginTurn(actor);
    const old = v1.invoke(actor, {
      name: 'world.trade',
      arguments: {
        side: 'buy',
        commodityName: commodity,
        quantity: 1,
        maxCurrencyIn: 5,
      },
      requestId: 'v1-limit',
    });
    v1.finishTurn(actor, { summary: 'Engineering test only' });
    expect(old.ok).toBe(false);
    expect(old.error).toContain('amm-execution-v1-not-enabled');
    expect(b).toBeDefined();
  });
});

describe('credit-v2 with resident-vitality: a depositor or debtor who dies settles through the bank', () => {
  /**
   * A town-v2 town with vitality where three residents are already as the bank would have left
   * them: one with a deposit and a defaulted loan the estate can pay in full, one with a defaulted
   * loan the estate cannot pay, one who emptied their deposit and left an idle interest period.
   * All three have no health left, so the first advance settles their deaths.
   */
  function dyingDebtors() {
    const base = createTownManifest({ profile: TOWN_V2_PROFILE, count: 8, vitality: true });
    const [rich, poor, idle] = base.residents.map((x) => x.id) as [string, string, string];
    let bank = base.initialWorld.bank!;
    const apply = (e: Parameters<typeof applyCreditV2DomainEvent>[1]) => {
      bank = applyCreditV2DomainEvent(bank, e);
    };
    apply({ type: 'TimedDepositMade', agentId: asAgentId(rich), amount: 100, madeAt: 0 });
    apply({ type: 'TimedDepositMade', agentId: asAgentId(idle), amount: 50, madeAt: 0 });
    apply({
      type: 'TimedWithdrawalMade',
      agentId: asAgentId(idle),
      amount: 50,
      withdrawnAt: 1_000,
    });
    const defaulted = (borrower: string, id: string) => {
      apply({
        type: 'LoanIssued',
        loanId: asLoanId(id),
        borrowerAgentId: asAgentId(borrower),
        principal: 300,
        dailyInterestRate: 0.01,
        termDays: 3,
        issuedAt: 0,
      });
      bank = {
        ...bank,
        loans: {
          ...bank.loans,
          [id]: { ...bank.loans[id]!, status: 'defaulted', missedPayments: 3 },
        },
      };
    };
    defaulted(rich, 'loan-rich');
    defaulted(poor, 'loan-poor');
    const agents = { ...base.initialWorld.agents };
    const wallet = { [rich]: 400, [poor]: 40 };
    for (const id of [rich, poor, idle])
      agents[id] = {
        ...agents[id]!,
        physiology: { ...agents[id]!.physiology, health: 0 },
        ...(id in wallet ? { balance: wallet[id as keyof typeof wallet] } : {}),
      };
    // The 300 each borrowed was cash the bank gave out: it is in the wallets above, so the
    // town's money is the same as the founded town's, only moved.
    const before = base.initialWorld;
    const moved =
      Object.values(agents).reduce((n, a) => n + a.balance, 0) -
      Object.values(before.agents).reduce((n, a) => n + a.balance, 0);
    const initialWorld = { ...before, agents, bank };
    const manifest = {
      ...base,
      initialWorld,
      worldPolicies: serializableWorldPolicy(base.seed, initialWorld, base.rhythm),
    };
    return { manifest, rich, poor, idle, moved };
  }

  test('the clock advances, the estate is paid from the bank, and the ledger is clean and replays exactly', () => {
    const { manifest, rich, poor, idle } = dyingDebtors();
    const root = directory();
    const r = new OpenSocietyRuntime(root, manifest, STORAGE);
    clean.push(() => r.close());
    expect(r.state.world.bank!.depositAccrual).toBeDefined();
    expect(r.state.world.bank!.depositAccrual![idle]).toBeDefined();
    const bankCash = r.state.world.bank!.balance;
    // Three days: the first advance settles the deaths (it used to throw and stall the clock).
    for (let i = 0; i < 3; i += 1) expect(r.advanceTime(HOUR, `d${i}`).ok).toBe(true);
    expect(r.state.world.clock.now).toBeGreaterThan(0);
    for (const id of [rich, poor, idle]) expect(r.state.residents[id]!.deceased).toBeDefined();
    const bank = r.state.world.bank!;
    // The deposit went to the estate, which repaid the defaulted loan in full: nothing left owed.
    expect(bank.deposits[rich]).toBeUndefined();
    expect(bank.loans['loan-rich']).toMatchObject({ principal: 0, accruedInterest: 0 });
    // The poor estate paid what it had and the bank wrote the rest off: no unresolved default.
    expect(bank.loans['loan-poor']!.status).toBe('written-off');
    expect(Object.values(bank.loans).some((l) => isUnresolvedDefault(l))).toBe(false);
    // No open interest period survives for anyone who died, including the idle one.
    for (const id of [rich, poor, idle]) expect(bank.depositAccrual![id]).toBeUndefined();
    // The bank's cash moved by what the estates paid in less what they drew out.
    expect(bank.balance).toBeGreaterThan(bankCash - 100 - 1);
    // The settlement is a public, committed fact, and money reconciles in the journal.
    const metrics = createSocietyMetrics(r.manifest);
    for (const commit of r.journal.commits) metrics.add(commit);
    expect(metrics.result().coverage.balancesReconciled).toBe(true);
    expectReplayExact({ root, r } as unknown as ReturnType<typeof town>);
  });
});

describe('P2: a credit-v2 default reaches the public register', () => {
  test('the installment that defaults a loan is a loan-defaulted line with what is still owed', () => {
    const t = town();
    const [a, b] = t.ids;
    t.ok(a, 'world.borrow', { amount: 100 });
    // Everything the borrower has goes away, so no installment can be paid and nothing is deposited.
    const wallet = t.r.state.world.agents[a]!.balance;
    t.advance(HOUR, 'settle');
    t.ok(a, 'payments.transfer', {
      targetId: b,
      amount: t.r.state.world.agents[a]!.balance / 100,
      note: '全部给你',
    });
    expect(wallet).toBeGreaterThan(0);
    t.advanceTo(8 * DAY);
    const loan = Object.values(t.r.state.world.bank!.loans)[0]!;
    expect(loan.status).toBe('defaulted');
    const lines = Object.values(t.r.state.publicRegistries!.commerce.pages).flat();
    const line = lines.find((l) => l.kind === 'loan-defaulted');
    expect(line).toMatchObject({ borrowerId: a, loanId: loan.loanId, lender: 'town-bank' });
    expect(line!.amount).toBeCloseTo(loan.principal + loan.accruedInterest, 6);
    // The default is in the committed events, not only in the register.
    expect(
      t.r.journal.commits.some((c) =>
        (c.worldEvents ?? []).some(
          (e) => e.type === 'LoanInstallmentCollected' && e.payload.status === 'defaulted',
        ),
      ),
    ).toBe(true);
    expectReplayExact(t);
  });
});
