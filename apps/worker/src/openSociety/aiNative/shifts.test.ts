/** A shift: where, how long, what stops it. */
import { asLocationId } from '@aivilization/sim-core';
import {
  hasActiveFormalEmployment,
  laborEffortBudgetRefusal,
  maxAvailableLaborSeconds,
  unplacedStartupFallbackPlace,
  type WorldCommandPolicies,
} from '@aivilization/world';
import { afterEach, describe, expect, test } from 'vitest';
import { bodySleepForResident } from '../body/bodySleep';
import { legalCapacityOf } from '../lifeCourse/legalCapacity';
import {
  adultsOf,
  bootTown,
  callTool,
  closeTowns,
  giveCash,
  giveFirmGoods,
  giveGoods,
  moveTo,
  reqId,
  setState,
} from '../testFixtures/townForTools';
import type { AiToolErr, AiToolOk } from './selfHeal';

afterEach(closeTowns);

describe('shifts', () => {
  test('a nurse works at the clinic, by its name or by none', () => {
    const { runtime } = bootTown({ withLife: true });
    const nurse = Object.values(runtime.state.world.agents).find((a) => a.job === '护士')!;
    const nurseId = String(nurse.agentId);
    expect(runtime.state.world.agents[nurseId]?.locationId).toBe('county-clinic');

    const workRes = callTool(runtime, nurseId, 'work_shift', {
      action: 'start',
      recipe_id: '镇卫生院',
      hours: 2,
    });
    expect(workRes.ok, JSON.stringify(workRes)).toBe(true);

    // Move nurse away and ensure clear `not-at-public-workplace` guidance is returned.
    const { runtime: runtime2 } = bootTown({ withLife: true });
    const mutableAgent = runtime2.state.world.agents[nurseId] as { locationId: string | null };
    mutableAgent.locationId = 'county-home-8';
    const awayRes = callTool(runtime2, nurseId, 'work_shift', {
      action: 'start',
      recipe_id: '镇卫生院',
      hours: 2,
    });
    expect(awayRes.ok).toBe(false);
    expect((awayRes as AiToolErr).error).toBe('not-at-public-workplace');
    expect((awayRes as AiToolErr).next).toContain('county-clinic');
  });

  test('whoever is on the way hears that first', () => {
    const { runtime } = bootTown({ withLife: true });
    const teacher = Object.values(runtime.state.world.agents).find((a) => a.job === '教师')!;
    (teacher as { locationId: string | null }).locationId = 'county-mill';

    const goRes = callTool(runtime, teacher.agentId, 'go_to', {
      destination: 'county-middle',
      mode: 'auto',
    });
    expect(goRes.ok, JSON.stringify(goRes)).toBe(true);

    const workRes = callTool(runtime, teacher.agentId, 'work_shift', {
      action: 'start',
      hours: 4,
    }) as AiToolErr;
    expect(workRes.ok).toBe(false);
    expect(workRes.error).toBe('in-transit-to:county-middle');
    expect(workRes.next).toContain('wait');
  });

  test('a shop assistant clocks in at the shop; its owner has nothing to produce', () => {
    const { runtime } = bootTown({ withLife: true });
    const supermarket = runtime.state.world.enterprises['supermarket']!;
    const employeeId = supermarket.employeeAgentIds[0]!;
    const ownerId = supermarket.ownerAgentId;

    // Away from store: the shop by its place, its ID or its name, and the way there.
    (runtime.state.world.agents[employeeId] as { locationId: string | null }).locationId =
      'county-home-7';
    for (const target of ['county-supermarket', 'supermarket', supermarket.name]) {
      const awayRes = callTool(runtime, employeeId, 'work_shift', {
        action: 'start',
        firm_id: target,
      }) as AiToolErr;
      expect(awayRes.ok).toBe(false);
      expect(awayRes.error).toContain('workplace-required');
      expect(awayRes.next).toContain('go_to(destination="county-supermarket")');
    }

    // At the supermarket: employee starts retail labor with any workplace/self/firm reference.
    (runtime.state.world.agents[employeeId] as { locationId: string | null }).locationId =
      'county-supermarket';
    const moneyBefore = runtime.state.world.moneySupply;
    const atStoreRes = callTool(runtime, employeeId, 'work_shift', {
      action: 'start',
      firm_id: 'county-supermarket',
      hours: 2,
    });
    expect(atStoreRes.ok, JSON.stringify(atStoreRes)).toBe(true);
    expect(runtime.state.world.residentLabor?.process.activeByActor[employeeId]).toBeDefined();
    expect(runtime.state.world.moneySupply).toBe(moneyBefore);

    // Non-payroll owner at retail store still receives owner-specific retail guidance (not employee instruction).
    (runtime.state.world.agents[ownerId] as { locationId: string | null }).locationId =
      'county-supermarket';
    const ownerRes = callTool(runtime, ownerId, 'work_shift', {
      action: 'start',
      firm_id: 'supermarket',
      hours: 2,
    }) as AiToolErr;
    expect(ownerRes.ok).toBe(false);
    expect(ownerRes.error).toContain('owner-work-makes-a-recipe');
  });

  test('stop ends the work, and sleep leaves a wake its grace', () => {
    const { runtime, manifest } = bootTown({ withLife: true });
    const waterWorks = runtime.state.world.enterprises['water-works']!;
    const owner = waterWorks.ownerAgentId;
    (runtime.state.world.agents[owner] as { locationId: string | null }).locationId =
      waterWorks.placeId ?? null;
    // Start a real work session directly via world.work (not started by a BodyIntent).
    runtime.beginTurn(owner);
    const workStart = runtime.invoke(owner, {
      requestId: reqId('work-start'),
      name: 'world.work',
      arguments: {
        enterpriseId: waterWorks.enterpriseId,
        occupationName: waterWorks.occupationName,
        laborSeconds: 7200,
      },
    });
    expect(workStart.ok, workStart.error).toBe(true);
    expect(runtime.state.world.residentLabor?.process.activeByActor[owner]).toBeDefined();

    // `work_shift(action="stop")` must end the active labor session instead of returning `other-activity`.
    const stopRes = callTool(runtime, owner, 'work_shift', { action: 'stop' });
    expect(stopRes.ok).toBe(true);
    expect(runtime.state.world.residentLabor?.process.activeByActor[owner]).toBeUndefined();

    // Low-energy adult sleeps, wakes explicitly, and bodySleep respects the wake grace window.
    const adult = Object.values(runtime.state.world.agents).find(
      (a) =>
        legalCapacityOf(runtime.state, a.agentId) === 'full' &&
        runtime.state.lifeCourse?.residents[a.agentId]?.brain !== 'none' &&
        a.locationId !== null,
    )!;
    (adult.physiology as { energy: number }).energy = 15;
    const sleepStart = callTool(runtime, adult.agentId, 'sleep_or_rest', {
      action: 'sleep',
      hours: 6,
    });
    expect(sleepStart.ok).toBe(true);
    expect(runtime.state.world.residentRest?.activeByActor[adult.agentId]).toBeDefined();

    const wakeRes = callTool(runtime, adult.agentId, 'sleep_or_rest', { action: 'wake' });
    expect(wakeRes.ok).toBe(true);
    expect(runtime.state.world.residentRest?.activeByActor[adult.agentId]).toBeUndefined();

    // Immediately after explicit wake, bodySleep must NOT force them straight back to sleep!
    const testPolicies: WorldCommandPolicies = {
      satietyRecoveryByCommodity: {},
      maxSatiety: 100,
      wageCalculator: () => 0,
      laborCost: { energyCostPerHour: 0, satietyCostPerHour: 0 },
      criticalThresholds: { energy: 20, health: 20 },
      sleep: { energyRecoveryPerSecond: 0.01, maxEnergy: 100 },
    };
    const immediateAutoSleep = bodySleepForResident({
      state: runtime.state,
      manifest,
      policies: testPolicies,
      residentId: adult.agentId,
      requestId: reqId('auto-sleep-check'),
    });
    expect(immediateAutoSleep).toBeUndefined();
  });

  test('a shift is as long as strength allows, and says so', () => {
    const { runtime } = bootTown({ withLife: true });
    const firm = runtime.state.world.enterprises['supermarket']!;
    const worker = firm.employeeAgentIds[0]!;
    const placeId = firm.placeId!;
    const policies = (
      runtime as unknown as {
        policies(): Parameters<typeof maxAvailableLaborSeconds>[0]['policies'];
      }
    ).policies();

    // Place employee at supermarket with partial energy (32.5 -> ~5h feasible, < 8h).
    setState(runtime, {
      ...runtime.state,
      world: {
        ...runtime.state.world,
        agents: {
          ...runtime.state.world.agents,
          [worker]: {
            ...runtime.state.world.agents[worker]!,
            locationId: placeId as NonNullable<
              (typeof runtime.state.world.agents)[string]
            >['locationId'],
            physiology: { energy: 32.5, satiety: 70, health: 97 },
          },
        },
      },
    });

    const maxSec = maxAvailableLaborSeconds({
      projection: runtime.state.world,
      actorId: worker,
      maxSeconds: 28_800,
      minSeconds: 1800,
      policies,
    });
    expect(maxSec).toBeGreaterThanOrEqual(1800);
    expect(maxSec).toBeLessThan(28_800);
    expect(
      laborEffortBudgetRefusal({
        projection: runtime.state.world,
        actorId: worker,
        laborSeconds: maxSec,
        policies,
      }),
    ).toBeUndefined();
    expect(
      laborEffortBudgetRefusal({
        projection: runtime.state.world,
        actorId: worker,
        laborSeconds: maxSec + 60,
        policies,
      }),
    ).toBe('labor-effort-spent');

    // Query views expose myLaborBudget.
    const jobsView = callTool(runtime, worker, 'query_table', { topic: 'jobs' }) as AiToolOk;
    const jobsBudget = (jobsView.data as { readonly my_labor_budget?: { remaining_hours: number } })
      .my_labor_budget;
    expect(jobsBudget).toBeDefined();
    expect(jobsBudget!.remaining_hours).toBe(Math.round((maxSec / 3600) * 10) / 10);

    // No one works more than 8 hours in a shift.
    const overErr = callTool(runtime, worker, 'work_shift', {
      action: 'start',
      hours: 12,
    }) as AiToolErr;
    expect(overErr.error).toBe('invalid-argument');

    // Standard 8h request auto-fits to remaining feasible hours and succeeds!
    const autoFitRes = callTool(runtime, worker, 'work_shift', {
      action: 'start',
      hours: 8,
    }) as AiToolOk;
    expect(autoFitRes.ok, JSON.stringify(autoFitRes)).toBe(true);
    expect((autoFitRes.effects ?? []).join(' ')).toContain('精力只够这么多');

    // Exhausted resident (< 0.5h remaining) gets clear exhausted message + recovery hint.
    const exhaustedActor = firm.employeeAgentIds.find((id) => id !== worker)!;
    setState(runtime, {
      ...runtime.state,
      world: {
        ...runtime.state.world,
        agents: {
          ...runtime.state.world.agents,
          [exhaustedActor]: {
            ...runtime.state.world.agents[exhaustedActor]!,
            locationId: placeId as NonNullable<
              (typeof runtime.state.world.agents)[string]
            >['locationId'],
            physiology: { energy: 2, satiety: 70, health: 90 },
          },
        },
      },
    });
    const exhErr = callTool(runtime, exhaustedActor, 'work_shift', {
      action: 'start',
      hours: 8,
    }) as AiToolErr;
    expect(exhErr.ok).toBe(false);
    expect(exhErr.error).toBe('labor-effort-spent');
    expect(exhErr.next).toContain('sleep_or_rest(action="sleep")');
  });

  test("a firm without a shop works at its owner's home until it has one", () => {
    const { runtime } = bootTown({ count: 150 });
    const adults = adultsOf(runtime);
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
    giveCash(runtime, owner, 500_000);
    moveTo(runtime, owner, homeId);

    // Founding at shared residential courtyard creates an unplaced micro-enterprise (`placeId: undefined`).
    const founded = callTool(runtime, owner, 'manage_enterprise', {
      action: 'found',
      firm_name: '明辉小卖部',
      amount_yuan: 2000,
      industry_tag: 'retail',
    });
    expect(founded.ok).toBe(true);
    const firm = Object.values(runtime.state.world.enterprises).find(
      (e) => e.ownerAgentId === owner && e.name === '明辉小卖部',
    )!;
    expect(firm.placeId).toBeUndefined();
    expect(unplacedStartupFallbackPlace(runtime.state.world, firm.enterpriseId)).toBe(homeId);

    const post = callTool(runtime, owner, 'job_employment', {
      action: 'post_job',
      firm_id: firm.enterpriseId,
      open_slots: 1,
      daily_wage_yuan: 120,
    });
    expect(post.ok).toBe(true);

    const joined = callTool(runtime, worker, 'job_employment', {
      action: 'apply',
      firm_id: firm.enterpriseId,
    });
    expect(joined.ok).toBe(true);

    // query(business, scope='mine') exposes effectiveWorkplaceId even while placeId is null.
    const qBiz = callTool(runtime, worker, 'query_table', { topic: 'business', scope: 'mine' });
    expect(qBiz.ok).toBe(true);
    const bizRow = ((qBiz as AiToolOk<{ firms: Record<string, unknown>[] }>).data.firms ?? []).find(
      (f) => f.enterprise_id === firm.enterpriseId,
    );
    expect(bizRow?.place_id).toBeNull();
    expect(bizRow?.effective_workplace_id).toBe(homeId);

    // Employee clocks in cleanly at the owner's registered residence without claiming exclusive placeId.
    moveTo(runtime, worker, homeId);
    const worked = callTool(runtime, worker, 'work_shift', { action: 'start', hours: 2 });
    expect(worked.ok, worked.ok ? undefined : worked.error).toBe(true);
    expect(runtime.state.world.enterprises[firm.enterpriseId]!.placeId).toBeUndefined();

    // The owner rents an empty shop of the town's for it; a shop somebody is in is not to be had.
    const move = (placeId: string) =>
      callTool(runtime, owner, 'manage_enterprise', {
        action: 'move',
        firm_id: firm.enterpriseId,
        place_id: placeId,
      });
    const taken = Object.values(runtime.state.world.enterprises).find(
      (e) => e.enterpriseId === 'barber',
    )!;
    // Not while somebody is at work in it.
    expect(move('county-shop-1').ok).toBe(false);
    runtime.finishTurn(owner, { summary: '等下班' });
    runtime.finishTurn(worker, { summary: '上工' });
    const over = runtime.state.world.clock.now + 3 * 3_600_000;
    // An advance ends at whatever falls due in the town on the way.
    for (let i = 0; runtime.state.world.clock.now < over; i += 1)
      expect(
        runtime.advanceTime(over - runtime.state.world.clock.now, `after-the-shift-${i}`).ok,
      ).toBe(true);
    expect(move(taken.placeId!).ok).toBe(false);
    expect(move('county-clinic').ok).toBe(false);
    const moved = move('county-shop-1');
    expect(moved.ok, moved.ok ? undefined : moved.error).toBe(true);
    expect(runtime.state.world.enterprises[firm.enterpriseId]!.placeId).toBe('county-shop-1');
  });

  test('too short a shift says how long this worker needs', () => {
    const { runtime } = bootTown({ count: 150 });
    const adults = adultsOf(runtime);
    const founder = adults.find(
      (id) => !Object.values(runtime.state.world.enterprises).some((e) => e.ownerAgentId === id),
    )!;
    giveCash(runtime, founder, 1_000_000);
    const site = 'county-shop-1';
    moveTo(runtime, founder, site);

    const founded = callTool(runtime, founder, 'manage_enterprise', {
      action: 'found',
      place_id: site,
      firm_name: '林氏贸易行',
      amount_yuan: 5000,
      industry_tag: 'machinery',
    });
    expect(founded.ok).toBe(true);
    const firm = Object.values(runtime.state.world.enterprises).find(
      (e) => e.ownerAgentId === founder && e.name === '林氏贸易行',
    )!;

    const line = callTool(runtime, founder, 'manage_enterprise', {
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
      giveFirmGoods(runtime, firm.enterpriseId, good, qty);
    }

    // Newcomer (70% proficiency) takes ceil(180 / 0.7) = 258m (~4.3h); 3h shift is refused directly
    // as shift-too-short (NOT mislabeled as firm-lacks-inputs) with exact actionable guidance.
    const shortRes = callTool(runtime, founder, 'work_shift', {
      action: 'start',
      recipe_id: 'assemble-appliance',
      firm_id: firm.enterpriseId,
      hours: 3,
    });
    expect(shortRes.ok).toBe(false);
    if (!shortRes.ok) {
      expect(shortRes.error).toContain('shift-too-short');
      expect(shortRes.error).not.toContain('firm-lacks-inputs');
      expect(shortRes.message).toContain('258');
      expect(shortRes.message).toContain('70%');
      expect(shortRes.next).toContain('hours=4.5');
    }

    // A 5h shift satisfies effectiveWorkMs (~4.29h) and starts cleanly.
    const longRes = callTool(runtime, founder, 'work_shift', {
      action: 'start',
      recipe_id: 'assemble-appliance',
      firm_id: firm.enterpriseId,
      hours: 5,
    });
    expect(longRes.ok, longRes.ok ? undefined : longRes.error).toBe(true);
  });

  test('at work one may eat and set prices without stopping', () => {
    const { runtime } = bootTown({ count: 150, seed: 'shift-left-item155' });
    const firm = Object.values(runtime.state.world.enterprises).find(
      (e) => e.status === 'active' && e.placeId !== undefined,
    )!;
    const owner = firm.ownerAgentId;
    const now = runtime.state.world.clock.now;
    const shiftEnd = now + 4 * 3_600_000;
    giveGoods(runtime, owner, '挂面', 2);
    Object.assign(runtime.state.world, {
      agents: {
        ...runtime.state.world.agents,
        [owner]: {
          ...runtime.state.world.agents[owner]!,
          locationId: asLocationId(firm.placeId!),
          physiology: { ...runtime.state.world.agents[owner]!.physiology, satiety: 40 },
        },
      },
    });
    Object.assign(runtime.state.world, {
      activityTimeByAgent: {
        ...runtime.state.world.activityTimeByAgent,
        [owner]: {
          activity: 'labor',
          startedAt: now,
          availableAt: shiftEnd,
          durationSeconds: 4 * 3600,
          commandType: 'AgentWork',
          policyVersion: 'exclusive-agent-activity-time-v2',
          settlementTiming: 'effects-at-completion',
        },
      },
    });

    runtime.beginTurn(owner);
    const eatRes = callTool(runtime, owner, 'eat_or_use', { item: '挂面', quantity: 1 });
    expect(eatRes.ok, eatRes.ok ? undefined : JSON.stringify(eatRes)).toBe(true);
    expect(runtime.state.world.activityTimeByAgent[owner]?.activity).toBe('labor');
    expect(runtime.state.world.activityTimeByAgent[owner]?.availableAt).toBe(shiftEnd);

    const policyRes = callTool(runtime, owner, 'set_shop_policy', {
      firm_id: firm.enterpriseId,
      auto_restock: true,
      buy_from: 'town-first',
      cash_reserve_yuan: 100,
      skus: [{ commodity: '挂面', retail_price_yuan: 8, target_shelf: 10, target_stock: 0 }],
    });
    expect(policyRes.ok, policyRes.ok ? undefined : JSON.stringify(policyRes)).toBe(true);
    expect(runtime.state.world.activityTimeByAgent[owner]?.activity).toBe('labor');
    expect(runtime.state.world.activityTimeByAgent[owner]?.availableAt).toBe(shiftEnd);
    runtime.finishTurn(owner, { summary: 'on-shift-ok' });
  });
});
