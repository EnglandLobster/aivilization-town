import { stableJson } from './journal';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { asLocationId } from '@aivilization/sim-core';
import { drawOutsideShock, getSpotPrice } from '@aivilization/economy';
import { TOWN_DEFINITION_V0 } from '@aivilization/content';
import { recordTownPrices, type OutsideTraderState } from '@aivilization/world';
import { afterEach, expect, test } from 'vitest';
import { serializableWorldPolicy } from './manifest';
import { OUTSIDE_MARKET_SIGNPOST } from './outsideMarketView';
import { createTownManifest } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { createSocietyMetrics } from './societyMetrics';
import type { OpenSocietyState } from './types';

/** v0's outside-trader calibration (the town definition's `economy.outsideTrader`). */
const OUTSIDE_TRADER_POLICY = TOWN_DEFINITION_V0.economy.outsideTrader!;

const clean: (() => void)[] = [];
afterEach(() => {
  for (const f of clean.reverse()) f();
  clean.length = 0;
});
const DAY = OUTSIDE_TRADER_POLICY.intervalMs;

function town(outsideTrader = true) {
  const root = mkdtempSync(join(tmpdir(), 'outside-trader-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const m = createTownManifest({
    count: 2,
    seed: 'outside',
    initialization: 'settled',
    ...(outsideTrader ? { outsideTrader: true } : {}),
  });
  // Explicit test seed: goods in hand, rested and fed, everyone at the market.
  const initialWorld = {
    ...m.initialWorld,
    agents: Object.fromEntries(
      Object.entries(m.initialWorld.agents).map(([id, a]) => [
        id,
        {
          ...a,
          balance: 5_000,
          locationId: asLocationId('market'),
          inventory: { Apple: 400 },
          physiology: { energy: 100, satiety: 100, health: 100 },
        },
      ]),
    ),
  };
  const manifest = {
    ...m,
    initialWorld,
    worldPolicies: serializableWorldPolicy(m.seed, initialWorld, m.rhythm),
  };
  const r = new OpenSocietyRuntime(root, manifest);
  clean.push(() => r.close());
  const [a, b] = m.residents.map((x) => x.id) as [string, string];
  let n = 0;
  const call = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    r.beginTurn(actor);
    const v = r.invoke(actor, { name, arguments: args, requestId: `x${++n}` });
    r.finishTurn(actor, { summary: 'Engineering test only' });
    return v;
  };
  const ok = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    const v = call(actor, name, args);
    expect(v.ok, `${name}: ${v.error}`).toBe(true);
    return v.data as Record<string, unknown>;
  };
  /** Advances to `at`, an advance at a time (each stops at the next boundary). */
  const advanceTo = (at: number) => {
    while (r.state.world.clock.now < at)
      expect(r.advanceTime(Math.min(at - r.state.world.clock.now, DAY), `t${++n}`).ok).toBe(true);
  };
  const trade = (actor: string, side: 'buy' | 'sell', quantity: number) => {
    ok(actor, 'world.trade', { commodityName: 'Apple', quantity, side });
    // A trade takes the trader's time; the next one waits for it.
    const until = r.state.world.activityTimeByAgent[actor]?.availableAt ?? 0;
    if (until > r.state.world.clock.now) advanceTo(until);
  };
  const spot = (commodity: string) => getSpotPrice(r.state.world.marketPools[commodity]!);
  return { root, r, a, b, ok, call, trade, advanceTo, spot, manifest };
}
const metricsOf = (r: OpenSocietyRuntime) => {
  const metrics = createSocietyMetrics(r.manifest);
  for (const commit of r.journal.commits) metrics.add(commit);
  return metrics.result();
};
const circulating = (s: OpenSocietyState) =>
  Object.values(s.world.agents).reduce((sum, agent) => sum + agent.balance, 0) +
  (s.world.treasury ?? 0);

