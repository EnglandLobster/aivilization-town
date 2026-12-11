import { describe, expect, test } from 'vitest';
import { COUNTY_TOWN_2024_V3_DEFINITION } from '@aivilization/content/countyTown2024V3';
import { assertTownDefinition } from '@aivilization/world';
import {
  FEATURE_REGISTRY,
  W3_FEATURE_KEYS,
  W3_FEATURE_REGISTRY,
  assertFeatureRegistry,
  featureRegistration,
} from './featureRegistry';
import { enabledW3FeaturesOfDefinition } from './w3FeatureSelection';
import { W3_CADENCE_REGISTRY, dueW3Cadences, liveCadencesEnabled } from './w3Cadences';
import { applyW3StateEvent, initialW3State, registeredW3StateFamilies } from './w3StateAppliers';
import { W3_CITY_OPERATION_NAMES, W3_OPERATION_NAMES } from './w3FeatureOperations';
import { OPEN_SOCIETY_TOOLS } from './catalog';
import { FEATURE_OPERATIONS, featureOperationNames } from './featureCommandTool';
import { W4_OPERATION_NAMES } from './w4OperationCatalog';
import {
  W3_CITY_FEATURE_OPERATION_KEYS,
  W3_FEATURE_OPERATIONS,
  W3_INSTITUTION_FEATURE_OPERATION_KEYS,
  W3_PROPERTY_FEATURE_OPERATION_KEYS,
} from './w3OperationCatalog';
import {
  createW3PortBindings,
  createW3PortDoubles,
  createWorldProjection,
} from '@aivilization/world';

