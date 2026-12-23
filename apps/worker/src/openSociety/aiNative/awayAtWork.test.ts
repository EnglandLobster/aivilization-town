/** Working outside the town. */
import { isAgentOnOutwork, readOutworkByAgent } from '@aivilization/world';
import { afterEach, describe, expect, test } from 'vitest';
import { statusHeader } from '../../../../residents/src/residentAgentBrief';
import { legalCapacityOf } from '../lifeCourse/legalCapacity';
import { openWorldPolicies } from '../manifest';
import { computeOutsideBalanceOfPayments } from '../outsideNode/bopFold';
import { dueResidents, hasUrgentOutworkInflection } from '../roundSchedule';
import { residentStanding } from '../standing/residentStanding';
import { advanceTo, bootTown, closeTowns } from '../testFixtures/townForTools';
import type { AiToolErr, AiToolOk } from './index';

afterEach(closeTowns);

describe('away at work', () => {
  test('each leg of the way out and back is told as it is', () => {
    const { runtime, manifest } = bootTown({ withLife: true, count: 40 });
    const policies = openWorldPolicies(
      manifest.seed,
      runtime.state.world,
      manifest.rhythm,
      undefined,
      manifest.townDefinition,
    );
    const worker = Object.keys(runtime.state.world.agents)
      .sort()
      .find(
        (id) =>
          legalCapacityOf(runtime.state, id) === 'full' &&
          runtime.state.world.agents[id]!.job === null &&
          runtime.state.world.agents[id]!.balance >= 20_000,
      )!;
    expect(worker).toBeDefined();

    // Baseline standing when NOT on outwork has no `outwork` field.
    const baselineStanding = residentStanding(runtime.state, manifest, worker, policies);
    expect('outwork' in baselineStanding).toBe(false);

    // Seed a stale expired in-town travel activity (just like lk:r036's walk to county-gate).
    (runtime.state.world.activityTimeByAgent as Record<string, unknown>)[worker] = {
      activity: 'travel',
      agentId: worker,
      availableAt: runtime.state.world.clock.now,
      commandType: 'AgentMoveTo',
      durationSeconds: 1184,
      policyVersion: 'exclusive-agent-activity-time-v2',
      settlementTiming: 'effects-at-completion',
      startedAt: runtime.state.world.clock.now,
      committedAt: runtime.state.world.clock.now,
    };

    runtime.beginTurn(worker);
    const depart = runtime.invoke(worker, {
      name: 'leave_town',
      arguments: { action: 'work_away', destination_id: 'provincial-construction', days: 30 },
      requestId: 'lk-depart',
    });
    expect(depart.ok, JSON.stringify(depart)).toBe(true);
    const departData = (depart as unknown as AiToolOk<Record<string, unknown>>).data;
    expect((departData.outwork as Record<string, unknown>).phase).toBe('departing');
    const recDeparting = readOutworkByAgent(runtime.state.world)![worker]!;
    expect(recDeparting.phase).toBe('departing');

    // Wait for `body` to reject in-town go while away — pick a different place than current county-gate.
    const otherPlace = Object.keys(runtime.state.world.locations).find(
      (id) => id !== 'county-gate',
    )!;
    const goBlocked = runtime.invoke(worker, {
      name: 'body.plan',
      arguments: {
        note: '去镇上',
        validUntil: runtime.state.world.clock.now + 3_600_000,
        legs: [{ kind: 'go', to: otherPlace, travel: { mode: 'walk' } }],
      },
      requestId: 'lk-go-departing',
    });
    expect(goBlocked.ok).toBe(false);
    expect(goBlocked.error).toBe('outwork-away');
    const goData = goBlocked.data as Record<string, unknown>;
    expect(goData.phase).toBe('departing');
    expect(typeof goData.etaText).toBe('string');

    // During departing: live.outwork_return returns clear outbound transit error with ETA.
    const retDeparting = runtime.invoke(worker, {
      name: 'leave_town',
      arguments: { action: 'return' },
      requestId: 'lk-ret-departing',
    });
    expect(retDeparting.ok).toBe(false);
    expect((retDeparting as unknown as AiToolErr).error).toBe('outwork-in-transit-outbound');
    expect((retDeparting as unknown as AiToolErr).message).toContain('省城建筑工地');

    // Standing & statusHeader clearly show departing state and hide county-gate.
    const departingStanding = residentStanding(runtime.state, manifest, worker, policies);
    expect(departingStanding.place).toBeNull();
    const departingHeader = statusHeader({
      simulationTime: runtime.state.world.clock.now,
      standing: departingStanding,
      units: { money: '元' },
    })!;
    expect(departingHeader).toContain('外出务工：正在去外地「省城建筑工地」的路上');
    expect(departingHeader).toContain('wait');

    // query(jobs) surfaces myOutwork.
    const jobsDuring = runtime.invoke(worker, {
      name: 'query_table',
      arguments: { topic: 'jobs' },
      requestId: 'lk-jobs-departing',
    });
    expect(jobsDuring.ok).toBe(true);
    expect(
      (
        (jobsDuring as unknown as AiToolOk<Record<string, unknown>>).data.my_outwork as Record<
          string,
          unknown
        >
      ).phase,
    ).toBe('departing');

    // Advance past 12h outbound travel -> working.
    advanceTo(runtime, recDeparting.arrivedOutsideAt, 'arrive-outside');
    expect(readOutworkByAgent(runtime.state.world)?.[worker]?.phase).toBe('working');

    const workingHeader = statusHeader({
      simulationTime: runtime.state.world.clock.now,
      standing: residentStanding(runtime.state, manifest, worker, policies),
      units: { money: '元' },
    })!;
    expect(workingHeader).toContain('外出务工：正在外地「省城建筑工地」打工');
    expect(workingHeader).toContain('leave_town(action="return")');

    // While working, early return succeeds!
    const retWorking = runtime.invoke(worker, {
      name: 'leave_town',
      arguments: { action: 'return' },
      requestId: 'lk-ret-working',
    });
    expect(retWorking.ok, JSON.stringify(retWorking)).toBe(true);
    const recReturning = readOutworkByAgent(runtime.state.world)![worker]!;
    expect(recReturning.phase).toBe('returning');

    // During returning, calling outwork_return again returns clear already-returning error with ETA.
    const retAgain = runtime.invoke(worker, {
      name: 'leave_town',
      arguments: { action: 'return' },
      requestId: 'lk-ret-again',
    });
    expect(retAgain.ok).toBe(false);
    expect((retAgain as unknown as AiToolErr).error).toBe('outwork-already-returning');
    expect((retAgain as unknown as AiToolErr).message).toContain('不用再申请返程');

    // Advance past 12h return travel -> cleanly back in town!
    advanceTo(runtime, recReturning.returnsAt!, 'return-home');
    expect(readOutworkByAgent(runtime.state.world)?.[worker]).toBeUndefined();
    expect(isAgentOnOutwork(runtime.state.world, worker)).toBe(false);
    expect(runtime.state.world.agents[worker]!.locationId).toBe('county-gate');
  });

  test('wages come by themselves, for the days worked', () => {
    const { runtime, manifest } = bootTown({ withLife: true, count: 40 });
    const policies = openWorldPolicies(
      manifest.seed,
      runtime.state.world,
      manifest.rhythm,
      undefined,
      manifest.townDefinition,
    );
    const worker = Object.keys(runtime.state.world.agents)
      .sort()
      .find(
        (id) =>
          legalCapacityOf(runtime.state, id) === 'full' &&
          runtime.state.world.agents[id]!.job === null &&
          runtime.state.world.agents[id]!.balance >= 20_000,
      )!;
    expect(worker).toBeDefined();

    runtime.beginTurn(worker);
    const depart = runtime.invoke(worker, {
      name: 'leave_town',
      arguments: { action: 'work_away', destination_id: 'provincial-construction', days: 10 },
      requestId: 'i152-depart',
    });
    expect(depart.ok, JSON.stringify(depart)).toBe(true);
    const recDep = readOutworkByAgent(runtime.state.world)![worker]!;
    // Advance 12h travel + 1.5 days working (1 full day settled + 12h partial day worked).
    advanceTo(runtime, recDep.arrivedOutsideAt + 36 * 3_600_000, 'i152-work-36h');
    const recWorking = readOutworkByAgent(runtime.state.world)![worker]!;
    expect(recWorking.phase).toBe('working');
    expect(recWorking.settledDays).toBe(1);

    // 1. Quiet-away wake suppression during routine free-activity hours (ensure no open final-day election).
    const now = runtime.state.world.clock.now;
    const seats = runtime.state.world.publicGovernance?.authority.offices?.seats ?? {};
    for (const seat of Object.values(seats)) {
      (seat as { electionClosesAt: number }).electionClosesAt = now + 5 * 86_400_000;
    }
    (runtime.state.residents[worker] as { nextWakeAt: number; wakeReason: string }).nextWakeAt =
      now;
    (runtime.state.residents[worker] as { wakeReason: string }).wakeReason = 'free-activity';
    expect(hasUrgentOutworkInflection(runtime.state, worker, now)).toBe(false);
    expect(dueResidents(runtime.state, manifest.policy)).not.toContain(worker);

    // 2. High-priority inflection (unvoted election entering final 24h) immediately wakes them!
    const mayorSeat = seats['mayor'];
    if (mayorSeat !== undefined) {
      (
        mayorSeat as { electionClosesAt: number; candidates: Record<string, unknown> }
      ).electionClosesAt = now + 12 * 3_600_000;
      (mayorSeat as { candidates: Record<string, unknown> }).candidates = {
        'cand-1': { residentId: 'cand-1', statement: 'hi' },
      };
      expect(hasUrgentOutworkInflection(runtime.state, worker, now)).toBe(true);
      expect(dueResidents(runtime.state, manifest.policy)).toContain(worker);
    }

    // 3. Calling work_shift(action="start") while working returns clear status with accrued/remaining progress.
    runtime.beginTurn(worker);
    const workAttempt = runtime.invoke(worker, {
      name: 'work_shift',
      arguments: { action: 'start', hours: 4 },
      requestId: 'i152-live-work',
    });
    expect(workAttempt.ok).toBe(false);
    const workErr = workAttempt as unknown as AiToolErr;
    expect(workErr.error).toBe('outwork-already-working');
    expect(workErr.message).toContain('省城建筑工地');
    expect(workErr.message).toContain('打工，不用每天上工');
    expect(workErr.message).toContain('1/10 天');
    expect(workErr.message).toContain('12 小时');
    expect(workErr.next).toContain('leave_town(action="return")');

    const header = statusHeader({
      simulationTime: now,
      standing: residentStanding(runtime.state, manifest, worker, policies),
      units: { money: '元' },
    })!;
    expect(header).toContain('工钱按日自动结算');
    expect(header).toContain('按比例结算');

    // 4. Early outwork_return settles exact pro-rata half-day net wage and reconciles BoP!
    const balanceBefore = runtime.state.world.agents[worker]!.balance;
    const supplyBefore = runtime.state.world.moneySupply;
    const halfDayNet =
      Math.floor(recWorking.dailyWageCents / 2) - Math.floor(recWorking.dailyLivingCostCents / 2);
    const ret = runtime.invoke(worker, {
      name: 'leave_town',
      arguments: { action: 'return' },
      requestId: 'i152-return',
    });
    expect(ret.ok, JSON.stringify(ret)).toBe(true);
    const expectedDelta = halfDayNet - recWorking.oneWayFareCents;
    expect(runtime.state.world.agents[worker]!.balance).toBe(balanceBefore + expectedDelta);
    expect(runtime.state.world.moneySupply).toBe(supplyBefore + expectedDelta);
    const retSummary = JSON.stringify(ret);
    expect(retSummary).toContain('按实干时间结算');
    const bop = computeOutsideBalanceOfPayments(runtime.state);
    expect(bop.reconciled).toBe(true);
    expect(bop.residualCents).toBe(0);
    expect(bop.outworkRemittanceInflowYuan).toBeGreaterThan(0);
  });
});
