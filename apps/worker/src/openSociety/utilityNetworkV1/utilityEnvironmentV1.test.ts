import { describe, expect, test } from 'vitest';
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  applyUtilityProjectionEvent,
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
import { runUtilityEnvironmentScenario } from './scenario';

const result = runUtilityEnvironmentScenario();

describe('utility-network-v1 on the 24-person golden town v2', () => {
  test('opens a metered household, a flat household and a firm on one network and one tariff', () => {
    expect(result.fixture.people).toHaveLength(24);
    expect(result.events.length).toBeGreaterThan(15);
    expect(result.normalPeriod.bills.map((bill) => bill.connectionId).sort()).toEqual([
      'conn-enterprise-flat',
      'conn-house-flat',
      'conn-house-meter',
    ]);
    const flat = result.normalPeriod.bills.filter(
      (bill) => bill.connectionId !== 'conn-house-meter',
    );
    expect(flat.map((bill) => bill.amount)).toEqual([40, 40]);
    expect(
      result.normalPeriod.bills.find((bill) => bill.connectionId === 'conn-house-meter')?.amount,
    ).toBe(80);
  });

  test('a normal period conserves the network good and stores nothing', () => {
    expect(result.normalPeriod.used).toBe(90);
    expect(result.normalPeriod.loss).toBe(9);
    expect(result.normalPeriod.produced).toBe(99);
    expect(result.normalPeriod.purchased).toBe(0);
    expect(result.normalPeriod.produced + result.normalPeriod.purchased).toBe(
      result.normalPeriod.used + result.normalPeriod.loss,
    );
  });

  test('a peak shortage follows the published rule, buys outside, and constrains a real process', () => {
    expect(result.shortagePeriod.mode).toBe('proportional');
    expect(result.shortagePeriod.ruleId).toBe('peak-brownout');
    expect(result.shortagePeriod.produced + result.shortagePeriod.purchased).toBe(
      result.shortagePeriod.used + result.shortagePeriod.loss,
    );
    expect(result.shortagePeriod.purchased).toBe(15);
    expect(result.shortagePeriod.outsideCost).toBe(75);
    expect(result.shortagePeriod.allocations.reduce((sum, entry) => sum + entry.allocated, 0)).toBe(
      result.shortagePeriod.used,
    );
    const requested: Record<string, number> = {
      'conn-house-meter': 40,
      'conn-house-flat': 20,
      'conn-enterprise-flat': 30,
    };
    for (const allocation of result.shortagePeriod.allocations)
      expect(allocation.allocated).toBeLessThanOrEqual(requested[allocation.connectionId] ?? 0);
    expect(result.shortagePeriod.dependentProcessConstrained).toBe(true);
    expect(result.shortagePeriod.meteredAvailabilityAfter).toBeLessThan(
      result.shortagePeriod.meteredAvailabilityBefore,
    );
  });

  test('waste conserves exactly and uncollected waste stays as the pile', () => {
    expect(result.waste).toMatchObject({
      generated: 12,
      collected: 5,
      processed: 3,
      closing: 4,
      conservationOk: true,
      pileAfter: 4,
    });
  });

  test('fields are bounded, local only, and one settlement equals several', () => {
    expect(result.fields.pollutionReading).toBeGreaterThan(0);
    expect(result.fields.pollutionReading).toBeLessThanOrEqual(result.fields.pollutionCeiling);
    expect(result.fields.wastePileReading).toBeGreaterThan(0);
    expect(result.fields.wastePileReading).toBeLessThanOrEqual(result.fields.wastePileCeiling);
    expect(result.fields.neighbourReading).toBe(0);
    expect(result.fields.segmentedEquivalent).toBe(true);
    expect(Math.abs(result.fields.oneShotReading - result.fields.segmentedReading)).toBeLessThan(
      1e-9,
    );
  });

  test('a resident dose is bounded, monotone and lowers health by the computed delta', () => {
    expect(result.exposure.effect).toBeGreaterThan(0);
    expect(result.exposure.effect).toBeLessThanOrEqual(1);
    expect(result.exposure.healthDelta).toBeGreaterThan(0);
    expect(result.exposure.sleepQualityDelta).toBeGreaterThan(0);
    expect(result.exposure.healthAfter).toBeCloseTo(
      result.exposure.healthBefore - result.exposure.healthDelta,
      9,
    );
  });

  test('money is conserved: bills are transfers, outside units are the only boundary outflow', () => {
    expect(result.money.boundaryOutflow).toBe(result.money.outsideCost);
    expect(result.money.closingSupply).toBeCloseTo(
      result.money.openingSupply - result.money.outsideCost,
      9,
    );
    expect(result.money.treasury).toBeCloseTo(
      result.money.billedTotal - result.money.outsideCost,
      9,
    );
  });

  test('a genesis replay of the committed facts is byte-identical to the live run', () => {
    expect(result.bytesEqual).toBe(true);
    expect(result.replayDigest).toBe(result.liveDigest);
    expect(JSON.stringify(result.replayed)).toBe(JSON.stringify(result.live));
  });
});

describe('removal drill: the three Track U features stay off by default', () => {
  test('each registry row is off and adds no tool or Skill page', () => {
    for (const key of ['utility-network-v1', 'waste-stock-v1', 'environment-field-v1']) {
      expect(featureRegistration(key).enabledByDefault).toBe(false);
      const fragment = W2A_CATALOG_FRAGMENTS.find((entry) => entry.feature === key);
      expect(fragment).toEqual({ feature: key, tools: [], skillPages: [] });
      const baseline = assembleFeatureCapabilityCatalog(OPEN_SOCIETY_TOOLS, []);
      expect(assembleFeatureCapabilityCatalog(OPEN_SOCIETY_TOOLS, [key])).toEqual(baseline);
    }
    expect(enabledFeatures([])).toEqual([]);
  });

  test('a town that never enabled the features has no slice and refuses their facts', () => {
    const projection = createWorldProjection({
      agents: [],
      clock: { now: 0, tickDurationMs: 1_000 },
    });
    expect(projection.premises).toBeUndefined();
    const fact = createEventEnvelope({
      id: 'track-u-off',
      simulationId: 'track-u-removal-drill',
      type: 'NetworkConnectionOpened',
      occurredAt: 0,
      sequence: 1,
      payload: { connectionId: 'conn-off', at: 0, change: 'connection-opened' as const },
    });
    expect(() => applyWorldEvent(projection, fact)).toThrow('track-u-not-enabled');
    expect(
      applyUtilityProjectionEvent(projection, { type: 'NoSuchEvent' } as unknown as WorldEvent),
    ).toBeUndefined();
  });

  test('W1 remains the first applier and a legacy fact passes through both paths', () => {
    expect(registeredWorldEventAppliers()[0]).toBe(applyW1ProjectionEvent);
    const projection = createWorldProjection({
      agents: [],
      clock: { now: 1_000, tickDurationMs: 1_000 },
    });
    const event = createEventEnvelope({
      id: 'practice-1',
      simulationId: 'track-u-removal-drill',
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
    expect(applyWorldEvent(projection, event)).toEqual(projection);
    expect(applyW1ProjectionEvent(projection, event)).toEqual(projection);
    expect(applyUtilityProjectionEvent(projection, event)).toBeUndefined();
  });
});
