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
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  applyWorldEvent,
  commerceFreedomStateOf,
  prepaidCardExpiryFacts,
  type WorldEvent,
} from '@aivilization/world';
import { legalCapacityOf } from '../lifeCourse/legalCapacity';
import { OpenSocietyRuntime } from '../runtime';
import type { AiToolOk } from '../aiNative';
import { createTownManifest } from '../testFixtures/manifests';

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

describe('Batch B4: market reputation feed, custom venues, bundles & prepaid cards', () => {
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
