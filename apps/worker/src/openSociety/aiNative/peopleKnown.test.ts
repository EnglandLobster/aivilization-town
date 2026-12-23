/** Who is meant, and what is known of them. */
import { enterpriseRoleLabel } from '@aivilization/enterprise';
import { asAgentId } from '@aivilization/sim-core';
import { writeOutworkByAgent } from '@aivilization/world';
import { afterEach, describe, expect, test } from 'vitest';
import { wakeReasonText } from '../../../../residents/src/brainInput/plainText';
import { householdCareInterruptSource, householdCareReasons } from '../household/householdSignals';
import { wardCareUrgentSource } from '../household/wardUrgentSignals';
import { buildAuthorizedFactProjection } from '../ledger/authorizedFacts';
import { legalCapacityOf } from '../lifeCourse/legalCapacity';
import { residentIdentity } from '../residentIdentity';
import { adultsOf, bootTown, callTool, closeTowns, moveTo } from '../testFixtures/townForTools';
import type { OpenSocietyState } from '../types';
import type { AiToolErr, AiToolOk } from './selfHeal';

afterEach(closeTowns);

describe('people', () => {
  test('of several, whoever is here hears it, and whoever cannot be reached is named', () => {
    const { runtime } = bootTown({ count: 40, withLife: true });
    const [speaker, here] = adultsOf(runtime) as [string, string];
    const { entries } = runtime.state.w2b!.families['contacts'] as {
      readonly entries: Readonly<Record<string, unknown>>;
    };
    const stranger = adultsOf(runtime, [speaker, here]).find(
      (id) => entries[`${speaker}/${id}`] === undefined,
    )!;
    moveTo(runtime, speaker, 'county-market');
    moveTo(runtime, here, 'county-market');
    moveTo(runtime, stranger, 'county-school');
    const told = callTool(runtime, speaker, 'talk', {
      text: '集日一起出摊吧。',
      to_person: `${here}、${stranger}`,
    });
    expect(told.ok, JSON.stringify(told)).toBe(true);
    const said = told.ok ? (told.effects ?? []).join('\n') : '';
    expect(said).toMatch(new RegExp(`当面对 .*${here}.* 说`, 'u'));
    expect(said).toMatch(new RegExp(`${stranger}.*没有听到`, 'u'));
  });

  test('of two with one name, the one who is here is meant', () => {
    const { runtime } = bootTown({ withLife: true, count: 150 });
    const supermarket = runtime.state.world.enterprises['supermarket']!;
    const clerkId = supermarket.employeeAgentIds[0]!;
    const adults = adultsOf(runtime, [clerkId, supermarket.ownerAgentId]);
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
    const sayOk = callTool(runtime, speakerId, 'talk', {
      to_person: dupName,
      text: '你好，就在你对面说。',
    }) as AiToolOk;
    expect(sayOk.ok).toBe(true);
    expect((sayOk.effects ?? []).join(' ')).toContain(clerkId);
    const data = sayOk.data as { readonly recipient_ids?: readonly string[] };
    expect(data.recipient_ids).toEqual([clerkId]);

    // Remote pay MUST NOT guess even when one namesake is standing right here.
    const payErr = callTool(runtime, speakerId, 'transfer_pay', {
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
    const sayTieErr = callTool(runtime, speakerId, 'talk', {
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
    const sayTransitErr = callTool(runtime, speakerId, 'talk', {
      to_person: dupName,
      text: '你还在路上吗？',
    }) as AiToolErr;
    expect(sayTransitErr.ok).toBe(false);
    expect(sayTransitErr.error).toBe('ambiguous-resident');
  });

  test('who somebody is at a firm, and the offers still open with them', () => {
    const { runtime, manifest } = bootTown({ withLife: true, count: 150 });
    const supermarket = runtime.state.world.enterprises['supermarket']!;
    const ownerId = supermarket.ownerAgentId;
    const clerkId = supermarket.employeeAgentIds[0]!;
    const managerId = supermarket.employeeAgentIds[1] ?? clerkId;
    const shareholderId = adultsOf(runtime, [ownerId, clerkId, managerId])[0]!;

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
    expect(enterpriseRoleLabel(firmWithManagerAndShare, shareholderId, '超市店员')).toBe('合伙人');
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
    const p1 = callTool(runtime, ownerId, 'propose_agreement', {
      to_person: shareholderId,
      template: 'paid_task',
      my_side: 'pay',
      place_id: 'county-restaurant',
      text: '帮忙看店一天',
      task: '看店',
      amount_yuan: 150,
      due_time: '第 3 天 12:00',
    }) as AiToolOk;
    expect(p1.ok).toBe(true);
    const a1 = (p1.data as { readonly proposed: string }).proposed;

    const p2 = callTool(runtime, shareholderId, 'propose_agreement', {
      to_person: ownerId,
      template: 'paid_task',
      my_side: 'pay',
      place_id: 'county-restaurant',
      text: '我也提个看店方案',
      task: '看店',
      amount_yuan: 160,
      due_time: '第 3 天 12:00',
    }) as AiToolOk;
    expect(p2.ok).toBe(true);
    expect((p2.effects ?? []).join(' ')).toContain(a1);
  });

  test('work agreed on is confirmed, not clocked in', () => {
    const { runtime } = bootTown({ withLife: true });
    const agents = Object.values(runtime.state.world.agents).filter(
      (a) =>
        runtime.state.residents[a.agentId]?.gone === undefined &&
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

    Object.assign(worker, { locationId: employer.locationId });
    // Propose and accept a temporary trial-work deed agreement with money leg.
    const proposeRes = callTool(runtime, employer.agentId, 'propose_agreement', {
      to_person: worker.agentId,
      template: 'paid_task',
      my_side: 'pay',
      place_id: 'county-restaurant',
      text: '镇食堂临时杂工试工一天',
      task: '洗碗择菜试工一天',
      amount_yuan: 150,
      due_time: '第 2 天 16:00',
    }) as AiToolOk;
    expect(proposeRes.ok, JSON.stringify(proposeRes)).toBe(true);
    const agId = Object.keys(runtime.state.agreements!.agreements).at(-1)!;
    const acceptRes = callTool(runtime, worker.agentId, 'respond_agreement', {
      ref_id: agId,
      answer: 'accept',
    });
    expect(acceptRes.ok, JSON.stringify(acceptRes)).toBe(true);

    const deedOb = Object.values(runtime.state.agreements!.obligations).find(
      (o) => o.source.id === agId && o.content.kind === 'deed',
    )!;
    expect(deedOb).toBeDefined();

    // Debtor calling respond(start/complete) gets role-aware deed guidance instead of service:unknown-order.
    const startRes = callTool(runtime, worker.agentId, 'respond_agreement', {
      ref_id: deedOb.id,
      answer: 'start',
    }) as AiToolErr;
    expect(startRes.ok).toBe(false);
    expect(startRes.error).not.toContain('service:unknown-order');
    expect(startRes.error).toBe('agreement-deed-requires-creditor-confirm');
    expect(startRes.next).toContain(`respond_agreement(ref_id="${deedOb.id}", answer="confirm")`);

    // Unattached worker calling live(work, target=A*.1) gets deed guidance instead of current-public-employment-required.
    const liveDeedRes = callTool(runtime, worker.agentId, 'work_shift', {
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
    const confirmRes = callTool(runtime, employer.agentId, 'respond_agreement', {
      ref_id: deedOb.id,
      answer: 'complete',
    });
    expect(confirmRes.ok, JSON.stringify(confirmRes)).toBe(true);
    expect(runtime.state.agreements!.obligations[deedOb.id]?.status).toBe('fulfilled');
    expect(runtime.state.world.moneySupply).toBe(moneyBefore);
  });

  test('the family hears who is ill and of what', () => {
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
    const { runtime } = bootTown({ withLife: true });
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
});
