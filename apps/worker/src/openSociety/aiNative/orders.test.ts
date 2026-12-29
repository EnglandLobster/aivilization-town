/** Buying, selling and handing over. */
import { asAgentId } from '@aivilization/sim-core';
import { afterEach, describe, expect, test } from 'vitest';
import { buildSellerReputationIndex } from '../marketReputation/view';
import { adultsOf, bootTown, callTool, closeTowns, giveGoods } from '../testFixtures/townForTools';
import type { AiToolErr, AiToolOk } from './selfHeal';

afterEach(closeTowns);

describe('orders', () => {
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
    expect(buyErr.message).toContain('没有货');
    const alt = buyErr.candidates?.find((c) => c.id === liveAltOfferId);
    expect(alt).toBeDefined();
    expect(alt?.detail).toContain('county-restaurant');

    // 3. topMovers exposes availableNow=0, inStock=false, and omits offerId for the sold-out noodle shop.
    const rep = buildSellerReputationIndex(runtime.state, runtime.manifest, buyerId);
    const noodleMover = rep.hotPromosAndMovers.topMovers.find(
      (m) => m.sellerId === 'enterprise:noodle-shop' && m.commodity === '一碗面',
    );
    expect(noodleMover).toBeDefined();
    expect(noodleMover?.availableNow).toBe(0);
    expect(noodleMover?.inStock).toBe(false);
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
});
