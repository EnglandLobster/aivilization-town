/**
 * Item 144 regression suite: first-principles root fixes for lr44 wave 4 convergence gaps
 * (#137, #138, #139, #140, and supermarket employee role label in authorizedFacts).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { enterpriseRoleLabel } from '@aivilization/enterprise';
import { asAgentId } from '@aivilization/sim-core';
import { legalCapacityOf } from '../lifeCourse/legalCapacity';
import { buildAuthorizedFactProjection } from '../ledger/authorizedFacts';
import { buildSellerReputationIndex } from '../marketReputation/view';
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
  const dir = mkdtempSync(join(tmpdir(), 'item144-'));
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
        runtime.state.residents[id]?.gone === undefined &&
        legalCapacityOf(runtime.state, id) === 'full',
    )
    .sort((a, b) => a.localeCompare(b, 'en'));
}

describe('Item 144: lr44 wave 4 convergence roots', () => {
  test('Task A (#138): live.eat("药品") routes transparently to consume with health recovery and out-of-stock guidance', () => {
    const { runtime } = bootCountyG2({ withLife: true });
    const actorId = adultIds(runtime)[0]!;
    const agent = runtime.state.world.agents[actorId]!;

    // Out of stock: must NOT emit `missing satiety recovery for 药品`.
    (agent.inventory as Record<string, number>)['药品'] = 0;
    const missingRes = invokeAi(runtime, actorId, 'eat_or_use', { item: '药品' }) as AiToolErr;
    expect(missingRes.ok).toBe(false);
    expect(missingRes.error).not.toContain('missing satiety recovery');
    expect(missingRes.next).toContain('药品');
    expect(missingRes.next).toContain('county-clinic');

    // In stock while sick: routes to consume, recovers +10 health, and notes doctor is still needed.
    (agent.inventory as Record<string, number>)['药品'] = 1;
    (agent.physiology as { health: number }).health = 72;
    const now = runtime.state.world.clock.now;
    (runtime.state.world as { moodByAgent?: Record<string, unknown> }).moodByAgent = {
      ...(runtime.state.world.moodByAgent ?? {}),
      [actorId]: {
        mood: 45,
        stress: 60,
        moodSettledAt: now,
        recentLaborMs: 0,
        laborBuckets: [],
        illness: {
          id: 'ill-test-144',
          startedAt: now,
          trigger: 'stress',
          severity: 0.5,
          healthDecayPerSecond: 0.0001,
          recoverAtMs: now + 36 * 3_600_000,
        },
      },
    };

    const eatMedRes = invokeAi(runtime, actorId, 'eat_or_use', { item: '药品' }) as AiToolOk;
    expect(eatMedRes.ok).toBe(true);
    expect(runtime.state.world.agents[actorId]!.physiology.health).toBe(82);
    expect((eatMedRes.effects ?? []).join(' ')).toContain('72 → 82');
    expect((eatMedRes.effects ?? []).join(' ')).toContain('county-clinic');

    // Generic held non-food consumable (`日用品`) also transparently consumes instead of failing eat.
    (runtime.state.world.agents[actorId]!.inventory as Record<string, number>)['日用品'] = 1;
    const eatDailyRes = invokeAi(runtime, actorId, 'eat_or_use', { item: '日用品' }) as AiToolOk;
    expect(eatDailyRes.ok).toBe(true);
  });

  test('Task B (#140): unique colocated same-name disambiguates face-to-face say only; remote & ties stay ambiguous with role details', () => {
    const { runtime } = bootCountyG2({ withLife: true, count: 150 });
    const supermarket = runtime.state.world.enterprises['supermarket']!;
    const clerkId = supermarket.employeeAgentIds[0]!;
    const adults = adultIds(runtime, [clerkId, supermarket.ownerAgentId]);
    const speakerId = adults[0]!;
    const otherSameNameId = adults[1]!;

    // Force an exact duplicate display name via arrivedResidents/manifest snapshot names.
    const dupName = '测试王海燕';
    const manifestResidents = runtime.manifest.residents as unknown as {
      id: string;
      displayName: string;
    }[];
    const rA = manifestResidents.find((r) => r.id === clerkId)!;
    const rB = manifestResidents.find((r) => r.id === otherSameNameId)!;
    rA.displayName = dupName;
    rB.displayName = dupName;

    // Put speaker and clerk at county-hardware; other 王海燕 far away at county-home-7.
    (runtime.state.world.agents[speakerId] as { locationId: string | null }).locationId =
      'county-hardware';
    (runtime.state.world.agents[clerkId] as { locationId: string | null }).locationId =
      'county-hardware';
    (runtime.state.world.agents[otherSameNameId] as { locationId: string | null }).locationId =
      'county-home-7';

    // Face-to-face talk resolves uniquely to the colocated clerk and shows their ID in effects.
    const sayOk = invokeAi(runtime, speakerId, 'speak_or_post', {
      kind: 'talk',
      to_person: dupName,
      text: '你好，就在你对面说。',
    }) as AiToolOk;
    expect(sayOk.ok).toBe(true);
    expect((sayOk.effects ?? []).join(' ')).toContain(clerkId);
    const data = sayOk.data as { readonly recipient_ids?: readonly string[] };
    expect(data.recipient_ids).toEqual([clerkId]);

    // Remote pay MUST NOT guess even when one namesake is standing right here.
    const payErr = invokeAi(runtime, speakerId, 'transfer_pay', {
      to_account: dupName,
      amount_yuan: 5,
    }) as AiToolErr;
    expect(payErr.ok).toBe(false);
    expect(payErr.error).toBe('ambiguous-resident');
    const clerkCand = payErr.candidates?.find((c) => c.id === clerkId);
    expect(clerkCand?.detail).toContain('惠民超市的超市店员');
    expect(clerkCand?.detail).not.toContain('店主');

    // When BOTH namesakes stand in the same room, say MUST stay ambiguous with 同在<地点>.
    (runtime.state.world.agents[otherSameNameId] as { locationId: string | null }).locationId =
      'county-hardware';
    const sayTieErr = invokeAi(runtime, speakerId, 'speak_or_post', {
      kind: 'talk',
      to_person: dupName,
      text: '到底对谁说？',
    }) as AiToolErr;
    expect(sayTieErr.ok).toBe(false);
    expect(sayTieErr.error).toBe('ambiguous-resident');
    expect(sayTieErr.candidates?.every((c) => c.detail?.includes('同在五金作坊') === true)).toBe(
      true,
    );

    // When the colocated namesake is in transit, say MUST NOT blindly hit them.
    (runtime.state.world.agents[otherSameNameId] as { locationId: string | null }).locationId =
      'county-home-7';
    (runtime.state.world as { transitByAgent?: Record<string, unknown> }).transitByAgent = {
      ...(runtime.state.world.transitByAgent ?? {}),
      [clerkId]: {
        agentId: asAgentId(clerkId),
        fromLocationId: 'county-hardware',
        toLocationId: 'county-supermarket',
        routeLocationIds: ['county-hardware', 'county-supermarket'],
        startedAt: runtime.state.world.clock.now,
        arrivesAt: runtime.state.world.clock.now + 300_000,
        mode: 'walk',
        durationSeconds: 300,
        baseTravelDurationSeconds: 300,
        congestionMultiplier: 1,
        spatialPolicyVersion: 'spatial-v1',
      },
    };
    const sayTransitErr = invokeAi(runtime, speakerId, 'speak_or_post', {
      kind: 'talk',
      to_person: dupName,
      text: '你还在路上吗？',
    }) as AiToolErr;
    expect(sayTransitErr.ok).toBe(false);
    expect(sayTransitErr.error).toBe('ambiguous-resident');
  });

  test('Task C (#139): foodOffersHere excludes zero-stock non-counter offers, trade.buy explains sold-out & accepts offerId, and topMovers reports availableNow', () => {
    const { runtime } = bootCountyG2({ withLife: true, count: 150 });
    const noodleShop = runtime.state.world.enterprises['noodle-shop']!;
    const restaurant = runtime.state.world.enterprises['restaurant']!;
    const buyerId = adultIds(runtime, [noodleShop.ownerAgentId, restaurant.ownerAgentId])[0]!;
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
    const eatErr = invokeAi(runtime, buyerId, 'eat_or_use', { item: '一碗面' }) as AiToolErr;
    expect(eatErr.ok).toBe(false);
    expect(eatErr.candidates?.some((c) => c.id === ghostOfferId) ?? false).toBe(false);

    // 2. trade.buy accepting `offerId` directly reports sold-out and recommends live alternative with placeId.
    const buyErr = invokeAi(runtime, buyerId, 'market_buy', {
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

  test('Task D (Item 142 & #137): authorizedFacts distinguishes 店主/股东/店长/店员 and propose notes overlapping open agreements', () => {
    const { runtime, manifest } = bootCountyG2({ withLife: true, count: 150 });
    const supermarket = runtime.state.world.enterprises['supermarket']!;
    const ownerId = supermarket.ownerAgentId;
    const clerkId = supermarket.employeeAgentIds[0]!;
    const managerId = supermarket.employeeAgentIds[1] ?? clerkId;
    const shareholderId = adultIds(runtime, [ownerId, clerkId, managerId])[0]!;

    // Pure role label truth table.
    const firmWithManagerAndShare = {
      ...supermarket,
      ownershipShares: { [ownerId]: 0.9, [shareholderId]: 0.1 },
      operatingPolicy: {
        version: 'enterprise-policy-v1' as const,
        updatedAt: 0,
        updatedBy: ownerId,
        managerIds: [managerId],
        cashReserveCents: 0,
        autoRestock: false,
        buyFrom: 'town-first' as const,
        skus: {},
      },
    };
    expect(enterpriseRoleLabel(firmWithManagerAndShare, ownerId, '店主')).toBe('店主');
    expect(enterpriseRoleLabel(firmWithManagerAndShare, shareholderId, '超市店员')).toBe('股东');
    expect(enterpriseRoleLabel(firmWithManagerAndShare, managerId, '超市店员')).toBe('店长');
    expect(enterpriseRoleLabel(firmWithManagerAndShare, clerkId, '超市店员')).toBe('超市店员');

    // Authorized facts for clerk must label the wage term as what they were hired as (never 店主).
    const clerkFacts = buildAuthorizedFactProjection(runtime.state, manifest, clerkId);
    const clerkWage = clerkFacts.facts.find((f) => f.source.recordKind === 'employment-wage');
    expect(clerkWage?.summary).toContain('工作与工资条款：超市店员');
    expect(clerkWage?.summary).not.toContain('工作与工资条款：店主');

    // Authorized facts for owner hiring wage must say 招聘店员 (never 招聘店主).
    const ownerFacts = buildAuthorizedFactProjection(runtime.state, manifest, ownerId);
    const ownerHiring = ownerFacts.facts.find((f) => f.source.recordKind === 'hiring-wage');
    if (ownerHiring !== undefined) {
      expect(ownerHiring.summary).toContain('店员岗位');
      expect(ownerHiring.summary).not.toContain('店主岗位');
    }

    // Crossing open `hire` proposals stay allowed and carry a factual overlap hint (#137).
    Object.assign(runtime.state.world.agents[shareholderId]!, {
      locationId: runtime.state.world.agents[ownerId]!.locationId,
    });
    const p1 = invokeAi(runtime, ownerId, 'propose_agreement', {
      to_person: shareholderId,
      template: 'hire',
      my_side: 'pay',
      place_id: 'county-restaurant',
      text: '帮忙看店一天',
      task: '看店',
      price_yuan: 150,
      due_time: '第 3 天 12:00',
    }) as AiToolOk;
    expect(p1.ok).toBe(true);
    const a1 = (p1.data as { readonly proposed: string }).proposed;

    const p2 = invokeAi(runtime, shareholderId, 'propose_agreement', {
      to_person: ownerId,
      template: 'hire',
      my_side: 'pay',
      place_id: 'county-restaurant',
      text: '我也提个看店方案',
      task: '看店',
      price_yuan: 160,
      due_time: '第 3 天 12:00',
    }) as AiToolOk;
    expect(p2.ok).toBe(true);
    expect((p2.effects ?? []).join(' ')).toContain(a1);
  });
});