test('selling outside and buying back loses twice the spread, all of it attributed', () => {
  const t = town();
  const before = t.r.state.world.agents[t.a]!;
  const supplyBefore = t.r.state.world.moneySupply;
  const circulatingBefore = circulating(t.r.state);
  t.trade(t.a, 'sell', 10);
  t.trade(t.a, 'buy', 10);
  const after = t.r.state.world.agents[t.a]!;
  expect(after.inventory.Apple).toBe(400);
  const trades = t.r.journal.commits
    .flatMap((c) => c.worldEvents ?? [])
    .flatMap((e) => (e.type === 'TradeExecuted' ? [e.payload] : []));
  expect(trades).toHaveLength(2);
  const [sell, buy] = trades.map((p) => ({ ...p, outsideSpread: p.outsideSpread! })) as [
    (typeof trades)[number] & {
      outsideSpread: NonNullable<(typeof trades)[number]['outsideSpread']>;
    },
    (typeof trades)[number] & {
      outsideSpread: NonNullable<(typeof trades)[number]['outsideSpread']>;
    },
  ];
  // The plain market round trip returns to the same pool; only the outside's cut (and the trade
  // tax on the sale) is lost: 2 × half-spread × value.
  expect(sell.currencyQuantity).toBeCloseTo(buy.currencyQuantity, 9);
  expect(sell.outsideSpread.halfSpread).toBe(0.25);
  expect(sell.outsideSpread.amount).toBeCloseTo(0.25 * sell.currencyQuantity, 9);
  const spread = sell.outsideSpread.amount + buy.outsideSpread.amount;
  const tax = t.r.journal.commits
    .flatMap((c) => c.worldEvents ?? [])
    .reduce((sum, e) => sum + (e.type === 'TradeTaxCharged' ? e.payload.amount : 0), 0);
  expect(before.balance - after.balance).toBeCloseTo(spread + tax, 9);
  expect(spread).toBeCloseTo(2 * 0.25 * sell.currencyQuantity, 9);
  // Money conserves: circulation fell by exactly what the outside kept (tax stays in town).
  expect(circulatingBefore - circulating(t.r.state)).toBeCloseTo(spread, 9);
  expect(supplyBefore - t.r.state.world.moneySupply).toBeCloseTo(spread, 9);
  const metrics = metricsOf(t.r);
  expect(metrics.coverage.balancesReconciled).toBe(true);
  expect(metrics.coverage.unattributedMoney).toEqual({});
  expect(metrics.economy.byResident[t.a]!.outflow['external:outside-market-spread']).toBeCloseTo(
    spread,
    3,
  );
  expect(metrics.outsideMarket?.spreadKept).toBeCloseTo(spread, 3);
});

test('a pool drained by heavy selling recovers part of the way by the next day', () => {
  const t = town();
  const reference = t.r.state.world.outsideTrader!.references.Apple!;
  t.trade(t.a, 'sell', 300);
  t.trade(t.b, 'sell', 300);
  const drained = t.r.state.world.marketPools.Apple!;
  const drainedSpot = getSpotPrice(drained);
  expect(drainedSpot).toBeLessThan(2);
  const supply = t.r.state.world.moneySupply;
  t.advanceTo(DAY);
  const recovered = t.r.state.world.marketPools.Apple!;
  // A quarter of the gap closes: the outside takes goods away and puts money in.
  expect(recovered.commodityReserve).toBeCloseTo(
    drained.commodityReserve + 0.25 * (reference.commodityReserve - drained.commodityReserve),
    9,
  );
  expect(recovered.currencyReserve).toBeCloseTo(
    drained.currencyReserve + 0.25 * (reference.currencyReserve - drained.currencyReserve),
    9,
  );
  expect(getSpotPrice(recovered)).toBeGreaterThan(drainedSpot * 1.5);
  expect(getSpotPrice(recovered)).toBeLessThan(
    reference.currencyReserve / reference.commodityReserve,
  );
  // The outside's own supply and demand moves no resident money.
  expect(t.r.state.world.moneySupply).toBeCloseTo(supply, 9);
  const settled = t.r.journal.commits.find((c) => c.capability === 'system.outside-market')!;
  expect(settled.worldEvents?.map((e) => e.type)).toEqual(['OutsideMarketSettled']);
  const metrics = metricsOf(t.r);
  expect(metrics.coverage.balancesReconciled).toBe(true);
  expect(metrics.coverage.unattributedMoney).toEqual({});
  expect(metrics.outsideMarket?.days).toBe(1);
  expect(metrics.outsideMarket?.currencyIn).toBeGreaterThan(0);
});

