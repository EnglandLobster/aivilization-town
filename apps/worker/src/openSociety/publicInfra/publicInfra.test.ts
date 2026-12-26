import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import {
  applyWorldEvent,
  effectiveClinicCapacity,
  parsePublicInfraTarget,
  publicInfraAddedCapacityOf,
  publicInfraSpentWithinDay,
  publicInfraTierOf,
  readPublicInfraState,
  readStateOwnedState,
  type WorldEvent,
} from '@aivilization/world';
import { createEventEnvelope } from '@aivilization/sim-core';
import { type AiToolErr, type AiToolOk } from '../aiNative';
import { legalCapacityOf } from '../lifeCourse/legalCapacity';
import { computeOutsideBalanceOfPayments, foldOutsideBopWorldEvent } from '../outside';
import { createTownManifest, townLifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { buildInfrastructureProjectsView } from './index';

const roots: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];

afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function freshTown(treasuryCents = 20_000_000, count = 40) {
  const root = mkdtempSync(join(tmpdir(), 'public-infra-test-'));
  roots.push(root);
  const manifest = createTownManifest({
    count,
    seed: 'public-infra-seed',
    ...townLifeFeatures(),
  });
  const runtime = new OpenSocietyRuntime(root, manifest);
  runtimes.push(runtime);
  if (
    runtime.state.world.publicGovernance?.authority.offices?.seats['mayor']?.holder === undefined
  ) {
    runtime.advanceTime(300_000, 'seat-acting-mayor');
  }
  const mayorId =
    runtime.state.world.publicGovernance?.authority.offices?.seats['mayor']?.holder?.residentId;
  if (mayorId === undefined) throw new Error('mayor not seated');
  (runtime.state.world as { treasury: number }).treasury = treasuryCents;
  return { root, runtime, manifest, mayorId };
}

/** Until the lorries with the materials of all works have been. */
function untilBuilt(runtime: OpenSocietyRuntime): void {
  for (
    let i = 0;
    Object.keys(readPublicInfraState(runtime.state.world)?.works ?? {}).length > 0;
    i++
  )
    expect(runtime.advanceTime(1_800_000, `lorries-${i}`).ok).toBe(true);
}

