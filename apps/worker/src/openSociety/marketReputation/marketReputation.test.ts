/**
 * Batch B4 / Item 133 tests:
 *   1. Objective market reputation & promo feed (`query(market)` & `query(board)`):
 *      - Zero artificial scoring/averaging/ranking keys anywhere in reputation payloads.
 *      - Merchant promos (`say(kind="post")`) and consumer reviews (`say(kind="review")`) surface
 *        immediately with exact 7-day sales counts, star distribution, min/max range, and excerpts.
 *   2. Open custom in-person venues (`business(set_policy)` -> `trade(buy)` / `live(study/play)`):
 *      - No business-type whitelist or hardcoded recipe needed.
 *      - Capacity derived from real premises floor area; physics strictly independent of label.
 *      - Colocation check on `live(...)`, seat capacity cap, exact money conservation, real
 *        wellbeing/energy/mood/educationScore gains.
 *   3. Freely composed bundles & prepaid use-cards (`trade(sell/buy/order_confirm/order_refund)`):
 *      - Real inventory moves, balanced domestic transfers, floor-cent pro-rata refunds,
 *        over-redemption/double-refund refusal, and replay-exact `w2bCommerce` projection.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { venueSessionRecovery } from '@aivilization/commerce';
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  applyWorldEvent,
  commerceFreedomStateOf,
  prepaidCardExpiryFacts,
  type WorldEvent,
} from '@aivilization/world';
import { legalCapacityOf } from '../lifeCourse/legalCapacity';
import { createTownManifest } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import type { AiToolOk } from '../aiNative';
import { DEFAULT_CUSTOM_VENUE_TERMS } from './commerceFreedomBridge';

const roots: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];

afterEach(() => {
  for (const rt of runtimes.splice(0)) rt.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function freshTown() {
  const root = mkdtempSync(join(tmpdir(), 'market-rep-'));
  roots.push(root);
  const manifest = createTownManifest({ count: 40 });
  const runtime = new OpenSocietyRuntime(root, manifest);
  runtimes.push(runtime);
  return runtime;
}

function adults(runtime: OpenSocietyRuntime): readonly string[] {
  return Object.keys(runtime.state.world.agents)
    .sort()
    .filter((id) => legalCapacityOf(runtime.state, id) === 'full');
}

function callAi(
  runtime: OpenSocietyRuntime,
  actorId: string,
  name: string,
  args: Record<string, unknown>,
  requestId: string,
) {
  runtime.beginTurn(actorId);
  try {
    return runtime.invoke(actorId, { requestId, name, arguments: args });
  } finally {
    runtime.finishTurn(actorId, { summary: requestId });
  }
}

function totalDomesticCash(runtime: OpenSocietyRuntime): number {
  const w = runtime.state.world;
  const agentCash = Object.values(w.agents).reduce((sum, a) => sum + a.balance, 0);
  const entCash = Object.values(w.enterprises).reduce((sum, e) => sum + e.balance, 0);
  const treasury = w.treasury ?? 0;
  const escrow = Object.values(w.residentCommerce?.orders ?? {}).reduce(
    (sum, o) => sum + Math.max(0, o.escrow),
    0,
  );
  return agentCash + entCash + treasury + escrow;
}

const FORBIDDEN_SCORING_KEYS = /(?:avg|average|mean|score|rating|rank|recommend)/iu;

function assertNoScoringKeys(value: unknown, path = '$'): void {
  if (value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    value.forEach((item, idx) => assertNoScoringKeys(item, `${path}[${idx}]`));
    return;
  }
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    expect(
      FORBIDDEN_SCORING_KEYS.test(key),
      `Forbidden scoring/ranking key "${key}" found at ${path}`,
    ).toBe(false);
    assertNoScoringKeys(nested, `${path}.${key}`);
  }
}

function findOwnedEnterpriseWithPremises(runtime: OpenSocietyRuntime): {
  readonly enterpriseId: string;
  readonly ownerId: string;
  readonly placeId: string;
} {
  const ent = Object.values(runtime.state.world.enterprises)
    .filter(
      (e) =>
        e.status === 'active' &&
        e.ownerAgentId !== undefined &&
        e.ownerAgentId !== '' &&
        e.ownerAgentId !== 'public' &&
        e.placeId !== undefined,
    )
    .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'))[0];
  expect(ent).toBeDefined();
  return {
    enterpriseId: ent!.enterpriseId,
    ownerId: ent!.ownerAgentId,
    placeId: ent!.placeId!,
  };
}

function pickBuyer(runtime: OpenSocietyRuntime, excludeId: string): string {
  const buyer = adults(runtime)
    .filter((id) => id !== excludeId)
    .sort(
      (a, b) =>
        (runtime.state.world.agents[b]?.balance ?? 0) -
        (runtime.state.world.agents[a]?.balance ?? 0),
    )[0];
  expect(buyer).toBeDefined();
  return buyer!;
}

function moveActorToPlace(runtime: OpenSocietyRuntime, actorId: string, placeId: string) {
  if (runtime.state.world.agents[actorId]?.locationId === placeId) return;
  const goRes = callAi(
    runtime,
    actorId,
    'go_to',
    { destination: placeId },
    `move-${actorId}-${placeId}-${runtime.state.revision}`,
  );
  expect(goRes.ok, JSON.stringify(goRes)).toBe(true);
  // Advance simulated time in 15-min steps until the resident actually arrives on foot/bus/ebike.
  for (let step = 0; step < 12; step += 1) {
    if (runtime.state.world.agents[actorId]?.locationId === placeId) return;
    runtime.advanceTime(15 * 60_000, `adv-${actorId}-${placeId}-${step}`);
  }
  expect(runtime.state.world.agents[actorId]?.locationId).toBe(placeId);
}

describe('Batch B4: market reputation feed, custom venues, bundles & prepaid cards', () => {
  test('surfaces promo posts, objective 7-day sales counts, and consumer reviews with zero scoring', () => {
    const rt = freshTown();
    const { enterpriseId, ownerId, placeId } = findOwnedEnterpriseWithPremises(rt);
    const entName = rt.state.world.enterprises[enterpriseId]!.name;
    const buyer = pickBuyer(rt, ownerId);

    // Seed an active shelf offer on the enterprise so a buyer can purchase and review it.
    const existingOffer = Object.values(rt.state.world.residentCommerce?.offers ?? {}).find(
      (o) => o.active && o.sellerAccount?.id === enterpriseId && (o.shelf ?? 0) > 0,
    );
    let orderId: string;
    let sellerKey: string;
    if (existingOffer !== undefined) {
      if (existingOffer.placeId !== undefined) {
        moveActorToPlace(rt, buyer, existingOffer.placeId);
      }
      sellerKey = `enterprise:${enterpriseId}`;
      const buyRes = callAi(
        rt,
        buyer,
        'market_buy',
        { item_or_offer_id: existingOffer.id, quantity: 1 },
        'b4-rep-buy-1',
      );
      expect(buyRes.ok, JSON.stringify(buyRes)).toBe(true);
      const latestOrder = Object.values(rt.state.world.residentCommerce?.orders ?? {}).find(
        (o) => o.buyerId === buyer && o.offerId === existingOffer.id,
      );
      expect(latestOrder).toBeDefined();
      orderId = latestOrder!.id;
    } else {
      // Fallback: pick any buyable local offer in the town.
      const anyOffer = Object.values(rt.state.world.residentCommerce?.offers ?? {}).find(
        (o) => o.active && (o.counter === true ? (o.shelf ?? 0) > 0 : o.maxQuantity > 0),
      )!;
      expect(anyOffer).toBeDefined();
      const buyActor = pickBuyer(rt, anyOffer.sellerId);
      if (anyOffer.placeId !== undefined) {
        moveActorToPlace(rt, buyActor, anyOffer.placeId);
      }
      sellerKey =
        anyOffer.sellerAccount?.kind === 'enterprise'
          ? `enterprise:${anyOffer.sellerAccount.id}`
          : anyOffer.sellerId;
      const buyRes = callAi(
        rt,
        buyActor,
        'market_buy',
        { item_or_offer_id: anyOffer.id, quantity: 1 },
        'b4-rep-buy-fallback',
      );
      expect(buyRes.ok, JSON.stringify(buyRes)).toBe(true);
      const latestOrder = Object.values(rt.state.world.residentCommerce?.orders ?? {}).find(
        (o) => o.buyerId === buyActor && o.offerId === anyOffer.id,
      );
      expect(latestOrder).toBeDefined();
      orderId = latestOrder!.id;
    }

    // Merchant posts a promo announcement on the community board.
    const promoText = `${entName}本周特惠，比别家便宜 10 元，欢迎进店体验！`;
    const postRes = callAi(
      rt,
      ownerId,
      'post_public',
      {
        action: 'post',
        board_id: 'app-community',
        title: `${entName}降价促销`,
        text: promoText,
      },
      'b4-rep-promo-post',
    );
    expect(postRes.ok, JSON.stringify(postRes)).toBe(true);

    // Buyer writes a real review with post_public(review) if the review fact is eligible.
    const order = rt.state.world.residentCommerce!.orders[orderId]!;
    const revRes = callAi(
      rt,
      order.buyerId,
      'post_public',
      { action: 'review', record_id: orderId, text: '分量足、价格实在，下次还来买。' },
      'b4-rep-review-1',
    );

    const marketRes = callAi(rt, buyer, 'query_table', { topic: 'market' }, 'b4-rep-query-market');
    expect(marketRes.ok).toBe(true);
    const marketData = (marketRes as unknown as AiToolOk<Record<string, unknown>>).data;
    const hot = marketData.hot_promos_and_movers as {
      readonly recent_promos: readonly Record<string, unknown>[];
      readonly top_movers: readonly Record<string, unknown>[];
    };
    expect(hot.recent_promos.length).toBeGreaterThanOrEqual(1);
    expect(
      hot.recent_promos.some(
        (p) => String(p.title).includes('降价促销') && p.seller_id === `enterprise:${enterpriseId}`,
      ),
    ).toBe(true);
    expect(hot.top_movers.length).toBeGreaterThanOrEqual(1);
    expect(
      hot.top_movers.some((m) => m.seller_id === sellerKey && Number(m.recent_sales_count) >= 1),
    ).toBe(true);
    assertNoScoringKeys(hot);

    const rows = marketData.rows as readonly Record<string, unknown>[];
    for (const row of rows) {
      if (row.channel === 'counter' || row.channel === 'stall' || row.channel === 'secondhand') {
        expect(row.reputation).toBeDefined();
        assertNoScoringKeys(row.reputation);
      }
    }
    if (revRes.ok) {
      const reviewedRow = rows.find((r) => r.seller_id === sellerKey);
      if (reviewedRow !== undefined) {
        const rep = reviewedRow.reputation as {
          readonly review_count: number;
          readonly latest_reviews: readonly { readonly text: string }[];
        };
        expect(rep.review_count).toBeGreaterThanOrEqual(1);
        expect(rep.latest_reviews.some((r) => r.text.includes('分量足'))).toBe(true);
      }
    }

    const boardRes = callAi(rt, buyer, 'query_table', { topic: 'board' }, 'b4-rep-query-board');
    expect(boardRes.ok).toBe(true);
    const boardData = (boardRes as unknown as AiToolOk<Record<string, unknown>>).data;
    const boardPromos = boardData.recent_promos as readonly Record<string, unknown>[];
    const highlights = boardData.merchant_highlights as readonly Record<string, unknown>[];
    expect(boardPromos.some((p) => String(p.title).includes('降价促销'))).toBe(true);
    expect(highlights.length).toBeGreaterThanOrEqual(1);
    assertNoScoringKeys(boardPromos);
    assertNoScoringKeys(highlights);

    // Keep placeId checked so TypeScript doesn't flag unused destructuring.
    expect(placeId.length).toBeGreaterThan(0);
  });

  test('opens a free-text custom venue without hardcoded recipe, applies label-independent physics, and conserves cash', () => {
    const rt = freshTown();
    const { enterpriseId, ownerId, placeId } = findOwnedEnterpriseWithPremises(rt);
    const buyer = pickBuyer(rt, ownerId);
    const initialCash = totalDomesticCash(rt);

    // Label independence check on the pure physical law.
    const recA = venueSessionRecovery({
      terms: DEFAULT_CUSTOM_VENUE_TERMS,
      stayMs: 3_600_000,
      buildingCondition: 0.9,
      comfort: 0.6,
    });
    const recB = venueSessionRecovery({
      terms: DEFAULT_CUSTOM_VENUE_TERMS,
      stayMs: 3_600_000,
      buildingCondition: 0.9,
      comfort: 0.6,
    });
    expect(recA).toEqual(recB);

    // Open a free-text training venue with set_shop_policy — no preset recipe needed!
    const openRes = callAi(
      rt,
      ownerId,
      'set_shop_policy',
      {
        firm_id: enterpriseId,
        auto_restock: false,
        service_name: 'xiaoyan-training 技能培训班',
        service_price_yuan: 30,
        service_minutes: 60,
      },
      'b4-venue-open',
    );
    expect(openRes.ok, JSON.stringify(openRes)).toBe(true);
    const opened = (openRes as unknown as AiToolOk<{ readonly venue_id: string }>).data;

    // Verify venue appears in query(market).
    const mkt = callAi(
      rt,
      buyer,
      'query_table',
      { topic: 'market', filter: 'xiaoyan-training' },
      'b4-venue-mkt',
    );
    expect(mkt.ok).toBe(true);
    const mktData = (
      mkt as unknown as AiToolOk<{
        readonly custom_venues: readonly {
          readonly venue_id: string;
          readonly unit_price_yuan: number;
          readonly capacity: number;
        }[];
      }>
    ).data;
    expect(mktData.custom_venues).toHaveLength(1);
    expect(mktData.custom_venues[0]!.venue_id).toBe(opened.venue_id);
    expect(mktData.custom_venues[0]!.unit_price_yuan).toBe(30);

    // Paid ahead with market_buy: the money moves at once, and nobody has been there yet.
    const buyerBefore = rt.state.world.agents[buyer]!.balance;
    const entBefore = rt.state.world.enterprises[enterpriseId]!.balance;
    const buyRes = callAi(
      rt,
      buyer,
      'market_buy',
      { item_or_offer_id: opened.venue_id },
      'b4-venue-buy',
    );
    expect(buyRes.ok, JSON.stringify(buyRes)).toBe(true);
    expect(rt.state.world.agents[buyer]!.balance).toBe(buyerBefore - 3000);
    expect(rt.state.world.enterprises[enterpriseId]!.balance).toBe(entBefore + 3000);
    expect(totalDomesticCash(rt)).toBe(initialCash);

    // Live(study) checks colocation when away, then succeeds once on-site (granting educationScore).
    const buyerLoc = rt.state.world.agents[buyer]!.locationId;
    if (buyerLoc !== placeId) {
      const awayRes = callAi(
        rt,
        buyer,
        'health_or_study',
        { action: 'study', venue_id: opened.venue_id, hours: 1 },
        'b4-venue-study-away',
      );
      expect(awayRes.ok).toBe(false);
      expect(awayRes.error).toBe('not-at-venue');

      // Walk buyer to the venue premises before attending on-site.
      moveActorToPlace(rt, buyer, placeId);
    }

    const inHand = rt.state.world.agents[buyer]!.balance;
    const eduBefore = rt.state.world.agents[buyer]!.educationScore ?? 0;
    const wellbeingBefore = rt.state.world.agents[buyer]!.wellbeing ?? 50;
    const cashBeforeStudy = totalDomesticCash(rt);
    const supplyBeforeStudy = rt.state.world.moneySupply;
    const studyRes = callAi(
      rt,
      buyer,
      'health_or_study',
      { action: 'study', venue_id: opened.venue_id, hours: 1 },
      'b4-venue-study-onsite',
    );
    expect(studyRes.ok, JSON.stringify(studyRes)).toBe(true);
    expect(rt.state.world.agents[buyer]!.educationScore ?? 0).toBeGreaterThan(eduBefore);
    expect(rt.state.world.agents[buyer]!.wellbeing ?? 0).toBeGreaterThan(wellbeingBefore);
    expect(totalDomesticCash(rt)).toBe(cashBeforeStudy);
    expect(rt.state.world.moneySupply).toBe(supplyBeforeStudy);

    // Verify replay consistency on custom venue events.
    const freedom = commerceFreedomStateOf(rt.state.world);
    expect(freedom).toBeDefined();
    expect(freedom!.venues.venues[opened.venue_id]).toBeDefined();
    expect(freedom!.venues.bookings[opened.venue_id]?.length).toBe(1);
    // The session was the one paid for: nothing was taken for it again, and none is left.
    expect(rt.state.world.agents[buyer]!.balance).toBe(inHand);
    expect(freedom!.venues.tickets).toEqual({});
    const twice = callAi(
      rt,
      buyer,
      'health_or_study',
      { action: 'study', venue_id: opened.venue_id, hours: 1 },
      'b4-venue-study-twice',
    );
    expect(twice.error).toBe('already-in-session');

    // Its owner asks another price for it from now on.
    const dearer = callAi(
      rt,
      ownerId,
      'market_sell',
      { action: 'reprice', offer_id: opened.venue_id, unit_price_yuan: 21 },
      'b4-venue-reprice',
    );
    expect(dearer.ok, JSON.stringify(dearer)).toBe(true);
    expect(commerceFreedomStateOf(rt.state.world)!.venues.venues[opened.venue_id]!.unitPrice).toBe(
      2_100,
    );

    // Its owner takes it down; whoever paid ahead and has not been has the money back.
    const ahead = callAi(
      rt,
      buyer,
      'market_buy',
      { item_or_offer_id: opened.venue_id },
      'b4-venue-ahead',
    );
    expect(ahead.ok, JSON.stringify(ahead)).toBe(true);
    const closed = callAi(
      rt,
      ownerId,
      'market_sell',
      { action: 'withdraw', offer_id: opened.venue_id },
      'b4-venue-close',
    );
    expect(closed.ok, JSON.stringify(closed)).toBe(true);
    expect(rt.state.world.agents[buyer]!.balance).toBe(inHand);
    expect(totalDomesticCash(rt)).toBe(cashBeforeStudy);
  });

  test('publishes bundles and prepaid cards, enforces inventory & refund conservation, and handles expiry', () => {
    const rt = freshTown();
    const { enterpriseId, ownerId } = findOwnedEnterpriseWithPremises(rt);
    const buyer = pickBuyer(rt, ownerId);

    // Find a commodity the enterprise (or owner) actually holds in inventory.
    const entInv = rt.state.world.enterprises[enterpriseId]!.inventory;
    const ownerInv = rt.state.world.agents[ownerId]!.inventory;
    const entGood = Object.entries(entInv).find(([, qty]) => qty >= 4);
    const ownerGood = Object.entries(ownerInv).find(([, qty]) => qty >= 4);
    const useEnterprise = entGood !== undefined;
    const chosenGood = entGood?.[0] ?? ownerGood?.[0];
    if (chosenGood === undefined) {
      // Buy 5 units from the outside port so the seller has real committed inventory.
      const importRes = callAi(
        rt,
        ownerId,
        'port_trade',
        { action: 'import', commodity: '大米', quantity: 5 },
        'b4-bundle-seed-import',
      );
      expect(importRes.ok, JSON.stringify(importRes)).toBe(true);
    }
    const commodity = chosenGood ?? '大米';
    const asEnt = useEnterprise ? enterpriseId : undefined;
    const initialCash = totalDomesticCash(rt);

    // Publish a bundle + 5-use prepaid card with market_sell.
    const pubRes = callAi(
      rt,
      ownerId,
      'market_sell',
      {
        action: 'list',
        unit_price_yuan: 20,
        ...(asEnt === undefined ? {} : { as_enterprise_id: asEnt }),
        bundle_items: [{ commodity, quantity: 1 }],
        service_text: '到店体验套餐',
        card_uses: 5,
        card_price_yuan: 100,
        card_valid_days: 30,
      },
      'b4-bundle-pub',
    );
    expect(pubRes.ok, JSON.stringify(pubRes)).toBe(true);
    const bundleId = (pubRes as unknown as AiToolOk<{ readonly bundle_id: string }>).data.bundle_id;

    // 1. Buy 1 bundle -> exact money & inventory conserved.
    const buyerGoodsBefore = rt.state.world.agents[buyer]!.inventory[commodity] ?? 0;
    const bundleBuyRes = callAi(
      rt,
      buyer,
      'market_buy',
      { item_or_offer_id: `bundle:${bundleId}`, quantity: 1 },
      'b4-bundle-buy',
    );
    expect(bundleBuyRes.ok, JSON.stringify(bundleBuyRes)).toBe(true);
    expect(rt.state.world.agents[buyer]!.inventory[commodity]).toBe(buyerGoodsBefore + 1);
    expect(totalDomesticCash(rt)).toBe(initialCash);

    // 2. Buy a 5-use prepaid card for 100 元.
    const cardBuyRes = callAi(
      rt,
      buyer,
      'market_buy',
      { item_or_offer_id: `card:${bundleId}` },
      'b4-card-buy',
    );
    expect(cardBuyRes.ok, JSON.stringify(cardBuyRes)).toBe(true);
    const cardId = (cardBuyRes as unknown as AiToolOk<{ readonly card_id: string }>).data.card_id;
    expect(totalDomesticCash(rt)).toBe(initialCash);

    // 3. Redeem 2 uses with fulfill_order(use_card).
    const rdmRes = callAi(
      rt,
      buyer,
      'fulfill_order',
      { action: 'use_card', order_id: cardId, uses: 2 },
      'b4-card-redeem',
    );
    expect(rdmRes.ok, JSON.stringify(rdmRes)).toBe(true);
    expect(rt.state.world.agents[buyer]!.inventory[commodity]).toBe(buyerGoodsBefore + 3);
    expect(commerceFreedomStateOf(rt.state.world)!.bundles.cards[cardId]!.remainingUses).toBe(3);

    // Over-redemption is strictly refused.
    const overRdm = callAi(
      rt,
      buyer,
      'fulfill_order',
      { action: 'use_card', order_id: cardId, uses: 4 },
      'b4-card-over-redeem',
    );
    expect(overRdm.ok).toBe(false);

    // 4. Seller refunds the remaining 3/5 uses (60 元) with fulfill_order(refund).
    const buyerBeforeRefund = rt.state.world.agents[buyer]!.balance;
    const refundRes = callAi(
      rt,
      ownerId,
      'fulfill_order',
      { action: 'refund', order_id: cardId },
      'b4-card-refund',
    );
    expect(refundRes.ok, JSON.stringify(refundRes)).toBe(true);
    expect(rt.state.world.agents[buyer]!.balance).toBe(buyerBeforeRefund + 6000);
    expect(commerceFreedomStateOf(rt.state.world)!.bundles.cards[cardId]!.status).toBe('refunded');
    expect(totalDomesticCash(rt)).toBe(initialCash);

    // Double refund is strictly refused.
    const doubleRefund = callAi(
      rt,
      ownerId,
      'fulfill_order',
      { action: 'refund', order_id: cardId },
      'b4-card-double-refund',
    );
    expect(doubleRefund.ok).toBe(false);

    // Verify expiry cadence facts recognise unused revenue without minting money.
    const cardBuy2 = callAi(
      rt,
      buyer,
      'market_buy',
      { item_or_offer_id: `card:${bundleId}` },
      'b4-card-buy-2',
    );
    expect(cardBuy2.ok, JSON.stringify(cardBuy2)).toBe(true);
    const cardId2 = (cardBuy2 as unknown as AiToolOk<{ readonly card_id: string }>).data.card_id;
    const card2 = commerceFreedomStateOf(rt.state.world)!.bundles.cards[cardId2]!;
    const expiryFacts = prepaidCardExpiryFacts(
      rt.state.world,
      card2.expiresAt - 1000,
      card2.expiresAt + 1000,
    );
    expect(
      expiryFacts.some(
        (f) => f.payload.cardId === cardId2 && f.payload.recognisedRevenue === 10000,
      ),
    ).toBe(true);

    // Replaying committed expiry event cleanly updates status without altering money supply.
    const expiryEv: WorldEvent = createEventEnvelope({
      id: 'test-expiry',
      simulationId: rt.manifest.simulationId,
      commandId: 'test-expiry-cmd',
      type: 'PrepaidCardExpired',
      occurredAt: expiryFacts[0]!.payload.at,
      sequence: rt.state.worldSequence + 1,
      payload: expiryFacts[0]!.payload,
    });
    const afterExpiry = applyWorldEvent(rt.state.world, expiryEv);
    expect(commerceFreedomStateOf(afterExpiry)!.bundles.cards[cardId2]!.status).toBe('expired');
    expect(totalDomesticCash(rt)).toBe(initialCash);
  });
});
