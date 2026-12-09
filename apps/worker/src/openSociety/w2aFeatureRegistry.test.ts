import { createHash } from 'node:crypto';
import { OPEN_SOCIETY_TOOLS } from './catalog';
import {
  OPEN_CAPABILITY_CATALOG_VERSION,
  OPEN_CAPABILITY_CATALOG_VERSION_BALANCE_OF_PAYMENTS,
} from './catalog';
import {
  ALL_FEATURE_CATALOG_FRAGMENTS,
  W2A_CATALOG_FRAGMENTS,
  W2A_RESERVED_CATALOG_VERSION,
  W2A_RESERVED_CATALOG_VERSION_BALANCE_OF_PAYMENTS,
  assembleFeatureCapabilityCatalog,
  enabledFeatureCatalogFragments,
} from './featureCatalogFragments';
import {
  FEATURE_REGISTRY,
  W2A_FEATURE_KEYS,
  W2A_FEATURE_REGISTRY,
  assertFeatureRegistry,
  enabledFeatures,
  featureRegistration,
} from './featureRegistry';
import { W1_FEATURE_REGISTRY } from './w1FeatureRegistry';
import { describe, expect, test } from 'vitest';

const digest = (tools: readonly { name: string; mutates: boolean }[]): string =>
  createHash('sha256')
    .update(JSON.stringify(tools.map(({ name, mutates }) => ({ name, mutates }))))
    .digest('hex');

describe('generalized feature registry', () => {
  test('holds every W1 row unchanged and all 18 W2a keys, all off', () => {
    expect(() => assertFeatureRegistry()).not.toThrow();
    expect(W2A_FEATURE_REGISTRY.map((feature) => feature.key)).toEqual([...W2A_FEATURE_KEYS]);
    expect(FEATURE_REGISTRY).toHaveLength(W1_FEATURE_REGISTRY.length + W2A_FEATURE_KEYS.length);
    for (const w1 of W1_FEATURE_REGISTRY) {
      const row = featureRegistration(w1.key);
      expect(row.wave).toBe('w1');
      expect(row.manifestParameter).toBe(w1.manifestParameter);
      expect(row.enabledByDefault).toBe(false);
    }
    for (const feature of W2A_FEATURE_REGISTRY) expect(feature.enabledByDefault).toBe(false);
    expect(enabledFeatures([])).toEqual([]);
    expect(enabledFeatures(['journal-group-commit-v1']).map((feature) => feature.key)).toEqual([
      'journal-group-commit-v1',
    ]);
    expect(() => featureRegistration('missing')).toThrow('unknown-feature');
  });

  test('the 18 W2a keys are exactly the RFC list', () => {
    expect(W2A_FEATURE_KEYS).toHaveLength(18);
    expect(new Set(W2A_FEATURE_KEYS).size).toBe(18);
    expect(W2A_FEATURE_KEYS).toContain('journal-group-commit-v1');
    expect(W2A_FEATURE_KEYS).toContain('interrupt-filter-v1');
  });

  test('every W2a fragment is empty and the reserved versions stay the baseline', () => {
    expect(ALL_FEATURE_CATALOG_FRAGMENTS).toHaveLength(
      W1_FEATURE_REGISTRY.length + W2A_FEATURE_KEYS.length,
    );
    for (const fragment of W2A_CATALOG_FRAGMENTS) {
      expect(fragment.tools).toEqual([]);
      expect(fragment.skillPages).toEqual([]);
    }
    expect(W2A_RESERVED_CATALOG_VERSION).toBe(OPEN_CAPABILITY_CATALOG_VERSION);
    expect(W2A_RESERVED_CATALOG_VERSION_BALANCE_OF_PAYMENTS).toBe(
      OPEN_CAPABILITY_CATALOG_VERSION_BALANCE_OF_PAYMENTS,
    );
    expect(enabledFeatureCatalogFragments([])).toEqual([]);
  });

  test('the assembled catalog is byte-identical to the baseline with every switch off', () => {
    const baseline = digest(OPEN_SOCIETY_TOOLS);
    expect(digest(assembleFeatureCapabilityCatalog(OPEN_SOCIETY_TOOLS, []))).toBe(baseline);
    expect(
      digest(assembleFeatureCapabilityCatalog(OPEN_SOCIETY_TOOLS, [...W2A_FEATURE_KEYS])),
    ).toBe(baseline);
  });
});
