/**
 * Item 138 regression suite: first-principles root fixes for lr44 resident feedback Top 5 and
 * lr42 calm-autopilot zero-trigger blockers.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { netOpenJobSlots } from '@aivilization/enterprise';
import { hasOwnedEbike } from '@aivilization/world';
import { createTownManifest, townLifeFeatures } from '../runProfile';
import { legalCapacityOf } from '../lifeCourse/legalCapacity';
import { OpenSocietyRuntime } from '../runtime';
import { residentStakes } from '../stakes/residentStakes';
import { openEnterpriseJobCandidates } from './executors/shared';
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
  const dir = mkdtempSync(join(tmpdir(), 'item138-'));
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

describe('Item 138: lr44 resident feedback Top 5 & lr42 autopilot roots', () => {
  test('#1 query(jobs) and apply_job candidates reuse netOpenJobSlots (0 fake vacancies, minor light-work-only)', () => {
    const { runtime } = bootCountyG2({ withLife: true });
    const supermarket = runtime.state.world.enterprises['supermarket']!;
    expect(supermarket.jobPosting?.openSlots).toBe(supermarket.employeeAgentIds.length);
    expect(netOpenJobSlots(supermarket)).toBe(0);

    // Pick an unemployed adult resident and check open jobs view hides all full firms.
    const unemployed = Object.values(runtime.state.world.agents).find(
      (a) =>
        a.job === null &&
        runtime.state.residents[a.agentId]?.deceased === undefined &&
        legalCapacityOf(runtime.state, a.agentId) === 'full' &&
        !Object.values(runtime.state.world.enterprises).some(
          (e) => e.ownerAgentId === a.agentId || e.employeeAgentIds.includes(a.agentId),
        ),
    )!;
    const jobsRes = invokeAi(runtime, unemployed.agentId, 'query_table', {
      topic: 'jobs',
      scope: 'open',
    });
    expect(jobsRes.ok).toBe(true);
    const jobsData = (jobsRes as AiToolOk).data as {
      enterprise_jobs: { enterprise_id: string; open_slots: number }[];
    };
    expect(jobsData.enterprise_jobs.every((j) => j.open_slots > 0)).toBe(true);
    expect(jobsData.enterprise_jobs.some((j) => j.enterprise_id === 'supermarket')).toBe(false);

    // Applying to full supermarket returns zero fake candidates (none with 0 net slots).
    const applyRes = invokeAi(runtime, unemployed.agentId, 'job_employment', {
      action: 'apply',
      firm_id: 'supermarket',
    });
    expect(applyRes.ok).toBe(false);
    expect(openEnterpriseJobCandidates(runtime.state, unemployed.agentId)).toEqual([]);

    // When a firm truly has `openSlots === employeeAgentIds.length + 1`, netOpenJobSlots is 1.
    const mutableSuper = runtime.state.world.enterprises['supermarket'] as {
      jobPosting?: { openSlots: number; wageOffer: number; postedAt?: number };
    };
    const origPosting = mutableSuper.jobPosting!;
    mutableSuper.jobPosting = {
      ...origPosting,
      openSlots: supermarket.employeeAgentIds.length + 1,
    };
    expect(netOpenJobSlots(runtime.state.world.enterprises['supermarket']!)).toBe(1);
    const openNow = invokeAi(runtime, unemployed.agentId, 'query_table', {
      topic: 'jobs',
      scope: 'open',
    }) as AiToolOk;
    const ejNow = (
      openNow.data as { enterprise_jobs: { enterprise_id: string; open_slots: number }[] }
    ).enterprise_jobs;
    expect(ejNow.find((j) => j.enterprise_id === 'supermarket')?.open_slots).toBe(1);
    expect(
      openEnterpriseJobCandidates(runtime.state, unemployed.agentId).map((c) => c.id),
    ).toContain('supermarket');
    mutableSuper.jobPosting = origPosting;

    // Minor working-age resident sees heavy occupation flagged `eligible: false, reason: 'light-work-only'`.
    const heavyFirm = Object.values(runtime.state.world.enterprises).find((e) =>
      (runtime.state.childhood?.work.heavyOccupations ?? []).includes(e.occupationName),
    );
    const workingMinor = Object.keys(runtime.state.world.agents).find((id) => {
      const lc = runtime.state.lifeCourse?.residents[id];
      const work = runtime.state.childhood?.work;
      if (lc === undefined || work === undefined) return false;
      const ageDays = (runtime.state.world.clock.now - lc.bornAtMs) / 86_400_000;
      return ageDays >= work.minAgeDays && ageDays < work.lightWorkUntilAgeDays;
    });
    if (heavyFirm !== undefined && workingMinor !== undefined) {
      const minorJobs = invokeAi(runtime, workingMinor, 'query_table', {
        topic: 'jobs',
        filter: heavyFirm.enterpriseId,
      }) as AiToolOk;
      const row = (
        minorJobs.data as {
          enterpriseJobs: { enterpriseId: string; eligible: boolean; reason?: string }[];
        }
      ).enterpriseJobs.find((j) => j.enterpriseId === heavyFirm.enterpriseId);
      expect(row?.eligible).toBe(false);
      expect(row?.reason).toBe('light-work-only');
    }
  });

  test('#2 set_policy shelves existing warehouse stock immediately and AI-Native stakes omit legacy 「组织」', () => {
    const { runtime, manifest } = bootCountyG2({ withLife: true });
    const shop = Object.values(runtime.state.world.enterprises).find(
      (e) =>
        e.industryTag === 'retail' &&
        Object.entries(e.inventory).some(([, qty]) => Math.floor(qty) >= 2),
    )!;
    const [sku, qty] = Object.entries(shop.inventory).find(([, q]) => Math.floor(q) >= 2)!;
    const owner = shop.ownerAgentId;

    // Ensure stakes text for AI-Native has zero legacy 「组织」 references.
    const stakesPolicy = manifest.policy.stakesFeed;
    if (stakesPolicy !== undefined) {
      const stakes = residentStakes(
        runtime.state,
        manifest,
        owner,
        stakesPolicy,
        manifest.worldPolicies,
      );
      expect(stakes.lines.some((line) => line.text.includes('「组织」'))).toBe(false);
    }

    const moneyBefore = runtime.state.world.moneySupply;
    const targetShelf = Math.min(5, Math.floor(qty));
    const policyRes = invokeAi(runtime, owner, 'set_shop_policy', {
      firm_id: shop.enterpriseId,
      auto_restock: true,
      prefer_local: true,
      cash_reserve_yuan: 0,
      skus: [
        {
          commodity: sku,
          retail_price_yuan: 12,
          target_shelf: targetShelf,
          target_stock: targetShelf,
        },
      ],
    });
    expect(policyRes.ok, JSON.stringify(policyRes)).toBe(true);
    expect(runtime.state.world.moneySupply).toBe(moneyBefore);

    const shelves = Object.values(runtime.state.world.residentCommerce?.offers ?? {}).filter(
      (o) =>
        o.active &&
        o.counter === true &&
        o.sellerAccount?.kind === 'enterprise' &&
        o.sellerAccount.id === shop.enterpriseId &&
        o.commodity === sku,
    );
    expect(shelves.length).toBeGreaterThanOrEqual(1);
    const totalShelf = shelves.reduce((sum, o) => sum + (o.shelf ?? 0), 0);
    expect(totalShelf).toBeGreaterThanOrEqual(targetShelf);
    expect(
      Math.floor(runtime.state.world.enterprises[shop.enterpriseId]!.inventory[sku] ?? 0) +
        totalShelf,
    ).toBe(Math.floor(qty));
  });

  test('#3 public-post nurse (ctv2-r056) works normally with target="镇卫生院" and gets clear hint when away', () => {
    const { runtime } = bootCountyG2({ withLife: true });
    const nurseId = 'ctv2-r056';
    expect(runtime.state.world.agents[nurseId]?.job).toBe('护士');
    expect(runtime.state.world.agents[nurseId]?.locationId).toBe('county-clinic');

    const workRes = invokeAi(runtime, nurseId, 'work_shift', {
      action: 'start',
      recipe_id: '镇卫生院',
      hours: 2,
    });
    expect(workRes.ok, JSON.stringify(workRes)).toBe(true);

    // Move nurse away and ensure clear `not-at-public-workplace` guidance is returned.
    const { runtime: runtime2 } = bootCountyG2({ withLife: true });
    const mutableAgent = runtime2.state.world.agents[nurseId] as { locationId: string | null };
    mutableAgent.locationId = 'county-home-8';
    const awayRes = invokeAi(runtime2, nurseId, 'work_shift', {
      action: 'start',
      recipe_id: '镇卫生院',
      hours: 2,
    });
    expect(awayRes.ok).toBe(false);
    expect((awayRes as AiToolErr).error).toBe('not-at-public-workplace');
    expect((awayRes as AiToolErr).next).toContain('county-clinic');
  });

  test('#4 co-located say(talk) routes face-to-face via nearby.speak without no-contact and contact_exchange is truthful', () => {
    // Nearby ON (live county-g2 with townLifeFeatures): co-located say(talk) bypasses remote contact gate.
    const { runtime } = bootCountyG2({ withLife: true });
    const a = 'ctv2-r078';
    const b = 'ctv2-r073';
    (runtime.state.world.agents[b] as { locationId: string | null }).locationId =
      runtime.state.world.agents[a]!.locationId;
    const speakRes = invokeAi(runtime, a, 'speak_or_post', {
      kind: 'talk',
      to_person: b,
      text: '你好，就在你面前聊',
    });
    expect(speakRes.ok, JSON.stringify(speakRes)).toBe(true);

    const exchangeRes = invokeAi(runtime, a, 'speak_or_post', {
      kind: 'contact_exchange',
      to_person: b,
      text: '交换名片',
    });
    expect(exchangeRes.ok, JSON.stringify(exchangeRes)).toBe(true);
    expect(JSON.stringify(exchangeRes)).toContain('对方也给你之后');
  });

  test('#5 resident who bought an ebike into inventory can ride immediately via go(how="ebike")', () => {
    const { runtime } = bootCountyG2({ withLife: true });
    const terms = runtime.state.ebikes!;
    const buyer =
      Object.values(runtime.state.world.agents).find(
        (a) =>
          legalCapacityOf(runtime.state, a.agentId) === 'full' &&
          !(a.durableGoods ?? []).some((lot) => lot.commodityName === terms.commodity) &&
          a.locationId === 'county-appliance',
      ) ??
      Object.values(runtime.state.world.agents).find(
        (a) =>
          legalCapacityOf(runtime.state, a.agentId) === 'full' &&
          !(a.durableGoods ?? []).some((lot) => lot.commodityName === terms.commodity),
      )!;
    (buyer as { locationId: string | null }).locationId = 'county-appliance';
    expect(hasOwnedEbike(buyer, terms.commodity, runtime.state.world.clock.now)).toBe(false);

    // Simulate freshly purchased ebike sitting in personal inventory.
    (buyer.inventory as Record<string, number>)[terms.commodity] = 1;
    expect(hasOwnedEbike(buyer, terms.commodity, runtime.state.world.clock.now)).toBe(true);

    const goRes = invokeAi(runtime, buyer.agentId, 'go_to', {
      destination: 'county-clinic',
      mode: 'ebike',
    });
    expect(goRes.ok, JSON.stringify(goRes)).toBe(true);
  });

  test('#6 habit(set) activates draft routines immediately, confirm is idempotent, and unreadMessageIds clear on query/finishTurn', () => {
    const { runtime } = bootCountyG2({ withLife: true });
    const actor = 'ctv2-r056';
    const setRes = invokeAi(runtime, actor, 'manage_habit', {
      action: 'set',
      kind: 'eat',
      item: '大米',
      below_threshold: 45,
    });
    expect(setRes.ok, JSON.stringify(setRes)).toBe(true);
    const activeEat = (runtime.state.residents[actor]?.routines ?? []).find(
      (r) => r.spec.kind === 'eat' && r.status === 'active',
    );
    expect(activeEat).toBeDefined();

    // Confirming an already-active habit is idempotent.
    const confirmRes = invokeAi(runtime, actor, 'manage_habit', {
      action: 'confirm',
      habit_id: activeEat!.id,
    });
    expect(confirmRes.ok, JSON.stringify(confirmRes)).toBe(true);

    // Force a draft routine, then update it via habit(set) -> must become active immediately.
    const mutableResident = runtime.state.residents[actor] as unknown as {
      routines: { id: string; status: string; revision: number; spec: { kind: string } }[];
    };
    const draft = mutableResident.routines.find((r) => r.id === activeEat!.id)!;
    draft.status = 'draft';
    const reactivated = invokeAi(runtime, actor, 'manage_habit', {
      action: 'set',
      kind: 'eat',
      item: '大米',
      below_threshold: 50,
    });
    expect(reactivated.ok, JSON.stringify(reactivated)).toBe(true);
    expect(
      runtime.state.residents[actor]?.routines?.find((r) => r.id === activeEat!.id)?.status,
    ).toBe('active');

    // Unread message clearing via ai.query_table( topic= 'messages' ).
    const msgId = 'msg-test-read-1';
    (
      runtime.state.information.messages as Record<
        string,
        { id: string; senderId: string; recipientId: string; content: string; sentAt: number }
      >
    )[msgId] = {
      id: msgId,
      senderId: 'ctv2-r073',
      recipientId: actor,
      content: '测试已读清零',
      sentAt: runtime.state.world.clock.now,
    };
    (runtime.state.residents[actor] as unknown as { unreadMessageIds: string[] }).unreadMessageIds =
      [msgId];
    const qMsgs = invokeAi(runtime, actor, 'query_table', { topic: 'messages' });
    expect(qMsgs.ok).toBe(true);
    expect(runtime.state.residents[actor]?.unreadMessageIds).toEqual([]);

    // Unread message clearing on finishTurn (clears delivered <= turn.startedAt, keeps newer).
    const oldMsg = 'msg-old-delivered';
    const newMsg = 'msg-arrived-midturn';
    runtime.beginTurn(actor);
    const turnStartedAt =
      runtime.state.turns[runtime.state.residents[actor]!.activeTurnId!]!.startedAt;
    const msgs = runtime.state.information.messages as Record<
      string,
      { id: string; senderId: string; recipientId: string; content: string; sentAt: number }
    >;
    msgs[oldMsg] = {
      id: oldMsg,
      senderId: 'ctv2-r073',
      recipientId: actor,
      content: '醒前消息',
      sentAt: turnStartedAt,
    };
    msgs[newMsg] = {
      id: newMsg,
      senderId: 'ctv2-r073',
      recipientId: actor,
      content: '回合中新消息',
      sentAt: turnStartedAt + 1_000,
    };
    (runtime.state.residents[actor] as unknown as { unreadMessageIds: string[] }).unreadMessageIds =
      [oldMsg, newMsg];
    runtime.finishTurn(actor, { summary: 'done', status: 'completed' });
    expect(runtime.state.residents[actor]?.unreadMessageIds).toEqual([newMsg]);
  });
});