describe('public-infra-v1: tax-funded public infrastructure expansion', () => {
  test('target alias parser and legacy snapshot defaults', () => {
    expect(parsePublicInfraTarget('infra:clinic')).toBe('clinic');
    expect(parsePublicInfraTarget('诊所')).toBe('clinic');
    expect(parsePublicInfraTarget('infra:water-works')).toBe('water-works');
    expect(parsePublicInfraTarget('供水站')).toBe('water-works');
    expect(parsePublicInfraTarget('infra:power-station')).toBe('power-station');
    expect(parsePublicInfraTarget('变电所')).toBe('power-station');
    expect(parsePublicInfraTarget('infra:road')).toBe('road');
    expect(parsePublicInfraTarget('infra:intertown-road')).toBe('road');
    expect(parsePublicInfraTarget('infra:transit')).toBe('road');
    expect(parsePublicInfraTarget('unknown-thing')).toBeUndefined();

    const { runtime } = freshTown();
    expect(readPublicInfraState(runtime.state.world)).toBeUndefined();
    expect(publicInfraTierOf(runtime.state.world, 'clinic')).toBe(0);
    expect(publicInfraAddedCapacityOf(runtime.state.world, 'clinic')).toBe(0);
    expect(publicInfraAddedCapacityOf(runtime.state.world, 'water-works')).toBe(0);
    expect(publicInfraAddedCapacityOf(runtime.state.world, 'power-station')).toBe(0);
    expect(publicInfraAddedCapacityOf(runtime.state.world, 'road')).toBe(0);
    expect(publicInfraSpentWithinDay(runtime.state.world, runtime.state.world.clock.now)).toBe(0);
  });

  test('query(gov) and query(utilities) expose all 4 infrastructureProjects', () => {
    const { runtime, mayorId } = freshTown();
    runtime.beginTurn(mayorId);
    const govQ = runtime.invoke(mayorId, {
      name: 'query_table',
      arguments: { topic: 'gov' },
      requestId: 'infra-q-gov',
    });
    const utilQ = runtime.invoke(mayorId, {
      name: 'query_table',
      arguments: { topic: 'utilities' },
      requestId: 'infra-q-util',
    });
    runtime.finishTurn(mayorId, { summary: 'query-infra' });

    expect(govQ.ok).toBe(true);
    expect(utilQ.ok).toBe(true);
    const govProjects = (
      govQ as unknown as AiToolOk<{
        readonly infrastructure_projects: readonly Record<string, unknown>[];
      }>
    ).data.infrastructure_projects;
    const utilProjects = (
      utilQ as unknown as AiToolOk<{
        readonly infrastructure_projects: readonly Record<string, unknown>[];
      }>
    ).data.infrastructure_projects;
    expect(govProjects.map((p) => p.target_id)).toEqual([
      'clinic',
      'water-works',
      'power-station',
      'road',
    ]);
    expect(utilProjects).toEqual(govProjects);
    for (const proj of govProjects) {
      expect(proj.tier).toBe(0);
      expect(proj.added_capacity).toBe(0);
      expect(proj.estimated_cost_yuan).not.toBeNull();
      expect(proj.estimated_cost_yuan as number).toBeGreaterThan(0);
      expect(proj.procurement_ready).toBe(true);
      expect(String(proj.invest_command)).toContain(`infra:${String(proj.target_id)}`);
    }
  });

  test('non-mayor is rejected with public-office-holder-required', () => {
    const { runtime, mayorId } = freshTown();
    const citizen = Object.keys(runtime.state.world.agents)
      .sort()
      .find((id) => id !== mayorId && legalCapacityOf(runtime.state, id) === 'full')!;
    const treasuryBefore = runtime.state.world.treasury!;
    const supplyBefore = runtime.state.world.moneySupply;

    runtime.beginTurn(citizen);
    const res = runtime.invoke(citizen, {
      name: 'civic_governance',
      arguments: { action: 'public_spend', to_account: 'infra:clinic', amount_yuan: 10_000 },
      requestId: 'infra-unauthorized',
    });
    runtime.finishTurn(citizen, { summary: 'unauthorized-infra' });

    expect(res.ok).toBe(false);
    expect(res.error).toBe('public-office-holder-required');
    expect(runtime.state.world.treasury).toBe(treasuryBefore);
    expect(runtime.state.world.moneySupply).toBe(supplyBefore);
    expect(publicInfraTierOf(runtime.state.world, 'clinic')).toBe(0);
  });

  test('mayor upgrades clinic using real local counter first + port import shortfall with exact conservation', () => {
    const { runtime, manifest, mayorId } = freshTown(20_000_000);
    const seller = Object.keys(runtime.state.world.agents)
      .sort()
      .find((id) => id !== mayorId && legalCapacityOf(runtime.state, id) === 'full')!;
    const clinicLoc = Object.values(runtime.state.world.locations).find(
      (l) => l.kind === 'healthcare',
    )!;
    const clinicBaseCap = effectiveClinicCapacity(runtime.state.world, clinicLoc.locationId);

    // Put a local brick counter with 2 thousand-bricks @ 500 yuan (below port ask!)
    const sellerAgent = runtime.state.world.agents[seller]!;
    (runtime.state.world.agents as Record<string, typeof sellerAgent>)[seller] = {
      ...sellerAgent,
      inventory: { ...sellerAgent.inventory, 砖: 2 },
    };
    const openOfferEvent = createEventEnvelope({
      id: 'infra-test-open-brick',
      simulationId: manifest.simulationId,
      type: 'ResidentCommerceCommitted',
      sequence: runtime.state.worldSequence + 1,
      occurredAt: runtime.state.world.clock.now,
      payload: {
        policyVersion: 'resident-commerce-v1' as const,
        events: [
          {
            type: 'OfferChanged' as const,
            offer: {
              id: 'offer-local-brick-infra',
              sellerId: seller,
              kind: 'goods' as const,
              commodity: '砖',
              description: '本地红砖',
              unitPrice: 50_000, // 500 yuan each -> 2 = 1,000 yuan
              maxQuantity: 10,
              placeId: clinicLoc.locationId,
              deliveryMode: 'in-person' as const,
              confirmationTimeoutMs: 86_400_000,
              counter: true as const,
              shelf: 2,
              revision: 1,
              active: true,
              at: runtime.state.world.clock.now,
            },
          },
        ],
        transactions: [],
        stockTransfers: [{ commodity: '砖', from: seller, to: 'escrow', quantity: 2 }],
      },
    }) as unknown as WorldEvent;
    const mutableState = runtime.state as {
      world: typeof runtime.state.world;
      worldSequence: number;
    };
    mutableState.world = applyWorldEvent(runtime.state.world, openOfferEvent);
    mutableState.worldSequence += 1;

    const beforeWorld = runtime.state.world;
    const treasuryBefore = beforeWorld.treasury!;
    const sellerBefore = beforeWorld.agents[seller]!.balance;
    const supplyBefore = beforeWorld.moneySupply;
    const eventsBefore = runtime.state.worldSequence;

    runtime.beginTurn(mayorId);
    const upgradeRes = runtime.invoke(mayorId, {
      name: 'civic_governance',
      arguments: {
        action: 'public_spend',
        to_account: 'infra:clinic',
        amount_yuan: 15_000,
        text: '扩建县镇卫生院15张床位',
      },
      requestId: 'infra-upgrade-clinic-1',
    });
    runtime.finishTurn(mayorId, { summary: 'upgrade-clinic' });

    expect(upgradeRes.ok, JSON.stringify(upgradeRes)).toBe(true);
    const data = (upgradeRes as unknown as AiToolOk<Record<string, unknown>>).data;
    expect(data.target_id).toBe('clinic');
    expect(data.tier).toBe(1);
    expect(data.delta_capacity).toBe(15);
    expect(data.local_spend_yuan).toBe(1_000);
    expect(data.import_spend_yuan as number).toBeGreaterThan(0);

    const localCents = Math.round((data.local_spend_yuan as number) * 100);
    const importCents = Math.round((data.import_spend_yuan as number) * 100);
    const totalCents = localCents + importCents;

    // Exact double-entry conservation:
    // - treasury dropped by totalCents
    // - local seller gained exact localCents (and shelf dropped from 2 -> 0!)
    // - moneySupply dropped by ONLY importCents (domestic leg net delta = 0!)
    expect(runtime.state.world.treasury).toBe(treasuryBefore - totalCents);
    expect(runtime.state.world.agents[seller]!.balance).toBe(sellerBefore + localCents);
    expect(runtime.state.world.residentCommerce!.offers['offer-local-brick-infra']!.shelf).toBe(0);
    expect(runtime.state.world.moneySupply).toBe(supplyBefore - importCents);
    // Paid, and not there: the beds are when the materials are.
    expect(effectiveClinicCapacity(runtime.state.world, clinicLoc.locationId)).toBe(clinicBaseCap);
    const paid = runtime.state.world;
    untilBuilt(runtime);
    expect(effectiveClinicCapacity(runtime.state.world, clinicLoc.locationId)).toBe(
      clinicBaseCap + 15,
    );
    expect(publicInfraTierOf(runtime.state.world, 'clinic')).toBe(1);
    expect(runtime.state.worldSequence).toBeGreaterThan(eventsBefore);

    // Verify BoP fold classifies the import outflow with zero residual!
    const commits = runtime.journal.readCommits(1, 500);
    const infraEvent = commits
      .flatMap((c) => c.worldEvents ?? [])
      .find((e) => e.type === 'PublicInfraOrdered');
    expect(infraEvent).toBeDefined();
    if (infraEvent !== undefined) {
      const replayed = applyWorldEvent(beforeWorld, infraEvent);
      expect(replayed.treasury).toBe(paid.treasury);
      expect(replayed.moneySupply).toBe(paid.moneySupply);
      expect(replayed.agents[seller]!.balance).toBe(paid.agents[seller]!.balance);
      const fold = foldOutsideBopWorldEvent(undefined, {
        event: infraEvent,
        before: beforeWorld,
        after: replayed,
      });
      const bop = computeOutsideBalanceOfPayments({ world: replayed, outsideBop: fold });
      expect(bop.reconciled).toBe(true);
      expect(bop.lifetime.publicWorksOutflowYuan).toBe(importCents / 100);
    }
  });

  test('water-works, power-station, and road upgrades scale real stateOwned targets and road capacity', () => {
    const { runtime, manifest, mayorId } = freshTown(50_000_000, 150);
    const soBefore = readStateOwnedState(runtime.state.world)!;
    const waterBefore = soBefore.enterprises['water-works']!.minShelfTarget;
    const powerBefore = soBefore.enterprises['power-station']!.minShelfTarget;
    const waterSkuBefore =
      runtime.state.world.enterprises['water-works']?.operatingPolicy?.skus['水']?.targetShelf;
    const powerSkuBefore =
      runtime.state.world.enterprises['power-station']?.operatingPolicy?.skus['电']?.targetShelf;
    const roadBefore = publicInfraAddedCapacityOf(runtime.state.world, 'road');

    runtime.beginTurn(mayorId);
    const wRes = runtime.invoke(mayorId, {
      name: 'civic_governance',
      arguments: { action: 'public_spend', to_account: 'infra:water-works', amount_yuan: 15_000 },
      requestId: 'infra-water-1',
    });
    const pRes = runtime.invoke(mayorId, {
      name: 'civic_governance',
      arguments: { action: 'public_spend', to_account: 'infra:power-station', amount_yuan: 15_000 },
      requestId: 'infra-power-1',
    });
    const rRes = runtime.invoke(mayorId, {
      name: 'civic_governance',
      arguments: { action: 'public_spend', to_account: 'infra:road', amount_yuan: 15_000 },
      requestId: 'infra-road-1',
    });
    runtime.finishTurn(mayorId, { summary: 'upgrade-all-three' });

    expect(wRes.ok, JSON.stringify(wRes)).toBe(true);
    expect(pRes.ok, JSON.stringify(pRes)).toBe(true);
    expect(rRes.ok, JSON.stringify(rRes)).toBe(true);

    untilBuilt(runtime);
    const soAfter = readStateOwnedState(runtime.state.world)!;
    expect(soAfter.enterprises['water-works']!.minShelfTarget).toBe(waterBefore + 50);
    expect(soAfter.enterprises['power-station']!.minShelfTarget).toBe(powerBefore + 200);
    if (waterSkuBefore !== undefined) {
      expect(
        runtime.state.world.enterprises['water-works']?.operatingPolicy?.skus['水']?.targetShelf,
      ).toBe(waterSkuBefore + 50);
    }
    if (powerSkuBefore !== undefined) {
      expect(
        runtime.state.world.enterprises['power-station']?.operatingPolicy?.skus['电']?.targetShelf,
      ).toBe(powerSkuBefore + 200);
    }
    expect(publicInfraAddedCapacityOf(runtime.state.world, 'road')).toBe(roadBefore + 500);

    const views = buildInfrastructureProjectsView(runtime.state, manifest, mayorId);
    expect(views.find((v) => v.targetId === 'water-works')!.tier).toBe(1);
    expect(views.find((v) => v.targetId === 'power-station')!.tier).toBe(1);
    expect(views.find((v) => v.targetId === 'road')!.tier).toBe(1);
  });

  test('daily fiscal cap combines office payments and public infrastructure spending', () => {
    // 50,000 yuan treasury -> 10% daily cap = 5,000 yuan -> 1 clinic upgrade (~3,540 yuan) fits, 2nd exceeds cap!
    const { runtime, mayorId } = freshTown(5_000_000);
    runtime.beginTurn(mayorId);
    const first = runtime.invoke(mayorId, {
      name: 'civic_governance',
      arguments: { action: 'public_spend', to_account: 'infra:clinic', amount_yuan: 5_000 },
      requestId: 'infra-cap-1',
    });
    const second = runtime.invoke(mayorId, {
      name: 'civic_governance',
      arguments: { action: 'public_spend', to_account: 'infra:water-works', amount_yuan: 5_000 },
      requestId: 'infra-cap-2',
    });
    runtime.finishTurn(mayorId, { summary: 'infra-daily-cap' });

    expect(first.ok, JSON.stringify(first)).toBe(true);
    expect(second.ok).toBe(false);
    expect((second as unknown as AiToolErr).error).toBe('public-office-daily-pay-limit');
    expect(readPublicInfraState(runtime.state.world)!.works).toHaveProperty('clinic');
  });
});