test('an outside event fires at its seeded day, holds its price while it lasts, ends and replays', () => {
  const t = town();
  const s = t.r.state.world.outsideTrader!;
  const commodities = [
    ...new Set(Object.values(t.r.state.world.marketPools).map((p) => p.commodity)),
  ].sort();
  const draw = (d: number) =>
    drawOutsideShock({ seed: s.seed, day: d, at: d * DAY, commodities, policy: s.policy });
  const first = Array.from({ length: 100 }, (_, i) => i + 1).find((d) => draw(d) !== undefined)!;
  const shock = draw(first)!;
  const reference = (c: string) =>
    s.references[c]!.currencyReserve / s.references[c]!.commodityReserve;
  t.advanceTo((first - 1) * DAY);
  expect(t.r.state.world.outsideTrader!.shock).toBeUndefined();
  expect(t.spot(shock.commodity)).toBeCloseTo(reference(shock.commodity), 9);
  t.advanceTo(first * DAY);
  expect(t.r.state.world.outsideTrader!.shock).toEqual(shock);
  expect(t.spot(shock.commodity)).toBeCloseTo(reference(shock.commodity) * shock.factor, 9);
  // Published as a fact in the market view; nobody is woken by it.
  const view = t.ok(t.a, 'world.observe', { view: 'market' }) as {
    outside: { event: { commodity: string; since: number; until: number } | null };
  };
  expect(view.outside.event).toMatchObject({
    commodity: shock.commodity,
    since: shock.since,
    until: shock.until,
  });
  const commit = t.r.journal.commits.find(
    (c) => c.capability === 'system.outside-market' && c.result.simulationTime === first * DAY,
  )!;
  expect(commit.residents ?? []).toEqual([]);
  t.advanceTo(shock.until - DAY);
  expect(t.spot(shock.commodity)).toBeCloseTo(reference(shock.commodity) * shock.factor, 9);
  t.advanceTo(shock.until);
  const after = t.r.state.world.outsideTrader!;
  expect(after.lastShock).toEqual(shock);
  if (after.shock?.commodity !== shock.commodity)
    expect(t.spot(shock.commodity)).toBeCloseTo(reference(shock.commodity), 9);
  // The journal replays to exactly the live town.
  const live = stableJson(t.r.state);
  t.r.close();
  const reopened = new OpenSocietyRuntime(t.root);
  clean.push(() => reopened.close());
  expect(stableJson(reopened.state)).toBe(live);
});

test('processed goods are priced above their raw inputs, outside and in the view', () => {
  const t = town();
  const p = (c: string) => t.spot(c);
  expect(p('Flour')).toBeCloseTo(p('Wheat') * 1.25, 9);
  expect(p('Bread')).toBeGreaterThan(p('Flour'));
  expect(p('Apple Pie')).toBeGreaterThan(p('Apple') + p('Flour'));
  expect(p('Chip')).toBeGreaterThan(p('Transistor') + p('Circuit Board'));
  const view = t.ok(t.a, 'world.observe', { view: 'market' }) as {
    outside: { quotes: { commodity: string; bid: number; ask: number }[] };
  };
  const bid = (c: string) => view.outside.quotes.find((q) => q.commodity === c)!.bid;
  expect(bid('Bread')).toBeGreaterThan(bid('Wheat'));
  expect(view.outside.quotes.find((q) => q.commodity === 'Apple')).toEqual({
    commodity: 'Apple',
    bid: 7.5,
    ask: 12.5,
    referencePrice: 10,
  });
});