describe('W3 registry and seams', () => {
  test('the registry has exactly 20 W3 rows, all off, with unique keys and fragments', () => {
    expect(W3_FEATURE_REGISTRY).toHaveLength(20);
    expect(W3_FEATURE_REGISTRY.map((row) => row.key)).toEqual([...W3_FEATURE_KEYS]);
    expect(W3_FEATURE_REGISTRY.every((row) => row.wave === 'w3')).toBe(true);
    expect(W3_FEATURE_REGISTRY.every((row) => row.enabledByDefault === false)).toBe(true);
    expect(() => assertFeatureRegistry()).not.toThrow();
    for (const key of W3_FEATURE_KEYS) expect(featureRegistration(key).wave).toBe('w3');
    // The frozen registry still starts with W1 and keeps every earlier row untouched.
    expect(FEATURE_REGISTRY[0]?.wave).toBe('w1');
    expect(FEATURE_REGISTRY.filter((row) => row.wave === 'w2b')).toHaveLength(19);
    expect(FEATURE_REGISTRY.filter((row) => row.wave === 'w2a')).toHaveLength(18);
  });

  test('a v3 definition selects all 20 keys; an absent w3 selects none', () => {
    expect(enabledW3FeaturesOfDefinition(undefined)).toEqual([]);
    expect(enabledW3FeaturesOfDefinition({ w3: undefined } as never)).toEqual([]);
    expect(enabledW3FeaturesOfDefinition(COUNTY_TOWN_2024_V3_DEFINITION)).toEqual([
      ...W3_FEATURE_KEYS,
    ]);
    expect(() => assertTownDefinition(COUNTY_TOWN_2024_V3_DEFINITION)).not.toThrow();
  });

  test('the cadence registry pre-registers the four W2b base debts and stays off by default', () => {
    for (const id of [
      'hazard-day-end',
      'statistics-month-end',
      'mastery-month-end',
      'encounter-realtime',
    ])
      expect(W3_CADENCE_REGISTRY.map((entry) => entry.id)).toContain(id);
    // Every block implements its own entries; the merged registry implements all of them.
    for (const entry of W3_CADENCE_REGISTRY) expect(entry.implemented, entry.id).toBe(true);
    const manifest = { enabledW3Features: [] } as never;
    expect(liveCadencesEnabled(manifest)).toBe(false);
    expect(dueW3Cadences(manifest)).toEqual([]);
  });

  test('the W3 state registry starts empty and a legacy manifest carries no W3 state', () => {
    expect(registeredW3StateFamilies()).toEqual(['subscriptions', 'cityLedger']);
    expect(initialW3State({ enabledW3Features: [] } as never)).toBeUndefined();
    expect(initialW3State({ enabledW3Features: ['subscriptions-v1'] } as never)).toEqual({
      families: {},
    });
    const state = { families: {} } as const;
    expect(applyW3StateEvent(state, { type: 'NoSuchEvent' } as never)).toBe(state);
  });

  test('W3 operations are feature.invoke operations, never a new open-society tool', () => {
    expect(new Set(W3_OPERATION_NAMES).size).toBe(W3_OPERATION_NAMES.length);
    expect(W3_OPERATION_NAMES).toEqual(expect.arrayContaining(['land.grant', 'mortgage.issue']));
    expect(W3_OPERATION_NAMES).toEqual(expect.arrayContaining([...W3_CITY_OPERATION_NAMES]));
    // The v0 tool table is pinned elsewhere; here we only prove the W3 tables add no direct tool.
    expect(OPEN_SOCIETY_TOOLS.some((tool) => W3_OPERATION_NAMES.includes(tool.name))).toBe(false);
  });

  test('W3.F: one catalog lists every block operation once, with its key, description and payload', () => {
    const tables = [
      W3_INSTITUTION_FEATURE_OPERATION_KEYS,
      W3_PROPERTY_FEATURE_OPERATION_KEYS,
      W3_CITY_FEATURE_OPERATION_KEYS,
    ];
    const names = tables.flatMap((table) => Object.keys(table));
    expect(names).toHaveLength(82);
    expect(new Set(names).size).toBe(names.length);
    expect(W3_FEATURE_OPERATIONS.map((entry) => entry.name)).toEqual(names);
    for (const entry of W3_FEATURE_OPERATIONS) {
      expect((W3_FEATURE_KEYS as readonly string[]).includes(entry.feature), entry.name).toBe(true);
      expect(entry.description.length, entry.name).toBeGreaterThan(0);
      expect(entry.payload?.startsWith('{'), entry.name).toBe(true);
    }
    // The shared entry carries them once, after every earlier operation; names stay unique.
    const shared = FEATURE_OPERATIONS.map((entry) => entry.name);
    expect(new Set(shared).size).toBe(shared.length);
    // W4 Wave 0 appends its 37 rows after these; the W3 rows stay contiguous right before them.
    const w3End = shared.length - W4_OPERATION_NAMES.length;
    expect(shared.slice(w3End - names.length, w3End)).toEqual(names);
    // A town that enabled nothing still sees the four baseline names (v0 tool table unchanged).
    expect(featureOperationNames([])).toEqual([
      'standing-order.set',
      'pledge.register',
      'port.trade',
      'attributes.reveal',
    ]);
  });

  test('W3.F: the real port bindings answer every port the doubles answer', () => {
    const projection = createWorldProjection({ agents: [], clock: { now: 0, tickDurationMs: 1 } });
    const real = createW3PortBindings(projection, COUNTY_TOWN_2024_V3_DEFINITION);
    const doubles = createW3PortDoubles();
    expect(Object.keys(real).sort()).toEqual(Object.keys(doubles).sort());
    // An empty town: no custody, no auction, no case, no property, dedicated empty land fund.
    expect(real.custody.exists('custody:case:x')).toBe(false);
    expect(real.auction.readingFor('auction:x')).toBeUndefined();
    expect(real.insolvency.statusOf('case-x')).toBeUndefined();
    expect(real.property.holderOf('property:use-right:x')).toBeUndefined();
    expect(real.landFund.balanceOf()).toBe(0);
    expect(real.landFund.isDedicated()).toBe(true);
    expect(real.constitution.currentComponentIds()).toContain('office-mayor');
    expect(real.composite.check({ specification: {} as never })).toEqual({
      executable: false,
      ruleId: 'T2',
    });
  });
});
