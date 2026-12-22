/**
 * Item 142 regression suite: first-principles root fixes for lr44 wave 3 pure-local Qwen4 feedback
 * (#123, #124, #126, #127, #130, #132, #136).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import {
  clinicOnCallRoster,
  clinicStaffOnDuty,
  type WorldCommandPolicies,
} from '@aivilization/world';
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
  const dir = mkdtempSync(join(tmpdir(), 'item142-'));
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

describe('Item 142: lr44 wave 3 pure-local Qwen4 feedback roots', () => {
  test('Task A (#136): retail supermarket employee clocks in cleanly with omitted/place/firm/self target and money stays conserved', () => {
    const { runtime } = bootCountyG2({ withLife: true });
    const supermarket = runtime.state.world.enterprises['supermarket']!;
    const employeeId = supermarket.employeeAgentIds[0]!;
    const ownerId = supermarket.ownerAgentId;

    // Away from store: placeId / own actorId must NOT be misread as recipeId; returns clear workplace go hint.
    (runtime.state.world.agents[employeeId] as { locationId: string | null }).locationId =
      'county-home-7';
    for (const target of ['county-supermarket', employeeId, '惠民超市']) {
      const awayRes = invokeAi(runtime, employeeId, 'work_shift', {
        action: 'start',
        recipe_id: target,
        firm_id: 'county-supermarket',
      }) as AiToolErr;
      expect(awayRes.ok).toBe(false);
      expect(awayRes.error).not.toContain('unknown-recipe');
      expect(awayRes.error).toContain('actual-initial-workplace-required');
      expect(awayRes.next).toContain('go_to(destination="county-supermarket")');
    }

    // At the supermarket: employee starts retail labor with any workplace/self/firm reference.
    (runtime.state.world.agents[employeeId] as { locationId: string | null }).locationId =
      'county-supermarket';
    const moneyBefore = runtime.state.world.moneySupply;
    const atStoreRes = invokeAi(runtime, employeeId, 'work_shift', {
      action: 'start',
      recipe_id: 'county-supermarket',
      firm_id: 'county-supermarket',
      hours: 2,
    });
    expect(atStoreRes.ok, JSON.stringify(atStoreRes)).toBe(true);
    expect(runtime.state.world.residentLabor?.process.activeByActor[employeeId]).toBeDefined();
    expect(runtime.state.world.moneySupply).toBe(moneyBefore);

    // Non-payroll owner at retail store still receives owner-specific retail guidance (not employee instruction).
    (runtime.state.world.agents[ownerId] as { locationId: string | null }).locationId =
      'county-supermarket';
    const ownerRes = invokeAi(runtime, ownerId, 'work_shift', {
      action: 'start',
      recipe_id: 'supermarket',
      hours: 2,
    }) as AiToolErr;
    expect(ownerRes.ok).toBe(false);
    expect(ownerRes.error).toContain('owner-work-makes-a-recipe');
    expect(ownerRes.next).toContain('set_shop_policy(');
    expect(ownerRes.next).toContain('受雇店员仍可到店直接调用 work_shift(action="start")');
  });

  test('Task A (#126): public-post worker mid-transit after go() gets in-transit-to before not-at-public-workplace', () => {
    const { runtime } = bootCountyG2({ withLife: true });
    const teacher = Object.values(runtime.state.world.agents).find((a) => a.job === '教师')!;
    (teacher as { locationId: string | null }).locationId = 'county-mill';

    const goRes = invokeAi(runtime, teacher.agentId, 'go_to', {
      destination: 'county-middle',
      mode: 'auto',
    });
    expect(goRes.ok, JSON.stringify(goRes)).toBe(true);

    const workRes = invokeAi(runtime, teacher.agentId, 'work_shift', {
      action: 'start',
      hours: 4,
    }) as AiToolErr;
    expect(workRes.ok).toBe(false);
    expect(workRes.error).toBe('in-transit-to:county-middle');
    expect(workRes.next).toContain('wait');
  });

  test('Task B (#123, #124, #127): clinic stays open on rotating on-call duty while staff exist, closes when all staff leave, and OTC medicine recovers health transparently', () => {
    const { runtime, manifest } = bootCountyG2({ withLife: true });
    const clinicTerms = (manifest.worldPolicies as WorldCommandPolicies).seeDoctor!.clinic!;
    const clinicId = 'county-clinic';

    // Move all clinic staff home (asleep / off-desk) -> physical on-duty is 0, but establishment roster > 0.
    const clinicStaff = Object.values(runtime.state.world.agents).filter(
      (a) => a.job !== null && clinicTerms.staffOccupations.includes(a.job),
    );
    expect(clinicStaff.length).toBeGreaterThan(0);
    for (const s of clinicStaff) {
      (s as { locationId: string | null }).locationId = 'county-home-4';
    }
    expect(clinicStaffOnDuty(runtime.state.world, clinicId, clinicTerms)).toEqual([]);
    expect(clinicOnCallRoster(runtime.state.world, clinicId, clinicTerms).length).toBe(
      clinicStaff.length,
    );

    const patient = Object.values(runtime.state.world.agents).find(
      (a) =>
        !clinicTerms.staffOccupations.includes(a.job ?? '') &&
        runtime.state.residents[a.agentId]?.deceased === undefined &&
        legalCapacityOf(runtime.state, a.agentId) === 'full',
    )!;
    (patient as { locationId: string | null }).locationId = clinicId;
    (patient.physiology as { health: number }).health = 72;
    (patient.inventory as Record<string, number>)['药品'] = 2;

    // Seed an active illness on the patient to verify honest medicine receipt.
    const now = runtime.state.world.clock.now;
    (runtime.state.world as { moodByAgent?: Record<string, unknown> }).moodByAgent = {
      ...(runtime.state.world.moodByAgent ?? {}),
      [patient.agentId]: {
        mood: 45,
        stress: 60,
        moodSettledAt: now,
        recentLaborMs: 0,
        laborBuckets: [],
        illness: {
          id: 'ill-test-1',
          startedAt: now,
          trigger: 'stress',
          severity: 0.5,
          healthDecayPerSecond: 0.0001,
          recoverAtMs: now + 36 * 3_600_000,
        },
      },
    };

    // OTC medicine recovers bounded health and truthfully tells resident whether illness still needs a doctor.
    const medRes = invokeAi(runtime, patient.agentId, 'eat_or_use', {
      item: '药品',
      quantity: 1,
    }) as AiToolOk;
    expect(medRes.ok, JSON.stringify(medRes)).toBe(true);
    expect(runtime.state.world.agents[patient.agentId]!.physiology.health).toBe(82);
    expect(medRes.effects?.join('\n') ?? '').toContain('健康 72 → 82');
    expect(medRes.effects?.join('\n') ?? '').toContain('health_or_study(action="doctor")');

    // Clinic on-call duty admits the patient and conserves money supply.
    const moneyBefore = runtime.state.world.moneySupply;
    const docRes = invokeAi(runtime, patient.agentId, 'health_or_study', {
      action: 'doctor',
      hours: 1,
    });
    expect(docRes.ok, JSON.stringify(docRes)).toBe(true);
    expect(runtime.state.world.moneySupply).toBe(moneyBefore);
    expect(runtime.state.world.moodByAgent?.[patient.agentId]?.illness).toBeUndefined();

    // When all doctors and nurses resign/leave payroll, clinic closes truthfully with `see-doctor-no-staff-on-duty`.
    const { runtime: emptyRuntime, manifest: emptyManifest } = bootCountyG2({ withLife: true });
    const emptyClinicTerms = (emptyManifest.worldPolicies as WorldCommandPolicies).seeDoctor!
      .clinic!;
    for (const s of Object.values(emptyRuntime.state.world.agents)) {
      if (s.job !== null && emptyClinicTerms.staffOccupations.includes(s.job)) {
        (s as { job: string | null }).job = null;
      }
    }
    const p2 = Object.values(emptyRuntime.state.world.agents).find(
      (a) =>
        emptyRuntime.state.residents[a.agentId]?.deceased === undefined &&
        legalCapacityOf(emptyRuntime.state, a.agentId) === 'full',
    )!;
    (p2 as { locationId: string | null }).locationId = clinicId;
    const closedRes = invokeAi(emptyRuntime, p2.agentId, 'health_or_study', {
      action: 'doctor',
      hours: 1,
    }) as AiToolErr;
    expect(closedRes.ok).toBe(false);
    expect(closedRes.error).toBe('see-doctor-no-staff-on-duty');
  });

  test('Task C (#130): live.study returns real school candidates when away or given unknown school name, and accepts current school target', () => {
    const { runtime } = bootCountyG2({ withLife: true });
    const student = Object.values(runtime.state.world.agents).find(
      (a) =>
        runtime.state.residents[a.agentId]?.deceased === undefined &&
        legalCapacityOf(runtime.state, a.agentId) === 'full',
    )!;
    (student as { locationId: string | null }).locationId = 'county-home-6';

    const wrongRes = invokeAi(runtime, student.agentId, 'health_or_study', {
      action: 'study',
      venue_id: 'primary-school',
    }) as AiToolErr;
    expect(wrongRes.ok).toBe(false);
    expect(wrongRes.message).toContain('primary-school');
    expect(wrongRes.next).toContain('go_to(destination=');
    expect((wrongRes.candidates ?? []).length).toBeGreaterThan(0);
    expect((wrongRes.candidates ?? []).map((c) => c.id)).toContain('county-school');

    // Moving to school then immediately calling study reports in-transit instead of opaque location error.
    expect(invokeAi(runtime, student.agentId, 'go_to', { destination: 'county-school' }).ok).toBe(
      true,
    );
    const transitRes = invokeAi(runtime, student.agentId, 'health_or_study', {
      action: 'study',
      venue_id: 'county-school',
    }) as AiToolErr;
    expect(transitRes.ok).toBe(false);
    expect(transitRes.error).toBe('in-transit-to:county-school');

    // Once physically at school, calling study with target=county-school succeeds cleanly.
    const { runtime: runtime2 } = bootCountyG2({ withLife: true });
    const s2 = Object.values(runtime2.state.world.agents).find(
      (a) =>
        runtime2.state.residents[a.agentId]?.deceased === undefined &&
        legalCapacityOf(runtime2.state, a.agentId) === 'full' &&
        runtime2.state.world.agents[a.agentId]!.balance >= 10_000,
    )!;
    (s2 as { locationId: string | null }).locationId = 'county-school';
    const okStudy = invokeAi(runtime2, s2.agentId, 'health_or_study', {
      action: 'study',
      venue_id: 'county-school',
      hours: 1,
    });
    expect(okStudy.ok, JSON.stringify(okStudy)).toBe(true);
  });

  test('Task D (#132): agreement deed obligation A*.1 never misroutes to service:unknown-order and supports creditor complete->confirm', () => {
    const { runtime } = bootCountyG2({ withLife: true });
    const agents = Object.values(runtime.state.world.agents).filter(
      (a) =>
        runtime.state.residents[a.agentId]?.deceased === undefined &&
        legalCapacityOf(runtime.state, a.agentId) === 'full' &&
        !Object.values(runtime.state.world.enterprises).some(
          (e) => e.ownerAgentId === a.agentId || e.employeeAgentIds.includes(a.agentId),
        ) &&
        !(
          a.job !== null &&
          Object.hasOwn(runtime.state.world.publicLabor?.configuration.occupationWages ?? {}, a.job)
        ),
    );
    const employer = agents[0]!;
    const worker = agents[1]!;

    // Propose and accept a temporary trial-work deed agreement with money leg.
    const proposeRes = invokeAi(runtime, employer.agentId, 'propose_agreement', {
      to_person: worker.agentId,
      template: 'hire',
      text: '镇食堂临时杂工试工一天',
      task: '洗碗择菜试工一天',
      daily_wage_yuan: 150,
      due_time: '第 2 天 16:00',
    }) as AiToolOk;
    expect(proposeRes.ok, JSON.stringify(proposeRes)).toBe(true);
    const agId = Object.keys(runtime.state.agreements!.agreements).at(-1)!;
    const acceptRes = invokeAi(runtime, worker.agentId, 'respond_agreement', {
      ref_id: agId,
      answer: 'accept',
    });
    expect(acceptRes.ok, JSON.stringify(acceptRes)).toBe(true);

    const deedOb = Object.values(runtime.state.agreements!.obligations).find(
      (o) => o.source.id === agId && o.content.kind === 'deed',
    )!;
    expect(deedOb).toBeDefined();

    // Debtor calling respond(start/complete) gets role-aware deed guidance instead of service:unknown-order.
    const startRes = invokeAi(runtime, worker.agentId, 'respond_agreement', {
      ref_id: deedOb.id,
      answer: 'start',
    }) as AiToolErr;
    expect(startRes.ok).toBe(false);
    expect(startRes.error).not.toContain('service:unknown-order');
    expect(startRes.error).toBe('agreement-deed-requires-creditor-confirm');
    expect(startRes.next).toContain(`respond_agreement(ref_id="${deedOb.id}", answer="confirm")`);

    // Unattached worker calling live(work, target=A*.1) gets deed guidance instead of current-public-employment-required.
    const liveDeedRes = invokeAi(runtime, worker.agentId, 'work_shift', {
      action: 'start',
      recipe_id: deedOb.id,
    }) as AiToolErr;
    expect(liveDeedRes.ok).toBe(false);
    expect(liveDeedRes.error).toBe('agreement-deed-not-formal-employment');
    expect(liveDeedRes.next).toContain(
      `respond_agreement(ref_id="${deedOb.id}", answer="confirm")`,
    );

    // Creditor calling respond(ref=deedOb.id, answer="complete") cleanly routes to obligations.release confirm.
    const moneyBefore = runtime.state.world.moneySupply;
    const confirmRes = invokeAi(runtime, employer.agentId, 'respond_agreement', {
      ref_id: deedOb.id,
      answer: 'complete',
    });
    expect(confirmRes.ok, JSON.stringify(confirmRes)).toBe(true);
    expect(runtime.state.agreements!.obligations[deedOb.id]?.status).toBe('fulfilled');
    expect(runtime.state.world.moneySupply).toBe(moneyBefore);
  });
});
