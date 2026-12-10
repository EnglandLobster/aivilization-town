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
    // Block Ⅲ implements its five entries (statistics month-end, encounters, diffusion, departures
    // and the district series); every other entry stays registered and unimplemented.
    const city = new Set([
      'statistics-month-end',
      'encounter-realtime',
      'diffusion-day-end',
      'transit-departure',
      'district-series-month-end',
    ]);
    for (const entry of W3_CADENCE_REGISTRY)
      expect(entry.implemented, entry.id).toBe(city.has(entry.id));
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

  test('the W3 operations are feature.invoke operations only: no new open-society tool', () => {
    // Block Ⅲ fills its own table; blocks Ⅰ and Ⅱ fill theirs in their own files.
    expect(W3_OPERATION_NAMES).toEqual([...W3_CITY_OPERATION_NAMES]);
    // The v0 tool table is pinned elsewhere; here we only prove the W3 table adds no direct tool.
    expect(OPEN_SOCIETY_TOOLS.some((tool) => W3_OPERATION_NAMES.includes(tool.name))).toBe(false);
  });
});
