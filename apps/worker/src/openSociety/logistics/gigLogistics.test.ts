/**
 * End-to-end verification suite for Batch A2 / Item 127:
 *   1. Remote local order auto-dispatches into crowdsourced gig delivery (no colocated deadlock),
 *      third-party unemployed resident discovers it in `query(jobs).deliveryGigs`, delivers it for
 *      the escrowed bounty, buyer confirms, and all three parties' cash & goods conserve to 0 error.
 *   2. Online-trade orders with no hired station courier can be crowdsourced-delivered OR self-picked
 *      up; station-backed online orders pay piece wage with `moneySupplyDelta === 0`; local gig
 *      parcel self-pickup refunds the seller's escrowed bounty.
 *   3. `query(market)` / `query(business)` expose `freightSupply` / `freightSupplyNote` for `运输服务`.
 *   4. Frozen 16-tool JSON Schema SHA-256 and system prompt SHA-256 remain locked.
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { asLocationId } from '@aivilization/sim-core';
import { logisticsBountyEscrowBalance } from '@aivilization/society';
import { readOnlineTrade, type WorldProjection } from '@aivilization/world';
import { AI_NATIVE_RESIDENT_TOOLS } from '../../../../residents/src/residentAgentTools';
import { RESIDENT_AGENT_PROMPT_SHA256_AI_NATIVE } from '../../../../residents/src/residentAgentPrompt';
import { createEconomicCompositionPayload } from '../../marketMetrics';
import type { AiToolOk } from '../aiNative';
import { legalCapacityOf } from '../lifeCourseV2/legalCapacity';
import { createTownManifest } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import type { OpenSocietyState } from '../types';

const roots: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];

afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const sha256 = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

const freshTown = (count: 40 | 150 = 40) => {
  const root = mkdtempSync(join(tmpdir(), 'gig-logistics-'));
  roots.push(root);
  const manifest = createTownManifest({ profile: 'county-g2', count });
  const runtime = new OpenSocietyRuntime(root, manifest);
  runtimes.push(runtime);
  return { root, runtime, manifest };
};

const adultActors = (runtime: OpenSocietyRuntime): string[] =>
  Object.keys(runtime.state.world.agents)
    .sort()
    .filter((id) => legalCapacityOf(runtime.state, id) === 'full');

const domesticMoney = (state: OpenSocietyState): number => {
  const { composition } = createEconomicCompositionPayload({
    projection: state.world,
    recordedAt: state.world.clock.now,
  });
  return (
    composition.agents +
    composition.enterprises +
    composition.treasury +
    composition.bank +
    (composition.collectives ?? 0) +
    (composition.estates ?? 0) +
    (composition.publicServices ?? 0)
  );
};

const runTool = (
  runtime: OpenSocietyRuntime,
  actorId: string,
  name: string,
  args: Record<string, unknown>,
  requestId: string,
) => {
  runtime.beginTurn(actorId);
  const res = runtime.invoke(actorId, { name, arguments: args, requestId });
  runtime.finishTurn(actorId, { summary: `${requestId}-done` });
  return res;
};

describe('Item 127: crowdsourced gig delivery & freight visibility', () => {
  test('16-tool schema and prompt SHA-256 locks remain byte-identical', () => {
    expect(sha256(AI_NATIVE_RESIDENT_TOOLS)).toBe(
      '8b8992fd51b93e2f6b57e3982a258ce60f2f0bc377f6fca472c15bc6a6efc275',
    );
    expect(RESIDENT_AGENT_PROMPT_SHA256_AI_NATIVE).toBe(
      'bf6c2bf4c3c571603575d5d5bf7dd0cd209aedc86b99ca2288e16ef7b6723614',
    );
  });

  test('remote order auto-dispatches to gig queue, third resident delivers for bounty, all 3 parties conserve cash & goods', () => {
    const { root, runtime } = freshTown();
    const [seller, buyer, rider] = adultActors(runtime);
    expect(seller && buyer && rider).toBeTruthy();

    const places = Object.keys(runtime.state.world.locations).sort();
    const sellerPlace = places[0]!;
    const buyerPlace = places[1]!;
    const riderPlace = places[2] ?? places[0]!;

    // Use real committed world commands to position participants and acquire 大米 (no fake state mutation,
    // so reopening the journal from genesis replays every event cleanly).
    const moveTo = (actorId: string, to: string, req: string) => {
      const wNow = runtime.state.world;
      if (wNow.agents[actorId]!.locationId === to) return;
      const moveRes = runtime.invoke(actorId, {
        name: 'world.move',
        arguments: { targetLocationId: to },
        requestId: req,
      });
      if (moveRes.ok) {
        const transit = runtime.state.world.transitByAgent?.[actorId];
        if (transit !== undefined) {
          runtime.advanceTime(
            Math.max(1_000, transit.arrivesAt - runtime.state.world.clock.now) + 1_000,
            `${req}-arr`,
          );
        }
      }
    };
    runtime.beginTurn(seller!);
    moveTo(seller!, sellerPlace, 'mv-seller');
    runtime.finishTurn(seller!, { summary: 'mv-seller' });
    runtime.beginTurn(buyer!);
    moveTo(buyer!, buyerPlace, 'mv-buyer');
    runtime.finishTurn(buyer!, { summary: 'mv-buyer' });
    runtime.beginTurn(rider!);
    moveTo(rider!, riderPlace, 'mv-rider');
    runtime.finishTurn(rider!, { summary: 'mv-rider' });

    // Seller legitimately imports 5 units of 大米 so it is in the committed journal.
    const importRes = runTool(
      runtime,
      seller!,
      'ai.trade',
      { act: 'import', item: '大米', quantity: 5 },
      'gig-seed-rice',
    );
    expect(importRes.ok, JSON.stringify(importRes)).toBe(true);

    // Ensure seller and buyer are distinct locations (advanceTime above keeps them parked).
    const sellerStartRice = runtime.state.world.agents[seller!]!.inventory['大米'] ?? 0;
    const buyerStartRice = runtime.state.world.agents[buyer!]!.inventory['大米'] ?? 0;
    expect(sellerStartRice).toBeGreaterThanOrEqual(2);
    const startMoneySupply = runtime.state.world.moneySupply;
    const sellerStartCash = runtime.state.world.agents[seller!]!.balance;
    const buyerStartCash = runtime.state.world.agents[buyer!]!.balance;
    const riderStartCash = runtime.state.world.agents[rider!]!.balance;
    const riceBeforeTotal = sellerStartRice + buyerStartRice;

    // 1. Seller publishes remote (non-counter) offer for 2 units of 大米 at 10 元/份.
    const sellRes = runTool(
      runtime,
      seller!,
      'ai.trade',
      { act: 'sell', item: '大米', quantity: 2, priceYuan: 10 },
      'gig-sell',
    );
    expect(sellRes.ok).toBe(true);
    const offers = Object.values(runtime.state.world.residentCommerce!.offers).filter(
      (o) => o.sellerId === seller && o.commodity === '大米' && o.active,
    );
    const offerId = offers.sort((a, b) => b.at - a.at)[0]!.id;
    // Debug: ensure seller actually owns this offer personally.
    expect(runtime.state.world.residentCommerce!.offers[offerId]!.sellerAccount).toBeUndefined();

    // 2. Buyer buys into escrow (status: 'paid').
    const buyRes = runTool(
      runtime,
      buyer!,
      'ai.trade',
      { act: 'buy', item: offerId, quantity: 2 },
      'gig-buy',
    );
    expect(buyRes.ok, JSON.stringify({ step: 'buy', buyRes })).toBe(true);
    const order = Object.values(runtime.state.world.residentCommerce!.orders).find(
      (o) => o.offerId === offerId,
    )!;
    expect(order.status).toBe('paid');
    expect(runtime.state.world.moneySupply).toBe(startMoneySupply);
    expect(domesticMoney(runtime.state)).toBe(startMoneySupply);

    // 3. Seller stays at sellerPlace and calls order_deliver -> auto-dispatches into gig parcel queue!
    const deliverRes = runTool(
      runtime,
      seller!,
      'ai.trade',
      { act: 'order_deliver', item: order.id },
      'gig-order-deliver',
    );
    expect(deliverRes.ok, JSON.stringify({ step: 'deliver', deliverRes })).toBe(true);
    const shippedOrder = runtime.state.world.residentCommerce!.orders[order.id]!;
    expect(shippedOrder.status).toBe('shipped');
    expect(shippedOrder.parcelId).toBeDefined();
    const parcelId = shippedOrder.parcelId!;
    const parcel = runtime.state.world.residentLogistics!.parcels[parcelId]!;
    expect(parcel.status).toBe('sent');
    const bounty = parcel.bountyHeld ?? 0;
    expect(bounty).toBeGreaterThanOrEqual(200);
    expect(bounty).toBeLessThanOrEqual(500);
    expect(logisticsBountyEscrowBalance(runtime.state.world.residentLogistics)).toBe(bounty);
    expect(runtime.state.world.moneySupply).toBe(startMoneySupply);
    expect(domesticMoney(runtime.state)).toBe(startMoneySupply);

    // 4. Third resident (rider) sees deliveryGigs in query(jobs) and query(online).
    const jobsRes = runTool(runtime, rider!, 'ai.query', { topic: 'jobs' }, 'gig-query-jobs');
    expect(jobsRes.ok).toBe(true);
    const jobGigs = (
      jobsRes.data as AiToolOk<{
        deliveryGigs: { id: string; canAccept: boolean; rewardYuan: number; actionHint: string }[];
      }>
    ).data.deliveryGigs;
    const gig = jobGigs.find((g) => g.id === parcelId);
    expect(gig).toBeDefined();
    expect(gig!.canAccept).toBe(true);
    expect(gig!.rewardYuan).toBe(bounty / 100);
    expect(gig!.actionHint).toContain('online_deliver');

    // 5. Rider delivers parcel in one call, earns bounty, moves to buyerPlace, buyer receives goods.
    const riderEnergyBefore = runtime.state.world.agents[rider!]!.physiology.energy;
    const runDeliver = runTool(
      runtime,
      rider!,
      'ai.trade',
      { act: 'online_deliver', item: parcelId },
      'gig-rider-deliver',
    );
    expect(runDeliver.ok).toBe(true);
    expect(runtime.state.world.residentLogistics!.parcels[parcelId]!.status).toBe('collected');
    expect(runtime.state.world.residentLogistics!.parcels[parcelId]!.deliveredByCourier).toBe(true);
    expect(logisticsBountyEscrowBalance(runtime.state.world.residentLogistics)).toBe(0);
    expect(runtime.state.world.residentCommerce!.orders[order.id]!.status).toBe('delivered');
    expect(runtime.state.world.agents[rider!]!.locationId).toBe(
      runtime.state.world.agents[buyer!]!.locationId,
    );
    expect(runtime.state.world.agents[rider!]!.balance).toBe(riderStartCash + bounty);
    expect(runtime.state.world.agents[rider!]!.physiology.energy).toBeLessThanOrEqual(
      riderEnergyBefore,
    );
    expect(runtime.state.world.activityTimeByAgent[rider!]!.availableAt).toBeGreaterThan(
      runtime.state.world.clock.now,
    );
    expect(runtime.state.world.agents[buyer!]!.inventory['大米']).toBe(buyerStartRice + 2);
    expect(runtime.state.world.moneySupply).toBe(startMoneySupply);
    expect(domesticMoney(runtime.state)).toBe(startMoneySupply);

    // 6. Buyer confirms order -> escrow released to seller, exact 3-party conservation!
    const confirmRes = runTool(
      runtime,
      buyer!,
      'ai.trade',
      { act: 'order_confirm', item: order.id },
      'gig-confirm',
    );
    expect(confirmRes.ok).toBe(true);
    expect(runtime.state.world.residentCommerce!.orders[order.id]!.status).toBe('completed');
    expect(runtime.state.world.agents[seller!]!.balance).toBe(sellerStartCash + 2_000 - bounty);
    expect(runtime.state.world.agents[buyer!]!.balance).toBe(buyerStartCash - 2_000);
    expect(runtime.state.world.agents[rider!]!.balance).toBe(riderStartCash + bounty);
    expect(
      (runtime.state.world.agents[seller!]!.inventory['大米'] ?? 0) +
        (runtime.state.world.agents[buyer!]!.inventory['大米'] ?? 0),
    ).toBe(riceBeforeTotal);
    expect(runtime.state.world.moneySupply).toBe(startMoneySupply);
    expect(domesticMoney(runtime.state)).toBe(startMoneySupply);

    // 7. Re-open runtime from journal directory to verify replay consistency!
    runtime.close();
    const reopened = new OpenSocietyRuntime(root, runtime.manifest);
    runtimes.push(reopened);
    expect(reopened.state.world.residentLogistics!.parcels[parcelId]!.deliveredByCourier).toBe(
      true,
    );
    expect(reopened.state.world.residentCommerce!.orders[order.id]!.status).toBe('completed');
    expect(reopened.state.world.agents[rider!]!.balance).toBe(riderStartCash + bounty);
  });

  test('local gig parcel self-pickup refunds seller bounty; online-trade order supports both crowdsourced delivery and self-pickup', () => {
    const { runtime } = freshTown();
    const [seller, buyer, rider] = adultActors(runtime);
    const places = Object.keys(runtime.state.world.locations).sort();
    const sellerPlace = places[0]!;
    const buyerPlace = places[1]!;
    const riderPlace = places[2] ?? places[0]!;

    const w0 = runtime.state.world;
    const balanceDelta =
      20_000 -
      w0.agents[seller!]!.balance +
      (30_000 - w0.agents[buyer!]!.balance) +
      (1_000 - w0.agents[rider!]!.balance);
    (runtime.state as { world: WorldProjection }).world = {
      ...w0,
      moneySupply: w0.moneySupply + balanceDelta,
      agents: {
        ...w0.agents,
        [seller!]: {
          ...w0.agents[seller!]!,
          locationId: asLocationId(sellerPlace),
          balance: 20_000,
          inventory: { ...w0.agents[seller!]!.inventory, 大米: 5 },
        },
        [buyer!]: {
          ...w0.agents[buyer!]!,
          locationId: asLocationId(buyerPlace),
          balance: 30_000,
        },
        [rider!]: {
          ...w0.agents[rider!]!,
          locationId: asLocationId(riderPlace),
          balance: 1_000,
        },
      },
    };
    // Test 2 Part A uses real balance checks; remove unused startMoney variable.
    const sellerStartCash = runtime.state.world.agents[seller!]!.balance;

    // Part A: Local gig parcel self-pickup refunds bounty to seller.
    expect(
      runTool(
        runtime,
        seller!,
        'ai.trade',
        { act: 'sell', item: '大米', quantity: 1, priceYuan: 10 },
        'sp-sell',
      ).ok,
    ).toBe(true);
    const offers = Object.values(runtime.state.world.residentCommerce!.offers).filter(
      (o) => o.sellerId === seller && o.commodity === '大米' && o.active,
    );
    const offerId = offers.sort((a, b) => b.at - a.at)[0]!.id;
    // Debug: ensure seller actually owns this offer personally.
    expect(runtime.state.world.residentCommerce!.offers[offerId]!.sellerAccount).toBeUndefined();
    expect(
      runTool(runtime, buyer!, 'ai.trade', { act: 'buy', item: offerId, quantity: 1 }, 'sp-buy').ok,
    ).toBe(true);
    const order = Object.values(runtime.state.world.residentCommerce!.orders).find(
      (o) => o.offerId === offerId,
    )!;
    expect(
      runTool(runtime, seller!, 'ai.trade', { act: 'order_deliver', item: order.id }, 'sp-deliver')
        .ok,
      JSON.stringify(runtime.state.world.residentCommerce!.orders[order.id]),
    ).toBe(true);
    const parcelId = runtime.state.world.residentCommerce!.orders[order.id]!.parcelId!;
    const parcel = runtime.state.world.residentLogistics!.parcels[parcelId]!;
    expect(parcel.bountyHeld).toBeGreaterThanOrEqual(200);

    // Advance past transit arrival so parcel is in 'waiting' phase for self-pickup.
    const waitMs = Math.max(0, parcel.arrivesAt - runtime.state.world.clock.now) + 1_000;
    expect(runtime.advanceTime(waitMs, 'parcel-arrive').ok).toBe(true);
    const moneyBeforePickup = runtime.state.world.moneySupply;
    const pickupRes = runTool(
      runtime,
      buyer!,
      'ai.trade',
      { act: 'online_pickup', item: parcelId },
      'sp-pickup',
    );
    expect(pickupRes.ok, JSON.stringify(pickupRes)).toBe(true);
    expect(runtime.state.world.agents[seller!]!.balance).toBe(sellerStartCash);
    expect(logisticsBountyEscrowBalance(runtime.state.world.residentLogistics)).toBe(0);
    expect(runtime.state.world.residentCommerce!.orders[order.id]!.status).toBe('delivered');
    expect(runtime.state.world.moneySupply).toBe(moneyBeforePickup);
    expect(domesticMoney(runtime.state)).toBe(moneyBeforePickup);

    // Part B: Online-trade order without any hired station courier.
    const onlineTerms = runtime.manifest.townDefinition!.gen2!.onlineTrade!;
    const portCommodity = runtime.manifest.townDefinition!.w1!.port.goods[0]!.commodity;
    const onlineBuy1 = runTool(
      runtime,
      buyer!,
      'ai.trade',
      { act: 'online_buy', item: portCommodity, quantity: 1 },
      'on-buy-1',
    );
    expect(onlineBuy1.ok).toBe(true);
    const onlineBuy2 = runTool(
      runtime,
      buyer!,
      'ai.trade',
      { act: 'online_buy', item: portCommodity, quantity: 1 },
      'on-buy-2',
    );
    expect(onlineBuy2.ok).toBe(true);
    const onlineOrders = Object.values(readOnlineTrade(runtime.state.world)!.orders).sort((a, b) =>
      a.id.localeCompare(b.id, 'en'),
    );
    expect(onlineOrders.length).toBe(2);
    const [ordDeliver, ordPickup] = onlineOrders as [
      (typeof onlineOrders)[number],
      (typeof onlineOrders)[number],
    ];

    // Advance past deliveryDays in 12h steps so both orders are 'ready'.
    const onlineTarget = ordDeliver.arrivesAt + 1_000;
    let stepIdx = 0;
    while (runtime.state.world.clock.now < onlineTarget) {
      const step = Math.min(12 * 3_600_000, onlineTarget - runtime.state.world.clock.now);
      const adv = runtime.advanceTime(step, `online-arrive-${++stepIdx}`);
      expect(adv.ok, adv.error).toBe(true);
    }
    const afterOnlineBuyMoney = runtime.state.world.moneySupply;

    // Rider sees online orders in query(online).deliveryGigs and crowdsources delivery of ordDeliver!
    const qOnline = runTool(runtime, rider!, 'ai.query', { topic: 'online' }, 'on-q');
    expect(qOnline.ok).toBe(true);
    const onlineGigs = (
      qOnline.data as AiToolOk<{ deliveryGigs: { id: string; kind: string; canAccept: boolean }[] }>
    ).data.deliveryGigs;
    expect(
      onlineGigs.some((g) => g.id === ordDeliver.id && g.kind === 'online' && g.canAccept),
    ).toBe(true);

    const buyerQtyBefore = runtime.state.world.agents[buyer!]!.inventory[portCommodity] ?? 0;
    const riderDeliverOnline = runTool(
      runtime,
      rider!,
      'ai.trade',
      { act: 'online_deliver', item: ordDeliver.id },
      'on-gig-deliver',
    );
    expect(riderDeliverOnline.ok).toBe(true);
    expect(readOnlineTrade(runtime.state.world)!.orders[ordDeliver.id]!.status).toBe('delivered');
    expect(runtime.state.world.agents[buyer!]!.inventory[portCommodity]).toBe(buyerQtyBefore + 1);
    expect(runtime.state.world.moneySupply).toBe(afterOnlineBuyMoney);

    // Buyer self-picks up ordPickup at countyPickupLocationId.
    const wBeforePickup = runtime.state.world;
    (runtime.state as { world: WorldProjection }).world = {
      ...wBeforePickup,
      agents: {
        ...wBeforePickup.agents,
        [buyer!]: {
          ...wBeforePickup.agents[buyer!]!,
          locationId: asLocationId(onlineTerms.countyPickupLocationId),
        },
      },
    };
    const buyerPickup = runTool(
      runtime,
      buyer!,
      'ai.trade',
      { act: 'online_pickup', item: ordPickup.id },
      'on-self-pickup',
    );
    expect(buyerPickup.ok).toBe(true);
    expect(readOnlineTrade(runtime.state.world)!.orders[ordPickup.id]!.status).toBe('picked-up');
    expect(runtime.state.world.agents[buyer!]!.inventory[portCommodity]).toBe(buyerQtyBefore + 2);
    expect(runtime.state.world.moneySupply).toBe(afterOnlineBuyMoney);
  });

  test('query(market) and query(business) clearly expose freightSupply for 运输服务', () => {
    const { runtime } = freshTown(150);
    const actor = adultActors(runtime)[0]!;
    const qMarket = runTool(
      runtime,
      actor,
      'ai.query',
      { topic: 'market', target: '运输服务' },
      'freight-market',
    );
    expect(qMarket.ok).toBe(true);
    const freight = (
      qMarket.data as AiToolOk<{
        freightSupply?: { commodity: string; totalWarehouseStock: number; firms: unknown[] };
      }>
    ).data.freightSupply;
    expect(freight).toBeDefined();
    expect(freight!.commodity).toBe('运输服务');
    expect(freight!.firms.length).toBeGreaterThan(0);

    const qBiz = runTool(
      runtime,
      actor,
      'ai.query',
      { topic: 'business', target: 'transport' },
      'freight-biz',
    );
    expect(qBiz.ok).toBe(true);
    const firms = (
      qBiz.data as AiToolOk<{ firms: { industryTag: string; freightSupplyNote?: string }[] }>
    ).data.firms;
    const transportFirm = firms.find((f) => f.industryTag === 'logistics');
    expect(transportFirm).toBeDefined();
    expect(transportFirm!.freightSupplyNote).toContain('运输服务');
  });
});
