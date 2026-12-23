/** Buying, selling and handing over. */
import { CIVILIZATION_2024_G2_ID, civilizationOf } from '@aivilization/content/civilization2024G2';
import { asAgentId, asLocationId } from '@aivilization/sim-core';
import { readInterTownTradeState, type WorldProjection } from '@aivilization/world';
import { afterEach, describe, expect, test } from 'vitest';
import { legalCapacityOf } from '../lifeCourse/legalCapacity';
import { buildSellerReputationIndex } from '../marketReputation/view';
import { OpenSocietyRuntime } from '../runtime';
import {
  adultsOf,
  advanceTo,
  bootTown,
  callTool,
  closeTowns,
  giveGoods,
} from '../testFixtures/townForTools';
import type { AiToolErr, AiToolOk } from './selfHeal';

afterEach(closeTowns);

describe('orders', () => {
  test('power is bought from anywhere in town; stock is found where it is', () => {
    const { runtime } = bootTown({ withLife: true });
    const power = runtime.state.world.enterprises['power-station']!;
    const mill = runtime.state.world.enterprises['mill']!;
    const millOwner = mill.ownerAgentId;
    const homePlace = Object.keys(runtime.state.world.locations).find(
      (id) => id !== power.placeId && id.includes('home'),
    )!;
    const buyer = runtime.state.world.agents[millOwner]!;
    (buyer as { locationId: string | null }).locationId = homePlace;
    (buyer as { balance: number }).balance = 100_000;

    // Ensure power-station has an active counter offer for 电.
    const powerOffer = Object.values(runtime.state.world.residentCommerce?.offers ?? {}).find(
      (o) =>
        o.active &&
        o.commodity === '电' &&
        o.sellerAccount?.kind === 'enterprise' &&
        o.sellerAccount.id === 'power-station',
    );
    expect(powerOffer).toBeDefined();

    // Buying electricity from home succeeds immediately over the power grid!
    const buyElec = callTool(runtime, millOwner, 'market_buy', {
      item_or_offer_id: powerOffer!.id,
      quantity: 5,
    });
    expect(buyElec.ok, buyElec.ok ? '' : buyElec.message).toBe(true);
    expect(runtime.state.world.agents[millOwner]!.inventory['电'] ?? 0).toBeGreaterThanOrEqual(5);

    // Contributing personal goods to sole-owned enterprise conserves total inventory.
    const personalBefore = runtime.state.world.agents[millOwner]!.inventory['电'] ?? 0;
    const firmBefore = runtime.state.world.enterprises['mill']!.inventory['电'] ?? 0;
    const contribute = callTool(runtime, millOwner, 'transfer_pay', {
      to_account: 'enterprise:mill',
      commodity: '电',
      quantity: 5,
    });
    expect(contribute.ok, contribute.ok ? '' : contribute.message).toBe(true);
    expect(runtime.state.world.agents[millOwner]!.inventory['电'] ?? 0).toBe(personalBefore - 5);
    expect(runtime.state.world.enterprises['mill']!.inventory['电'] ?? 0).toBe(firmBefore + 5);

    // Exporting with 0 personal stock when sole operable firm holds warehouse stock infers the firm cleanly.
    const cement = runtime.state.world.enterprises['cement-works']!;
    const cementOwner = cement.ownerAgentId;
    (runtime.state.world.agents[cementOwner]!.inventory as Record<string, number>)['水泥'] = 0;
    (cement.inventory as Record<string, number>)['水泥'] = 10;
    const firmCashBefore = cement.balance;
    const expRes = callTool(runtime, cementOwner, 'port_or_intertown_trade', {
      action: 'export',
      commodity: '水泥',
      quantity: 2,
    });
    expect(expRes.ok, expRes.ok ? '' : expRes.message).toBe(true);
    expect(runtime.state.world.enterprises['cement-works']!.inventory['水泥']).toBe(8);
    expect(runtime.state.world.enterprises['cement-works']!.balance).toBeGreaterThan(
      firmCashBefore,
    );
  });

  test('what is sold out is not on offer', () => {
    const { runtime } = bootTown({ withLife: true, count: 150 });
    const noodleShop = runtime.state.world.enterprises['noodle-shop']!;
    const restaurant = runtime.state.world.enterprises['restaurant']!;
    const buyerId = adultsOf(runtime, [noodleShop.ownerAgentId, restaurant.ownerAgentId])[0]!;
    const buyer = runtime.state.world.agents[buyerId]!;
    (buyer as { locationId: string | null }).locationId = 'county-noodle-shop';
    (buyer.inventory as Record<string, number>)['一碗面'] = 0;

    // Ensure noodle-shop has ZERO bowls of 一碗面 in enterprise inventory, while keeping a stale active non-counter offer.
    delete (noodleShop.inventory as Record<string, number>)['一碗面'];
    const rc = runtime.state.world.residentCommerce!;
    const mutableOffers = rc.offers as Record<string, unknown>;
    const mutableOrders = rc.orders as Record<string, unknown>;
    // The bowls it opened with are sold.
    for (const [id, offer] of Object.entries(rc.offers))
      if (offer.placeId === 'county-noodle-shop') delete mutableOffers[id];
    const ghostOfferId = 'offer-ghost-noodle';
    mutableOffers[ghostOfferId] = {
      id: ghostOfferId,
      active: true,
      at: runtime.state.world.clock.now - 10_000,
      commodity: '一碗面',
      description: '一碗面 8 元/份',
      kind: 'goods',
      maxQuantity: 8,
      placeId: 'county-noodle-shop',
      revision: 1,
      sellerAccount: { id: 'noodle-shop', kind: 'enterprise' },
      sellerId: noodleShop.ownerAgentId,
      unitPrice: 800,
      confirmationTimeoutMs: 86_400_000,
    };

    // Also add a genuinely buyable counter offer at county-restaurant.
    const liveAltOfferId = 'ac:restaurant:live-noodle';
    mutableOffers[liveAltOfferId] = {
      id: liveAltOfferId,
      active: true,
      at: runtime.state.world.clock.now - 5_000,
      commodity: '一碗面',
      description: '镇食堂 一碗面',
      kind: 'goods',
      counter: true,
      deliveryMode: 'in-person',
      shelf: 12,
      maxQuantity: 12,
      placeId: 'county-restaurant',
      revision: 1,
      sellerAccount: { id: 'restaurant', kind: 'enterprise' },
      sellerId: restaurant.ownerAgentId,
      unitPrice: 1880,
      confirmationTimeoutMs: 86_400_000,
    };

    // Seed a completed recent order from noodle-shop so it appears in topMovers with 0 live stock.
    mutableOrders['order-old-noodle'] = {
      id: 'order-old-noodle',
      item_or_offer_id: ghostOfferId,
      offerRevision: 1,
      commodity: '一碗面',
      quantity: 1,
      unitPrice: 800,
      total: 800,
      paid: 800,
      delivered: true,
      buyerId: asAgentId(buyerId),
      sellerId: noodleShop.ownerAgentId,
      sellerAccount: { id: 'noodle-shop', kind: 'enterprise' },
      status: 'completed',
      at: runtime.state.world.clock.now - 1_000,
      deliveredAt: runtime.state.world.clock.now - 500,
      escrow: 0,
      refunded: 0,
      stockHeld: 0,
      kind: 'goods',
      terms: '一碗面',
      statements: [],
      revision: 1,
    };

    // 1. live.eat must NOT recommend the zero-stock ghost offer.
    const eatErr = callTool(runtime, buyerId, 'eat_or_use', { item: '一碗面' }) as AiToolErr;
    expect(eatErr.ok).toBe(false);
    expect(eatErr.candidates?.some((c) => c.id === ghostOfferId) ?? false).toBe(false);

    // 2. trade.buy accepting `offerId` directly reports sold-out and recommends live alternative with placeId.
    const buyErr = callTool(runtime, buyerId, 'market_buy', {
      item_or_offer_id: ghostOfferId,
      quantity: 1,
    }) as AiToolErr;
    expect(buyErr.ok).toBe(false);
    expect(buyErr.message).toContain('售罄');
    expect(buyErr.message).toContain('0');
    const alt = buyErr.candidates?.find((c) => c.id === liveAltOfferId);
    expect(alt).toBeDefined();
    expect(alt?.detail).toContain('county-restaurant');

    // 3. topMovers exposes availableNow=0, inStock=false, status='sold-out', and omits offerId for the sold-out noodle shop.
    const rep = buildSellerReputationIndex(runtime.state, runtime.manifest, buyerId);
    const noodleMover = rep.hotPromosAndMovers.topMovers.find(
      (m) => m.sellerId === 'enterprise:noodle-shop' && m.commodity === '一碗面',
    );
    expect(noodleMover).toBeDefined();
    expect(noodleMover?.availableNow).toBe(0);
    expect(noodleMover?.inStock).toBe(false);
    expect(noodleMover?.status).toBe('sold-out');
    expect(noodleMover?.offerId).toBeUndefined();
  });

  test('a receipt is confirmed once the goods are there', () => {
    const { runtime } = bootTown({ withLife: true });
    const [sellerId, buyerId] = adultsOf(runtime);
    const seller = sellerId!;
    const buyer = buyerId!;
    const now = runtime.state.world.clock.now;

    // Seed seller stock and buyer cash, publish offer, buy remote escrow order (status: paid).
    (runtime.state.world.agents[seller]!.inventory as Record<string, number>)['猪肉'] = 2;
    (runtime.state.world.agents[buyer] as { balance: number }).balance = 50_000;
    const offerEv = callTool(runtime, seller, 'market_sell', {
      action: 'list',
      commodity: '猪肉',
      quantity: 2,
      unit_price_yuan: 20,
    }) as AiToolOk;
    expect(offerEv.ok).toBe(true);
    const offerId = Object.keys(runtime.state.world.residentCommerce!.offers).find((id) => {
      const o = runtime.state.world.residentCommerce!.offers[id];
      return (
        o?.sellerId === seller &&
        o.commodity === '猪肉' &&
        o.sellerAccount === undefined &&
        o.counter !== true
      );
    })!;
    // Force remote mode on the offer so order stays `paid` until deliver -> confirm.
    const commerce = runtime.state.world.residentCommerce!;
    const mutableOffer = commerce.offers[offerId]! as { deliveryMode?: string; counter?: true };
    mutableOffer.deliveryMode = 'remote';
    delete mutableOffer.counter;

    const buyRes = callTool(runtime, buyer, 'market_buy', {
      item_or_offer_id: offerId,
      quantity: 1,
    }) as AiToolOk;
    expect(buyRes.ok).toBe(true);
    const orderId = Object.values(runtime.state.world.residentCommerce!.orders).find(
      (o) => o.buyerId === buyer && o.sellerId === seller,
    )!.id;
    expect(runtime.state.world.residentCommerce!.orders[orderId]!.status).toBe('paid');

    // 1. Buyer calling order_confirm while still `paid` gets wait-for-seller-delivery (not buyer-delivered-required).
    const buyerEarly = callTool(runtime, buyer, 'fulfill_order', {
      action: 'confirm_receipt',
      order_id: orderId,
    }) as AiToolErr;
    expect(buyerEarly.ok).toBe(false);
    expect(buyerEarly.error).toContain('wait-for-seller-delivery');
    expect(buyerEarly.message).toContain('尚未发货');

    // 2. Seller calling respond_agreement( ref_id= orderId, answer= 'confirm' ) delivers the paid order cleanly.
    const sellerRespond = callTool(runtime, seller, 'respond_agreement', {
      ref_id: orderId,
      answer: 'confirm',
    }) as AiToolOk;
    expect(sellerRespond.ok).toBe(true);
    expect(runtime.state.world.residentCommerce!.orders[orderId]!.status).toBe('delivered');

    // 3. Seller calling order_confirm after delivering gets wait-for-buyer-confirm naming buyer.
    const sellerAfter = callTool(runtime, seller, 'fulfill_order', {
      action: 'confirm_receipt',
      order_id: orderId,
    }) as AiToolErr;
    expect(sellerAfter.ok).toBe(false);
    expect(sellerAfter.error).toBe('wait-for-buyer-confirm');
    expect(sellerAfter.message).toContain('已发货成功');
    expect(sellerAfter.message).toContain(buyer);

    // 4. Buyer calling respond_agreement( ref_id= orderId, answer= 'confirm' ) confirms and releases escrow.
    const buyerConfirm = callTool(runtime, buyer, 'respond_agreement', {
      ref_id: orderId,
      answer: 'confirm',
    }) as AiToolOk;
    expect(buyerConfirm.ok).toBe(true);
    expect(runtime.state.world.residentCommerce!.orders[orderId]!.status).toBe('completed');

    // 5. Buyer calling order_confirm on a shipped order with an in-transit parcel sees parcel details.
    const parcelId = 'parcel-test-146';
    const orderShippedId = 'order-shipped-146';
    (runtime.state.world.residentCommerce!.orders as Record<string, unknown>)[orderShippedId] = {
      id: orderShippedId,
      offerId,
      revision: 1,
      kind: 'goods',
      commodity: '猪肉',
      quantity: 1,
      unitPrice: 2000,
      total: 2000,
      escrow: 2000,
      paid: 2000,
      refunded: 0,
      stockHeld: 1,
      buyerId: buyer,
      sellerId: seller,
      deliveryMode: 'shipped',
      parcelId,
      status: 'shipped',
      delivered: false,
      statements: [],
      at: now,
    };
    const logistics = runtime.state.world.residentLogistics;
    if (logistics !== undefined) {
      (logistics.parcels as Record<string, unknown>)[parcelId] = {
        id: parcelId,
        revision: 1,
        orderId: orderShippedId,
        senderId: seller,
        recipientId: buyer,
        tier: 'standard',
        commodity: '猪肉',
        quantity: 1,
        originId: 'county-mill',
        destinationId: 'county-noodle-shop',
        travelSeconds: 300,
        fee: 200,
        termsRevision: 1,
        sentAt: now - 60_000,
        arrivesAt: now + 240_000,
        holdUntil: now + 3_600_000,
        returnsAt: now + 7_200_000,
        status: 'sent',
      };
    }
    const shippedErr = callTool(runtime, buyer, 'fulfill_order', {
      action: 'confirm_receipt',
      order_id: orderShippedId,
    }) as AiToolErr;
    expect(shippedErr.ok).toBe(false);
    expect(shippedErr.error).toBe('order-parcel-in-transit');
    expect(shippedErr.message).toContain(parcelId);
  });

  test('one sees all one has on sale, and cannot sell it twice', () => {
    const { runtime } = bootTown({ count: 40 });
    const seller = adultsOf(runtime)[0]!;
    giveGoods(runtime, seller, '工具', 1);

    const first = callTool(runtime, seller, 'market_sell', {
      action: 'list',
      commodity: '工具',
      quantity: 1,
      unit_price_yuan: 30,
    });
    expect(first.ok, first.ok ? undefined : first.error).toBe(true);

    // Duplicate sell exceeding real stock (1 in inventory, 1 already listed) is refused with reprice/withdraw hint.
    const dup = callTool(runtime, seller, 'market_sell', {
      action: 'list',
      commodity: '工具',
      quantity: 1,
      unit_price_yuan: 28,
    });
    expect(dup.ok).toBe(false);
    if (!dup.ok) {
      expect(dup.error).toBe('duplicate-offer-exceeds-stock');
      expect(dup.next).toContain('reprice');
      expect(dup.next).toContain('withdraw');
    }

    // query(market, scope="mine") returns seller's offer including availableNow & maxQuantity.
    const mine = callTool(runtime, seller, 'query_table', { topic: 'market', scope: 'mine' });
    expect(mine.ok).toBe(true);
    const rows = (
      mine as AiToolOk<{
        rows: {
          offer_id: string;
          commodity: string;
          available: number;
          available_now?: number;
          max_quantity?: number;
          is_mine: boolean;
        }[];
      }>
    ).data.rows;
    const myTool = rows.find((r) => r.commodity === '工具' && r.is_mine);
    expect(myTool).toBeDefined();
    expect(myTool!.available_now).toBe(1);
    expect(myTool!.max_quantity).toBe(1);

    // Even when stock drops to 0, owner still sees the active offer in scope="mine" so they can withdraw it.
    giveGoods(runtime, seller, '工具', -1);
    const mineZero = callTool(runtime, seller, 'query_table', { topic: 'market', scope: 'mine' });
    const zeroRows = (
      mineZero as AiToolOk<{
        rows: { offer_id: string; available_now?: number; commodity: string }[];
      }>
    ).data.rows;
    const zeroTool = zeroRows.find((r) => r.offer_id === myTool!.offer_id);
    expect(zeroTool).toBeDefined();
    expect(zeroTool!.available_now).toBe(0);
  });

  test('an order handed over in person says where to meet', () => {
    const { runtime } = bootTown({ count: 40 });
    const [seller, buyer] = adultsOf(runtime);
    const placeIds = Object.keys(runtime.state.world.locations).sort();
    const sellerPlace = placeIds[0]!;
    const buyerPlace = placeIds[1]!;
    const now = runtime.state.world.clock.now;
    const orderId = 'ord-item122-inperson';

    const w = runtime.state.world;
    (runtime.state as { world: WorldProjection }).world = {
      ...w,
      agents: {
        ...w.agents,
        [seller!]: { ...w.agents[seller!]!, locationId: asLocationId(sellerPlace) },
        [buyer!]: { ...w.agents[buyer!]!, locationId: asLocationId(buyerPlace) },
      },
      residentCommerce: {
        ...w.residentCommerce!,
        orders: {
          ...w.residentCommerce!.orders,
          [orderId]: {
            id: orderId,
            offerId: 'offer-inperson',
            buyerId: buyer!,
            sellerId: seller!,
            kind: 'goods',
            commodity: '大米',
            quantity: 2,
            unitPrice: 500,
            total: 1000,
            escrow: 1000,
            paid: 1000,
            refunded: 0,
            stockHeld: 2,
            delivered: false,
            status: 'paid',
            revision: 1,
            at: now,
            placeId: sellerPlace,
            statements: [],
          } as never,
        },
      },
    };

    runtime.beginTurn(seller!);
    const qMarket = runtime.invoke(seller!, {
      name: 'query_table',
      arguments: { topic: 'market', scope: 'mine' },
      requestId: 'ord-q-market',
    });
    expect(qMarket.ok).toBe(true);
    const orders = (
      qMarket as unknown as AiToolOk<{
        orders: { order_id: string; counterparty_place_id: string; handover_hint: string }[];
      }>
    ).data.orders;
    const row = orders.find((o) => o.order_id === orderId);
    expect(row).toBeDefined();
    expect(row!.counterparty_place_id).toBe(buyerPlace);
    expect(row!.handover_hint).toContain(buyerPlace);

    const deliverRes = runtime.invoke(seller!, {
      name: 'fulfill_order',
      arguments: { action: 'deliver', order_id: orderId },
      requestId: 'ord-deliver-coloc',
    });
    // Item 127: non-colocated paid goods orders in logistics-enabled towns auto-dispatch to gig queue.
    expect(deliverRes.ok, JSON.stringify(deliverRes)).toBe(true);
    expect(runtime.state.world.residentCommerce!.orders[orderId]!.status).toBe('shipped');
    expect(runtime.state.world.residentCommerce!.orders[orderId]!.parcelId).toBeDefined();

    // Non-colocated service orders still refuse with not-face-to-face guidance.
    const serviceOrderId = 'ord-item122-service';
    const w2 = runtime.state.world;
    (runtime.state as { world: WorldProjection }).world = {
      ...w2,
      residentCommerce: {
        ...w2.residentCommerce!,
        orders: {
          ...w2.residentCommerce!.orders,
          [serviceOrderId]: {
            id: serviceOrderId,
            offerId: 'offer-inperson-svc',
            buyerId: buyer!,
            sellerId: seller!,
            kind: 'service',
            commodity: '修理服务',
            quantity: 1,
            unitPrice: 500,
            total: 500,
            escrow: 500,
            paid: 500,
            refunded: 0,
            stockHeld: 0,
            delivered: false,
            status: 'paid',
            revision: 1,
            at: now,
            placeId: sellerPlace,
            statements: [],
          } as never,
        },
      },
    };
    const svcFail = runtime.invoke(seller!, {
      name: 'fulfill_order',
      arguments: { action: 'deliver', order_id: serviceOrderId },
      requestId: 'ord-deliver-svc-coloc',
    });
    expect(svcFail.ok).toBe(false);
    const err = svcFail as unknown as AiToolErr;
    expect(err.error).toBe('not-face-to-face');
    expect(err.next).toContain(buyerPlace);
    expect(err.candidates?.[0]?.id).toBe(buyerPlace);
    runtime.finishTurn(seller!, { summary: 'ord-done' });
  });

  test('two towns trade; one town alone cannot', () => {
    // Part A: single town hides interTown section and redirects intertown_* to import/export
    const single = bootTown({ count: 40 });
    const singleActor = adultsOf(single.runtime)[0]!;
    single.runtime.beginTurn(singleActor);
    const singleMarket = single.runtime.invoke(singleActor, {
      name: 'query_table',
      arguments: { topic: 'market' },
      requestId: 'single-market',
    });
    expect(singleMarket.ok).toBe(true);
    expect(
      (singleMarket as unknown as AiToolOk<Record<string, unknown>>).data.interTown,
    ).toBeUndefined();

    const singleBuy = single.runtime.invoke(singleActor, {
      name: 'port_or_intertown_trade',
      arguments: { action: 'intertown_buy', offer_id: 'offer-1' },
      requestId: 'single-intertown-buy',
    });
    expect(singleBuy.ok).toBe(false);
    expect((singleBuy as unknown as AiToolErr).error).toBe('intertown-not-enabled');
    expect((singleBuy as unknown as AiToolErr).next).toContain('import');

    const singleSell = single.runtime.invoke(singleActor, {
      name: 'port_or_intertown_trade',
      arguments: { action: 'intertown_sell', commodity: '大米', quantity: 5, unit_price_yuan: 6 },
      requestId: 'single-intertown-sell',
    });
    expect(singleSell.ok).toBe(false);
    expect((singleSell as unknown as AiToolErr).error).toBe('intertown-not-enabled');
    single.runtime.finishTurn(singleActor, { summary: 'single-done' });

    // Part B: dual-town end-to-end trade using purely AI-Native tools
    const civ = civilizationOf(CIVILIZATION_2024_G2_ID, { residentsPerTown: 40 });
    const townA = bootTown({ definition: civ.towns.lingkou! });
    const townB = bootTown({ definition: civ.towns.hewan! });
    const seller = adultsOf(townA.runtime)[0]!;
    const buyer = adultsOf(townB.runtime)[0]!;

    const fedA = readInterTownTradeState(townA.runtime.state.world)!;
    expect(fedA.version).toBe('inter-town-trade-state-v2');
    const weighableCommodity =
      townA.manifest.townDefinition!.w1?.port.goods.find((g) => g.unitWeightKg > 0)?.commodity ??
      Object.entries(townA.manifest.townDefinition!.civ?.trade?.trade?.unitWeightsKg ?? {}).find(
        ([, w]) => w > 0,
      )?.[0] ??
      '大米';

    // Seed seller stock and buyer cash cleanly.
    const aWorld = townA.runtime.state.world;
    (townA.runtime.state as { world: WorldProjection }).world = {
      ...aWorld,
      agents: {
        ...aWorld.agents,
        [seller]: {
          ...aWorld.agents[seller]!,
          inventory: {
            ...aWorld.agents[seller]!.inventory,
            [weighableCommodity]: (aWorld.agents[seller]!.inventory[weighableCommodity] ?? 0) + 20,
          },
        },
      },
    };
    const bWorld = townB.runtime.state.world;
    const cashBump = 200_000;
    (townB.runtime.state as { world: WorldProjection }).world = {
      ...bWorld,
      moneySupply: bWorld.moneySupply + cashBump,
      agents: {
        ...bWorld.agents,
        [buyer]: {
          ...bWorld.agents[buyer]!,
          balance: bWorld.agents[buyer]!.balance + cashBump,
        },
      },
    };
    const buyerQtyBefore =
      townB.runtime.state.world.agents[buyer]!.inventory[weighableCommodity] ?? 0;

    const seenOutboxA = new Set<string>();
    const seenOutboxB = new Set<string>();
    const takeOutbox = (runtime: OpenSocietyRuntime, seen: Set<string>) => {
      const fresh = runtime
        .committedOutbox(0)
        .map((entry) => entry.envelope)
        .filter((e) => !seen.has(e.envelopeId));
      for (const e of fresh) seen.add(e.envelopeId);
      return fresh;
    };

    // 1. Seller posts TWO inter-town offers via AI-Native `trade.intertown_sell`
    townA.runtime.beginTurn(seller);
    const sellRes1 = townA.runtime.invoke(seller, {
      name: 'port_or_intertown_trade',
      arguments: {
        action: 'intertown_sell',
        commodity: weighableCommodity,
        quantity: 5,
        unit_price_yuan: 10,
      },
      requestId: 'it-sell-1',
    });
    expect(sellRes1.ok, JSON.stringify(sellRes1)).toBe(true);
    const offerId1 = (sellRes1 as unknown as AiToolOk<{ offer_id: string }>).data.offer_id;
    expect(offerId1).toBeTruthy();

    // Seller sees own posted offer in query(market, scope='mine')
    const sellerMarket = townA.runtime.invoke(seller, {
      name: 'query_table',
      arguments: { topic: 'market', scope: 'mine' },
      requestId: 'it-seller-market',
    });
    expect(sellerMarket.ok).toBe(true);
    const sellerInterTown = (
      sellerMarket as unknown as AiToolOk<{
        inter_town: { my_offers: { offer_id: string; status: string }[]; routes: unknown[] };
      }>
    ).data.inter_town;
    expect(sellerInterTown.routes.length).toBeGreaterThan(0);
    expect(
      sellerInterTown.my_offers.some((o) => o.offer_id === offerId1 && o.status === 'open'),
    ).toBe(true);
    townA.runtime.finishTurn(seller, { summary: 'seller-posted' });

    // 2. Relay `trade.offer` envelope from Town A to Town B
    const townBId = readInterTownTradeState(townB.runtime.state.world)!.townId;
    const offerEnvelopes = takeOutbox(townA.runtime, seenOutboxA).filter(
      (e) => e.toTown === townBId && e.kind === 'trade.offer',
    );
    expect(offerEnvelopes.length).toBeGreaterThan(0);
    const offerEnv = offerEnvelopes[0]!;
    advanceTo(townB.runtime, offerEnv.deliverAt, 'it-deliver-offer');
    const [recvOffer] = townB.runtime.receiveFederationEnvelopes([offerEnv]);
    expect(recvOffer?.ok, JSON.stringify(recvOffer)).toBe(true);

    // 3. Buyer sees exact offerId, freight, totalYuan, dailyCapacityKg in query(market)
    townB.runtime.beginTurn(buyer);
    const buyerMarket = townB.runtime.invoke(buyer, {
      name: 'query_table',
      arguments: { topic: 'market', filter: weighableCommodity },
      requestId: 'it-buyer-market',
    });
    expect(buyerMarket.ok).toBe(true);
    const bMarketData = (
      buyerMarket as unknown as AiToolOk<{
        rows: Record<string, unknown>[];
        inter_town: { routes: Record<string, unknown>[] };
      }>
    ).data;
    const itRow = bMarketData.rows.find(
      (r) => r.channel === 'intertown' && r.offer_id === offerId1,
    );
    expect(itRow).toBeDefined();
    expect(itRow!.from_town).toBe(fedA.townId);
    expect(itRow!.unit_price_yuan).toBe(10);
    expect(typeof itRow!.freight_yuan).toBe('number');
    expect(typeof itRow!.total_yuan).toBe('number');
    expect(typeof itRow!.daily_capacity_kg).toBe('number');
    expect(bMarketData.inter_town.routes.length).toBeGreaterThan(0);

    // 4. Buyer buys using unambiguous commodity name (instead of raw offerId!)
    const buyRes = townB.runtime.invoke(buyer, {
      name: 'port_or_intertown_trade',
      arguments: { action: 'intertown_buy', commodity: weighableCommodity },
      requestId: 'it-buy-by-name',
    });
    expect(buyRes.ok, JSON.stringify(buyRes)).toBe(true);
    townB.runtime.finishTurn(buyer, { summary: 'buyer-accepted' });

    // 5. Relay `trade.accept` from Town B -> Town A (seller accepts & dispatches shipment)
    const acceptEnvs = takeOutbox(townB.runtime, seenOutboxB).filter(
      (e) => e.toTown === fedA.townId && e.kind === 'trade.accept',
    );
    expect(acceptEnvs.length).toBe(1);
    const acceptEnv = acceptEnvs[0]!;
    advanceTo(townA.runtime, acceptEnv.deliverAt, 'it-deliver-accept');
    const [recvAccept] = townA.runtime.receiveFederationEnvelopes([acceptEnv]);
    expect(recvAccept?.ok, JSON.stringify(recvAccept)).toBe(true);

    // 6. Relay `trade.shipment` from Town A -> Town B (buyer receives goods)
    const shipEnvs = takeOutbox(townA.runtime, seenOutboxA).filter(
      (e) => e.toTown === townBId && e.kind === 'trade.shipment',
    );
    expect(shipEnvs.length).toBe(1);
    const shipEnv = shipEnvs[0]!;
    advanceTo(townB.runtime, shipEnv.deliverAt, 'it-deliver-shipment');
    const [recvShip] = townB.runtime.receiveFederationEnvelopes([shipEnv]);
    expect(recvShip?.ok, JSON.stringify(recvShip)).toBe(true);
    expect(townB.runtime.state.world.agents[buyer]!.inventory[weighableCommodity]).toBe(
      buyerQtyBefore + 5,
    );

    // 7. Relay `trade.settlement` from Town B -> Town A (seller receives exact 50 元 = 5000 cents!)
    const settleEnvs = takeOutbox(townB.runtime, seenOutboxB).filter(
      (e) => e.toTown === fedA.townId && e.kind === 'trade.settlement',
    );
    expect(settleEnvs.length).toBe(1);
    const settleEnv = settleEnvs[0]!;
    advanceTo(townA.runtime, settleEnv.deliverAt, 'it-deliver-settlement');
    const sellerCashBeforeSettle = townA.runtime.state.world.agents[seller]!.balance;
    const [recvSettle] = townA.runtime.receiveFederationEnvelopes([settleEnv]);
    expect(recvSettle?.ok, JSON.stringify(recvSettle)).toBe(true);
    expect(townA.runtime.state.world.agents[seller]!.balance).toBe(sellerCashBeforeSettle + 5000);
  });

  test('goods on their way are not in the pocket yet', () => {
    const { runtime } = bootTown({ withLife: true, count: 40 });
    const adults = Object.keys(runtime.state.world.agents)
      .sort()
      .filter(
        (id) =>
          legalCapacityOf(runtime.state, id) === 'full' &&
          runtime.state.world.agents[id]!.balance >= 10_000,
      );
    const seller = adults[0]!;
    const buyer = adults[1]!;
    // Give seller 5 挂面 and publish a remote non-counter offer.
    (runtime.state.world.agents[seller]!.inventory as Record<string, number>)['挂面'] = 5;
    runtime.beginTurn(seller);
    const pub = runtime.invoke(seller, {
      name: 'offers.publish',
      arguments: {
        id: 'offer-i152-remote-noodle',
        commodity: '挂面',
        description: '远程挂面',
        maxQuantity: 5,
        unitPrice: 6,
      },
      requestId: 'i152-pub',
    });
    expect(pub.ok, JSON.stringify(pub)).toBe(true);
    runtime.finishTurn(seller, { status: 'completed', summary: 'listed' });

    runtime.beginTurn(buyer);
    const buy = runtime.invoke(buyer, {
      name: 'market_buy',
      arguments: { item_or_offer_id: 'offer-i152-remote-noodle', quantity: 1 },
      requestId: 'i152-buy',
    });
    expect(buy.ok, JSON.stringify(buy)).toBe(true);
    const buyOk = buy as unknown as AiToolOk<Record<string, unknown>>;
    const buyEffect = (buyOk.effects ?? []).join('\n');
    expect(buyEffect).toContain('货款已托管');
    expect(buyEffect).toContain('尚未进入随身库存');
    expect(buyEffect).toContain('柜台当面购买');
    expect(runtime.state.world.agents[buyer]!.inventory['挂面'] ?? 0).toBe(0);
  }, 60_000);
});
