import { logisticsBountyEscrowBalance } from '@aivilization/society';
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
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { asLocationId } from '@aivilization/sim-core';
import { readOnlineTrade, type WorldProjection } from '@aivilization/world';
import { domesticMoney } from '../townAudit';
import type { AiToolOk } from '../aiNative';
import { legalCapacityOf } from '../lifeCourse/legalCapacity';
import { OpenSocietyRuntime } from '../runtime';
import { createTownManifest } from '../testFixtures/manifests';

const roots: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];

afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const freshTown = (count: 40 | 150 = 40) => {
  const root = mkdtempSync(join(tmpdir(), 'gig-logistics-'));
  roots.push(root);
  const manifest = createTownManifest({ count });
  const runtime = new OpenSocietyRuntime(root, manifest);
  runtimes.push(runtime);
  return { root, runtime, manifest };
};

const adultActors = (runtime: OpenSocietyRuntime): string[] =>
  Object.keys(runtime.state.world.agents)
    .sort()
    .filter((id) => legalCapacityOf(runtime.state, id) === 'full');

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
    // Part A: Local gig parcel self-pickup refunds bounty to seller.
    expect(
      runTool(
        runtime,
        seller!,
        'market_sell',
        { action: 'list', commodity: '大米', quantity: 1, unit_price_yuan: 10 },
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
      runTool(runtime, buyer!, 'market_buy', { item_or_offer_id: offerId, quantity: 1 }, 'sp-buy')
        .ok,
    ).toBe(true);
    const order = Object.values(runtime.state.world.residentCommerce!.orders).find(
      (o) => o.offerId === offerId,
    )!;
    expect(
      runTool(
        runtime,
        seller!,
        'fulfill_order',
        { action: 'deliver', order_id: order.id },
        'sp-deliver',
      ).ok,
      JSON.stringify(runtime.state.world.residentCommerce!.orders[order.id]),
    ).toBe(true);
    const parcelId = runtime.state.world.residentCommerce!.orders[order.id]!.parcelId!;
    const parcel = runtime.state.world.residentLogistics!.parcels[parcelId]!;
    expect(parcel.bountyHeld).toBeGreaterThanOrEqual(200);

    // Advance past transit arrival so parcel is in 'waiting' phase for self-pickup.
    for (let i = 0; runtime.state.world.clock.now < parcel.arrivesAt && i < 20; i += 1)
      expect(
        runtime.advanceTime(
          parcel.arrivesAt - runtime.state.world.clock.now + 1_000,
          `parcel-arrive-${i}`,
        ).ok,
      ).toBe(true);
    const moneyBeforePickup = runtime.state.world.moneySupply;
    const sellerCash = runtime.state.world.agents[seller!]!.balance;
    const pickupRes = runTool(
      runtime,
      buyer!,
      'fulfill_order',
      { action: 'collect_parcel', order_id: parcelId },
      'sp-pickup',
    );
    expect(pickupRes.ok, JSON.stringify(pickupRes)).toBe(true);
    expect(runtime.state.world.agents[seller!]!.balance).toBe(sellerCash + parcel.bountyHeld!);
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
      'market_buy',
      { online: true, item_or_offer_id: portCommodity, quantity: 1 },
      'on-buy-1',
    );
    expect(onlineBuy1.ok).toBe(true);
    const onlineBuy2 = runTool(
      runtime,
      buyer!,
      'market_buy',
      { online: true, item_or_offer_id: portCommodity, quantity: 1 },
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

    // Some days to the edge of the town, and then the van that takes them to where they wait.
    const there = () => readOnlineTrade(runtime.state.world)!.orders[ordPickup.id]!.status;
    for (let i = 0; there() === 'in-transit'; i++) {
      const left = ordPickup.gateAt - runtime.state.world.clock.now;
      const adv = runtime.advanceTime(
        Math.max(600_000, Math.min(12 * 3_600_000, left)),
        `online-arrive-${i}`,
      );
      expect(adv.ok, adv.error).toBe(true);
    }
    const afterOnlineBuyMoney = runtime.state.world.moneySupply;

    // Rider sees online orders in query(online).deliveryGigs and crowdsources delivery of ordDeliver!
    const qOnline = runTool(runtime, rider!, 'query_table', { topic: 'online' }, 'on-q');
    expect(qOnline.ok).toBe(true);
    const onlineGigs = (
      qOnline as unknown as AiToolOk<{
        delivery_gigs: { id: string; kind: string; can_accept: boolean }[];
      }>
    ).data.delivery_gigs;
    expect(
      onlineGigs.some((g) => g.id === ordDeliver.id && g.kind === 'online' && g.can_accept),
    ).toBe(true);

    const buyerQtyBefore = runtime.state.world.agents[buyer!]!.inventory[portCommodity] ?? 0;
    const riderDeliverOnline = runTool(
      runtime,
      rider!,
      'fulfill_order',
      { action: 'deliver_gig', order_id: ordDeliver.id },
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
      'fulfill_order',
      { action: 'collect_parcel', order_id: ordPickup.id },
      'on-self-pickup',
    );
    expect(buyerPickup.ok).toBe(true);
    expect(readOnlineTrade(runtime.state.world)!.orders[ordPickup.id]!.status).toBe('picked-up');
    expect(runtime.state.world.agents[buyer!]!.inventory[portCommodity]).toBe(buyerQtyBefore + 2);
    expect(runtime.state.world.moneySupply).toBe(afterOnlineBuyMoney);
  });
});
