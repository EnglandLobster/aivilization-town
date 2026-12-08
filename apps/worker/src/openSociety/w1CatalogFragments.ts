/**
 * Capability-catalog fragments for the W1 features (Wave 0 seam).
 *
 * A feature contributes tools through its own fragment instead of editing `catalog.ts`. Wave 0
 * registers every fragment as empty and reserves the catalog and Skill versions, so switching all
 * W1 features off reproduces the baseline catalog and Skill surface byte for byte. A later track
 * fills only its fragment and bumps the reserved version once, at the integration point.
 */
import type { OpenToolDefinition } from '@aivilization/agent-runtime';
import {
  OPEN_CAPABILITY_CATALOG_VERSION,
  OPEN_CAPABILITY_CATALOG_VERSION_BALANCE_OF_PAYMENTS,
} from './catalog';
import { RESIDENT_CLI_VERSION, RESIDENT_SKILL_VERSION } from './capabilityRoutes';
import { W1_FEATURE_KEYS, type W1FeatureKey } from './w1FeatureRegistry';

export type W1CatalogFragment = {
  readonly feature: W1FeatureKey;
  readonly tools: readonly OpenToolDefinition[];
  readonly skillPages: readonly string[];
};

/**
 * The catalog version reserved for the first W1 track that adds a tool. Reserved here (Wave 0)
 * so tracks do not race on `catalog.ts`; still equal to the baseline because nothing is added yet.
 */
export const W1_RESERVED_CATALOG_VERSION = OPEN_CAPABILITY_CATALOG_VERSION;
export const W1_RESERVED_CATALOG_VERSION_BALANCE_OF_PAYMENTS =
  OPEN_CAPABILITY_CATALOG_VERSION_BALANCE_OF_PAYMENTS;
export const W1_RESERVED_SKILL_VERSION = RESIDENT_SKILL_VERSION;
export const W1_RESERVED_CLI_VERSION = RESIDENT_CLI_VERSION;

/** Every feature's fragment; empty in Wave 0, in registry order. */
export const W1_CATALOG_FRAGMENTS: readonly W1CatalogFragment[] = W1_FEATURE_KEYS.map(
  (feature) => ({ feature, tools: [], skillPages: [] }),
);

/** The fragments of explicitly enabled features only. Off (the default) yields none. */
export function enabledCatalogFragments(
  enabled: readonly W1FeatureKey[],
): readonly W1CatalogFragment[] {
  const set = new Set(enabled);
  return W1_CATALOG_FRAGMENTS.filter((fragment) => set.has(fragment.feature));
}

/**
 * The catalog a town runs: the baseline tools plus the fragments of its enabled features. With no
 * enabled feature this returns the same array contents as the baseline (a new array, same tools).
 */
export function assembleCapabilityCatalog(
  base: readonly OpenToolDefinition[],
  enabled: readonly W1FeatureKey[],
): readonly OpenToolDefinition[] {
  const fragments = enabledCatalogFragments(enabled);
  if (fragments.every((fragment) => fragment.tools.length === 0)) return base;
  return [...base, ...fragments.flatMap((fragment) => fragment.tools)];
}
