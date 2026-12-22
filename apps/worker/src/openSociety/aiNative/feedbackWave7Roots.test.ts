/**
 * Item 150 regression suite: first-principles root fixes for lr44 Day 5–6 deadlocks
 * (#216, #220, #224, #225, #226, #229, #230, #231, #232, #233, #235, #236, #238).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { asLocationId, createEventEnvelope } from '@aivilization/sim-core';
import {
  applyWorldEvent,
  hasActiveFormalEmployment,
  unplacedStartupFallbackPlace,
} from '@aivilization/world';
import { ageDaysOf, legalCapacityOf } from '../lifeCourse/legalCapacity';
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
  const dir = mkdtempSync(join(tmpdir(), 'item150-'));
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

function moveAgentTo(runtime: OpenSocietyRuntime, agentId: string, locationId: string) {
  const agent = runtime.state.world.agents[agentId]!;
  if (agent.locationId === locationId) return;
  const ev = createEventEnvelope({
    id: reqId('relocate'),
    simulationId: runtime.manifest.simulationId,
    sequence: runtime.state.worldSequence + 1,
    occurredAt: runtime.state.world.clock.now,
    type: 'AgentLocationChanged',
    payload: {
      agentId: agent.agentId,
      previousLocationId: agent.locationId,
      nextLocationId: asLocationId(locationId),
      reason: 'item150-test-fixture',
    },
  });
  const nextWorld = applyWorldEvent(runtime.state.world, ev);
  Object.assign(runtime.state, { world: nextWorld, worldSequence: ev.sequence });
}

function grantItem(
  runtime: OpenSocietyRuntime,
  agentId: string,
  itemName: string,
  quantity: number,
) {
  const ev = createEventEnvelope({
    id: reqId('grant'),
    simulationId: runtime.manifest.simulationId,
    sequence: runtime.state.worldSequence + 1,
    occurredAt: runtime.state.world.clock.now,
    type: 'InventoryChanged',
    payload: {
      agentId: runtime.state.world.agents[agentId]!.agentId,
      itemName,
      delta: quantity,
      reason: 'item150-test-fixture',
    },
  });
  const nextWorld = applyWorldEvent(runtime.state.world, ev);
  Object.assign(runtime.state, { world: nextWorld, worldSequence: ev.sequence });
}

function grantEnterpriseItem(
  runtime: OpenSocietyRuntime,
  enterpriseId: string,
  itemName: string,
  quantity: number,
) {
  const ent = runtime.state.world.enterprises[enterpriseId]!;
  const ev = createEventEnvelope({
    id: reqId('ent-grant'),
    simulationId: runtime.manifest.simulationId,
    sequence: runtime.state.worldSequence + 1,
    occurredAt: runtime.state.world.clock.now,
    type: 'EnterprisePurchased' as never,
    payload: {} as never,
  });
  void ev;
  const updated = {
    ...runtime.state.world.enterprises,
    [enterpriseId]: {
      ...ent,
      inventory: {
        ...ent.inventory,
        [itemName]: (ent.inventory[itemName] ?? 0) + quantity,
      },
    },
  };
  Object.assign(runtime.state.world, { enterprises: updated });
}

function grantCash(runtime: OpenSocietyRuntime, agentId: string, cents: number) {
  const a = runtime.state.world.agents[agentId]!;
  Object.assign(runtime.state.world, {
    agents: {
      ...runtime.state.world.agents,
      [agentId]: { ...a, balance: a.balance + cents },
    },
    moneySupply: runtime.state.world.moneySupply + cents,
  });
}

describe('Item 150 (lr44 Day 5–6 Wave 7 root fixes)', () => {
  test('A.1: unplaced startup firm allows clocking in at owner residence and binding a free workplace via set_policy/set_line', () => {
    const { runtime } = bootCountyG2({ count: 150 });
    const adults = adultIds(runtime);
    const owner = adults.find((id) => {
      const a = runtime.state.world.agents[id]!;
      return (
        a.residenceLocationId !== null &&
        !Object.values(runtime.state.world.enterprises).some((e) => e.ownerAgentId === id)
      );
    })!;
    const worker = adults.find(
      (id) =>
        id !== owner &&
        !hasActiveFormalEmployment(runtime.state.world, id) &&
        !Object.values(runtime.state.world.enterprises).some((e) => e.ownerAgentId === id),
    )!;
    const homeId = runtime.state.world.agents[owner]!.residenceLocationId!;
    grantCash(runtime, owner, 500_000);
    moveAgentTo(runtime, owner, homeId);

    // Founding at shared residential courtyard creates an unplaced micro-enterprise (`placeId: undefined`).
    const founded = invokeAi(runtime, owner, 'manage_enterprise', {
      action: 'found',
      firm_name: '明辉小卖部',
      amount_yuan: 2000,
      max_employees: 2,
      industry_tag: 'retail',
    });
    expect(founded.ok).toBe(true);
    const firm = Object.values(runtime.state.world.enterprises).find(
      (e) => e.ownerAgentId === owner && e.name === '明辉小卖部',
    )!;
    expect(firm.placeId).toBeUndefined();
    expect(unplacedStartupFallbackPlace(runtime.state.world, firm.enterpriseId)).toBe(homeId);

    const post = invokeAi(runtime, owner, 'manage_enterprise', {
      action: 'post_job',
      firm_id: firm.enterpriseId,
      open_slots: 1,
      daily_wage_yuan: 120,
    });
    expect(post.ok).toBe(true);

    const joined = invokeAi(runtime, worker, 'job_employment', {
      action: 'apply',
      firm_id: firm.enterpriseId,
    });
    expect(joined.ok).toBe(true);

    // query(business, scope='mine') exposes effectiveWorkplaceId even while placeId is null.
    const qBiz = invokeAi(runtime, worker, 'query_table', { topic: 'business', scope: 'mine' });
    expect(qBiz.ok).toBe(true);
    const bizRow = ((qBiz as AiToolOk<{ firms: Record<string, unknown>[] }>).data.firms ?? []).find(
      (f) => f.enterprise_id === firm.enterpriseId,
    );
    expect(bizRow?.place_id).toBeNull();
    expect(bizRow?.effective_workplace_id).toBe(homeId);

    // Employee clocks in cleanly at the owner's registered residence without claiming exclusive placeId.
    moveAgentTo(runtime, worker, homeId);
    const worked = invokeAi(runtime, worker, 'work_shift', { action: 'start', hours: 2 });
    expect(worked.ok, worked.ok ? undefined : worked.error).toBe(true);
    expect(runtime.state.world.enterprises[firm.enterpriseId]!.placeId).toBeUndefined();

    // Owner can later bind an unoccupied `work`-affinity location via set_policy.
    const occupied = new Set(
      Object.values(runtime.state.world.enterprises)
        .filter((e) => e.status !== 'closed' && e.placeId !== undefined)
        .map((e) => e.placeId!),
    );
    const freeShop = Object.values(runtime.state.world.locations).find(
      (l) => l.activityAffinities.includes('work') && !occupied.has(l.locationId),
    );
    if (freeShop !== undefined) {
      const bound = invokeAi(runtime, owner, 'set_shop_policy', {
        firm_id: firm.enterpriseId,
        place_id: freeShop.locationId,
        auto_restock: true,
      });
      expect(bound.ok, bound.ok ? undefined : bound.error).toBe(true);
      expect(runtime.state.world.enterprises[firm.enterpriseId]!.placeId).toBe(freeShop.locationId);
    }

    // Reject binding a place already held by another active firm.
    const otherFirm = Object.values(runtime.state.world.enterprises).find(
      (e) =>
        e.status === 'active' && e.enterpriseId !== firm.enterpriseId && e.placeId !== undefined,
    )!;
    const conflict = invokeAi(runtime, owner, 'set_shop_policy', {
      firm_id: firm.enterpriseId,
      place_id: otherFirm.placeId!,
      auto_restock: true,
    });
    expect(conflict.ok).toBe(false);
  });

  test('A.2: founding owner with non-employee job title escapes leave/apply_job triple deadlock cleanly', () => {
    const { runtime } = bootCountyG2({ count: 150 });
    const gym = runtime.state.world.enterprises['gym']!;
    const ownerId = gym.ownerAgentId;
    expect(gym.employeeAgentIds).not.toContain(ownerId);
    expect(runtime.state.world.agents[ownerId]!.job).toBe('球馆管理员');
    expect(hasActiveFormalEmployment(runtime.state.world, ownerId)).toBe(false);

    // Owner can clear the orphaned owner-only title by leaving.
    const left = invokeAi(runtime, ownerId, 'job_employment', { action: 'leave' });
    expect(left.ok, left.ok ? undefined : left.error).toBe(true);
    expect(runtime.state.world.agents[ownerId]!.job).toBeNull();

    // Even before clearing, a second owner with an orphan title is NOT blocked from apply_job.
    const barber = runtime.state.world.enterprises['barber']!;
    const owner2 = barber.ownerAgentId;
    expect(barber.employeeAgentIds).not.toContain(owner2);
    expect(runtime.state.world.agents[owner2]!.job).not.toBeNull();
    expect(hasActiveFormalEmployment(runtime.state.world, owner2)).toBe(false);

    const hiringFirm = Object.values(runtime.state.world.enterprises).find(
      (e) =>
        e.status === 'active' &&
        e.enterpriseId !== barber.enterpriseId &&
        e.ownerAgentId !== owner2 &&
        e.employeeAgentIds.length < e.maxEmployees,
    )!;
    const opened = invokeAi(runtime, hiringFirm.ownerAgentId, 'manage_enterprise', {
      action: 'post_job',
      firm_id: hiringFirm.enterpriseId,
      open_slots: 1,
      daily_wage_yuan: 150,
    });
    expect(opened.ok).toBe(true);
    const applied = invokeAi(runtime, owner2, 'job_employment', {
      action: 'apply',
      firm_id: hiringFirm.enterpriseId,
    });
    expect(applied.ok, applied.ok ? undefined : applied.error).toBe(true);
    expect(runtime.state.world.enterprises[hiringFirm.enterpriseId]!.employeeAgentIds).toContain(
      owner2,
    );
    expect(hasActiveFormalEmployment(runtime.state.world, owner2)).toBe(true);
  });

  test('A.3: 180min assemble-appliance reports exact proficiency-adjusted minimum duration and succeeds when shift >= effective time', () => {
    const { runtime } = bootCountyG2({ count: 150 });
    const adults = adultIds(runtime);
    const founder = adults.find(
      (id) => !Object.values(runtime.state.world.enterprises).some((e) => e.ownerAgentId === id),
    )!;
    grantCash(runtime, founder, 1_000_000);
    const occupied = new Set(
      Object.values(runtime.state.world.enterprises)
        .filter((e) => e.status !== 'closed' && e.placeId !== undefined)
        .map((e) => e.placeId!),
    );
    const site =
      Object.values(runtime.state.world.locations).find(
        (l) => l.activityAffinities.includes('work') && !occupied.has(l.locationId),
      )?.locationId ?? runtime.state.world.agents[founder]!.residenceLocationId!;
    moveAgentTo(runtime, founder, site);

    const founded = invokeAi(runtime, founder, 'manage_enterprise', {
      action: 'found',
      firm_name: '林氏贸易行',
      amount_yuan: 5000,
      max_employees: 2,
      industry_tag: 'machinery',
    });
    expect(founded.ok).toBe(true);
    const firm = Object.values(runtime.state.world.enterprises).find(
      (e) => e.ownerAgentId === founder && e.name === '林氏贸易行',
    )!;

    const line = invokeAi(runtime, founder, 'manage_enterprise', {
      action: 'set_line',
      firm_id: firm.enterpriseId,
      recipe_id: 'assemble-appliance',
    });
    expect(line.ok, line.ok ? undefined : line.error).toBe(true);

    // Supply ample inputs for assemble-appliance.
    for (const [good, qty] of [
      ['五金件', 40],
      ['电', 80],
      ['包装耗材', 5],
      ['店铺租金', 5],
      ['运输服务', 10],
      ['工具', 2],
    ] as const) {
      grantEnterpriseItem(runtime, firm.enterpriseId, good, qty);
    }

    // Newcomer (70% proficiency) takes ceil(180 / 0.7) = 258m (~4.3h); 3h shift is refused directly
    // as factory-shift-too-short (NOT mislabeled as firm-lacks-inputs) with exact actionable guidance.
    const shortRes = invokeAi(runtime, founder, 'work_shift', {
      action: 'start',
      recipe_id: 'assemble-appliance',
      firm_id: firm.enterpriseId,
      hours: 3,
    });
    expect(shortRes.ok).toBe(false);
    if (!shortRes.ok) {
      expect(shortRes.error).toContain('factory-shift-too-short');
      expect(shortRes.error).not.toContain('firm-lacks-inputs');
      expect(shortRes.message).toContain('258');
      expect(shortRes.message).toContain('70%');
      expect(shortRes.next).toContain('hours=4.5');
    }

    // A 5h shift satisfies effectiveWorkMs (~4.29h) and starts cleanly.
    const longRes = invokeAi(runtime, founder, 'work_shift', {
      action: 'start',
      recipe_id: 'assemble-appliance',
      firm_id: firm.enterpriseId,
      hours: 5,
    });
    expect(longRes.ok, longRes.ok ? undefined : longRes.error).toBe(true);
  });

  test('B: minors see accurate jobs/deliveryGigs eligibility and 16–17 light work can deliver while <16 cannot', () => {
    const { runtime } = bootCountyG2({ count: 150, withLife: true });
    const residents = Object.keys(runtime.state.world.agents).filter(
      (id) => runtime.state.residents[id]?.deceased === undefined,
    );
    const child = residents.find((id) => legalCapacityOf(runtime.state, id) === 'everyday');
    const teen = residents.find((id) => legalCapacityOf(runtime.state, id) === 'everyday-and-work');
    const adult = residents.find((id) => legalCapacityOf(runtime.state, id) === 'full')!;
    expect(child).toBeDefined();

    // Seed an open parcel gig with bountyHeld = 500 cents and an unfunded parcel with bountyHeld = 0.
    const origin = runtime.state.world.agents[adult]!.locationId ?? 'county-market';
    const dest = Object.keys(runtime.state.world.locations).find((l) => l !== origin)!;
    const now = runtime.state.world.clock.now;
    const logistics = runtime.state.world.residentLogistics;
    if (logistics !== undefined) {
      Object.assign(runtime.state.world, {
        residentLogistics: {
          ...logistics,
          parcels: {
            ...logistics.parcels,
            'parcel-paid': {
              id: 'parcel-paid',
              senderId: adult,
              recipientId: adult,
              commodity: '大米',
              quantity: 1,
              originId: origin,
              destinationId: dest,
              tier: 'standard',
              status: 'sent',
              sentAt: now - 3_600_000,
              arrivesAt: now - 60_000,
              holdUntil: now + 86_400_000,
              returnsAt: now + 172_800_000,
              fee: 500,
              bountyHeld: 500,
              revision: 1,
            },
            'parcel-free': {
              id: 'parcel-free',
              senderId: adult,
              recipientId: adult,
              commodity: '挂面',
              quantity: 1,
              originId: origin,
              destinationId: dest,
              tier: 'standard',
              status: 'sent',
              sentAt: now - 3_600_000,
              arrivesAt: now - 60_000,
              holdUntil: now + 86_400_000,
              returnsAt: now + 172_800_000,
              fee: 0,
              bountyHeld: 0,
              revision: 1,
            },
          },
        },
      });
    }

    // <16 minor browsing scope="open": NO outworkJobs and NO misleading deliveryGigs.
    const childOpen = invokeAi(runtime, child!, 'query_table', { topic: 'jobs', scope: 'open' });
    expect(childOpen.ok).toBe(true);
    const childOpenData = (
      childOpen as AiToolOk<{
        outwork_jobs: unknown[];
        delivery_gigs: { id: string; action_hint: string; can_accept: boolean }[];
      }>
    ).data;
    expect(childOpenData.outwork_jobs).toEqual([]);
    expect(childOpenData.delivery_gigs).toEqual([]);

    // <16 minor browsing scope="all": ineligible gigs are marked clearly and omit online_deliver action_hint.
    const childAll = invokeAi(runtime, child!, 'query_table', { topic: 'jobs', scope: 'all' });
    expect(childAll.ok).toBe(true);
    const childAllGigs = (
      childAll as AiToolOk<{
        delivery_gigs: {
          id: string;
          can_accept: boolean;
          eligible?: boolean;
          reason?: string;
          action_hint: string;
        }[];
      }>
    ).data.delivery_gigs;
    if (logistics !== undefined) {
      const paidRow = childAllGigs.find((g) => g.id === 'parcel-paid')!;
      expect(paidRow.can_accept).toBe(false);
      expect(paidRow.eligible).toBe(false);
      expect(paidRow.reason).toBe('no-legal-capacity');
      expect(paidRow.action_hint).not.toContain('online_deliver');
    }

    // Adult browsing scope="open": only funded gigs are advertised (0-yuan parcel-free omitted).
    if (logistics !== undefined) {
      const adultOpen = invokeAi(runtime, adult, 'query_table', { topic: 'jobs', scope: 'open' });
      expect(adultOpen.ok).toBe(true);
      const adultGigs = (
        adultOpen as AiToolOk<{ delivery_gigs: { id: string; reward_yuan: number }[] }>
      ).data.delivery_gigs;
      // Adult is the recipient of parcel-paid in this fixture, so test with a separate adult rider.
      const rider = residents.find(
        (id) => id !== adult && legalCapacityOf(runtime.state, id) === 'full',
      )!;
      const riderOpen = invokeAi(runtime, rider, 'query_table', { topic: 'jobs', scope: 'open' });
      const riderGigs = (
        riderOpen as AiToolOk<{ delivery_gigs: { id: string; reward_yuan: number }[] }>
      ).data.delivery_gigs;
      expect(riderGigs.some((g) => g.id === 'parcel-paid' && g.reward_yuan === 5)).toBe(true);
      expect(riderGigs.some((g) => g.id === 'parcel-free')).toBe(false);
      expect(adultGigs.every((g) => g.id !== 'parcel-free' || g.reward_yuan === 0)).toBe(true);
    }

    // 16–17 working-stage minor: allowed to accept delivery gigs (if present in this seed).
    if (teen !== undefined && logistics !== undefined) {
      expect((ageDaysOf(runtime.state, teen) ?? 0) >= 16 * 365).toBe(true);
      const teenOpen = invokeAi(runtime, teen, 'query_table', { topic: 'jobs', scope: 'open' });
      const teenGigs = (
        teenOpen as AiToolOk<{ delivery_gigs: { id: string; can_accept: boolean }[] }>
      ).data.delivery_gigs;
      expect(teenGigs.some((g) => g.id === 'parcel-paid' && g.can_accept)).toBe(true);
      expect((teenOpen as AiToolOk<{ outwork_jobs: unknown[] }>).data.outwork_jobs).toEqual([]);
    }
  });

  test('C.1: fractional food tail (0.98) and 6-decimal rounding (0.128359 vs 0.12835899999999986) eat cleanly with proportional satiety', () => {
    const { runtime } = bootCountyG2({ count: 40 });
    const actor = adultIds(runtime)[0]!;
    const homeId = runtime.state.world.agents[actor]!.residenceLocationId!;
    moveAgentTo(runtime, actor, homeId);

    // Lower satiety so recovery is observable, and seed exact fractional tail quantities.
    const a = runtime.state.world.agents[actor]!;
    Object.assign(runtime.state.world, {
      agents: {
        ...runtime.state.world.agents,
        [actor]: {
          ...a,
          physiology: { ...a.physiology, satiety: 30 },
          inventory: {
            ...a.inventory,
            蔬菜: 0.12835899999999986,
            面粉: 0.983469,
          },
        },
      },
    });

    const satBefore = runtime.state.world.agents[actor]!.physiology.satiety;
    const eatRounded = invokeAi(runtime, actor, 'eat_or_use', { item: '蔬菜', quantity: 0.128359 });
    expect(eatRounded.ok, eatRounded.ok ? undefined : eatRounded.error).toBe(true);
    expect(runtime.state.world.agents[actor]!.inventory['蔬菜'] ?? 0).toBe(0);
    const satAfterVeg = runtime.state.world.agents[actor]!.physiology.satiety;
    expect(satAfterVeg).toBeGreaterThan(satBefore);

    // Omit quantity on 0.983469 面粉 at home: eats exact remaining tail instead of failing on default 1.
    const eatTail = invokeAi(runtime, actor, 'eat_or_use', { item: '面粉' });
    expect(eatTail.ok, eatTail.ok ? undefined : eatTail.error).toBe(true);
    expect(runtime.state.world.agents[actor]!.inventory['面粉'] ?? 0).toBe(0);
    expect(runtime.state.world.agents[actor]!.physiology.satiety).toBeGreaterThan(satAfterVeg);
  });

  test('C.2: query(market, scope="mine") shows all own offers with availableNow and trade.sell rejects duplicate over-listed offers', () => {
    const { runtime } = bootCountyG2({ count: 40 });
    const seller = adultIds(runtime)[0]!;
    grantItem(runtime, seller, '工具', 1);

    const first = invokeAi(runtime, seller, 'market_sell', {
      action: 'list',
      commodity: '工具',
      quantity: 1,
      unit_price_yuan: 30,
    });
    expect(first.ok, first.ok ? undefined : first.error).toBe(true);

    // Duplicate sell exceeding real stock (1 in inventory, 1 already listed) is refused with reprice/withdraw hint.
    const dup = invokeAi(runtime, seller, 'market_sell', {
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
    const mine = invokeAi(runtime, seller, 'query_table', { topic: 'market', scope: 'mine' });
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
    grantItem(runtime, seller, '工具', -1);
    const mineZero = invokeAi(runtime, seller, 'query_table', { topic: 'market', scope: 'mine' });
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
