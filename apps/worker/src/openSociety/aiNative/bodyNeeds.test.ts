/** Food, medicine, school and the clinic. */
import { addInventory, removeInventory } from '@aivilization/economy';
import {
  clinicOnCallRoster,
  clinicStaffOnDuty,
  hasOwnedEbike,
  type WorldCommandPolicies,
} from '@aivilization/world';
import { afterEach, describe, expect, test } from 'vitest';
import { layoutResidentBrief } from '../../../../residents/src/brainInput/residentBrief';
import { legalCapacityOf } from '../lifeCourse/legalCapacity';
import { adultsOf, bootTown, callTool, closeTowns, moveTo } from '../testFixtures/townForTools';
import type { AiToolErr, AiToolOk } from './selfHeal';

afterEach(closeTowns);

describe('body needs', () => {
  test('a search for several foods finds any of them', () => {
    const { runtime } = bootTown({ withLife: true });
    const buyer = Object.values(runtime.state.world.agents).find(
      (a) => legalCapacityOf(runtime.state, a.agentId) === 'full' && a.locationId !== null,
    )!;
    // Publish a fake secondhand offer whose seller has 0 inventory.
    const seller = Object.values(runtime.state.world.agents).find(
      (a) =>
        a.agentId !== buyer.agentId &&
        legalCapacityOf(runtime.state, a.agentId) === 'full' &&
        (a.inventory['一碗面'] ?? 0) === 0,
    )!;
    const offersMap = runtime.state.world.residentCommerce!.offers as Record<
      string,
      NonNullable<typeof runtime.state.world.residentCommerce>['offers'][string]
    >;
    offersMap['offer-ghost-noodle'] = {
      id: 'offer-ghost-noodle',
      sellerId: seller.agentId,
      kind: 'goods',
      commodity: '一碗面',
      description: 'ghost noodle',
      unitPrice: 800,
      maxQuantity: 50,
      active: true,
      revision: 1,
      at: runtime.state.world.clock.now,
    };

    // Also publish a real backed counter offer for 一碗面 so OR query verifies real hits + ghost exclusion.
    offersMap['offer-real-noodle'] = {
      id: 'offer-real-noodle',
      sellerId: seller.agentId,
      kind: 'goods',
      commodity: '一碗面',
      description: 'real noodle',
      unitPrice: 800,
      maxQuantity: 5,
      shelf: 5,
      counter: true,
      placeId: buyer.locationId!,
      active: true,
      revision: 1,
      at: runtime.state.world.clock.now,
    };

    const marketRes = callTool(runtime, buyer.agentId, 'query_table', {
      topic: 'market',
      filter: '一碗面|米饭|馒头',
    }) as AiToolOk;
    const rows = (marketRes.data as { rows: { offer_id?: string; commodity: string }[] }).rows;
    expect(rows.some((r) => r.offer_id === 'offer-ghost-noodle')).toBe(false);
    expect(rows.some((r) => r.offer_id === 'offer-real-noodle')).toBe(true);

    // Mid-transit resident calling `live.doctor` gets explicit in-transit wait guidance.
    const clinicId = 'county-clinic';
    const otherLoc = Object.keys(runtime.state.world.locations).find((id) => id !== clinicId)!;
    (buyer as { locationId: string | null }).locationId = otherLoc;
    const goRes = callTool(runtime, buyer.agentId, 'go_to', { destination: clinicId });
    expect(goRes.ok).toBe(true);
    const transitRef = callTool(runtime, buyer.agentId, 'health_or_study', {
      action: 'doctor',
    }) as AiToolErr;
    expect(transitRef.ok).toBe(false);
    expect(transitRef.error).toBe(`in-transit-to:${clinicId}`);
  });

  test('the clinic is open while it has staff', () => {
    const { runtime, manifest } = bootTown({ withLife: true });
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
        runtime.state.residents[a.agentId]?.gone === undefined &&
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
    const medRes = callTool(runtime, patient.agentId, 'eat_or_use', {
      item: '药品',
      quantity: 1,
    }) as AiToolOk;
    expect(medRes.ok, JSON.stringify(medRes)).toBe(true);
    expect(runtime.state.world.agents[patient.agentId]!.physiology.health).toBe(82);
    expect(medRes.effects?.join('\n') ?? '').toContain('健康 72 → 82');
    expect(medRes.effects?.join('\n') ?? '').toContain('health_or_study(action="doctor")');

    // Clinic on-call duty admits the patient and conserves money supply.
    const moneyBefore = runtime.state.world.moneySupply;
    const docRes = callTool(runtime, patient.agentId, 'health_or_study', {
      action: 'doctor',
      hours: 1,
    });
    expect(docRes.ok, JSON.stringify(docRes)).toBe(true);
    expect(runtime.state.world.moneySupply).toBe(moneyBefore);
    expect(runtime.state.world.moodByAgent?.[patient.agentId]?.illness).toBeUndefined();

    // When all doctors and nurses resign/leave payroll, clinic closes truthfully with `see-doctor-no-staff-on-duty`.
    const { runtime: emptyRuntime, manifest: emptyManifest } = bootTown({ withLife: true });
    const emptyClinicTerms = (emptyManifest.worldPolicies as WorldCommandPolicies).seeDoctor!
      .clinic!;
    for (const s of Object.values(emptyRuntime.state.world.agents)) {
      if (s.job !== null && emptyClinicTerms.staffOccupations.includes(s.job)) {
        (s as { job: string | null }).job = null;
      }
    }
    const p2 = Object.values(emptyRuntime.state.world.agents).find(
      (a) =>
        emptyRuntime.state.residents[a.agentId]?.gone === undefined &&
        legalCapacityOf(emptyRuntime.state, a.agentId) === 'full',
    )!;
    (p2 as { locationId: string | null }).locationId = clinicId;
    const closedRes = callTool(emptyRuntime, p2.agentId, 'health_or_study', {
      action: 'doctor',
      hours: 1,
    }) as AiToolErr;
    expect(closedRes.ok).toBe(false);
    expect(closedRes.error).toBe('see-doctor-no-staff-on-duty');
  });

  test('a school is named to whoever asks for one', () => {
    const { runtime } = bootTown({ withLife: true });
    const student = Object.values(runtime.state.world.agents).find(
      (a) =>
        runtime.state.residents[a.agentId]?.gone === undefined &&
        legalCapacityOf(runtime.state, a.agentId) === 'full',
    )!;
    (student as { locationId: string | null }).locationId = 'county-home-6';

    const wrongRes = callTool(runtime, student.agentId, 'health_or_study', {
      action: 'study',
      venue_id: 'primary-school',
    }) as AiToolErr;
    expect(wrongRes.ok).toBe(false);
    expect(wrongRes.message).toContain('primary-school');
    expect((wrongRes.candidates ?? []).length).toBeGreaterThan(0);
    expect((wrongRes.candidates ?? []).map((c) => c.id)).toContain('county-school');

    // Moving to school then immediately calling study reports in-transit instead of opaque location error.
    expect(callTool(runtime, student.agentId, 'go_to', { destination: 'county-school' }).ok).toBe(
      true,
    );
    const transitRes = callTool(runtime, student.agentId, 'health_or_study', {
      action: 'study',
      venue_id: 'county-school',
    }) as AiToolErr;
    expect(transitRes.ok).toBe(false);
    expect(transitRes.error).toBe('in-transit-to:county-school');

    // Once physically at school, calling study with target=county-school succeeds cleanly.
    const { runtime: runtime2 } = bootTown({ withLife: true });
    const s2 = Object.values(runtime2.state.world.agents).find(
      (a) =>
        runtime2.state.residents[a.agentId]?.gone === undefined &&
        legalCapacityOf(runtime2.state, a.agentId) === 'full' &&
        runtime2.state.world.agents[a.agentId]!.balance >= 10_000,
    )!;
    (s2 as { locationId: string | null }).locationId = 'county-school';
    const okStudy = callTool(runtime2, s2.agentId, 'health_or_study', {
      action: 'study',
      venue_id: 'county-school',
      hours: 1,
    });
    expect(okStudy.ok, JSON.stringify(okStudy)).toBe(true);
  });

  test('medicine is taken like food', () => {
    const { runtime } = bootTown({ withLife: true });
    const actorId = adultsOf(runtime)[0]!;
    const agent = runtime.state.world.agents[actorId]!;

    // Out of stock: must NOT emit `missing satiety recovery for 药品`.
    (agent.inventory as Record<string, number>)['药品'] = 0;
    const missingRes = callTool(runtime, actorId, 'eat_or_use', { item: '药品' }) as AiToolErr;
    expect(missingRes.ok).toBe(false);
    expect(missingRes.error).not.toContain('missing satiety recovery');
    expect(missingRes.next).toContain('药品');
    expect(missingRes.next).toContain('county-clinic');

    // In stock while sick: routes to consume, recovers +10 health, and notes doctor is still needed.
    (agent.inventory as Record<string, number>)['药品'] = 1;
    (agent.physiology as { health: number }).health = 72;
    const now = runtime.state.world.clock.now;
    (runtime.state.world as { moodByAgent?: Record<string, unknown> }).moodByAgent = {
      ...(runtime.state.world.moodByAgent ?? {}),
      [actorId]: {
        mood: 45,
        stress: 60,
        moodSettledAt: now,
        recentLaborMs: 0,
        laborBuckets: [],
        illness: {
          id: 'ill-test-144',
          startedAt: now,
          trigger: 'stress',
          severity: 0.5,
          healthDecayPerSecond: 0.0001,
          recoverAtMs: now + 36 * 3_600_000,
        },
      },
    };

    const eatMedRes = callTool(runtime, actorId, 'eat_or_use', { item: '药品' }) as AiToolOk;
    expect(eatMedRes.ok).toBe(true);
    expect(runtime.state.world.agents[actorId]!.physiology.health).toBe(82);
    expect((eatMedRes.effects ?? []).join(' ')).toContain('72 → 82');
    expect((eatMedRes.effects ?? []).join(' ')).toContain('county-clinic');

    // Generic held non-food consumable (`日用品`) also transparently consumes instead of failing eat.
    (runtime.state.world.agents[actorId]!.inventory as Record<string, number>)['日用品'] = 1;
    const eatDailyRes = callTool(runtime, actorId, 'eat_or_use', { item: '日用品' }) as AiToolOk;
    expect(eatDailyRes.ok).toBe(true);
  });

  test("one cooks at home, and what one sells is one's own", () => {
    const { runtime } = bootTown({ withLife: true });
    const [cookId] = adultsOf(runtime);
    const cook = cookId!;
    const agent = runtime.state.world.agents[cook]!;
    const homeId = agent.residenceLocationId ?? 'county-home-5';
    (agent as { residenceLocationId: string | null }).residenceLocationId = homeId;
    (agent as { locationId: string | null }).locationId = 'county-mill';
    (agent.physiology as { satiety: number }).satiety = 30;
    (agent.inventory as Record<string, number>)['面粉'] = 5;

    // 1. Outside home: cooking `煮面条` or eating raw `面粉` guides resident home cleanly.
    const awayCook = callTool(runtime, cook, 'eat_or_use', { item: '煮面条' }) as AiToolErr;
    expect(awayCook.ok).toBe(false);
    expect(awayCook.next).toContain(homeId);

    const awayFlour = callTool(runtime, cook, 'eat_or_use', { item: '面粉' }) as AiToolErr;
    expect(awayFlour.ok).toBe(false);
    expect(awayFlour.error).toBe('raw-ingredient-cook-at-home');
    expect(awayFlour.next).toContain(homeId);

    const awayConsumeFlour = callTool(runtime, cook, 'eat_or_use', { item: '面粉' }) as AiToolErr;
    expect(awayConsumeFlour.ok).toBe(false);
    expect(awayConsumeFlour.error).toBe('raw-ingredient-cook-at-home');
    expect(awayConsumeFlour.next).toContain(homeId);

    // 2. At home: `eat_or_use(item= "煮面条")` cooks `面粉` conservatively!
    (agent as { locationId: string | null }).locationId = homeId;
    const satietyBefore = agent.physiology.satiety;
    const homeCookRes = callTool(runtime, cook, 'eat_or_use', { item: '煮面条' }) as AiToolOk;
    expect(homeCookRes.ok).toBe(true);
    expect(runtime.state.world.agents[cook]!.inventory['面粉']).toBe(4);
    expect(runtime.state.world.agents[cook]!.physiology.satiety).toBeGreaterThan(satietyBefore);
    expect((homeCookRes.effects ?? []).join(' ')).toContain('在家用 面粉');

    // At home: `eat_or_use(item= "面粉")` also transparently cooks instead of failing `not a final good`.
    const homeConsumeRes = callTool(runtime, cook, 'eat_or_use', { item: '面粉' }) as AiToolOk;
    expect(homeConsumeRes.ok).toBe(true);
    expect(runtime.state.world.agents[cook]!.inventory['面粉']).toBe(3);

    // 3. Dynamic wake brief marks absent in-person speaker as （已离开） and notes unread DM.
    const brief = layoutResidentBrief({
      mode: 'wake',
      context: {
        simulationTime: 285_300_000,
        wakeReason: 'interrupt:in-person:speaker:ctv2-r089:spk-deadbeef',
        replyWake: { speakerId: 'ctv2-r089', maxSteps: 3 },
        personCards: [{ id: 'ctv2-r089', name: '黄永强', why: ['woke-you'], facts: [] }],
        nearbyPeople: { items: [], total: 0 },
        inbox: {
          items: [
            {
              id: 'msg-1',
              senderId: 'ctv2-r089',
              preview: '我先走了，私信联系',
              sentAt: 285_200_000,
            },
          ],
        },
        stakesFeed: { since: 285_000_000, items: [] },
      },
    });
    expect(brief.text).toContain('黄永强（ctv2-r089）当面对你说了话（已离开，另发有私信）');
    expect(brief.text).toContain('对方已离开，此刻不在你身边');
    expect(brief.text).toContain('私信：黄永强');
  });

  test('the last crumbs can be eaten', () => {
    const { runtime } = bootTown({ count: 40 });
    const actor = adultsOf(runtime)[0]!;
    const homeId = runtime.state.world.agents[actor]!.residenceLocationId!;
    moveTo(runtime, actor, homeId);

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
    const eatRounded = callTool(runtime, actor, 'eat_or_use', { item: '蔬菜', quantity: 0.128359 });
    expect(eatRounded.ok, eatRounded.ok ? undefined : eatRounded.error).toBe(true);
    expect(runtime.state.world.agents[actor]!.inventory['蔬菜'] ?? 0).toBe(0);
    const satAfterVeg = runtime.state.world.agents[actor]!.physiology.satiety;
    expect(satAfterVeg).toBeGreaterThan(satBefore);

    // Omit quantity on 0.983469 面粉 at home: eats exact remaining tail instead of failing on default 1.
    const eatTail = callTool(runtime, actor, 'eat_or_use', { item: '面粉' });
    expect(eatTail.ok, eatTail.ok ? undefined : eatTail.error).toBe(true);
    expect(runtime.state.world.agents[actor]!.inventory['面粉'] ?? 0).toBe(0);
    expect(runtime.state.world.agents[actor]!.physiology.satiety).toBeGreaterThan(satAfterVeg);
  });

  test('dust is no stock', () => {
    const start = { 猪肉: 0.3 };
    const dusted = removeInventory(start, '猪肉', 0.3 - 6.245e-17);
    expect(Object.hasOwn(dusted, '猪肉')).toBe(false);

    const addedDust = addInventory({}, '大米', 5e-7);
    expect(Object.hasOwn(addedDust, '大米')).toBe(false);

    const roundedClean = addInventory({ 面粉: 0.1 }, '面粉', 0.2);
    expect(roundedClean['面粉']).toBe(0.3);

    // Eating a 0.05 fractional tail clears it to zero and scales satiety proportionally.
    const { runtime } = bootTown({ count: 150, seed: 'shift-left-item155' });
    const actor = adultsOf(runtime)[0]!;
    Object.assign(runtime.state.world, {
      agents: {
        ...runtime.state.world.agents,
        [actor]: {
          ...runtime.state.world.agents[actor]!,
          physiology: { ...runtime.state.world.agents[actor]!.physiology, satiety: 40 },
          inventory: { 猪肉: 0.05 },
        },
      },
    });
    runtime.beginTurn(actor);
    const eaten = callTool(runtime, actor, 'eat_or_use', { item: '猪肉' });
    expect(eaten.ok, eaten.ok ? undefined : JSON.stringify(eaten)).toBe(true);
    expect(Object.hasOwn(runtime.state.world.agents[actor]!.inventory, '猪肉')).toBe(false);
    expect(runtime.state.world.agents[actor]!.physiology.satiety).toBeGreaterThan(40);
    runtime.finishTurn(actor, { summary: 'ate-tail' });
  });

  test('a bike just bought can be ridden', () => {
    const { runtime } = bootTown({ withLife: true });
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

    const goRes = callTool(runtime, buyer.agentId, 'go_to', {
      destination: 'county-clinic',
      mode: 'ebike',
    });
    expect(goRes.ok, JSON.stringify(goRes)).toBe(true);
  });

  test('a habit once set runs, and read messages are read', () => {
    const { runtime } = bootTown({ withLife: true });
    const [actor] = adultsOf(runtime) as [string];
    const setRes = callTool(runtime, actor, 'manage_habit', {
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

    // They read it where their days are, change it by its kind, and stop it.
    const read = () =>
      JSON.stringify(callTool(runtime, actor, 'query_table', { topic: 'calendar' }));
    expect(read()).toContain('饱腹低于 45 就吃，先吃大米');
    const capped = callTool(runtime, actor, 'manage_habit', {
      action: 'set',
      kind: 'eat',
      max_price_yuan: 9,
    });
    expect(JSON.stringify(capped)).toContain(
      '饱腹低于 45 就吃，先吃大米；手里和家里都没有就去买，每份不超过 9 元',
    );
    const none = callTool(runtime, actor, 'manage_habit', { action: 'cancel', kind: 'buy' });
    expect(none.ok).toBe(false);
    expect(JSON.stringify(none)).toContain('你现在的习惯');

    // Force a draft routine, then update it via habit(set) -> must become active immediately.
    const mutableResident = runtime.state.residents[actor] as unknown as {
      routines: { id: string; status: string; revision: number; spec: { kind: string } }[];
    };
    const draft = mutableResident.routines.find((r) => r.id === activeEat!.id)!;
    draft.status = 'draft';
    const reactivated = callTool(runtime, actor, 'manage_habit', {
      action: 'set',
      kind: 'eat',
      item: '大米',
      below_threshold: 50,
    });
    expect(reactivated.ok, JSON.stringify(reactivated)).toBe(true);
    expect(
      runtime.state.residents[actor]?.routines?.find((r) => r.id === activeEat!.id)?.status,
    ).toBe('active');

    const over = callTool(runtime, actor, 'manage_habit', { action: 'cancel', kind: 'eat' });
    expect(over.ok, JSON.stringify(over)).toBe(true);
    expect(read()).not.toContain('先吃大米');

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
    const qMsgs = callTool(runtime, actor, 'query_table', { topic: 'messages' });
    expect(qMsgs.ok).toBe(true);
    expect(runtime.state.residents[actor]?.unreadMessageIds).toEqual([]);

    // A wake reads the messages it opened with; one that arrives meanwhile, even at the same
    // instant, waits for the next.
    const receive = (id: string) => {
      const at = runtime.state.world.clock.now;
      (runtime.state.information.messages as Record<string, unknown>)[id] = {
        id,
        senderId: 'ctv2-r073',
        recipientId: actor,
        content: id,
        sentAt: at,
      };
      const resident = runtime.state.residents[actor] as unknown as { unreadMessageIds: string[] };
      resident.unreadMessageIds = [...resident.unreadMessageIds, id];
    };
    const newMsg = 'msg-arrived-midturn';
    runtime.finishTurn(actor, { summary: 'done', status: 'completed' });
    receive('msg-old-delivered');
    runtime.beginTurn(actor);
    receive(newMsg);
    runtime.finishTurn(actor, { summary: 'done', status: 'completed' });
    expect(runtime.state.residents[actor]?.unreadMessageIds).toEqual([newMsg]);
  });
});
