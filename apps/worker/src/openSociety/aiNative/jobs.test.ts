/** Getting a job, leaving it, and who may take which. */
import { netOpenJobSlots } from '@aivilization/enterprise';
import { hasActiveFormalEmployment } from '@aivilization/world';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { ageDaysOf, legalCapacityOf } from '../lifeCourse/legalCapacity';
import { MIN_CALM_FREE_ACTIVITY_MS } from '../roundSchedule';
import {
  adultsOf,
  bootTown,
  callTool,
  closeTowns,
  giveCash,
  moveTo,
} from '../testFixtures/townForTools';
import { openEnterpriseJobCandidates } from './executors/shared';
import type { AiToolErr, AiToolOk } from './selfHeal';

afterEach(closeTowns);

describe('jobs', () => {
  test('the jobs listed are really open, and only those one may take', () => {
    const { runtime } = bootTown({ withLife: true });
    const supermarket = runtime.state.world.enterprises['supermarket']!;
    expect(supermarket.jobPosting?.openSlots).toBe(supermarket.employeeAgentIds.length);
    expect(netOpenJobSlots(supermarket)).toBe(0);

    // Pick an unemployed adult resident and check open jobs view hides all full firms.
    const unemployed = Object.values(runtime.state.world.agents).find(
      (a) =>
        a.job === null &&
        runtime.state.residents[a.agentId]?.gone === undefined &&
        legalCapacityOf(runtime.state, a.agentId) === 'full' &&
        !Object.values(runtime.state.world.enterprises).some(
          (e) => e.ownerAgentId === a.agentId || e.employeeAgentIds.includes(a.agentId),
        ),
    )!;
    const jobsRes = callTool(runtime, unemployed.agentId, 'query_table', {
      topic: 'jobs',
      scope: 'open',
    });
    expect(jobsRes.ok).toBe(true);
    const jobsData = (jobsRes as AiToolOk).data as {
      enterprise_jobs: { enterprise_id: string; open_slots: number }[];
    };
    expect(jobsData.enterprise_jobs.every((j) => j.open_slots > 0)).toBe(true);
    expect(jobsData.enterprise_jobs.some((j) => j.enterprise_id === 'supermarket')).toBe(false);

    // A full shop takes nobody in, though its owner, where they can be reached, may be asked.
    callTool(runtime, unemployed.agentId, 'job_employment', {
      action: 'apply',
      firm_id: 'supermarket',
    });
    expect(runtime.state.world.enterprises['supermarket']!.employeeAgentIds).not.toContain(
      unemployed.agentId,
    );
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
    const openNow = callTool(runtime, unemployed.agentId, 'query_table', {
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
      const minorJobs = callTool(runtime, workingMinor, 'query_table', {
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

  test('a posting asks for so many more people', () => {
    const { runtime } = bootTown({ withLife: true });
    const waterWorks = runtime.state.world.enterprises['water-works']!;
    const owner = waterWorks.ownerAgentId;
    const empCount = waterWorks.employeeAgentIds.length;

    const postRes = callTool(runtime, owner, 'job_employment', {
      action: 'post_job',
      firm_id: 'water-works',
      open_slots: 1,
      daily_wage_yuan: 168,
    });
    expect(postRes.ok).toBe(true);
    const updated = runtime.state.world.enterprises['water-works']!;
    expect(updated.jobPosting?.openSlots).toBe(empCount + 1);
    expect(netOpenJobSlots(updated)).toBe(1);

    const jobsView = callTool(runtime, owner, 'query_table', {
      topic: 'jobs',
      filter: 'water-works',
    }) as AiToolOk;
    const row = (
      jobsView.data as { enterprise_jobs: { enterprise_id: string; open_slots: number }[] }
    ).enterprise_jobs.find((j) => j.enterprise_id === 'water-works');
    expect(row?.open_slots).toBe(1);

    // Minor browsing `scope: 'open'` does not see heavy-work enterprises as applyable.
    const heavyFirm = Object.values(runtime.state.world.enterprises).find((e) =>
      (runtime.state.childhood?.work.heavyOccupations ?? []).includes(e.occupationName),
    );
    const minor = Object.keys(runtime.state.world.agents).find((id) => {
      const lc = runtime.state.lifeCourse?.residents[id];
      const work = runtime.state.childhood?.work;
      if (lc === undefined || work === undefined) return false;
      const ageDays = (runtime.state.world.clock.now - lc.bornAtMs) / 86_400_000;
      return ageDays >= work.minAgeDays && ageDays < work.lightWorkUntilAgeDays;
    });
    if (heavyFirm !== undefined && minor !== undefined) {
      const openMinorJobs = callTool(runtime, minor, 'query_table', {
        topic: 'jobs',
        scope: 'open',
      }) as AiToolOk;
      const openRows = (openMinorJobs.data as { enterpriseJobs: { enterpriseId: string }[] })
        .enterpriseJobs;
      expect(openRows.some((j) => j.enterpriseId === heavyFirm.enterpriseId)).toBe(false);

      const applyHeavy = callTool(runtime, minor, 'job_employment', {
        action: 'apply',
        firm_id: heavyFirm.enterpriseId,
      }) as AiToolErr;
      expect(applyHeavy.ok).toBe(false);
      expect(applyHeavy.error).toBe('light-work-only');
    }
  });

  test('who signed for a job has it when the other side signs, asleep or not', () => {
    const { runtime } = bootTown({ withLife: true });
    const world = () => runtime.state.world;
    const { enterpriseId, ownerAgentId: owner } = world().enterprises['supermarket']!;
    const worker = adultsOf(runtime, [owner]).find(
      (id) =>
        world().agents[id]!.job === null &&
        !hasActiveFormalEmployment(world(), id) &&
        !Object.values(world().enterprises).some((one) => one.ownerAgentId === id),
    )!;
    moveTo(runtime, worker, world().enterprises[enterpriseId]!.placeId!);
    moveTo(runtime, owner, world().enterprises[enterpriseId]!.placeId!);
    const asked = callTool(runtime, worker, 'job_employment', {
      action: 'apply',
      firm_id: enterpriseId,
      daily_wage_yuan: 150,
    });
    expect(asked, JSON.stringify(asked)).toMatchObject({ ok: true });
    const offer = Object.values(runtime.state.agreements!.agreements).find(
      (one) => one.proposerId === worker && one.status === 'open',
    )!;
    expect(callTool(runtime, worker, 'sleep_or_rest', { action: 'sleep', hours: 6 }).ok).toBe(true);
    expect(world().activityTimeByAgent[worker]!.availableAt).toBeGreaterThan(world().clock.now);
    const signed = callTool(runtime, owner, 'respond_agreement', {
      ref_id: offer.id,
      answer: 'accept',
    });
    expect(signed, JSON.stringify(signed)).toMatchObject({ ok: true });
    expect(world().enterprises[enterpriseId]!.employeeAgentIds).toContain(worker);
  });

  test('a founder with a title and no job can hand it back', () => {
    const { runtime } = bootTown({ count: 150 });
    const gym = runtime.state.world.enterprises['gym']!;
    const ownerId = gym.ownerAgentId;
    expect(gym.employeeAgentIds).not.toContain(ownerId);
    expect(runtime.state.world.agents[ownerId]!.job).toBe('球馆管理员');
    expect(hasActiveFormalEmployment(runtime.state.world, ownerId)).toBe(false);

    // Owner can clear the orphaned owner-only title by leaving.
    const left = callTool(runtime, ownerId, 'job_employment', { action: 'leave' });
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
        e.ownerAgentId !== owner2,
    )!;
    const opened = callTool(runtime, hiringFirm.ownerAgentId, 'job_employment', {
      action: 'post_job',
      firm_id: hiringFirm.enterpriseId,
      open_slots: 1,
      daily_wage_yuan: 150,
    });
    expect(opened.ok).toBe(true);
    const applied = callTool(runtime, owner2, 'job_employment', {
      action: 'apply',
      firm_id: hiringFirm.enterpriseId,
    });
    expect(applied.ok, applied.ok ? undefined : applied.error).toBe(true);
    expect(runtime.state.world.enterprises[hiringFirm.enterpriseId]!.employeeAgentIds).toContain(
      owner2,
    );
    expect(hasActiveFormalEmployment(runtime.state.world, owner2)).toBe(true);
  });

  test('a minor sees the light work open to them, and only that', () => {
    const { runtime } = bootTown({ count: 150, withLife: true });
    const residents = Object.keys(runtime.state.world.agents).filter(
      (id) => runtime.state.residents[id]?.gone === undefined,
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
    const childOpen = callTool(runtime, child!, 'query_table', { topic: 'jobs', scope: 'open' });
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
    const childAll = callTool(runtime, child!, 'query_table', { topic: 'jobs', scope: 'all' });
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
      const adultOpen = callTool(runtime, adult, 'query_table', { topic: 'jobs', scope: 'open' });
      expect(adultOpen.ok).toBe(true);
      const adultGigs = (
        adultOpen as AiToolOk<{ delivery_gigs: { id: string; reward_yuan: number }[] }>
      ).data.delivery_gigs;
      // Adult is the recipient of parcel-paid in this fixture, so test with a separate adult rider.
      const rider = residents.find(
        (id) => id !== adult && legalCapacityOf(runtime.state, id) === 'full',
      )!;
      const riderOpen = callTool(runtime, rider, 'query_table', { topic: 'jobs', scope: 'open' });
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
      const teenOpen = callTool(runtime, teen, 'query_table', { topic: 'jobs', scope: 'open' });
      const teenGigs = (
        teenOpen as AiToolOk<{ delivery_gigs: { id: string; can_accept: boolean }[] }>
      ).data.delivery_gigs;
      expect(teenGigs.some((g) => g.id === 'parcel-paid' && g.can_accept)).toBe(true);
      expect((teenOpen as AiToolOk<{ outwork_jobs: unknown[] }>).data.outwork_jobs).toEqual([]);
    }
  });

  test('at 16 one may join a shop and work; below, study', () => {
    const { runtime } = bootTown({ count: 150, seed: 'shift-left-item155' });
    const allAgents = Object.keys(runtime.state.world.agents).sort();
    const teenId = allAgents.find((id) => {
      const age = ageDaysOf(runtime.state, id);
      return age !== undefined && age >= 16 * 365 && age < 18 * 365;
    })!;
    const childId = allAgents.find((id) => {
      const age = ageDaysOf(runtime.state, id);
      return (
        age !== undefined &&
        age >= 6 * 365 &&
        age < 16 * 365 &&
        legalCapacityOf(runtime.state, id) === 'everyday'
      );
    })!;
    expect(legalCapacityOf(runtime.state, teenId)).toBe('everyday-and-work');
    expect(legalCapacityOf(runtime.state, childId)).toBe('everyday');

    const heavyOccs = new Set(runtime.state.childhood?.work.heavyOccupations ?? []);
    const lightFirm = Object.values(runtime.state.world.enterprises).find(
      (e) => e.status === 'active' && !heavyOccs.has(e.occupationName),
    )!;
    Object.assign(runtime.state.world, {
      enterprises: {
        ...runtime.state.world.enterprises,
        [lightFirm.enterpriseId]: {
          ...lightFirm,
          jobPosting: { wageOffer: 12_000, openSlots: lightFirm.employeeAgentIds.length + 2 },
        },
      },
    });

    runtime.beginTurn(childId);
    const childJoin = callTool(runtime, childId, 'job_employment', {
      action: 'apply',
      firm_id: lightFirm.enterpriseId,
    });
    expect(childJoin.ok).toBe(false);
    expect((childJoin as AiToolErr).error).toBe('no-legal-capacity');
    runtime.finishTurn(childId, { summary: 'child-study' });

    // Teen pure free-activity wake enforces calm interval >= 90 minutes.
    runtime.beginTurn(teenId);
    const finished = runtime.finishTurn(teenId, { summary: 'teen-idle' });
    expect(finished.nextWakeAt - finished.startedAt).toBeGreaterThanOrEqual(
      MIN_CALM_FREE_ACTIVITY_MS,
    );

    // Teen can apply and join the non-hazardous local firm.
    runtime.beginTurn(teenId);
    const teenJoin = callTool(runtime, teenId, 'job_employment', {
      action: 'apply',
      firm_id: lightFirm.enterpriseId,
    });
    expect(teenJoin.ok, teenJoin.ok ? undefined : JSON.stringify(teenJoin)).toBe(true);
    expect(hasActiveFormalEmployment(runtime.state.world, teenId)).toBe(true);

    // Teen study defaults to 3h (10800s) block when quantity is omitted.
    const school = Object.values(runtime.state.world.locations).find(
      (l) => l.kind === 'education',
    )!;
    moveTo(runtime, teenId, school.locationId);
    giveCash(runtime, teenId, 50_000);
    const studied = callTool(runtime, teenId, 'health_or_study', { action: 'study' });
    expect(studied.ok, studied.ok ? undefined : JSON.stringify(studied)).toBe(true);
    const actTime = runtime.state.world.activityTimeByAgent[teenId];
    expect(actTime?.activity).toBe('education');
    expect(actTime!.availableAt - runtime.state.world.clock.now).toBe(10_800_000);
    runtime.finishTurn(teenId, { summary: 'teen-study' });
  });
});
