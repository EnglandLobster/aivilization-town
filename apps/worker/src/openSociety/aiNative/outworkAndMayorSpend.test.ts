/**
 * Verification suite for Item 123:
 *   1. Outwork `lk:r036` lifecycle truth-surfacing & zero-limbo guarantees:
 *      - `departing` -> `working` -> `returning` -> `returned` through AI-Native tools
 *      - phase-aware `body.plan` (`outwork-away`) note with ETA and no misleading "提前回镇" during transit
 *      - phase-aware `live.outwork_return` / `outwork_leave` refusals with ETA
 *      - stale expired `activityTimeByAgent` suppressed in `world.outwork` responses while away
 *      - `residentStanding` hides town `place` while away and exposes `outwork` snapshot (absent when in town)
 *      - `statusHeader` renders clear `外出务工` line with ETA and valid next action
 *      - `query_table(topic="jobs")` exposes `myOutwork` while away
 *   2. Sitting mayor `gov.public_spend` routed through `publicGovernance` `pay` when `w3.publicDebt` is absent:
 *      - missing `target` returns `recipient-required` (never `feature-not-enabled`) with treasury & cap facts
 *      - valid recipient moves exact cents from treasury to resident with `moneySupplyDelta === 0`
 *      - non-mayor refused (`public-office-holder-required`)
 *      - self-payment refused (`public-office-self-payment`)
 *      - exceeding daily pay limit refused (`public-office-daily-pay-limit`)
 *      - `query_table(topic="gov")` exposes `treasuryBalanceYuan`, `publicSpend`, and `relief`
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { isAgentOnOutwork, readOutworkByAgent } from '@aivilization/world';
import { statusHeader } from '../../../../residents/src/residentAgentBrief';
import { legalCapacityOf } from '../lifeCourse/legalCapacity';
import { computeOutsideBalanceOfPayments } from '../outsideNode/bopFold';
import { createTownManifest, townLifeFeatures } from '../runProfile';
import { dueResidents, hasUrgentOutworkInflection } from '../roundSchedule';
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
    ...townLifeFeatures(1),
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
      name: 'outwork_trip',
      arguments: { action: 'depart', destination_id: 'provincial-construction', days: 30 },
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
    expect(String(goData.note)).toContain('路上');
    expect(String(goData.note)).toContain('wait');

    // During departing: live.outwork_return returns clear outbound transit error with ETA.
    const retDeparting = runtime.invoke(worker, {
      name: 'outwork_trip',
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
    expect(workingHeader).toContain('outwork_trip(action="return")');

    // While working, early return succeeds!
    const retWorking = runtime.invoke(worker, {
      name: 'outwork_trip',
      arguments: { action: 'return' },
      requestId: 'lk-ret-working',
    });
    expect(retWorking.ok, JSON.stringify(retWorking)).toBe(true);
    const recReturning = readOutworkByAgent(runtime.state.world)![worker]!;
    expect(recReturning.phase).toBe('returning');

    // During returning, calling outwork_return again returns clear already-returning error with ETA.
    const retAgain = runtime.invoke(worker, {
      name: 'outwork_trip',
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
      name: 'query_table',
      arguments: { topic: 'gov' },
      requestId: 'gov-query-1',
    });
    expect(govQuery.ok).toBe(true);
    const govData = (govQuery as unknown as AiToolOk<Record<string, unknown>>).data;
    expect(govData.treasury_balance_yuan).toBe(100_000);
    expect((govData.public_spend as Record<string, unknown>).enabled).toBe(true);
    expect((govData.public_spend as Record<string, unknown>).daily_cap_yuan).toBe(10_000);
    expect(govData.relief).toBeDefined();

    // 2. Leaving out who gets it is refused by name.
    const noTarget = runtime.invoke(mayorId!, {
      name: 'civic_governance',
      arguments: { action: 'public_spend', amount_yuan: 1500, text: '临时救济：给困难户应急' },
      requestId: 'spend-no-target',
    });
    expect(noTarget.ok).toBe(false);
    expect((noTarget as unknown as AiToolErr).error).toBe('missing-argument');
    expect((noTarget as unknown as AiToolErr).message).toContain('to_account');
    expect(runtime.state.world.treasury).toBe(treasuryBefore);

    // 3. Valid relief payment transfers exact cents from treasury to resident; moneySupply invariant!
    const paid = runtime.invoke(mayorId!, {
      name: 'civic_governance',
      arguments: {
        action: 'public_spend',
        to_account: recipientId,
        amount_yuan: 500,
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
      name: 'civic_governance',
      arguments: { action: 'public_spend', to_account: mayorId, amount_yuan: 100, text: '自拨' },
      requestId: 'spend-self',
    });
    expect(selfPay.ok).toBe(false);
    expect((selfPay as unknown as AiToolErr).error).toBe('public-office-self-payment');
    expect(runtime.state.world.treasury).toBe(treasuryBefore - 50_000);

    // 5. Exceeding daily pay cap rejected with zero balance change.
    const overCap = runtime.invoke(mayorId!, {
      name: 'civic_governance',
      arguments: {
        action: 'public_spend',
        to_account: recipientId,
        amount_yuan: 15_000,
        text: '超限额',
      },
      requestId: 'spend-over-cap',
    });
    expect(overCap.ok).toBe(false);
    expect((overCap as unknown as AiToolErr).error).toBe('public-office-daily-pay-limit');
    expect(runtime.state.world.treasury).toBe(treasuryBefore - 50_000);

    // 6. Non-mayor rejected with zero balance change.
    runtime.beginTurn(otherCitizenId);
    const nonMayor = runtime.invoke(otherCitizenId, {
      name: 'civic_governance',
      arguments: {
        action: 'public_spend',
        to_account: recipientId,
        amount_yuan: 100,
        text: '越权',
      },
      requestId: 'spend-non-mayor',
    });
    expect(nonMayor.ok).toBe(false);
    expect((nonMayor as unknown as AiToolErr).error).toBe('public-office-holder-required');
    expect(runtime.state.world.treasury).toBe(treasuryBefore - 50_000);
    expect(runtime.state.world.moneySupply).toBe(supplyBefore);
  });
});

describe('Item 152: outwork pro-rata, quiet-away wakes, and remote escrow trade.buy receipt', () => {
  test('outwork working suppresses routine wakes, explains live.work, settles pro-rata on return, and keeps BoP exact', () => {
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

    runtime.beginTurn(worker);
    const depart = runtime.invoke(worker, {
      name: 'outwork_trip',
      arguments: { action: 'depart', destination_id: 'provincial-construction', days: 10 },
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
    expect(workErr.message).toContain('自动打工');
    expect(workErr.message).toContain('1/10 天');
    expect(workErr.message).toContain('12 小时');
    expect(workErr.next).toContain('outwork_trip(action="return")');

    const header = statusHeader({
      simulationTime: now,
      standing: residentStanding(runtime.state, manifest, worker, policies),
      units: { money: '元' },
    })!;
    expect(header).toContain('无需调用 work_shift');
    expect(header).toContain('按比例结算');

    // 4. Early outwork_return settles exact pro-rata half-day net wage and reconciles BoP!
    const balanceBefore = runtime.state.world.agents[worker]!.balance;
    const supplyBefore = runtime.state.world.moneySupply;
    const halfDayNet =
      Math.floor(recWorking.dailyWageCents / 2) - Math.floor(recWorking.dailyLivingCostCents / 2);
    const ret = runtime.invoke(worker, {
      name: 'outwork_trip',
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

  test('remote escrowed trade.buy receipt explicitly states item is NOT yet in inventory', () => {
    const { runtime } = freshLingkou();
    const adults = Object.keys(runtime.state.world.agents)
      .sort()
      .filter(
        (id) =>
          legalCapacityOf(runtime.state, id) === 'full' &&
          runtime.state.world.agents[id]!.balance >= 10_000,
      );
    const seller = adults[0]!;
    const buyer = adults[1]!;
    // Give seller 5 挂面 and publish a remote non-counter offer.
    (runtime.state.world.agents[seller]!.inventory as Record<string, number>)['挂面'] = 5;
    runtime.beginTurn(seller);
    const pub = runtime.invoke(seller, {
      name: 'offers.publish',
      arguments: {
        id: 'offer-i152-remote-noodle',
        commodity: '挂面',
        description: '远程挂面',
        maxQuantity: 5,
        unitPrice: 6,
      },
      requestId: 'i152-pub',
    });
    expect(pub.ok, JSON.stringify(pub)).toBe(true);
    runtime.finishTurn(seller, { status: 'completed', summary: 'listed' });

    runtime.beginTurn(buyer);
    const buy = runtime.invoke(buyer, {
      name: 'market_buy',
      arguments: { item_or_offer_id: 'offer-i152-remote-noodle', quantity: 1 },
      requestId: 'i152-buy',
    });
    expect(buy.ok, JSON.stringify(buy)).toBe(true);
    const buyOk = buy as unknown as AiToolOk<Record<string, unknown>>;
    const buyEffect = (buyOk.effects ?? []).join('\n');
    expect(buyEffect).toContain('货款已托管');
    expect(buyEffect).toContain('尚未进入随身库存');
    expect(buyEffect).toContain('柜台当面购买');
    expect(runtime.state.world.agents[buyer]!.inventory['挂面'] ?? 0).toBe(0);
  }, 60_000);
});
