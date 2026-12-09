import { describe, expect, test } from 'vitest';
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  applyBuiltStockProjectionEvent,
  applyW1ProjectionEvent,
  applyWorldEvent,
  createWorldProjection,
  registeredWorldEventAppliers,
  type WorldEvent,
} from '@aivilization/world';
import { OPEN_SOCIETY_TOOLS } from '../catalog';
import {
  W2A_CATALOG_FRAGMENTS,
  assembleFeatureCapabilityCatalog,
} from '../featureCatalogFragments';
import { enabledFeatures, featureRegistration } from '../featureRegistry';
import { runBuiltStockScenario } from './scenario';

const scenario = runBuiltStockScenario();

const step = (name: string) => scenario.steps.find((entry) => entry.step === name);

describe('built-stock-v1 on the 24-person golden town v2', () => {
  test('the scenario opens the fixture and derives mixed-use capacity from area × law', () => {
    expect(scenario.people).toBe(24);
    expect(scenario.version).toBe('built-stock-v1-scenario');
    expect(scenario.mixedUseCapacity).toEqual({ commercial: 15, residential: 2 });
  });

  test('runs every process beat once and refuses the out-of-bounds ones', () => {
    expect(step('new-build')).toMatchObject({ outcome: 'accepted', detail: 'completed' });
    expect(step('renovate')).toMatchObject({ outcome: 'accepted', detail: 'renovated' });
    expect(step('add-floor')).toMatchObject({ outcome: 'accepted', detail: 'added-floor' });
    expect(step('demolish')).toMatchObject({ outcome: 'accepted', detail: 'demolished' });
    expect(scenario.steps.filter((entry) => entry.detail === 'use-changed')).toHaveLength(1);
    const refused = scenario.steps.filter((entry) => entry.outcome === 'refused');
    expect(refused.map((entry) => entry.detail)).toEqual(
      expect.arrayContaining(['floor-area-above-spec', 'parcel-area-above-limit']),
    );
    expect(step('no-process')?.detail).toContain('process-required');
  });

  test('demolition conservation: recovered goods plus waste equals every embodied good', () => {
    const goods = scenario.law.specs[0]!.materialCosts;
    const totalArea = 60 + 40 + 30;
    for (const [good, perM2] of Object.entries(goods)) {
      expect(
        (scenario.demolition.recoveredGoods[good] ?? 0) +
          (scenario.demolition.wasteGoods[good] ?? 0),
      ).toBe(perM2 * totalArea);
    }
    expect(Object.values(scenario.demolition.wasteGoods).some((quantity) => quantity > 0)).toBe(
      true,
    );
  });

  test('a genesis replay of the committed facts is byte-identical to the live run', () => {
    expect(scenario.events).toHaveLength(5);
    expect(scenario.replayDigest).toBe(scenario.liveDigest);
    expect(JSON.stringify(scenario.replayed)).toBe(JSON.stringify(scenario.live));
  });

  test('every accepted footprint stayed inside the spec and the parcel ceiling', () => {
    for (const event of scenario.events) {
      if (event.type !== 'BuiltStockCompleted' && event.type !== 'BuiltStockRenovated') continue;
      const floors = event.payload.floors ?? [];
      for (const floor of floors) expect(floor.areaM2).toBeLessThanOrEqual(60);
      const total = floors.reduce((sum, floor) => sum + floor.areaM2, 0);
      if (event.type === 'BuiltStockCompleted' || event.payload.change === 'added-floor')
        expect(total).toBeLessThanOrEqual(160);
    }
  });
});

describe('removal drill: built-stock off leaves the legacy town untouched', () => {
  test('the feature row is off by default and adds no tool to the catalog', () => {
    expect(featureRegistration('built-stock-v1').enabledByDefault).toBe(false);
    expect(featureRegistration('built-stock-v1').projectionReducers).toEqual(['builtStock']);
    expect(enabledFeatures([])).toEqual([]);
    const fragment = W2A_CATALOG_FRAGMENTS.find((entry) => entry.feature === 'built-stock-v1');
    expect(fragment).toEqual({ feature: 'built-stock-v1', tools: [], skillPages: [] });
    const baseline = assembleFeatureCapabilityCatalog(OPEN_SOCIETY_TOOLS, []);
    const enabled = assembleFeatureCapabilityCatalog(OPEN_SOCIETY_TOOLS, ['built-stock-v1']);
    expect(enabled).toEqual(baseline);
  });

  test('a legacy fact applies identically through the registry and through W1 alone', () => {
    const projection = createWorldProjection({
      agents: [],
      clock: { now: 1_000, tickDurationMs: 1_000 },
    });
    const event = createEventEnvelope({
      id: 'practice-1',
      simulationId: 'built-stock-removal-drill',
      type: 'SkillTierPracticeRecorded',
      occurredAt: 1_000,
      sequence: 1,
      payload: {
        residentId: 'resident-1',
        industryTag: 'industry-a',
        hours: 1,
        accumulatedHours: 1,
        at: 1_000,
      },
    });
    const throughRegistry = applyWorldEvent(projection, event);
    const throughW1 = applyW1ProjectionEvent(projection, event);
    expect(throughRegistry).toEqual(projection);
    expect(throughRegistry).toEqual(throughW1);
    expect(throughRegistry.premises).toBeUndefined();
  });

  test('built-stock facts cannot enter a town that did not enable the feature', () => {
    const projection = createWorldProjection({
      agents: [],
      clock: { now: 0, tickDurationMs: 1_000 },
    });
    expect(
      applyBuiltStockProjectionEvent(projection, {
        type: 'NoSuchEvent',
      } as unknown as WorldEvent),
    ).toBeUndefined();
    const fact = createEventEnvelope({
      id: 'built-stock-off',
      simulationId: 'built-stock-removal-drill',
      type: 'BuiltStockCompleted',
      occurredAt: 0,
      sequence: 1,
      payload: {
        buildingId: 'b-off',
        parcelId: 'parcel-off',
        at: 0,
        change: 'completed' as const,
        floors: [{ level: 0, areaM2: 10, use: 'commercial' as const }],
        condition: 1,
        specId: 'shop-over-home',
      },
    });
    expect(() => applyWorldEvent(projection, fact)).toThrow('built-stock-not-enabled');
  });

  test('W1 remains the first registered family and built stock appends after it', () => {
    const families = registeredWorldEventAppliers();
    expect(families[0]).toBe(applyW1ProjectionEvent);
    expect(families).toContain(applyBuiltStockProjectionEvent);
    // Other domain tracks append their own families between W1 and built stock, so this checks the
    // ordering rule ("after W1") rather than a fixed position.
    expect(families.indexOf(applyBuiltStockProjectionEvent)).toBeGreaterThan(0);
  });
});
