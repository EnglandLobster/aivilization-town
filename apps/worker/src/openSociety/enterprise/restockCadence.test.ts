import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { ENTERPRISE_OPERATING_POLICY_VERSION } from '@aivilization/enterprise';
import { asAgentId } from '@aivilization/sim-core';
import { newPropertyRecord, propertyParcelKey } from '@aivilization/premises';
import {
  applyWorldEvent,
  readEnterpriseRestockAlerts,
  readStateOwnedState,
  w3PropertyStateOf,
  writeW3PropertyProjection,
  type WorldProjection,
} from '@aivilization/world';
import { createTownManifest } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import {
  enumerateRestockBoundaries,
  RESTOCK_CADENCE_INTERVAL_MS,
  runEnterpriseAutoRestock,
} from './restockCadence';

const roots: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];

afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const fresh = (toolSet?: 'ai-native' | 'gen2' | 'legacy') => {
  const root = mkdtempSync(join(tmpdir(), 'restock-cadence-test-'));
  roots.push(root);
  const runtime = new OpenSocietyRuntime(
    root,
    createTownManifest({ profile: 'county-g2', count: 150 }),
    undefined,
    toolSet === undefined ? {} : { toolSet },
  );
  runtimes.push(runtime);
  return runtime;
};

describe('6-hour restock cadence (Circuit A)', () => {
  test('enumerates every 6h boundary in (from, now] without merging', () => {
    const h6 = RESTOCK_CADENCE_INTERVAL_MS;
    expect(enumerateRestockBoundaries(0, 0)).toEqual([]);
    expect(enumerateRestockBoundaries(0, h6 - 1)).toEqual([]);
    expect(enumerateRestockBoundaries(0, h6)).toEqual([h6]);
    expect(enumerateRestockBoundaries(0, h6 * 3 + 500)).toEqual([h6, h6 * 2, h6 * 3]);
    expect(enumerateRestockBoundaries(h6, h6 * 3)).toEqual([h6 * 2, h6 * 3]);
  });

  test('state-owned utilities receive default operatingPolicy at founding', () => {
    const runtime = fresh('ai-native');
    const so = readStateOwnedState(runtime.state.world);
    expect(so).toBeDefined();
    for (const enterpriseId of Object.keys(so!.enterprises)) {
      const firm = runtime.state.world.enterprises[enterpriseId];
      expect(firm).toBeDefined();
      expect(firm!.operatingPolicy?.version).toBe(ENTERPRISE_OPERATING_POLICY_VERSION);
      expect(firm!.operatingPolicy?.autoRestock).toBe(true);
    }
  });

  test('state-owned cadence clamps out-of-band retail price and deduplicates alerts', () => {
    const runtime = fresh('ai-native');
    const so = readStateOwnedState(runtime.state.world)!;
    const [enterpriseId, record] = Object.entries(so.enterprises)[0]!;
    const firm = runtime.state.world.enterprises[enterpriseId]!;

    const tooHighPrice = record.maxPrice + 500;
    const worldWithHighPrice: WorldProjection = {
      ...runtime.state.world,
      enterprises: {
        ...runtime.state.world.enterprises,
        [enterpriseId]: {
          ...firm,
          operatingPolicy: {
            version: ENTERPRISE_OPERATING_POLICY_VERSION,
            updatedAt: 0,
            updatedBy: asAgentId(firm.ownerAgentId),
            cashReserveCents: 0,
            autoRestock: true,
            preferLocal: true,
            skus: {
              [record.commodity]: {
                commodity: record.commodity,
                retailPriceCents: tooHighPrice,
                targetShelf: record.minShelfTarget,
                targetStock: record.minShelfTarget,
              },
            },
          },
        },
      },
    };

    const run1 = runEnterpriseAutoRestock({
      world: worldWithHighPrice,
      manifest: runtime.manifest,
      requestId: 'restock-clamp-1',
      boundary: RESTOCK_CADENCE_INTERVAL_MS,
      nextSequence: runtime.state.worldSequence + 1,
    });
    const clampedAlerts1 = run1.events.filter(
      (e) => (e as { type: string }).type === 'EnterpriseAutoRestockAlerted',
    );
    expect(clampedAlerts1.length).toBeGreaterThanOrEqual(1);
    const alertsAfter1 = readEnterpriseRestockAlerts(run1.world);
    expect(Object.keys(alertsAfter1).length).toBeGreaterThanOrEqual(1);

    // Running again on the same day produces zero duplicate alerts for the same firm/good/reason.
    const run2 = runEnterpriseAutoRestock({
      world: run1.world,
      manifest: runtime.manifest,
      requestId: 'restock-clamp-2',
      boundary: RESTOCK_CADENCE_INTERVAL_MS * 2,
      nextSequence: run1.nextSequence,
      portUsage: run1.portUsage,
    });
    const dupClampAlerts = run2.events.filter(
      (e) =>
        (e as { type: string }).type === 'EnterpriseAutoRestockAlerted' &&
        (e as unknown as { payload: { reason: string } }).payload.reason === 'price-band-clamped',
    );
    expect(dupClampAlerts).toHaveLength(0);

    // Counter price is clamped inside [minPrice, maxPrice].
    const counter = Object.values(run1.world.residentCommerce?.offers ?? {}).find(
      (o) =>
        o.active &&
        o.counter === true &&
        o.sellerAccount?.kind === 'enterprise' &&
        o.sellerAccount.id === enterpriseId &&
        o.commodity === record.commodity,
    );
    if (counter !== undefined) {
      expect(counter.unitPrice).toBeLessThanOrEqual(record.maxPrice);
      expect(counter.unitPrice).toBeGreaterThanOrEqual(record.minPrice);
    }
  });

  test('private enterprise auto-restock alerts on cash-reserve and conserves money on replay', () => {
    const runtime = fresh('ai-native');
    const soIds = new Set(Object.keys(readStateOwnedState(runtime.state.world)?.enterprises ?? {}));
    const privateFirm = Object.values(runtime.state.world.enterprises).find(
      (e) => e.status === 'active' && !soIds.has(e.enterpriseId),
    )!;
    const commodity =
      Object.values(runtime.state.world.residentCommerce?.offers ?? {}).find((o) => o.active)
        ?.commodity ?? '大米';

    const worldWithReserve: WorldProjection = {
      ...runtime.state.world,
      enterprises: {
        ...runtime.state.world.enterprises,
        [privateFirm.enterpriseId]: {
          ...privateFirm,
          balance: 1_000,
          inventory: {},
          operatingPolicy: {
            version: ENTERPRISE_OPERATING_POLICY_VERSION,
            updatedAt: 0,
            updatedBy: asAgentId(privateFirm.ownerAgentId),
            cashReserveCents: 10_000,
            autoRestock: true,
            preferLocal: true,
            skus: {
              [commodity]: {
                commodity,
                retailPriceCents: 800,
                targetShelf: 10,
                targetStock: 20,
              },
            },
          },
        },
      },
    };

    const out = runEnterpriseAutoRestock({
      world: worldWithReserve,
      manifest: runtime.manifest,
      requestId: 'restock-reserve',
      boundary: RESTOCK_CADENCE_INTERVAL_MS,
      nextSequence: runtime.state.worldSequence + 1,
    });

    const reserveAlert = out.events.find(
      (e) =>
        (e as { type: string }).type === 'EnterpriseAutoRestockAlerted' &&
        (e as unknown as { payload: { enterpriseId: string; reason: string } }).payload
          .enterpriseId === privateFirm.enterpriseId &&
        (e as unknown as { payload: { reason: string } }).payload.reason === 'cash-reserve',
    );
    expect(reserveAlert).toBeDefined();
    expect(out.world.enterprises[privateFirm.enterpriseId]!.balance).toBe(1_000);

    // Replay produces identical projection state.
    let replayed = worldWithReserve;
    for (const ev of out.events) replayed = applyWorldEvent(replayed, ev);
    expect(replayed.enterprises[privateFirm.enterpriseId]!.balance).toBe(
      out.world.enterprises[privateFirm.enterpriseId]!.balance,
    );
    expect(readEnterpriseRestockAlerts(replayed)).toEqual(readEnterpriseRestockAlerts(out.world));
  });

  test('ai.business set_policy persists operatingPolicy and ai.property build validates permit', () => {
    const runtime = fresh('ai-native');
    const so = readStateOwnedState(runtime.state.world)!;
    const [soId, soRecord] = Object.entries(so.enterprises)[0]!;
    const actor = runtime.state.world.enterprises[soId]!.ownerAgentId;

    runtime.beginTurn(actor);
    const setRes = runtime.invoke(actor, {
      name: 'ai.business',
      arguments: {
        act: 'set_policy',
        firmId: soId,
        policy: {
          autoRestock: true,
          preferLocal: true,
          cashReserveYuan: 50,
          skus: {
            [soRecord.commodity]: {
              retailPriceYuan: (soRecord.maxPrice + 500) / 100,
              targetShelf: soRecord.minShelfTarget,
              targetStock: soRecord.minShelfTarget,
            },
          },
        },
      },
      requestId: 'ai-biz-set-policy-1',
    });
    expect(setRes.ok, JSON.stringify(setRes)).toBe(true);
    const updatedFirm = runtime.state.world.enterprises[soId]!;
    expect(updatedFirm.operatingPolicy?.autoRestock).toBe(true);
    expect(updatedFirm.operatingPolicy?.skus[soRecord.commodity]?.retailPriceCents).toBe(
      soRecord.maxPrice,
    );

    const unheldBuild = runtime.invoke(actor, {
      name: 'ai.property',
      arguments: {
        act: 'build',
        parcelId: 'parcel-missing-permit',
        areaSqm: 40,
        maxBudgetYuan: 50_000,
      },
      requestId: 'ai-prop-build-unheld',
    });
    expect(unheldBuild.ok).toBe(false);
    expect(unheldBuild.error).toBe('construction:parcel-not-held');
    expect((unheldBuild.data as { next: string }).next).toContain('land_grant');

    // Grant parcel use-right to actor without a permit -> self-healing error points to permit_apply.
    const propState = w3PropertyStateOf(runtime.state.world);
    const heldParcel = 'parcel-held-no-permit';
    const record = newPropertyRecord({
      parcelId: heldParcel,
      rightKind: 'use-right',
      holderId: actor,
      at: runtime.state.world.clock.now,
    });
    (runtime.state as { world: WorldProjection }).world = writeW3PropertyProjection(
      runtime.state.world,
      {
        ...propState,
        property: {
          records: { ...(propState.property?.records ?? {}), [record.propertyId]: record },
          byParcel: {
            ...(propState.property?.byParcel ?? {}),
            [propertyParcelKey(heldParcel, 'use-right')]: record.propertyId,
          },
          lastPrice: { ...(propState.property?.lastPrice ?? {}) },
        },
      },
    );

    const noPermitBuild = runtime.invoke(actor, {
      name: 'ai.property',
      arguments: {
        act: 'build',
        parcelId: heldParcel,
        areaSqm: 40,
        maxBudgetYuan: 50_000,
      },
      requestId: 'ai-prop-build-no-permit',
    });
    expect(noPermitBuild.ok).toBe(false);
    expect(noPermitBuild.error).toBe('construction:permit-required');
    expect((noPermitBuild.data as { next: string }).next).toContain('property({act:"permit_apply"');
    runtime.finishTurn(actor, { summary: 'ai-business-property-ok' });
  });

  test('refilling counter past prior maxQuantity at unchanged unitPrice advances revision and replays cleanly', () => {
    const runtime = fresh('ai-native');
    const soIds = new Set(Object.keys(readStateOwnedState(runtime.state.world)?.enterprises ?? {}));
    const firms = Object.values(runtime.state.world.enterprises).filter(
      (e) => e.status === 'active' && e.placeId !== undefined && !soIds.has(e.enterpriseId),
    );
    const firmA = firms[0]!;
    const firmB = firms[1]!;

    const baseOffers = runtime.state.world.residentCommerce!.offers;
    const worldSeed: WorldProjection = {
      ...runtime.state.world,
      residentCommerce: {
        ...runtime.state.world.residentCommerce!,
        offers: {
          ...baseOffers,
          // Mirrors lr42 tavern/酒水 (unitPrice=800 unchanged, shelf 60 -> 100 > maxQ 80).
          'auto-counter:tavern-repro:wine:1': {
            id: 'auto-counter:tavern-repro:wine:1',
            sellerId: firmA.ownerAgentId,
            sellerAccount: { kind: 'enterprise', id: firmA.enterpriseId },
            kind: 'goods',
            commodity: '酒水',
            description: `${firmA.name}现货 酒水`,
            unitPrice: 800,
            maxQuantity: 80,
            placeId: firmA.placeId!,
            deliveryMode: 'in-person',
            confirmationTimeoutMs: 86_400_000,
            counter: true,
            shelf: 60,
            revision: 1,
            active: true,
            at: 0,
          },
          // Mirrors lr43 inn/茶叶 (shelf 2 -> 18 > maxQ 8, unitPrice unchanged).
          'auto-counter:inn-repro:tea:1': {
            id: 'auto-counter:inn-repro:tea:1',
            sellerId: firmB.ownerAgentId,
            sellerAccount: { kind: 'enterprise', id: firmB.enterpriseId },
            kind: 'goods',
            commodity: '茶叶',
            description: `${firmB.name}现货 茶叶`,
            unitPrice: 1_200,
            maxQuantity: 8,
            placeId: firmB.placeId!,
            deliveryMode: 'in-person',
            confirmationTimeoutMs: 86_400_000,
            counter: true,
            shelf: 2,
            revision: 1,
            active: true,
            at: 0,
          },
        },
      },
      enterprises: {
        ...runtime.state.world.enterprises,
        [firmA.enterpriseId]: {
          ...firmA,
          inventory: { ...firmA.inventory, 酒水: 669 },
          operatingPolicy: {
            version: ENTERPRISE_OPERATING_POLICY_VERSION,
            updatedAt: 0,
            updatedBy: asAgentId(firmA.ownerAgentId),
            cashReserveCents: 0,
            autoRestock: true,
            preferLocal: true,
            skus: {
              酒水: {
                commodity: '酒水',
                retailPriceCents: 800,
                targetShelf: 100,
                targetStock: 100,
              },
            },
          },
        },
        [firmB.enterpriseId]: {
          ...firmB,
          inventory: { ...firmB.inventory, 茶叶: 16 },
          operatingPolicy: {
            version: ENTERPRISE_OPERATING_POLICY_VERSION,
            updatedAt: 0,
            updatedBy: asAgentId(firmB.ownerAgentId),
            cashReserveCents: 0,
            autoRestock: true,
            preferLocal: true,
            skus: {
              茶叶: {
                commodity: '茶叶',
                retailPriceCents: 1_200,
                targetShelf: 30,
                targetStock: 30,
              },
            },
          },
        },
      },
    };

    const out = runEnterpriseAutoRestock({
      world: worldSeed,
      manifest: runtime.manifest,
      requestId: 'restock-maxq-repro',
      boundary: RESTOCK_CADENCE_INTERVAL_MS,
      nextSequence: runtime.state.worldSequence + 1,
    });

    const offerA = out.world.residentCommerce!.offers['auto-counter:tavern-repro:wine:1']!;
    expect(offerA.unitPrice).toBe(800);
    expect(offerA.shelf).toBe(100);
    expect(offerA.maxQuantity).toBe(100);
    expect(offerA.revision).toBe(2);

    const offerB = out.world.residentCommerce!.offers['auto-counter:inn-repro:tea:1']!;
    expect(offerB.unitPrice).toBe(1_200);
    // Step 2 may also import additional 茶叶 up to targetShelf=30; either way shelf > prior maxQ=8.
    expect(offerB.shelf).toBeGreaterThanOrEqual(18);
    expect(offerB.maxQuantity).toBe(offerB.shelf);
    expect(offerB.revision).toBe(2);

    // Full event replay succeeds without commerce-revision-gap.
    let replayed = worldSeed;
    for (const ev of out.events) replayed = applyWorldEvent(replayed, ev);
    expect(replayed.residentCommerce!.offers['auto-counter:tavern-repro:wine:1']).toEqual(offerA);
    expect(replayed.residentCommerce!.offers['auto-counter:inn-repro:tea:1']).toEqual(offerB);
  });
});