test('a completed order between residents enters the public price record, without names', () => {
  const t = town();
  t.ok(t.a, 'offers.publish', {
    id: 'apples',
    kind: 'goods',
    commodity: 'Apple',
    description: '苹果',
    unitPrice: 9,
    maxQuantity: 50,
  });
  t.ok(t.b, 'orders.create', { id: 'o1', offerId: 'apples', offerRevision: 1, quantity: 5 });
  t.ok(t.a, 'orders.accept', { id: 'o1', expectedRevision: 1 });
  t.ok(t.b, 'orders.pay', { id: 'o1', expectedRevision: 2 });
  t.ok(t.a, 'orders.deliver', { id: 'o1', expectedRevision: 3, content: '当面交付' });
  expect(t.r.state.world.outsideTrader!.townPrices).toEqual({});
  t.ok(t.b, 'orders.confirm', { id: 'o1', expectedRevision: 4 });
  const record = t.r.state.world.outsideTrader!.townPrices.Apple!;
  expect(record).toEqual([
    { kind: 'goods', commodity: 'Apple', unitPrice: 9, quantity: 5, at: t.r.state.world.clock.now },
  ]);
  expect(JSON.stringify(record)).not.toMatch(/resident-/);
  const view = t.ok(t.b, 'world.observe', { view: 'market', section: 'Apple' }) as {
    townPrices: { entries: unknown[] };
  };
  expect(view.townPrices.entries).toEqual(record);
  // A wake carries a signpost, not the record.
  const context = t.r.context(t.a) as Record<string, unknown>;
  expect(context.outsideMarket).toBe(OUTSIDE_MARKET_SIGNPOST);
  expect(JSON.stringify(context)).not.toMatch(/"unitPrice":9/);
});

test('a good nobody has sold yet reads as an empty record with the outside quote, not a refusal', () => {
  const t = town();
  const view = t.ok(t.a, 'world.observe', { view: 'market', section: 'Apple' }) as {
    outside: { quotes: unknown[] };
    townPrices: { commodity: string; entries: unknown[]; note: string; recordedGoods: string[] };
  };
  expect(view.outside.quotes).toEqual([
    { commodity: 'Apple', bid: 7.5, ask: 12.5, referencePrice: 10 },
  ]);
  expect(view.townPrices).toMatchObject({
    commodity: 'Apple',
    entries: [],
    note: 'No completed order between residents for Apple yet.',
    recordedGoods: [],
  });
  const unknown = t.ok(t.a, 'world.observe', { view: 'market', section: 'Unobtainium' }) as {
    outside?: unknown;
    townPrices: { note: string };
  };
  expect(unknown.outside).toBeUndefined();
  expect(unknown.townPrices.note).toBe(
    'No completed order between residents for Unobtainium yet. The outside does not trade it.',
  );
});

test('the price record keeps only the latest orders per good', () => {
  const s: OutsideTraderState = {
    policy: OUTSIDE_TRADER_POLICY,
    seed: 's',
    foundedAt: 0,
    settledAt: 0,
    references: {},
    townPrices: {},
  };
  const order = (i: number) => ({
    type: 'OrderChanged' as const,
    order: {
      id: `o${i}`,
      offerId: 'f',
      offerRevision: 1,
      sellerId: 'a',
      buyerId: 'b',
      kind: 'goods' as const,
      commodity: 'Apple',
      terms: '',
      quantity: 1,
      total: i,
      revision: 5,
      status: 'completed' as const,
      escrow: 0,
      stockHeld: 0,
      paid: i,
      refunded: 0,
      delivered: true,
      at: 0,
      statements: [],
    },
  });
  let state = s;
  for (let i = 1; i <= 25; i++) state = recordTownPrices(state, undefined, [order(i)], i);
  const apples = state.townPrices.Apple!;
  expect(apples).toHaveLength(OUTSIDE_TRADER_POLICY.priceRecordLimit);
  expect(apples[0]!.unitPrice).toBe(6);
  expect(apples.at(-1)!.unitPrice).toBe(25);
});

test('without the policy the outside market is the historical one', () => {
  const t = town(false);
  expect(t.r.state.world.outsideTrader).toBeUndefined();
  expect(t.spot('Bread')).toBe(10);
  t.trade(t.a, 'sell', 10);
  const sale = t.r.journal.commits
    .flatMap((c) => c.worldEvents ?? [])
    .find((e) => e.type === 'TradeExecuted')!;
  expect(sale.payload).not.toHaveProperty('outsideSpread');
  expect(t.r.manifest.provenance).not.toHaveProperty('outsideTrader');
  t.advanceTo(DAY);
  expect(t.r.journal.commits.some((c) => c.capability === 'system.outside-market')).toBe(false);
});
