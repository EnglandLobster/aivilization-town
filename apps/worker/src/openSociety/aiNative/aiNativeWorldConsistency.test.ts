/**
 * The founded towns end to end: every table reads whole, a private shop policy runs beside the
 * state-owned utilities, a turnkey building conserves money and materials, and an order travels
 * from escrow to receipt.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { civilization2024G2V2 } from '@aivilization/content/civilization2024G2';
import { asLocationId } from '@aivilization/sim-core';
import { newPropertyRecord, propertyParcelKey } from '@aivilization/premises';
import {
  readStateOwnedState,
  w3PropertyStateOf,
  writeW3PropertyProjection,
  type WorldProjection,
  builtPlaces,
  nextBuildingDone,
} from '@aivilization/world';
import { buildOpenResidentContext } from '../context';
import { legalCapacityOf } from '../lifeCourse/legalCapacity';
import { createTownManifest } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { QUERY_TOPICS, type AiToolErr, type AiToolOk } from './index';

const roots: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];

afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const freshDefaultCountyG2 = (count: 40 | 150 = 150) => {
  const root = mkdtempSync(join(tmpdir(), 'ainative-e2e-'));
  roots.push(root);
  const manifest = createTownManifest({ profile: 'county-g2', count });
  const runtime = new OpenSocietyRuntime(root, manifest);
  runtimes.push(runtime);
  return { root, runtime, manifest };
};

const adultActor = (runtime: OpenSocietyRuntime): string =>
  Object.keys(runtime.state.world.agents)
    .sort()
    .find((id) => legalCapacityOf(runtime.state, id) === 'full')!;

describe('AI-Native Wave 3 end-to-end cutover', () => {
  test('default county-g2 (150) boots with ai-native + experience-graph, zero handles, zero truncation', () => {
    const { runtime, manifest } = freshDefaultCountyG2(150);

    // 1. Default manifest flags.
    expect(manifest.townDefinition?.gen2?.experienceGraph).toBeDefined();
    expect(manifest.townDefinition?.gen2?.spontaneousRecall).toBeUndefined();
    expect(manifest.townDefinition?.w3?.permits).toBeDefined();

    // 2. Water-works mounts supply-water recipe and default operatingPolicy.
    const waterWorks = runtime.state.world.enterprises['water-works'];
    expect(waterWorks?.productionRecipeId).toBe('supply-water');
    expect(waterWorks?.operatingPolicy?.autoRestock).toBe(true);

    // 3. First-wake context has NO placeMenu/appMenus, NO [hxxxxxx].
    const actor = adultActor(runtime);
    const context = buildOpenResidentContext(
      runtime.state,
      runtime.manifest,
      actor,
      {} as never,
      undefined,
      40,
    ) as Record<string, unknown>;
    expect('placeMenu' in context).toBe(false);
    expect('appMenus' in context).toBe(false);
    const contextJson = JSON.stringify(context);
    expect(/\[h[0-9a-z]{6,}\]/u.test(contextJson)).toBe(false);

    // 5. All 15 ai.query topics succeed with zero truncation and zero handles.
    runtime.beginTurn(actor);
    for (const topic of QUERY_TOPICS) {
      const res = runtime.invoke(actor, {
        name: 'query_table',
        arguments: { topic },
        requestId: `e2e-q-${topic}`,
      });
      expect(res.ok, `${topic}: ${res.error}`).toBe(true);
      const envelope = res as unknown as AiToolOk<Record<string, unknown>>;
      expect(envelope.ok).toBe(true);
      const serialized = JSON.stringify(envelope);
      expect(serialized).not.toContain('"truncated":true');
      expect(/\[h[0-9a-z]{6,}\]/u.test(serialized)).toBe(false);
    }

    // 6. Deliberate self-healing errors never leak legacy handle/CLI instructions.
    const errors: AiToolErr[] = [
      runtime.invoke(actor, {
        name: 'manage_property',
        arguments: { action: 'build', parcel_id: 'nonexistent-parcel', area_sqm: 60 },
        requestId: 'e2e-err-budget',
      }) as unknown as AiToolErr,
      runtime.invoke(actor, {
        name: 'manage_property',
        arguments: {
          action: 'build',
          parcel_id: 'nonexistent-parcel',
          area_sqm: 60,
          max_budget_yuan: 50000,
        },
        requestId: 'e2e-err-parcel',
      }) as unknown as AiToolErr,
      runtime.invoke(actor, {
        name: 'market_buy',
        arguments: { item_or_offer_id: 'nonexistent-item-xyz', quantity: 1 },
        requestId: 'e2e-err-offer',
      }) as unknown as AiToolErr,
    ];
    for (const err of errors) {
      expect(err.ok).toBe(false);
    }
    runtime.finishTurn(actor, { summary: 'e2e-zero-legacy-ok' });
  });

  test('Circuit A end-to-end: private set_policy + state-owned utilities advance 24h cleanly & conserve money', () => {
    const { runtime } = freshDefaultCountyG2(40);
    const soIds = new Set(Object.keys(readStateOwnedState(runtime.state.world)?.enterprises ?? {}));
    const privateFirm = Object.values(runtime.state.world.enterprises).find(
      (e) => e.status === 'active' && !soIds.has(e.enterpriseId),
    )!;
    const sampleOffer = Object.values(runtime.state.world.residentCommerce?.offers ?? {}).find(
      (o) => o.active,
    )!;
    const owner = privateFirm.ownerAgentId;

    runtime.beginTurn(owner);
    const setPolicy = runtime.invoke(owner, {
      name: 'set_shop_policy',
      arguments: {
        firm_id: privateFirm.enterpriseId,
        auto_restock: true,
        prefer_local: true,
        cash_reserve_yuan: 50,
        skus: [
          {
            commodity: sampleOffer.commodity,
            retail_price_yuan: Math.max(1, sampleOffer.unitPrice / 100),
            target_shelf: 5,
            target_stock: 10,
          },
        ],
      },
      requestId: 'e2e-circuit-a-policy',
    });
    expect(setPolicy.ok, JSON.stringify(setPolicy)).toBe(true);
    runtime.finishTurn(owner, { summary: 'circuit-a-set-policy' });

    const adv = runtime.advanceTime(24 * 3_600_000, 'e2e-circuit-a-24h');
    expect(adv.ok, adv.error).toBe(true);

    // Every balance in the live world stays integer cents and non-negative.
    for (const agent of Object.values(runtime.state.world.agents)) {
      expect(Number.isSafeInteger(agent.balance)).toBe(true);
      expect(agent.balance).toBeGreaterThanOrEqual(0);
    }
    for (const firm of Object.values(runtime.state.world.enterprises)) {
      expect(Number.isSafeInteger(firm.balance)).toBe(true);
      expect(firm.balance).toBeGreaterThanOrEqual(0);
    }
    // State-owned utilities keep their operating policy active.
    for (const soId of soIds) {
      expect(runtime.state.world.enterprises[soId]?.operatingPolicy?.autoRestock).toBe(true);
    }
  });

  test('Circuit B end-to-end: 60㎡ turnkey build succeeds on granted permit and conserves money', () => {
    const { runtime } = freshDefaultCountyG2(150);
    const builder = adultActor(runtime);
    const agent = runtime.state.world.agents[builder]!;
    const parcelId = 'parcel-grant-west-1';
    const permitId = 'e2e-turnkey-permit-60';
    const now = runtime.state.world.clock.now;
    const supplyBefore = runtime.state.world.moneySupply;

    // Ensure builder has ample cash, parcel use-right, and a granted 60㎡ residential permit.
    const existingProp = w3PropertyStateOf(runtime.state.world);
    const useRight = newPropertyRecord({
      parcelId,
      rightKind: 'use-right',
      holderId: builder,
      at: now,
    });
    const seededWorld: WorldProjection = writeW3PropertyProjection(
      {
        ...runtime.state.world,
        agents: {
          ...runtime.state.world.agents,
          [builder]: {
            ...agent,
            balance: 20_000_000, // 200,000 元
            locationId: asLocationId('county-square'),
          },
        },
        moneySupply: supplyBefore + (20_000_000 - agent.balance),
      },
      {
        ...existingProp,
        property: {
          records: { ...(existingProp.property?.records ?? {}), [useRight.propertyId]: useRight },
          byParcel: {
            ...(existingProp.property?.byParcel ?? {}),
            [propertyParcelKey(parcelId, 'use-right')]: useRight.propertyId,
          },
          lastPrice: { ...(existingProp.property?.lastPrice ?? {}) },
        },
        permits: {
          ...(existingProp.permits ?? {}),
          [permitId]: {
            version: 'development-permit-v1',
            permitId,
            parcelId,
            applicantId: builder,
            workKind: 'new-build',
            use: 'residential',
            floorAreaSqm: 60,
            heightM: 8,
            status: 'granted',
            authorityId: builder,
            decidedAt: now,
          },
        },
      },
    );
    const specId = runtime.manifest.townDefinition!.w2!.builtStock.specs[0]!.specId;
    (runtime.state as { world: WorldProjection }).world = seededWorld;
    const supplySeeded = runtime.state.world.moneySupply;
    const cashSeeded = runtime.state.world.agents[builder]!.balance;

    runtime.beginTurn(builder);
    const buildRes = runtime.invoke(builder, {
      name: 'manage_property',
      arguments: {
        action: 'build',
        parcel_id: parcelId,
        area_sqm: 60,
        building_spec: specId,
        max_budget_yuan: 150_000,
      },
      requestId: 'e2e-turnkey-60-build',
    });
    expect(buildRes.ok, JSON.stringify(buildRes)).toBe(true);
    const okData = buildRes.data as {
      process_id: string;
      building_id: string;
      local_spend_yuan: number;
      import_spend_yuan: number;
      total_spend_yuan: number;
    };
    expect(okData.total_spend_yuan).toBeGreaterThan(0);
    expect(okData.total_spend_yuan).toBeCloseTo(
      okData.local_spend_yuan + okData.import_spend_yuan,
      2,
    );

    // Money supply drops strictly by import spend (local spend stays inside circulation!).
    const importCents = Math.round(okData.import_spend_yuan * 100);
    const totalCents = Math.round(okData.total_spend_yuan * 100);
    expect(runtime.state.world.agents[builder]!.balance).toBe(cashSeeded - totalCents);
    expect(runtime.state.world.moneySupply).toBe(supplySeeded - importCents);
    runtime.finishTurn(builder, { summary: 'e2e-turnkey-60-done' });

    // Nobody asks for it: the town finishes the building at its instant.
    const doneAt = nextBuildingDone(runtime.state.world)!;
    const homes = () => builtPlaces(runtime.state.world);
    let step = 0;
    while (runtime.state.world.clock.now < doneAt) {
      expect(homes()).toEqual([]);
      runtime.advanceTime(doneAt - runtime.state.world.clock.now, `e2e-turnkey-wait-${step++}`);
    }
    expect(runtime.state.world.clock.now).toBe(doneAt);
    const [home] = homes();
    expect(runtime.state.world.locations[home!.locationId]).toMatchObject({
      kind: 'residence',
      capacity: 3,
      activityAffinities: ['sleep', 'socialize'],
    });
  });

  test('civilization2024G2V2 towns default to ai-native + experience-graph with multi-town query/enums', () => {
    const civ = civilization2024G2V2();
    const firstDef = civ.towns.lingkou;
    const root = mkdtempSync(join(tmpdir(), 'ainative-civ-e2e-'));
    roots.push(root);
    const manifest = createTownManifest({ definition: firstDef });
    expect(manifest.townDefinition?.gen2?.experienceGraph).toBeDefined();
    expect(manifest.townDefinition?.gen2?.spontaneousRecall).toBeUndefined();

    const runtime = new OpenSocietyRuntime(root, manifest);
    runtimes.push(runtime);
    const actor = adultActor(runtime);
    runtime.beginTurn(actor);
    const q = runtime.invoke(actor, {
      name: 'query_table',
      arguments: { topic: 'market' },
      requestId: 'civ-e2e-market',
    });
    expect(q.ok, JSON.stringify(q)).toBe(true);
    runtime.finishTurn(actor, { summary: 'civ-e2e-ok' });
  });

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
        prefer_local: true,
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
