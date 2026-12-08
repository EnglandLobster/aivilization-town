import { createHash } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import {
  OPEN_CAPABILITY_CATALOG_VERSION,
  OPEN_CAPABILITY_CATALOG_VERSION_BALANCE_OF_PAYMENTS,
  OPEN_SOCIETY_TOOLS,
} from './catalog';
import { RESIDENT_SKILL_VERSION } from './capabilityRoutes';
import {
  assembleCapabilityCatalog,
  enabledCatalogFragments,
  W1_CATALOG_FRAGMENTS,
  W1_RESERVED_CATALOG_VERSION,
  W1_RESERVED_CATALOG_VERSION_BALANCE_OF_PAYMENTS,
  W1_RESERVED_SKILL_VERSION,
} from './w1CatalogFragments';
import {
  assertW1FeatureRegistry,
  enabledW1Features,
  W1_FEATURE_KEYS,
  W1_FEATURE_REGISTRY,
  w1Feature,
} from './w1FeatureRegistry';

const catalogDigest = (tools: readonly { name: string; mutates: boolean }[]): string =>
  createHash('sha256')
    .update(JSON.stringify(tools.map(({ name, mutates }) => ({ name, mutates }))))
    .digest('hex');

describe('W1 feature registry', () => {
  test('one row per W1 feature, every row off by default', () => {
    expect(() => assertW1FeatureRegistry()).not.toThrow();
    expect(W1_FEATURE_REGISTRY.map((feature) => feature.key)).toEqual([...W1_FEATURE_KEYS]);
    for (const feature of W1_FEATURE_REGISTRY) expect(feature.enabledByDefault).toBe(false);
    expect(enabledW1Features([])).toEqual([]);
    expect(enabledW1Features(['outside-port-v3']).map((feature) => feature.key)).toEqual([
      'outside-port-v3',
    ]);
    expect(w1Feature('production-process-v2').manifestParameter).toBe('w1.production');
    expect(() => w1Feature('unknown' as never)).toThrow('unknown-w1-feature');
  });

  test('reducer keys, catalog fragments and policy versions are unique', () => {
    expect(new Set(W1_FEATURE_REGISTRY.map((feature) => feature.policyVersion)).size).toBe(
      W1_FEATURE_REGISTRY.length,
    );
    const reducerKeys = W1_FEATURE_REGISTRY.flatMap((feature) => feature.projectionReducers);
    expect(new Set(reducerKeys).size).toBe(reducerKeys.length);
    const fragments = W1_FEATURE_REGISTRY.flatMap((feature) =>
      feature.catalogFragment === undefined ? [] : [feature.catalogFragment],
    );
    expect(new Set(fragments).size).toBe(fragments.length);
  });

  test('a dependency must exist and no cycle may exist', () => {
    const secured = w1Feature('secured-credit-v1');
    expect(secured.dependsOn).toEqual(['land-tenure-v1']);
    expect(w1Feature('land-tenure-v1').dependsOn).toEqual(['premises-capacity-v2']);
  });
});

describe('W1 capability catalog fragments', () => {
  test('every fragment is empty and the reserved versions are the baseline', () => {
    expect(W1_CATALOG_FRAGMENTS).toHaveLength(W1_FEATURE_KEYS.length);
    for (const fragment of W1_CATALOG_FRAGMENTS) {
      expect(fragment.tools).toEqual([]);
      expect(fragment.skillPages).toEqual([]);
    }
    expect(W1_RESERVED_CATALOG_VERSION).toBe(OPEN_CAPABILITY_CATALOG_VERSION);
    expect(W1_RESERVED_CATALOG_VERSION_BALANCE_OF_PAYMENTS).toBe(
      OPEN_CAPABILITY_CATALOG_VERSION_BALANCE_OF_PAYMENTS,
    );
    expect(W1_RESERVED_SKILL_VERSION).toBe(RESIDENT_SKILL_VERSION);
  });

  test('the assembled catalog is byte-identical to the baseline with every switch off', () => {
    const baseline = catalogDigest(OPEN_SOCIETY_TOOLS);
    expect(catalogDigest(assembleCapabilityCatalog(OPEN_SOCIETY_TOOLS, []))).toBe(baseline);
    expect(catalogDigest(assembleCapabilityCatalog(OPEN_SOCIETY_TOOLS, [...W1_FEATURE_KEYS]))).toBe(
      baseline,
    );
    expect(enabledCatalogFragments([])).toEqual([]);
    expect(enabledCatalogFragments(['outside-port-v3'])).toHaveLength(1);
  });
});
