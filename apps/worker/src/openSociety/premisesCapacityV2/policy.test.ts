import { TOWN_DEFINITION_V0 } from '@aivilization/content';
import type { TownDefinition } from '@aivilization/world';
import { describe, expect, test } from 'vitest';
import { w1Feature } from '../w1FeatureRegistry';
import { premisesCapacityTermsOf, premisesCapacityV2Enabled } from './policy';

const terms = {
  version: 'premises-capacity-v2',
  facilities: [
    {
      kind: 'stove',
      role: 'production',
      capacity: { semantics: 'time-slot', slots: 1, slotMs: 1_000 },
    },
  ],
} as const;

const withCapacity = { w1: { capacity: terms } } as unknown as Pick<TownDefinition, 'w1'>;

describe('premises-capacity-v2 feature gate', () => {
  test('the registry row names this mechanism, depends on nothing and stays off by default', () => {
    const row = w1Feature('premises-capacity-v2');
    expect(row.policyVersion).toBe('premises-capacity-v2');
    expect(row.manifestParameter).toBe('w1.capacity');
    expect(row.dependsOn).toEqual([]);
    expect(row.enabledByDefault).toBe(false);
  });

  test('a pre-W1 definition stays off; explicit terms pass through unchanged', () => {
    expect(premisesCapacityV2Enabled(TOWN_DEFINITION_V0)).toBe(false);
    expect(premisesCapacityTermsOf(TOWN_DEFINITION_V0)).toBeUndefined();
    expect(premisesCapacityV2Enabled(withCapacity)).toBe(true);
    expect(premisesCapacityTermsOf(withCapacity)).toBe(terms);
  });
});
