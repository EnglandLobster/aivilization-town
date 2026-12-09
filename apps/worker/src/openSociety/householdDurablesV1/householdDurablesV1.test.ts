import { describe, expect, test } from 'vitest';
import { createEventEnvelope } from '@aivilization/sim-core';
import { assertHouseholdDurableLedger, emptyHouseholdDurableLedger } from '@aivilization/materials';
import {
  applyCProjectionEvent,
  createWorldProjection,
  registeredWorldEventAppliers,
} from '@aivilization/world';
import { OPEN_SOCIETY_TOOLS } from '../catalog';
import {
  W2A_CATALOG_FRAGMENTS,
  assembleFeatureCapabilityCatalog,
} from '../featureCatalogFragments';
import { enabledFeatures, featureRegistration } from '../featureRegistry';
import { remainingDurabilityOf, runHouseholdDurablesScenario } from './scenario';

const scenario = runHouseholdDurablesScenario();
const step = (name: string) => scenario.steps.find((entry) => entry.step === name);

describe('household-durables-v1 on the 24-person golden town v2', () => {
  test('the fixture acquires durables whose service life comes from the durability attribute', () => {
    expect(scenario.people).toBe(24);
    expect(scenario.version).toBe('household-durables-v1-scenario');
    expect(Object.keys(scenario.entries).sort()).toEqual([
      'durable-chair',
      'durable-coat',
      'durable-kettle',
    ]);
    expect(scenario.entries['durable-coat']?.initialDurability).toBe(40);
  });

  test('wear by uses and time is conserved, and repair never adds life wear did not remove', () => {
    const coat = scenario.entries['durable-coat']!;
    // 30 + 8 = 38 of a 40-unit service life worn; repair clamps to exactly the damage.
    expect(coat.wornTotal).toBeCloseTo(38, 10);
    expect(coat.repairedTotal).toBeCloseTo(38, 10);
    expect(remainingDurabilityOf(coat)).toBeCloseTo(40, 10);
    const chair = scenario.entries['durable-chair']!;
    expect(chair.wornTotal).toBeGreaterThan(0);
    expect(remainingDurabilityOf(chair) + chair.wornTotal - chair.repairedTotal).toBeCloseTo(
      chair.initialDurability,
      10,
    );
    expect(() =>
      assertHouseholdDurableLedger({ version: 'household-durables-v1', entries: scenario.entries }),
    ).not.toThrow();
  });

  test('replacement demand comes only from real wear, never a random draw', () => {
    expect(step('coat-wear-30')).toMatchObject({ outcome: 'accepted' });
    expect(step('coat-wear-8')).toMatchObject({ outcome: 'accepted' });
    expect(step('chair-time')).toMatchObject({ outcome: 'accepted' });
    expect(scenario.lastWearNeededReplacement).toBe(true);
    expect(scenario.replacementNeeds).toEqual(['durable-coat', 'durable-kettle']);
    expect(step('coat-repair')).toMatchObject({ outcome: 'accepted' });
    expect(step('coat-repair-refused')?.detail).toBe('household-durable:nothing-to-repair');
  });

  test('a genesis replay of the committed facts is byte-identical to the live run', () => {
    expect(scenario.events.length).toBe(10);
    expect(scenario.replayDigest).toBe(scenario.liveDigest);
    expect(JSON.stringify(scenario.replayed)).toBe(JSON.stringify(scenario.live));
  });
});

describe('removal drill: household-durables-v1 off leaves the legacy town untouched', () => {
  test('the feature row is off by default and adds no tool to the catalog', () => {
    expect(featureRegistration('household-durables-v1').enabledByDefault).toBe(false);
    expect(featureRegistration('household-durables-v1').projectionReducers).toEqual([
      'householdDurables',
    ]);
    expect(enabledFeatures([])).toEqual([]);
    const fragment = W2A_CATALOG_FRAGMENTS.find(
      (entry) => entry.feature === 'household-durables-v1',
    );
    expect(fragment).toEqual({ feature: 'household-durables-v1', tools: [], skillPages: [] });
    const baseline = assembleFeatureCapabilityCatalog(OPEN_SOCIETY_TOOLS, []);
    const enabled = assembleFeatureCapabilityCatalog(OPEN_SOCIETY_TOOLS, ['household-durables-v1']);
    expect(enabled).toEqual(baseline);
  });

  test('a durable fact cannot enter a town that did not enable the feature', () => {
    const projection = createWorldProjection({
      agents: [],
      clock: { now: 0, tickDurationMs: 1_000 },
    });
    const event = createEventEnvelope({
      id: 'durable-without-feature',
      simulationId: 'durable-removal-drill',
      type: 'HouseholdDurableAcquired',
      occurredAt: 1_000,
      sequence: 1,
      payload: {
        durableId: 'durable-1',
        ownerId: 'resident-1',
        at: 1_000,
        commodity: 'commodity-1',
        attributes: { durability: 10 },
      },
    });
    expect(() => applyCProjectionEvent(projection, event)).toThrow(
      'household-durables-not-enabled',
    );
    expect(
      applyCProjectionEvent(projection, { ...event, type: 'NoSuchEvent' } as never),
    ).toBeUndefined();
  });

  test('the empty ledger is valid and the Track C applier is registered', () => {
    expect(emptyHouseholdDurableLedger().entries).toEqual({});
    expect(registeredWorldEventAppliers()).toContain(applyCProjectionEvent);
  });
});
