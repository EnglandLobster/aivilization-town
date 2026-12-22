/**
 * Item 146 regression suite: first-principles root fixes for lr44 wave 5 growth & livelihood gaps
 * (#147-#150, #153, #161, #172-#199, #201-#202).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { layoutResidentBrief } from '../../../../residents/src/brainInput/residentBrief';
import { legalCapacityOf } from '../lifeCourse/legalCapacity';
import { createTownManifest, townLifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import type { AiToolErr, AiToolOk } from './selfHeal';

const dirs: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];

afterEach(() => {
  for (const rt of runtimes.splice(0)) rt.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

let seq = 0;
const reqId = (prefix: string) => `${prefix.replace(/[^a-zA-Z0-9_-]/gu, '-')}-${++seq}`;

function bootCountyG2(options?: { readonly withLife?: boolean; readonly count?: 40 | 150 }) {
  const dir = mkdtempSync(join(tmpdir(), 'item146-'));
  dirs.push(dir);
  const manifest = createTownManifest({
    profile: 'county-g2',
    count: options?.count ?? 150,
    ...(options?.withLife === true ? townLifeFeatures(1) : {}),
  });
  const runtime = new OpenSocietyRuntime(dir, manifest);
  runtimes.push(runtime);
  return { dir, manifest, runtime };
}

function invokeAi(
  runtime: OpenSocietyRuntime,
  actorId: string,
  capability: string,
  args: Readonly<Record<string, unknown>>,
) {
  runtime.beginTurn(actorId);
  const res = runtime.invoke(actorId, {
    requestId: reqId(capability),
    name: capability,
    arguments: args,
  });
  return res as unknown as AiToolOk | AiToolErr;
}

function adultIds(runtime: OpenSocietyRuntime, exclude: readonly string[] = []): string[] {
  const skip = new Set(exclude);
  return Object.keys(runtime.state.world.agents)
    .filter(
      (id) =>
        !skip.has(id) &&
        runtime.state.residents[id]?.deceased === undefined &&
        legalCapacityOf(runtime.state, id) === 'full',
    )
    .sort((a, b) => a.localeCompare(b, 'en'));
}

describe('Item 146: lr44 wave 5 growth & livelihood roots', () => {
  test('Task A (#148, #149, #161, #172..#191): pay goods to enterprise ignores amountYuan and allows state-owned utility managers to restock inputs', () => {
    const { runtime } = bootCountyG2({ withLife: true });
    const hardware = runtime.state.world.enterprises['hardware']!;
    const hwOwner = hardware.ownerAgentId;
    const hwSteelBefore = hardware.inventory['钢材'] ?? 0;
    const hwCashBefore = hardware.balance;
    const ownerCashBefore = runtime.state.world.agents[hwOwner]!.balance;
    (runtime.state.world.agents[hwOwner]!.inventory as Record<string, number>)['钢材'] = 100;

    // 1. Goods transfer WITHOUT amountYuan must succeed (never reject `invalid-amount`).
    const resNoAmt = invokeAi(runtime, hwOwner, 'ai.pay', {
      to: 'enterprise:hardware',
      commodity: '钢材',
      quantity: 40,
    }) as AiToolOk;
    expect(resNoAmt.ok).toBe(true);
    expect(runtime.state.world.agents[hwOwner]!.inventory['钢材']).toBe(60);
    expect(runtime.state.world.enterprises['hardware']!.inventory['钢材']).toBe(hwSteelBefore + 40);

    // 2. Goods transfer WITH spurious amountYuan > 0 transfers goods ONLY (zero unintended cash drain!).
    const resWithAmt = invokeAi(runtime, hwOwner, 'ai.pay', {
      to: 'enterprise:hardware',
      commodity: '钢材',
      quantity: 60,
      amountYuan: 514,
    }) as AiToolOk;
    expect(resWithAmt.ok).toBe(true);
    expect(runtime.state.world.agents[hwOwner]!.inventory['钢材'] ?? 0).toBe(0);
    expect(runtime.state.world.enterprises['hardware']!.inventory['钢材']).toBe(
      hwSteelBefore + 100,
    );
    expect(runtime.state.world.agents[hwOwner]!.balance).toBe(ownerCashBefore);
    expect(runtime.state.world.enterprises['hardware']!.balance).toBe(hwCashBefore);
    expect((resWithAmt.effects ?? []).join(' ')).toContain('忽略同时传入的 amount_yuan=514');

    // 3. State-owned utility (`water-works`) manager can contribute personal input (`电`) into warehouse.
    const waterWorks = runtime.state.world.enterprises['water-works']!;
    const waterManager = waterWorks.ownerAgentId;
    const outsider = adultIds(runtime, [waterManager, ...waterWorks.employeeAgentIds, hwOwner])[0]!;
    const waterElecBefore = waterWorks.inventory['电'] ?? 0;
    (runtime.state.world.agents[waterManager]!.inventory as Record<string, number>)['电'] = 500;
    (runtime.state.world.agents[outsider]!.inventory as Record<string, number>)['电'] = 50;

    // Outsider is still blocked.
    const outsiderRes = invokeAi(runtime, outsider, 'ai.pay', {
      to: 'enterprise:water-works',
      commodity: '电',
      quantity: 50,
    }) as AiToolErr;
    expect(outsiderRes.ok).toBe(false);
    expect(outsiderRes.error).toBe('sole-owner-required');

    // State-owned manager succeeds with strict bilateral inventory conservation.
    const mgrRes = invokeAi(runtime, waterManager, 'ai.pay', {
      to: 'enterprise:water-works',
      commodity: '电',
      quantity: 500,
    }) as AiToolOk;
    expect(mgrRes.ok).toBe(true);
    expect(runtime.state.world.agents[waterManager]!.inventory['电'] ?? 0).toBe(0);
    expect(runtime.state.world.enterprises['water-works']!.inventory['电']).toBe(
      waterElecBefore + 500,
    );

    // Query business shows personalStockHint for state-owned utility manager when short on recipe inputs.
    (runtime.state.world.enterprises['water-works']!.inventory as Record<string, number>)['电'] = 0;
    (runtime.state.world.agents[waterManager]!.inventory as Record<string, number>)['电'] = 30;
    const bizView = invokeAi(runtime, waterManager, 'ai.query', {
      topic: 'business',
      scope: 'mine',
    }) as AiToolOk<{
      firms: readonly {
        enterprise_id: string;
        personal_stock_hint?: string;
        restock_note?: string;
      }[];
    }>;
    const wwRow = bizView.data.firms.find((f) => f.enterprise_id === 'water-works');
    expect(wwRow).toBeDefined();
    if (wwRow?.personal_stock_hint !== undefined) {
      expect(wwRow.personal_stock_hint).toContain(
        'transfer_pay(to_account="enterprise:water-works"',
      );
    }
  });

  test('Task B (#150, #197, #198): founding new workshop handles missing amountYuan, infers industryTag, and lets untagged startups bind industry via set_line', () => {
    const { runtime } = bootCountyG2({ withLife: true });
    const founder = adultIds(runtime)[0]!;
    (runtime.state.world.agents[founder] as { balance: number }).balance = 1_000_000;
    (runtime.state.world.agents[founder] as { locationId: string | null }).locationId =
      'county-home-6';

    // 1. Omitting amountYuan returns clear guidance naming `amountYuan` (NOT `invalid-number:initialCapital`).
    const missingCap = invokeAi(runtime, founder, 'ai.business', {
      act: 'found',
      firmId: '王记豆腐坊',
      note: 'county-home-6',
      industryTag: 'food-processing',
    }) as AiToolErr;
    expect(missingCap.ok).toBe(false);
    expect(missingCap.error).not.toContain('initialCapital');
    expect(missingCap.message).toContain('amount_yuan');

    // 2. Founding at shared home skips claiming shared residence, infers `food-processing` from `industryTag`/name, and enables `set_line`.
    const founded = invokeAi(runtime, founder, 'ai.business', {
      act: 'found',
      firmId: '王记豆腐坊',
      note: 'county-home-6',
      amountYuan: 1000,
      industryTag: 'food-processing',
    }) as AiToolOk;
    expect(founded.ok).toBe(true);
    const tofuFirm = Object.values(runtime.state.world.enterprises).find(
      (e) => e.ownerAgentId === founder && e.name === '王记豆腐坊',
    )!;
    expect(tofuFirm).toBeDefined();
    expect(tofuFirm.industryTag).toBe('food-processing');
    expect(tofuFirm.placeId).toBeUndefined();

    const lineRes = invokeAi(runtime, founder, 'ai.business', {
      act: 'set_line',
      firmId: tofuFirm.enterpriseId,
      target: 'make-tofu',
    }) as AiToolOk;
    expect(lineRes.ok).toBe(true);
    expect(runtime.state.world.enterprises[tofuFirm.enterpriseId]!.productionRecipeId).toBe(
      'make-tofu',
    );

    // 3. Even an untagged startup with neutral name ("老张新工坊") can see all recipes and bind `industryTag` via first `set_line`.
    const untaggedFounded = invokeAi(runtime, founder, 'ai.business', {
      act: 'found',
      firmId: '老张新工坊',
      amountYuan: 1000,
    }) as AiToolOk;
    expect(untaggedFounded.ok).toBe(true);
    const neutralFirm = Object.values(runtime.state.world.enterprises).find(
      (e) => e.ownerAgentId === founder && e.name === '老张新工坊',
    )!;
    expect(neutralFirm).toBeDefined();
    expect(neutralFirm.industryTag).toBeUndefined();

    const bizQuery = invokeAi(runtime, founder, 'ai.query', {
      topic: 'business',
      scope: 'mine',
    }) as AiToolOk<{
      firms: readonly {
        enterprise_id: string;
        available_recipes: readonly { recipe_id: string }[];
      }[];
    }>;
    const neutralRow = bizQuery.data.firms.find(
      (f) => f.enterprise_id === neutralFirm.enterpriseId,
    )!;
    expect(neutralRow.available_recipes.length).toBeGreaterThan(0);

    const bindRes = invokeAi(runtime, founder, 'ai.business', {
      act: 'set_line',
      firmId: neutralFirm.enterpriseId,
      target: 'make-tofu',
    }) as AiToolOk;
    expect(bindRes.ok).toBe(true);
    expect(runtime.state.world.enterprises[neutralFirm.enterpriseId]!.industryTag).toBe(
      'food-processing',
    );
    expect(runtime.state.world.enterprises[neutralFirm.enterpriseId]!.productionRecipeId).toBe(
      'make-tofu',
    );
  });

  test('Task C (#147, #178, #182, #189, #199): order_confirm splits seller/buyer/in-transit diagnostics and respond routes order refs', () => {
    const { runtime } = bootCountyG2({ withLife: true });
    const [sellerId, buyerId] = adultIds(runtime);
    const seller = sellerId!;
    const buyer = buyerId!;
    const now = runtime.state.world.clock.now;

    // Seed seller stock and buyer cash, publish offer, buy remote escrow order (status: paid).
    (runtime.state.world.agents[seller]!.inventory as Record<string, number>)['猪肉'] = 2;
    (runtime.state.world.agents[buyer] as { balance: number }).balance = 50_000;
    const offerEv = invokeAi(runtime, seller, 'ai.trade', {
      act: 'sell',
      item: '猪肉',
      quantity: 2,
      priceYuan: 20,
      note: '远程邮寄',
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

    const buyRes = invokeAi(runtime, buyer, 'ai.trade', {
      act: 'buy',
      item: offerId,
      quantity: 1,
    }) as AiToolOk;
    expect(buyRes.ok).toBe(true);
    const orderId = Object.values(runtime.state.world.residentCommerce!.orders).find(
      (o) => o.buyerId === buyer && o.sellerId === seller,
    )!.id;
    expect(runtime.state.world.residentCommerce!.orders[orderId]!.status).toBe('paid');

    // 1. Buyer calling order_confirm while still `paid` gets wait-for-seller-delivery (not buyer-delivered-required).
    const buyerEarly = invokeAi(runtime, buyer, 'ai.trade', {
      act: 'order_confirm',
      item: orderId,
    }) as AiToolErr;
    expect(buyerEarly.ok).toBe(false);
    expect(buyerEarly.error).toContain('wait-for-seller-delivery');
    expect(buyerEarly.message).toContain('尚未发货');

    // 2. Seller calling respond_agreement( ref_id= orderId, answer= 'confirm' ) delivers the paid order cleanly.
    const sellerRespond = invokeAi(runtime, seller, 'ai.respond', {
      ref: orderId,
      answer: 'confirm',
    }) as AiToolOk;
    expect(sellerRespond.ok).toBe(true);
    expect(runtime.state.world.residentCommerce!.orders[orderId]!.status).toBe('delivered');

    // 3. Seller calling order_confirm after delivering gets wait-for-buyer-confirm naming buyer.
    const sellerAfter = invokeAi(runtime, seller, 'ai.trade', {
      act: 'order_confirm',
      item: orderId,
    }) as AiToolErr;
    expect(sellerAfter.ok).toBe(false);
    expect(sellerAfter.error).toBe('wait-for-buyer-confirm');
    expect(sellerAfter.message).toContain('已发货成功');
    expect(sellerAfter.message).toContain(buyer);

    // 4. Buyer calling respond_agreement( ref_id= orderId, answer= 'confirm' ) confirms and releases escrow.
    const buyerConfirm = invokeAi(runtime, buyer, 'ai.respond', {
      ref: orderId,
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
    const shippedErr = invokeAi(runtime, buyer, 'ai.trade', {
      act: 'order_confirm',
      item: orderShippedId,
    }) as AiToolErr;
    expect(shippedErr.ok).toBe(false);
    expect(shippedErr.error).toBe('order-parcel-in-transit');
    expect(shippedErr.message).toContain(parcelId);
  });

  test('Task D (#153, #181, #192, #195, #201, #202): home cooking eat/consume + own-offer hint + absent speaker label in dynamic brief', () => {
    const { runtime } = bootCountyG2({ withLife: true });
    const [cookId] = adultIds(runtime);
    const cook = cookId!;
    const agent = runtime.state.world.agents[cook]!;
    const homeId = agent.residenceLocationId ?? 'county-home-5';
    (agent as { residenceLocationId: string | null }).residenceLocationId = homeId;
    (agent as { locationId: string | null }).locationId = 'county-mill';
    (agent.physiology as { satiety: number }).satiety = 30;
    (agent.inventory as Record<string, number>)['面粉'] = 5;

    // 1. Outside home: cooking `煮面条` or eating raw `面粉` guides resident home cleanly.
    const awayCook = invokeAi(runtime, cook, 'ai.live', {
      act: 'eat',
      target: '煮面条',
    }) as AiToolErr;
    expect(awayCook.ok).toBe(false);
    expect(awayCook.next).toContain(homeId);

    const awayFlour = invokeAi(runtime, cook, 'ai.live', {
      act: 'eat',
      target: '面粉',
    }) as AiToolErr;
    expect(awayFlour.ok).toBe(false);
    expect(awayFlour.error).toBe('raw-ingredient-cook-at-home');
    expect(awayFlour.next).toContain(homeId);

    const awayConsumeFlour = invokeAi(runtime, cook, 'ai.live', {
      act: 'consume',
      target: '面粉',
    }) as AiToolErr;
    expect(awayConsumeFlour.ok).toBe(false);
    expect(awayConsumeFlour.error).toBe('raw-ingredient-cook-at-home');
    expect(awayConsumeFlour.next).toContain(homeId);

    // 2. At home: `eat_or_use(item= "煮面条")` cooks `面粉` conservatively!
    (agent as { locationId: string | null }).locationId = homeId;
    const satietyBefore = agent.physiology.satiety;
    const homeCookRes = invokeAi(runtime, cook, 'ai.live', {
      act: 'eat',
      target: '煮面条',
    }) as AiToolOk;
    expect(homeCookRes.ok).toBe(true);
    expect(runtime.state.world.agents[cook]!.inventory['面粉']).toBe(4);
    expect(runtime.state.world.agents[cook]!.physiology.satiety).toBeGreaterThan(satietyBefore);
    expect((homeCookRes.effects ?? []).join(' ')).toContain('在家用 面粉');

    // At home: `eat_or_use(item= "面粉")` also transparently cooks instead of failing `not a final good`.
    const homeConsumeRes = invokeAi(runtime, cook, 'ai.live', {
      act: 'consume',
      target: '面粉',
    }) as AiToolOk;
    expect(homeConsumeRes.ok).toBe(true);
    expect(runtime.state.world.agents[cook]!.inventory['面粉']).toBe(3);

    // 3. Dynamic wake brief marks absent in-person speaker as （已离开） and notes unread DM.
    const brief = layoutResidentBrief({
      mode: 'wake',
      context: {
        toolSet: 'ai-native',
        simulationTime: 285_300_000,
        wakeReason: 'interrupt:in-person:speaker:ctv2-r089:spk-deadbeef',
        replyWake: { speakerId: 'ctv2-r089', maxSteps: 3 },
        personCards: [{ id: 'ctv2-r089', name: '黄永强', why: ['woke-you'], facts: [] }],
        nearbyPeople: { items: [], total: 0 },
        inbox: {
          items: [
            {
              id: 'msg-1',
              senderId: 'ctv2-r089',
              preview: '我先走了，私信联系',
              sentAt: 285_200_000,
            },
          ],
        },
        stakesFeed: { since: 285_000_000, items: [] },
      },
    });
    expect(brief.text).toContain('黄永强（ctv2-r089）当面对你说了话（已离开，另发有私信）');
    expect(brief.text).toContain('对方已离开，此刻不在你身边');
    expect(brief.text).toContain('私信：黄永强');
  });
});
