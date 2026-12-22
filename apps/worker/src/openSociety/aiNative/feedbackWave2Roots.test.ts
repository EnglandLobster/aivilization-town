/**
 * Item 140 regression suite: first-principles root fixes for lr44 Wave 2 resident feedback
 * (#52–#121, Tasks A–D).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { netOpenJobSlots } from '@aivilization/enterprise';
import type { WorldCommandPolicies } from '@aivilization/world';
import { createTownManifest, townLifeFeatures } from '../runProfile';
import { bodySleepForResident } from '../body/bodySleep';
import { legalCapacityOf } from '../lifeCourse/legalCapacity';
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
  const dir = mkdtempSync(join(tmpdir(), 'item140-'));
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

describe('Item 140: lr44 Wave 2 resident feedback root fixes', () => {
  test('Task A: post_job interprets quantity as new vacancies (headcount cap = employees + quantity) and minor open jobs filter heavy work', () => {
    const { runtime } = bootCountyG2({ withLife: true });
    const waterWorks = runtime.state.world.enterprises['water-works']!;
    const owner = waterWorks.ownerAgentId;
    const empCount = waterWorks.employeeAgentIds.length;
    expect(waterWorks.maxEmployees).toBeGreaterThan(empCount);

    const postRes = invokeAi(runtime, owner, 'manage_enterprise', {
      action: 'post_job',
      firm_id: 'water-works',
      open_slots: 1,
      daily_wage_yuan: 168,
    });
    expect(postRes.ok).toBe(true);
    const updated = runtime.state.world.enterprises['water-works']!;
    expect(updated.jobPosting?.openSlots).toBe(empCount + 1);
    expect(netOpenJobSlots(updated)).toBe(1);

    const jobsView = invokeAi(runtime, owner, 'query_table', {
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
      const openMinorJobs = invokeAi(runtime, minor, 'query_table', {
        topic: 'jobs',
        scope: 'open',
      }) as AiToolOk;
      const openRows = (openMinorJobs.data as { enterpriseJobs: { enterpriseId: string }[] })
        .enterpriseJobs;
      expect(openRows.some((j) => j.enterpriseId === heavyFirm.enterpriseId)).toBe(false);

      const applyHeavy = invokeAi(runtime, minor, 'job_employment', {
        action: 'apply',
        firm_id: heavyFirm.enterpriseId,
      }) as AiToolErr;
      expect(applyHeavy.ok).toBe(false);
      expect(applyHeavy.error).toBe('light-work-only');
    }
  });

  test('Task B: live.stop ends active labor directly, and bodySleep honors explicit wake grace window', () => {
    const { runtime, manifest } = bootCountyG2({ withLife: true });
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
    const stopRes = invokeAi(runtime, owner, 'work_shift', { action: 'stop' });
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
    const sleepStart = invokeAi(runtime, adult.agentId, 'sleep_or_rest', {
      action: 'sleep',
      hours: 6,
    });
    expect(sleepStart.ok).toBe(true);
    expect(runtime.state.world.residentRest?.activeByActor[adult.agentId]).toBeDefined();

    const wakeRes = invokeAi(runtime, adult.agentId, 'sleep_or_rest', { action: 'wake' });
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

  test('Task C: utility grid buy works town-wide, pay(enterprise, commodity) contributes stock conserving total, and export infers sole stocked firm', () => {
    const { runtime } = bootCountyG2({ withLife: true });
    const power = runtime.state.world.enterprises['power-station']!;
    const mill = runtime.state.world.enterprises['mill']!;
    const millOwner = mill.ownerAgentId;
    const homePlace = Object.keys(runtime.state.world.locations).find(
      (id) => id !== power.placeId && id.includes('home'),
    )!;
    const buyer = runtime.state.world.agents[millOwner]!;
    (buyer as { locationId: string | null }).locationId = homePlace;
    (buyer as { balance: number }).balance = 100_000;

    // Ensure power-station has an active counter offer for 电.
    const powerOffer = Object.values(runtime.state.world.residentCommerce?.offers ?? {}).find(
      (o) =>
        o.active &&
        o.commodity === '电' &&
        o.sellerAccount?.kind === 'enterprise' &&
        o.sellerAccount.id === 'power-station',
    );
    expect(powerOffer).toBeDefined();

    // Buying electricity from home succeeds immediately over the power grid!
    const buyElec = invokeAi(runtime, millOwner, 'market_buy', {
      item_or_offer_id: powerOffer!.id,
      quantity: 5,
    });
    expect(buyElec.ok, buyElec.ok ? '' : buyElec.message).toBe(true);
    expect(runtime.state.world.agents[millOwner]!.inventory['电'] ?? 0).toBeGreaterThanOrEqual(5);

    // Contributing personal goods to sole-owned enterprise conserves total inventory.
    const personalBefore = runtime.state.world.agents[millOwner]!.inventory['电'] ?? 0;
    const firmBefore = runtime.state.world.enterprises['mill']!.inventory['电'] ?? 0;
    const contribute = invokeAi(runtime, millOwner, 'transfer_pay', {
      to_account: 'enterprise:mill',
      commodity: '电',
      quantity: 5,
    });
    expect(contribute.ok, contribute.ok ? '' : contribute.message).toBe(true);
    expect(runtime.state.world.agents[millOwner]!.inventory['电'] ?? 0).toBe(personalBefore - 5);
    expect(runtime.state.world.enterprises['mill']!.inventory['电'] ?? 0).toBe(firmBefore + 5);

    // Exporting with 0 personal stock when sole operable firm holds warehouse stock infers the firm cleanly.
    const cement = runtime.state.world.enterprises['cement-works']!;
    const cementOwner = cement.ownerAgentId;
    (runtime.state.world.agents[cementOwner]!.inventory as Record<string, number>)['水泥'] = 0;
    (cement.inventory as Record<string, number>)['水泥'] = 10;
    const firmCashBefore = cement.balance;
    const expRes = invokeAi(runtime, cementOwner, 'port_or_intertown_trade', {
      action: 'export',
      commodity: '水泥',
      quantity: 2,
    });
    expect(expRes.ok, expRes.ok ? '' : expRes.message).toBe(true);
    expect(runtime.state.world.enterprises['cement-works']!.inventory['水泥']).toBe(8);
    expect(runtime.state.world.enterprises['cement-works']!.balance).toBeGreaterThan(
      firmCashBefore,
    );
  });

  test('Task D: OR target query(market) finds food, live stock hides zero-stock secondhand offers, and transit refusal guides wait', () => {
    const { runtime } = bootCountyG2({ withLife: true });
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

    const marketRes = invokeAi(runtime, buyer.agentId, 'query_table', {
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
    const goRes = invokeAi(runtime, buyer.agentId, 'go_to', { destination: clinicId });
    expect(goRes.ok).toBe(true);
    const transitRef = invokeAi(runtime, buyer.agentId, 'health_or_study', {
      action: 'doctor',
    }) as AiToolErr;
    expect(transitRef.ok).toBe(false);
    expect(transitRef.error).toBe(`in-transit-to:${clinicId}`);
    expect(transitRef.message).toContain('途中');
  });
});
