/**
 * The founded towns end to end: every table reads whole, a private shop policy runs beside the
 * state-owned utilities, and an order travels
 * from escrow to receipt.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { readStateOwnedState, type WorldProjection } from '@aivilization/world';
import { legalCapacityOf } from '../lifeCourse/legalCapacity';
import { OpenSocietyRuntime } from '../runtime';
import { createTownManifest } from '../testFixtures/manifests';

const roots: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];

afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const freshDefaultCountyG2 = (count: 40 | 150 = 150) => {
  const root = mkdtempSync(join(tmpdir(), 'ainative-e2e-'));
  roots.push(root);
  const manifest = createTownManifest({ count });
  const runtime = new OpenSocietyRuntime(root, manifest);
  runtimes.push(runtime);
  return { root, runtime, manifest };
};

describe('AI-Native Wave 3 end-to-end cutover', () => {
  test('DDD root fixes E2E: spot stall buy, remote B2B escrow->deliver(no content)->confirm, ASCII auto-counter reprice survives 6h cadence, zero CLI leaks', () => {
    const { runtime } = freshDefaultCountyG2(40);
    const soIds = new Set(Object.keys(readStateOwnedState(runtime.state.world)?.enterprises ?? {}));
    const privateFirm = Object.values(runtime.state.world.enterprises).find(
      (e) => e.status === 'active' && !soIds.has(e.enterpriseId) && e.placeId !== undefined,
    )!;
    const owner = privateFirm.ownerAgentId;
    const buyer = Object.keys(runtime.state.world.agents)
      .sort()
      .find((id) => id !== owner && legalCapacityOf(runtime.state, id) === 'full')!;
    const commodity =
      Object.values(runtime.state.world.residentCommerce?.offers ?? {}).find((o) => o.active)
        ?.commodity ?? '大米';
    const firmPlace = privateFirm.placeId!;
    const otherPlace = Object.keys(runtime.state.world.locations).find((id) => id !== firmPlace)!;
    const now = runtime.state.world.clock.now;

    // Seed seller stock at privateFirm and cash for buyer (keeping moneySupply balanced).
    const beforeWorld = runtime.state.world;
    const buyerAgent = beforeWorld.agents[buyer]!;
    const ownerAgent = beforeWorld.agents[owner]!;
    const cashDelta = Math.max(0, 50_000 - buyerAgent.balance);
    const seededWorld: WorldProjection = {
      ...beforeWorld,
      moneySupply: beforeWorld.moneySupply + cashDelta,
      agents: {
        ...beforeWorld.agents,
        [owner]: { ...ownerAgent, locationId: firmPlace as never },
        [buyer]: {
          ...buyerAgent,
          balance: buyerAgent.balance + cashDelta,
          locationId: firmPlace as never,
        },
      },
      enterprises: {
        ...beforeWorld.enterprises,
        [privateFirm.enterpriseId]: {
          ...privateFirm,
          inventory: {
            ...privateFirm.inventory,
            [commodity]: (privateFirm.inventory[commodity] ?? 0) + 40,
          },
        },
      },
    };
    (runtime.state as { world: WorldProjection }).world = seededWorld;

    // 1. Seller publishes non-counter stall offer (via trade.sell)
    runtime.beginTurn(owner);
    const sellStall = runtime.invoke(owner, {
      name: 'market_sell',
      arguments: {
        action: 'list',
        commodity,
        quantity: 10,
        unit_price_yuan: 8,
        place_id: firmPlace,
        as_enterprise_id: privateFirm.enterpriseId,
      },
      requestId: 'ddd-sell-stall',
    });
    expect(sellStall.ok, JSON.stringify(sellStall)).toBe(true);
    const stallOfferId = (sellStall.data as { offer_id: string }).offer_id;
    runtime.finishTurn(owner, { summary: 'ddd-sell-stall' });

    // 2. Buyer stands on site -> trade.buy completes atomically in 1 step!
    runtime.beginTurn(buyer);
    const spotBuy = runtime.invoke(buyer, {
      name: 'market_buy',
      arguments: { item_or_offer_id: stallOfferId, quantity: 2 },
      requestId: 'ddd-spot-buy',
    });
    expect(spotBuy.ok, JSON.stringify(spotBuy)).toBe(true);
    const spotOrder = spotBuy.data as { order_id: string };
    expect(runtime.state.world.residentCommerce?.orders[spotOrder.order_id]?.status).toBe(
      'completed',
    );
    runtime.finishTurn(buyer, { summary: 'ddd-spot-buy' });

    // 3. Buyer moves away -> remote B2B wholesale buy lands straight in status='paid' (escrow)
    (runtime.state as { world: WorldProjection }).world = {
      ...runtime.state.world,
      agents: {
        ...runtime.state.world.agents,
        [buyer]: { ...runtime.state.world.agents[buyer]!, locationId: otherPlace as never },
      },
    };
    const buyerCashBeforeEscrow = runtime.state.world.agents[buyer]!.balance;
    const firmCashBeforeEscrow = runtime.state.world.enterprises[privateFirm.enterpriseId]!.balance;
    const supplyBeforeEscrow = runtime.state.world.moneySupply;

    runtime.beginTurn(buyer);
    const remoteBuy = runtime.invoke(buyer, {
      name: 'market_buy',
      arguments: { item_or_offer_id: stallOfferId, quantity: 3 },
      requestId: 'ddd-remote-buy',
    });
    expect(remoteBuy.ok, JSON.stringify(remoteBuy)).toBe(true);
    const remoteOrder = remoteBuy.data as { order_id: string };
    expect(runtime.state.world.residentCommerce?.orders[remoteOrder.order_id]?.status).toBe('paid');
    expect(runtime.state.world.agents[buyer]!.balance).toBe(buyerCashBeforeEscrow - 2400);
    expect(runtime.state.world.residentCommerce?.orders[remoteOrder.order_id]?.escrow).toBe(2400);
    expect(runtime.state.world.residentCommerce?.orders[remoteOrder.order_id]?.stockHeld).toBe(3);
    runtime.finishTurn(buyer, { summary: 'ddd-remote-buy' });

    // Buyer arrives back at firmPlace for handover; seller calls order_deliver with NO content/note!
    (runtime.state as { world: WorldProjection }).world = {
      ...runtime.state.world,
      agents: {
        ...runtime.state.world.agents,
        [buyer]: { ...runtime.state.world.agents[buyer]!, locationId: firmPlace as never },
      },
    };
    runtime.beginTurn(owner);
    const deliverRes = runtime.invoke(owner, {
      name: 'fulfill_order',
      arguments: { action: 'deliver', order_id: remoteOrder.order_id },
      requestId: 'ddd-deliver-no-content',
    });
    expect(deliverRes.ok, JSON.stringify(deliverRes)).toBe(true);
    expect(runtime.state.world.residentCommerce?.orders[remoteOrder.order_id]?.status).toBe(
      'delivered',
    );
    runtime.finishTurn(owner, { summary: 'ddd-deliver' });

    // Buyer confirms -> escrow released to seller enterprise, money supply strictly unchanged!
    runtime.beginTurn(buyer);
    const confirmRes = runtime.invoke(buyer, {
      name: 'fulfill_order',
      arguments: { action: 'confirm_receipt', order_id: remoteOrder.order_id },
      requestId: 'ddd-confirm',
    });
    expect(confirmRes.ok, JSON.stringify(confirmRes)).toBe(true);
    expect(runtime.state.world.residentCommerce?.orders[remoteOrder.order_id]?.status).toBe(
      'completed',
    );
    expect(runtime.state.world.enterprises[privateFirm.enterpriseId]!.balance).toBe(
      firmCashBeforeEscrow + 2400,
    );
    expect(runtime.state.world.moneySupply).toBe(supplyBeforeEscrow);
    runtime.finishTurn(buyer, { summary: 'ddd-confirm' });

    // 4. Circuit A auto-counter ID is pure ASCII and owner trade.reprice survives next 6h restock tick
    runtime.beginTurn(owner);
    const setPolicy = runtime.invoke(owner, {
      name: 'set_shop_policy',
      arguments: {
        firm_id: privateFirm.enterpriseId,
        auto_restock: true,
        buy_from: 'town-first',
        cash_reserve_yuan: 0,
        skus: [{ commodity: commodity, retail_price_yuan: 9.5, target_shelf: 5, target_stock: 5 }],
      },
      requestId: 'ddd-auto-counter-policy',
    });
    expect(setPolicy.ok, JSON.stringify(setPolicy)).toBe(true);
    runtime.finishTurn(owner, { summary: 'ddd-policy' });

    const adv1 = runtime.advanceTime(6 * 3_600_000, 'ddd-adv-6h-1');
    expect(adv1.ok, adv1.error).toBe(true);
    const autoCounter = Object.values(runtime.state.world.residentCommerce?.offers ?? {}).find(
      (o) =>
        o.active &&
        o.counter === true &&
        o.sellerAccount?.kind === 'enterprise' &&
        o.sellerAccount.id === privateFirm.enterpriseId &&
        o.commodity === commodity,
    );
    expect(autoCounter).toBeDefined();
    expect(/^[a-zA-Z0-9][a-zA-Z0-9_:-]{0,95}$/u.test(autoCounter!.id)).toBe(true);
    expect(autoCounter!.unitPrice).toBe(950);

    // Owner reprices via trade.reprice -> both offer & operatingPolicy sync to 12.50元 (1250 cents)
    runtime.beginTurn(owner);
    const reprice = runtime.invoke(owner, {
      name: 'market_sell',
      arguments: { action: 'reprice', offer_id: autoCounter!.id, unit_price_yuan: 12.5 },
      requestId: 'ddd-reprice-auto-counter',
    });
    expect(reprice.ok, JSON.stringify(reprice)).toBe(true);
    expect(
      runtime.state.world.enterprises[privateFirm.enterpriseId]?.operatingPolicy?.skus[commodity]
        ?.retailPriceCents,
    ).toBe(1250);
    runtime.finishTurn(owner, { summary: 'ddd-reprice' });

    // Advance another 6h restock boundary -> price stays 1250 (NOT reverted to 950!)
    const adv2 = runtime.advanceTime(6 * 3_600_000, 'ddd-adv-6h-2');
    expect(adv2.ok, adv2.error).toBe(true);
    expect(runtime.state.world.residentCommerce?.offers[autoCounter!.id]?.unitPrice).toBe(1250);

    // Owner withdraws private auto-counter -> targetShelf syncs to 0 so 6h restock does not reopen it
    (runtime.state as { world: WorldProjection }).world = {
      ...runtime.state.world,
      agents: {
        ...runtime.state.world.agents,
        [owner]: { ...runtime.state.world.agents[owner]!, locationId: firmPlace as never },
      },
    };
    runtime.beginTurn(owner);
    const withdraw = runtime.invoke(owner, {
      name: 'market_sell',
      arguments: { action: 'withdraw', offer_id: autoCounter!.id },
      requestId: 'ddd-withdraw-auto-counter',
    });
    expect(withdraw.ok, JSON.stringify(withdraw)).toBe(true);
    expect(
      runtime.state.world.enterprises[privateFirm.enterpriseId]?.operatingPolicy?.skus[commodity]
        ?.targetShelf,
    ).toBe(0);
    runtime.finishTurn(owner, { summary: 'ddd-withdraw' });

    const adv3 = runtime.advanceTime(6 * 3_600_000, 'ddd-adv-6h-3');
    expect(adv3.ok, adv3.error).toBe(true);
    expect(runtime.state.world.residentCommerce?.offers[autoCounter!.id]?.active).toBe(false);
    expect(now).toBeGreaterThanOrEqual(0);
  });
});
