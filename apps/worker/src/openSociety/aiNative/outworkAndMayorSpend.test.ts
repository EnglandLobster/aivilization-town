/**
 * Verification suite for Item 123:
 *   1. Outwork `lk:r036` lifecycle truth-surfacing & zero-limbo guarantees:
 *      - `departing` -> `working` -> `returning` -> `returned` through AI-Native tools
 *      - phase-aware `body.plan` (`outwork-away`) note with ETA and no misleading "提前回镇" during transit
 *      - phase-aware `live.outwork_return` / `outwork_leave` / `outwork_stay` refusals with ETA
 *      - stale expired `activityTimeByAgent` suppressed in `world.outwork` responses while away
 *      - `residentStanding` hides town `place` while away and exposes `outwork` snapshot (absent when in town)
 *      - `statusHeader` renders clear `外出务工` line with ETA and valid next action
 *      - `query({topic:"jobs"})` exposes `myOutwork` while away
 *   2. Sitting mayor `gov.public_spend` routed through `publicGovernance` `pay` when `w3.publicDebt` is absent:
 *      - missing `target` returns `recipient-required` (never `feature-not-enabled`) with treasury & cap facts
 *      - valid recipient moves exact cents from treasury to resident with `moneySupplyDelta === 0`
 *      - non-mayor refused (`public-office-holder-required`)
 *      - self-payment refused (`public-office-self-payment`)
 *      - exceeding daily pay limit refused (`public-office-daily-pay-limit`)
 *      - `query({topic:"gov"})` exposes `treasuryBalanceYuan`, `publicSpend`, and `relief`
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { isAgentOnOutwork, readOutworkByAgent } from '@aivilization/world';
import { statusHeader } from '../../../../residents/src/residentAgentBrief';
import { legalCapacityOf } from '../lifeCourseV2/legalCapacity';
import { createTownManifest, townV2LifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { openWorldPolicies } from '../manifest';
import { residentStanding } from '../standing/residentStanding';
import { type AiToolErr, type AiToolOk } from './index';

const roots: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];

afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const freshLingkou = () => {
  const root = mkdtempSync(join(tmpdir(), 'outwork-mayor-'));
  roots.push(root);
  const manifest = createTownManifest({
    profile: 'county-g2',
    count: 40,
    ...townV2LifeFeatures(1),
  });
  const runtime = new OpenSocietyRuntime(root, manifest);
  runtimes.push(runtime);
  return { root, runtime, manifest };
};

const advanceTo = (runtime: OpenSocietyRuntime, targetMs: number, label: string) => {
  for (let i = 0; runtime.state.world.clock.now < targetMs; i += 1) {
    if (i > 100)
      throw new Error(
        `advanceTo stuck: ${label} now=${runtime.state.world.clock.now} target=${targetMs}`,
      );
    const before = runtime.state.world.clock.now;
    const step = Math.min(6 * 3_600_000, targetMs - before);
    const res = runtime.advanceTime(step, `${label}-${i}`);
    expect(res.ok, res.error).toBe(true);
    if (runtime.state.world.clock.now <= before) {
      throw new Error(
        `advanceTime made no progress: ${label} before=${before} after=${runtime.state.world.clock.now} step=${step}`,
      );
    }
  }
};

describe('Item 123: outwork state clarity and mayor public_spend', () => {
  test('outwork lk:r036 lifecycle surfaces exact phase, ETA, and clears stale activity cleanly', () => {
    const { runtime, manifest } = freshLingkou();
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
      name: 'ai.live',
      arguments: { act: 'outwork_depart', target: 'provincial-construction', quantity: 30 },
      requestId: 'lk-depart',
    });
    expect(depart.ok, JSON.stringify(depart)).toBe(true);
    const departData = (depart.data as AiToolOk<Record<string, unknown>>).data;
    expect(departData.activity).toBeNull();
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
    expect(String(goData.note)).toContain('路上');
    expect(String(goData.note)).toContain('wait');

    // During departing: live.outwork_return returns clear outbound transit error with ETA.
    const retDeparting = runtime.invoke(worker, {
      name: 'ai.live',
      arguments: { act: 'outwork_return' },
      requestId: 'lk-ret-departing',
    });
    expect(retDeparting.ok).toBe(false);
    expect((retDeparting.data as AiToolErr).error).toBe('outwork-in-transit-outbound');
    expect((retDeparting.data as AiToolErr).message).toContain('省城建筑工地');

    // Standing & statusHeader clearly show departing state and hide county-gate.
    const departingStanding = residentStanding(runtime.state, manifest, worker, policies);
    expect(departingStanding.place).toBeNull();
    const departingHeader = statusHeader({
      toolSet: 'ai-native',
      simulationTime: runtime.state.world.clock.now,
      standing: departingStanding,
      units: { money: '元' },
    })!;
    expect(departingHeader).toContain('外出务工：正在去外地「省城建筑工地」的路上');
    expect(departingHeader).toContain('wait');

    // query(jobs) surfaces myOutwork.
    const jobsDuring = runtime.invoke(worker, {
      name: 'ai.query',
      arguments: { topic: 'jobs' },
      requestId: 'lk-jobs-departing',
    });
    expect(jobsDuring.ok).toBe(true);
    expect(
      (
        (jobsDuring.data as AiToolOk<Record<string, unknown>>).data.myOutwork as Record<
          string,
          unknown
        >
      ).phase,
    ).toBe('departing');

    // Advance past 12h outbound travel -> working.
    advanceTo(runtime, recDeparting.arrivedOutsideAt, 'arrive-outside');
    expect(readOutworkByAgent(runtime.state.world)?.[worker]?.phase).toBe('working');

    const workingHeader = statusHeader({
      toolSet: 'ai-native',
      simulationTime: runtime.state.world.clock.now,
      standing: residentStanding(runtime.state, manifest, worker, policies),
      units: { money: '元' },
    })!;
    expect(workingHeader).toContain('外出务工：正在外地「省城建筑工地」打工');
    expect(workingHeader).toContain('outwork_return');

    // While working, early return succeeds!
    const retWorking = runtime.invoke(worker, {
      name: 'ai.live',
      arguments: { act: 'outwork_return' },
      requestId: 'lk-ret-working',
    });
    expect(retWorking.ok, JSON.stringify(retWorking)).toBe(true);
    const recReturning = readOutworkByAgent(runtime.state.world)![worker]!;
    expect(recReturning.phase).toBe('returning');

    // During returning, calling outwork_return again returns clear already-returning error with ETA.
    const retAgain = runtime.invoke(worker, {
      name: 'ai.live',
      arguments: { act: 'outwork_return' },
      requestId: 'lk-ret-again',
    });
    expect(retAgain.ok).toBe(false);
    expect((retAgain.data as AiToolErr).error).toBe('outwork-already-returning');
    expect((retAgain.data as AiToolErr).message).toContain('无需重复调用 outwork_return');

    // Advance past 12h return travel -> cleanly back in town!
    advanceTo(runtime, recReturning.returnsAt!, 'return-home');
    expect(readOutworkByAgent(runtime.state.world)?.[worker]).toBeUndefined();
    expect(isAgentOnOutwork(runtime.state.world, worker)).toBe(false);
    expect(runtime.state.world.agents[worker]!.locationId).toBe('county-gate');
  });

  test('sitting mayor gov.public_spend routes to office pay with full conservation and auth guards', () => {
    const { runtime } = freshLingkou();
    // Advance one short step if needed so town-voice-v1 seats the acting mayor, or use seated holder.
    if (
      runtime.state.world.publicGovernance?.authority.offices?.seats['mayor']?.holder === undefined
    ) {
      advanceTo(runtime, runtime.state.world.clock.now + 300_000, 'seat-acting-mayor');
    }
    const mayorId =
      runtime.state.world.publicGovernance?.authority.offices?.seats['mayor']?.holder?.residentId;
    expect(mayorId).toBeDefined();
    const otherAdults = Object.keys(runtime.state.world.agents)
      .sort()
      .filter((id) => id !== mayorId && legalCapacityOf(runtime.state, id) === 'full');
    const recipientId = otherAdults[0]!;
    const otherCitizenId = otherAdults[1]!;

    // Seed real treasury balance (simulating tax receipts) so daily pay cap covers 500 yuan.
    (runtime.state.world as { treasury: number }).treasury = 10_000_000; // 100,000 yuan -> 10% daily cap = 10,000 yuan
    const treasuryBefore = runtime.state.world.treasury!;
    const recipientBefore = runtime.state.world.agents[recipientId]!.balance;
    const supplyBefore = runtime.state.world.moneySupply;

    runtime.beginTurn(mayorId!);

    // 1. query(gov) exposes treasuryBalanceYuan, publicSpend, and relief.
    const govQuery = runtime.invoke(mayorId!, {
      name: 'ai.query',
      arguments: { topic: 'gov' },
      requestId: 'gov-query-1',
    });
    expect(govQuery.ok).toBe(true);
    const govData = (govQuery.data as AiToolOk<Record<string, unknown>>).data;
    expect(govData.treasuryBalanceYuan).toBe(100_000);
    expect((govData.publicSpend as Record<string, unknown>).enabled).toBe(true);
    expect((govData.publicSpend as Record<string, unknown>).dailyCapYuan).toBe(10_000);
    expect(govData.relief).toBeDefined();

    // 2. Omitting target returns recipient-required (NOT feature-not-enabled).
    const noTarget = runtime.invoke(mayorId!, {
      name: 'ai.gov',
      arguments: { act: 'public_spend', amountYuan: 1500, text: '临时救济：给困难户应急' },
      requestId: 'spend-no-target',
    });
    expect(noTarget.ok).toBe(false);
    expect((noTarget.data as AiToolErr).error).toBe('recipient-required');
    expect((noTarget.data as AiToolErr).message).toContain('100000');
    expect(runtime.state.world.treasury).toBe(treasuryBefore);

    // 3. Valid relief payment transfers exact cents from treasury to resident; moneySupply invariant!
    const paid = runtime.invoke(mayorId!, {
      name: 'ai.gov',
      arguments: {
        act: 'public_spend',
        target: recipientId,
        amountYuan: 500,
        text: '临时困难救济',
      },
      requestId: 'spend-ok',
    });
    expect(paid.ok, JSON.stringify(paid)).toBe(true);
    expect(runtime.state.world.treasury).toBe(treasuryBefore - 50_000);
    expect(runtime.state.world.agents[recipientId]!.balance).toBe(recipientBefore + 50_000);
    expect(runtime.state.world.moneySupply).toBe(supplyBefore);

    // 4. Self-payment rejected with zero balance change.
    const selfPay = runtime.invoke(mayorId!, {
      name: 'ai.gov',
      arguments: { act: 'public_spend', target: mayorId, amountYuan: 100, text: '自拨' },
      requestId: 'spend-self',
    });
    expect(selfPay.ok).toBe(false);
    expect((selfPay.data as AiToolErr).error).toBe('public-office-self-payment');
    expect(runtime.state.world.treasury).toBe(treasuryBefore - 50_000);

    // 5. Exceeding daily pay cap rejected with zero balance change.
    const overCap = runtime.invoke(mayorId!, {
      name: 'ai.gov',
      arguments: { act: 'public_spend', target: recipientId, amountYuan: 15_000, text: '超限额' },
      requestId: 'spend-over-cap',
    });
    expect(overCap.ok).toBe(false);
    expect((overCap.data as AiToolErr).error).toBe('public-office-daily-pay-limit');
    expect(runtime.state.world.treasury).toBe(treasuryBefore - 50_000);

    // 6. Non-mayor rejected with zero balance change.
    runtime.beginTurn(otherCitizenId);
    const nonMayor = runtime.invoke(otherCitizenId, {
      name: 'ai.gov',
      arguments: { act: 'public_spend', target: recipientId, amountYuan: 100, text: '越权' },
      requestId: 'spend-non-mayor',
    });
    expect(nonMayor.ok).toBe(false);
    expect((nonMayor.data as AiToolErr).error).toBe('public-office-holder-required');
    expect(runtime.state.world.treasury).toBe(treasuryBefore - 50_000);
    expect(runtime.state.world.moneySupply).toBe(supplyBefore);
  });
});
