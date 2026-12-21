/**
 * Item 148 regression suite: first-principles root fixes for lr44 Day 4 high-leverage pain points
 * (#87, #203, #205, #206, #208).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import {
  activePayrollReserveCents,
  applyEnterpriseDomainEvent,
  earnedPayrollArrears,
} from '@aivilization/enterprise';
import { asAgentId } from '@aivilization/sim-core';
import {
  laborEffortBudgetRefusal,
  maxAvailableLaborSeconds,
  payDividendRefusal,
  quoteWorldLaborCompensation,
  writeOutworkByAgent,
} from '@aivilization/world';
import { wakeReasonText } from '../../../../residents/src/brainInput/plainText';
import { householdCareInterruptSource, householdCareReasons } from '../household/householdSignals';
import { wardCareUrgentSource } from '../household/wardUrgentSignals';
import { legalCapacityOf } from '../lifeCourse/legalCapacity';
import { residentIdentity } from '../residentIdentity';
import { createTownManifest, townV2LifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import type { OpenSocietyState } from '../types';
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
  const dir = mkdtempSync(join(tmpdir(), 'item148-'));
  dirs.push(dir);
  const manifest = createTownManifest({
    profile: 'county-g2',
    count: options?.count ?? 150,
    ...(options?.withLife === true ? townV2LifeFeatures(1) : {}),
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

function setState(runtime: OpenSocietyRuntime, next: OpenSocietyState): void {
  (runtime as unknown as { journal: { current: OpenSocietyState } }).journal.current = next;
}

function totalMoneyCents(state: OpenSocietyState): number {
  const w = state.world;
  let sum = w.treasury ?? 0;
  for (const a of Object.values(w.agents)) sum += a.balance;
  for (const e of Object.values(w.enterprises)) sum += e.balance;
  if (w.bank !== undefined) {
    for (const b of Object.values(w.bank.deposits)) sum += b;
    sum += w.bank.balance;
  }
  for (const p of Object.values(w.marketPools)) sum += p.currencyReserve;
  return sum;
}

describe('Item 148: lr44 Day 4 root fixes (wave 6)', () => {
  test('Task A (#87, #205): household care suppresses sleepiness/mild-illness false alarms, skips outwork caregivers, and names exact person + symptom', () => {
    // 1. Threshold calibration matches real lr44 snapshot cases.
    // ctv2-r149: tired at night, healthy & fed -> no alert.
    expect(householdCareReasons({ energy: 13.9, satiety: 79.2, health: 93.1 }, false)).toEqual([]);
    // ctv2-r066: mild cold with health 98.2 -> no alert.
    expect(householdCareReasons({ energy: 69.4, satiety: 81.2, health: 98.2 }, true)).toEqual([]);
    // Real illness with impaired health -> named symptom.
    expect(householdCareReasons({ energy: 60, satiety: 70, health: 64 }, true)).toEqual([
      '正在生病（健康 64）',
    ]);
    // Critical hunger -> named symptom.
    expect(householdCareReasons({ energy: 60, satiety: 12, health: 80 }, false)).toEqual([
      '饱腹偏低（12）',
    ]);
    // Critical health -> named symptom.
    expect(householdCareReasons({ energy: 60, satiety: 70, health: 45 }, false)).toEqual([
      '健康偏低（45）',
    ]);
    // Extreme exhaustion hurting health -> named symptom.
    expect(householdCareReasons({ energy: 4, satiety: 70, health: 55 }, false)).toEqual([
      '严重透支（精力 4，健康 55）',
    ]);

    // 2. Live detection: skip outwork caregiver, deliver named Chinese summary to in-town kin.
    const { runtime } = bootCountyG2({ withLife: true });
    const households = runtime.state.households!;
    const kinGroup = Object.values(households.kin).find(
      (h) => h.status === 'active' && h.memberIds.length >= 3,
    )!;
    const [patientId, awayCaregiverId, homeCaregiverId] = kinGroup.memberIds as [
      string,
      string,
      string,
    ];
    const patientName = residentIdentity(runtime.state, runtime.manifest, patientId)!.displayName;

    // Seed patient as mildly cold (health 98) first -> ZERO signals.
    const mildState: OpenSocietyState = {
      ...runtime.state,
      world: {
        ...runtime.state.world,
        agents: {
          ...runtime.state.world.agents,
          [patientId]: {
            ...runtime.state.world.agents[patientId]!,
            physiology: { energy: 69, satiety: 81, health: 98 },
          },
        },
        moodByAgent: {
          ...runtime.state.world.moodByAgent,
          [patientId]: {
            ...(runtime.state.world.moodByAgent?.[patientId] ?? {
              mood: 50,
              stress: 20,
              moodSettledAt: 0,
              recentLaborMs: 0,
              laborBuckets: [],
            }),
            illness: {
              id: 'ill-mild',
              startedAt: 0,
              trigger: 'overwork' as const,
              severity: 0.5,
              healthDecayPerSecond: 0,
              recoverAtMs: 86_400_000,
            },
          },
        },
      },
    };
    expect(
      householdCareInterruptSource.detect({
        state: mildState,
        after: mildState,
        effects: {},
        actorId: 'system',
        at: 1000,
        policy: runtime.manifest.policy,
        clock: {},
        manifest: runtime.manifest,
      }),
    ).toEqual([]);

    // Now seed patient genuinely sick (health 64) and mark one caregiver away on outwork.
    const awayOutwork = {
      version: 'outwork-v2' as const,
      agentId: asAgentId(awayCaregiverId),
      destinationId: 'prefecture-factory',
      destinationName: '地级市电子厂',
      gatewayLocationId: 'county-gate',
      departedAt: 0,
      arrivedOutsideAt: 1000,
      plannedReturnDepartAt: 86_400_000 * 30,
      oneWayTravelMs: 1000,
      oneWayFareCents: 3500,
      dailyWageCents: 16_500,
      dailyLivingCostCents: 5000,
      stayDays: 30,
      settledDays: 0,
      totalEarnedCents: 0,
      totalLivingCostCents: 0,
      phase: 'working' as const,
    };
    const sickState: OpenSocietyState = {
      ...mildState,
      world: writeOutworkByAgent(
        {
          ...mildState.world,
          agents: {
            ...mildState.world.agents,
            [patientId]: {
              ...mildState.world.agents[patientId]!,
              physiology: { energy: 60, satiety: 70, health: 64 },
            },
          },
        },
        { [awayCaregiverId]: awayOutwork },
      ),
    };
    const hits = householdCareInterruptSource.detect({
      state: sickState,
      after: sickState,
      effects: {},
      actorId: 'system',
      at: 2000,
      policy: runtime.manifest.policy,
      clock: {},
      manifest: runtime.manifest,
    });
    expect(hits.some((h) => h.residentId === awayCaregiverId)).toBe(false);
    const homeHit = hits.find((h) => h.residentId === homeCaregiverId);
    expect(homeHit).toBeDefined();
    expect(homeHit!.signal.summary).toContain(patientName);
    expect(homeHit!.signal.summary).toContain(patientId);
    expect(homeHit!.signal.summary).toContain('正在生病（健康 64）');

    // 3. wakeReasonText names the exact family member instead of an anonymous riddle.
    const renderedWake = wakeReasonText(`interrupt:household-care:${homeHit!.signal.key}`, (id) =>
      id === patientId ? patientName : id,
    );
    expect(renderedWake).toContain(patientName);
    expect(renderedWake).toContain(patientId);

    // 4. wardCareUrgentSource prefers at-home adult kin over away guardian and names the ward.
    const wardId = Object.keys(runtime.state.lifeCourse?.residents ?? {}).find(
      (id) =>
        runtime.state.lifeCourse?.residents[id]?.brain === 'none' &&
        runtime.state.world.agents[id] !== undefined,
    );
    if (wardId !== undefined) {
      const wardKin = Object.values(households.kin).find(
        (h) => h.status === 'active' && h.memberIds.includes(wardId),
      );
      if (wardKin !== undefined) {
        const adults = wardKin.memberIds.filter(
          (id) => id !== wardId && legalCapacityOf(runtime.state, id) === 'full',
        );
        if (adults.length >= 2) {
          const [gAway, gHome] = adults as [string, string];
          const wardState: OpenSocietyState = {
            ...runtime.state,
            world: writeOutworkByAgent(
              {
                ...runtime.state.world,
                agents: {
                  ...runtime.state.world.agents,
                  [wardId]: {
                    ...runtime.state.world.agents[wardId]!,
                    physiology: { energy: 50, satiety: 10, health: 40 },
                  },
                },
              },
              { [gAway]: { ...awayOutwork, agentId: asAgentId(gAway) } },
            ),
            lifeCourse: {
              ...runtime.state.lifeCourse!,
              guardianships: {
                ...runtime.state.lifeCourse!.guardianships,
                [wardId]: gAway,
              },
            },
          };
          const wardHits = wardCareUrgentSource.detect({
            state: wardState,
            after: wardState,
            effects: {},
            actorId: 'system',
            at: 3000,
            policy: runtime.manifest.policy,
            clock: { dayLengthMs: 86_400_000 },
            manifest: runtime.manifest,
          });
          expect(wardHits.some((h) => h.residentId === gAway)).toBe(false);
          expect(wardHits.some((h) => h.residentId === gHome)).toBe(true);
          expect(wardHits[0]!.signal.summary).toContain(
            residentIdentity(runtime.state, runtime.manifest, wardId)!.displayName,
          );
          expect(wardHits[0]!.signal.summary).toContain(wardId);
        }
      }
    }
  });

  test('Task B (#206, #208): dividends succeed during active shifts with 0 unpaid wages, reserve active payroll, auto-settle unpaid earned claims, and bank.withdraw hints dividend', () => {
    const { runtime } = bootCountyG2({ withLife: true });
    const firm = runtime.state.world.enterprises['carpentry']!;
    const owner = firm.ownerAgentId;
    const worker = adultIds(runtime, [owner])[0]!;
    const now = runtime.state.world.clock.now;

    // Seed carpentry with 61,272.08 Yuan cash, 2 active shifts fully paid so far (wageArrears=0).
    const activeClaim1 = {
      id: 'active-claim-1',
      actorId: worker as typeof firm.ownerAgentId,
      laborId: 'active-labor-1',
      revision: 2,
      startedAt: now,
      settledAt: now + 14_400_000,
      plannedMs: 28_800_000,
      totalWageCents: 16_800,
      elapsedMs: 14_400_000,
      earnedCents: 8_400,
      paidCents: 8_400,
      status: 'active' as const,
    };
    const seededFirm = {
      ...firm,
      balance: 6_127_208,
      wageArrears: 0,
      employeeAgentIds: [worker as typeof firm.ownerAgentId],
      earnedPayroll: {
        policyVersion: 'enterprise-earned-payroll-v1' as const,
        revision: 2,
        legacyUnattributedAmount: 0,
        claims: { [activeClaim1.id]: activeClaim1 },
      },
    };
    setState(runtime, {
      ...runtime.state,
      world: {
        ...runtime.state.world,
        enterprises: { ...runtime.state.world.enterprises, carpentry: seededFirm },
        bank: {
          ...runtime.state.world.bank!,
          deposits: { ...runtime.state.world.bank!.deposits, [owner]: 0 },
        },
      },
    });

    // 1. Bank withdraw hint (#206) directs owner to manage_enterprise(action="dividend").
    const withdrawErr = invokeAi(runtime, owner, 'ai.bank', {
      act: 'withdraw',
      amountYuan: 10000,
    }) as AiToolErr;
    expect(withdrawErr.ok).toBe(false);
    expect(withdrawErr.next).toContain('manage_enterprise(action="dividend", ');
    expect(withdrawErr.next).toContain('carpentry');

    // 2. query_table(topic="business", scope="mine") exposes exact earnedPayroll & maxDividendYuan.
    expect(earnedPayrollArrears(seededFirm.earnedPayroll)).toBe(0);
    expect(activePayrollReserveCents(seededFirm)).toBe(8_400);
    const bizView = invokeAi(runtime, owner, 'ai.query', {
      topic: 'business',
      scope: 'mine',
    }) as AiToolOk;
    const firmRow = (
      bizView.data as { readonly firms: readonly Record<string, unknown>[] }
    ).firms.find((f) => f.enterpriseId === 'carpentry')!;
    expect(firmRow.earnedPayrollYuan).toBe(0);
    expect(firmRow.activeShiftPayrollReserveYuan).toBe(84);
    expect(firmRow.maxDividendYuan).toBe(61188.08);

    // 3. Domain & AI dividend succeed during active shifts while reserving 84 Yuan!
    const moneyBefore = totalMoneyCents(runtime.state);
    const ownerBefore = runtime.state.world.agents[owner]!.balance;
    const tooHigh = invokeAi(runtime, owner, 'ai.business', {
      act: 'dividend',
      firmId: 'carpentry',
      amountYuan: 61250,
    }) as AiToolErr;
    expect(tooHigh.ok).toBe(false);
    expect(tooHigh.error).toContain('dividend-below-active-payroll-reserve');
    expect(tooHigh.message).toContain('84');

    const divOk = invokeAi(runtime, owner, 'ai.business', {
      act: 'dividend',
      firmId: 'carpentry',
      amountYuan: 20000,
    }) as AiToolOk;
    expect(divOk.ok, JSON.stringify(divOk)).toBe(true);
    expect(runtime.state.world.agents[owner]!.balance).toBe(ownerBefore + 2_000_000);
    expect(totalMoneyCents(runtime.state)).toBe(moneyBefore);

    // Verify aggregate replay accepts the exact same dividend event during active shift.
    const replayed = applyEnterpriseDomainEvent(seededFirm, {
      type: 'EnterpriseDividendPaid',
      totalAmount: 2_000_000,
      paidAt: now,
    });
    expect(replayed.balance).toBe(seededFirm.balance - 2_000_000);

    // 4. With real unpaid earned wages (earnedCents > paidCents):
    //    - raw domain `payDividendRefusal` still enforces `pay-earned-wages-first`
    //    - ai.business dividend auto-settles via AgentClaimWage then pays dividend cleanly.
    const unpaidClaim = {
      id: 'unpaid-claim-2',
      actorId: worker as typeof firm.ownerAgentId,
      laborId: 'unpaid-labor-2',
      revision: 2,
      startedAt: now,
      settledAt: now + 3_600_000,
      plannedMs: 3_600_000,
      totalWageCents: 2_000,
      elapsedMs: 3_600_000,
      earnedCents: 2_000,
      paidCents: 0,
      status: 'ended' as const,
    };
    const afterDivFirm = runtime.state.world.enterprises['carpentry']!;
    const withUnpaidFirm = {
      ...afterDivFirm,
      wageArrears: 2_000,
      earnedPayroll: {
        ...afterDivFirm.earnedPayroll!,
        claims: {
          ...afterDivFirm.earnedPayroll!.claims,
          [unpaidClaim.id]: unpaidClaim,
        },
      },
    };
    const laborProcess = runtime.state.world.residentLabor!.process;
    const prevTerms = runtime.state.world.residentLabor!.termsBySession;
    setState(runtime, {
      ...runtime.state,
      world: {
        ...runtime.state.world,
        clock: { ...runtime.state.world.clock, now: unpaidClaim.settledAt },
        enterprises: { ...runtime.state.world.enterprises, carpentry: withUnpaidFirm },
        residentLabor: {
          ...runtime.state.world.residentLabor!,
          process: {
            ...laborProcess,
            sessions: {
              ...laborProcess.sessions,
              [unpaidClaim.id]: {
                id: unpaidClaim.id,
                actorId: unpaidClaim.actorId,
                enterpriseId: 'carpentry',
                locationId: afterDivFirm.placeId!,
                occupation: afterDivFirm.occupationName,
                revision: 2,
                startedAt: unpaidClaim.startedAt,
                until: unpaidClaim.settledAt,
                settledAt: unpaidClaim.settledAt,
                elapsedMs: unpaidClaim.elapsedMs,
                energyCostPerHour: 5,
                satietyCostPerHour: 3,
                status: 'completed' as const,
                endReason: 'completed' as const,
              },
            },
          },
          termsBySession: {
            ...prevTerms,
            [unpaidClaim.id]: quoteWorldLaborCompensation({
              configuration: runtime.state.world.residentLabor!.configuration,
              durationMs: 3_600_000,
              quotedWage: 16_000,
              wageSource: 'recorded-employment-offer',
            }),
          },
        },
      },
    });
    expect(
      payDividendRefusal({
        projection: runtime.state.world,
        enterpriseId: 'carpentry',
        actorId: owner,
        amount: 100_000,
      }),
    ).toBe('pay-earned-wages-first');

    const moneyBeforeAuto = totalMoneyCents(runtime.state);
    const workerBeforeAuto = runtime.state.world.agents[worker]!.balance;
    const ownerBeforeAuto = runtime.state.world.agents[owner]!.balance;
    const autoDiv = invokeAi(runtime, owner, 'ai.business', {
      act: 'dividend',
      firmId: 'carpentry',
      amountYuan: 1000,
    }) as AiToolOk;
    expect(autoDiv.ok, JSON.stringify(autoDiv)).toBe(true);
    expect((autoDiv.effects ?? []).join(' ')).toContain('已自动先结清员工当期已赚工资');
    expect(runtime.state.world.agents[worker]!.balance).toBeGreaterThan(workerBeforeAuto);
    expect(runtime.state.world.agents[owner]!.balance).toBe(ownerBeforeAuto + 100_000);
    expect(totalMoneyCents(runtime.state)).toBe(moneyBeforeAuto);
  });

  test('Task C (#203): remaining labor budget is visible in queries and live.work auto-fits default/8h shifts', () => {
    const { runtime } = bootCountyG2({ withLife: true });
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
    ).toBe('insufficient-labor-effort-budget');

    // Query views expose myLaborBudget.
    const jobsView = invokeAi(runtime, worker, 'ai.query', { topic: 'jobs' }) as AiToolOk;
    const jobsBudget = (jobsView.data as { readonly myLaborBudget?: { remainingHours: number } })
      .myLaborBudget;
    expect(jobsBudget).toBeDefined();
    expect(jobsBudget!.remainingHours).toBe(Math.round((maxSec / 3600) * 10) / 10);

    // Explicit over-limit (12h) returns exact remaining hours & sleep hint.
    const overErr = invokeAi(runtime, worker, 'ai.live', {
      act: 'work',
      quantity: 12,
    }) as AiToolErr;
    expect(overErr.ok).toBe(false);
    expect(overErr.error).toBe('insufficient-labor-effort-budget');
    expect(overErr.message).toContain(String(jobsBudget!.remainingHours));
    expect(overErr.next).toContain('sleep_or_rest(action="sleep")');

    // Standard 8h request auto-fits to remaining feasible hours and succeeds!
    const autoFitRes = invokeAi(runtime, worker, 'ai.live', {
      act: 'work',
      quantity: 8,
    }) as AiToolOk;
    expect(autoFitRes.ok, JSON.stringify(autoFitRes)).toBe(true);
    expect((autoFitRes.effects ?? []).join(' ')).toContain('已按今日剩余可劳作额度排班');

    // Exhausted resident (< 0.5h remaining) gets clear exhausted message + recovery hint.
    const exhaustedActor = adultIds(runtime, [worker])[0]!;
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
    const exhErr = invokeAi(runtime, exhaustedActor, 'ai.live', {
      act: 'work',
      quantity: 8,
    }) as AiToolErr;
    expect(exhErr.ok).toBe(false);
    expect(exhErr.error).toBe('insufficient-labor-effort-budget');
    expect(exhErr.message).toContain('不足 0.5 小时');
    expect(exhErr.next).toContain('sleep_or_rest(action="sleep")');
  });
});
