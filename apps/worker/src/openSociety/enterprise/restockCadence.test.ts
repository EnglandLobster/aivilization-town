import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { ENTERPRISE_OPERATING_POLICY_VERSION } from '@aivilization/enterprise';
import { asAgentId } from '@aivilization/sim-core';
import {
  applyWorldEvent,
  readEnterpriseRestockAlerts,
  readStateOwnedState,
  type WorldProjection,
} from '@aivilization/world';
import { OpenSocietyRuntime } from '../runtime';
import { RESTOCK_CADENCE_INTERVAL_MS, runEnterpriseAutoRestock } from './restockCadence';
import { createTownManifest } from '../testFixtures/manifests';

const roots: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];

afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const fresh = () => {
  const root = mkdtempSync(join(tmpdir(), 'restock-cadence-test-'));
  roots.push(root);
  const runtime = new OpenSocietyRuntime(root, createTownManifest({ count: 150 }));
  runtimes.push(runtime);
  return runtime;
};

describe('6-hour restock cadence (Circuit A)', () => {
  test('state-owned cadence clamps out-of-band retail price and deduplicates alerts', () => {
    const runtime = fresh();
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
            buyFrom: 'town-first',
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
      port: run1.port,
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
    const runtime = fresh();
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
            buyFrom: 'town-first',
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

  test('refilling counter past prior maxQuantity at unchanged unitPrice advances revision and replays cleanly', () => {
    const runtime = fresh();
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
            buyFrom: 'town-first',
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
            buyFrom: 'town-first',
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
