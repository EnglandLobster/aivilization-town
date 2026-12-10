/**
 * Capability-catalog fragments for the generalized feature registry (W2a.2 seam).
 *
 * W1 froze `w1CatalogFragments.ts`; this module lifts its (still empty) fragments into the same
 * wave-agnostic shape and reserves the W2a version numbers. Wave 0 registers every W2a fragment as
 * empty, so switching every W2a feature off reproduces the baseline catalog and Skill surface byte
 * for byte. A later track fills only its fragment and bumps the reserved version once, at the
 * integration point; it never edits the catalog or the W1 fragment module.
 */
import type { OpenToolDefinition } from '@aivilization/agent-runtime';
import {
  OPEN_CAPABILITY_CATALOG_VERSION,
  OPEN_CAPABILITY_CATALOG_VERSION_BALANCE_OF_PAYMENTS,
} from './catalog';
import { RESIDENT_CLI_VERSION, RESIDENT_SKILL_VERSION } from './capabilityRoutes';
import { W1_CATALOG_FRAGMENTS } from './w1CatalogFragments';
import {
  W2A_FEATURE_KEYS,
  W2B_FEATURE_KEYS,
  type W2aFeatureKey,
  type W2bFeatureKey,
} from './featureRegistry';

export type FeatureCatalogFragment = {
  readonly feature: string;
  readonly tools: readonly OpenToolDefinition[];
  readonly skillPages: readonly string[];
};

/**
 * The versions reserved for the first W2a track that adds a tool or a Skill page. Reserved in Wave 0
 * so tracks do not race on `catalog.ts`; still equal to the baseline because nothing is added yet.
 */
export const W2A_RESERVED_CATALOG_VERSION = OPEN_CAPABILITY_CATALOG_VERSION;
export const W2A_RESERVED_CATALOG_VERSION_BALANCE_OF_PAYMENTS =
  OPEN_CAPABILITY_CATALOG_VERSION_BALANCE_OF_PAYMENTS;
export const W2A_RESERVED_SKILL_VERSION = RESIDENT_SKILL_VERSION;
export const W2A_RESERVED_CLI_VERSION = RESIDENT_CLI_VERSION;

/** Every W2a feature's fragment; empty in Wave 0, in registry order. */
export const W2A_CATALOG_FRAGMENTS: readonly FeatureCatalogFragment[] = W2A_FEATURE_KEYS.map(
  (feature: W2aFeatureKey) => ({ feature, tools: [], skillPages: [] }),
);

/** The versions reserved for the first W2b track that adds a tool or a Skill page. */
export const W2B_RESERVED_CATALOG_VERSION = OPEN_CAPABILITY_CATALOG_VERSION;
export const W2B_RESERVED_CATALOG_VERSION_BALANCE_OF_PAYMENTS =
  OPEN_CAPABILITY_CATALOG_VERSION_BALANCE_OF_PAYMENTS;
export const W2B_RESERVED_SKILL_VERSION = RESIDENT_SKILL_VERSION;
export const W2B_RESERVED_CLI_VERSION = RESIDENT_CLI_VERSION;

/** Every W2b feature's fragment; empty in Wave 0, in registry order. */
export const W2B_CATALOG_FRAGMENTS: readonly FeatureCatalogFragment[] = W2B_FEATURE_KEYS.map(
  (feature: W2bFeatureKey) => ({ feature, tools: [], skillPages: [] }),
);

/** Every fragment (W1 then W2a then W2b); still empty in Wave 0. */
export const ALL_FEATURE_CATALOG_FRAGMENTS: readonly FeatureCatalogFragment[] = [
  ...W1_CATALOG_FRAGMENTS,
  ...W2A_CATALOG_FRAGMENTS,
  ...W2B_CATALOG_FRAGMENTS,
];

/** The fragments of explicitly enabled features only. Off (the default) yields none. */
export function enabledFeatureCatalogFragments(
  enabled: readonly string[],
): readonly FeatureCatalogFragment[] {
  const set = new Set(enabled);
  return ALL_FEATURE_CATALOG_FRAGMENTS.filter((fragment) => set.has(fragment.feature));
}

/**
 * The catalog a town runs: the baseline tools plus the enabled fragments. With every switch off
 * this returns the same tool contents as the baseline (a new array, same tools).
 */
export function assembleFeatureCapabilityCatalog(
  base: readonly OpenToolDefinition[],
  enabled: readonly string[],
): readonly OpenToolDefinition[] {
  const fragments = enabledFeatureCatalogFragments(enabled);
  if (fragments.every((fragment) => fragment.tools.length === 0)) return base;
  return [...base, ...fragments.flatMap((fragment) => fragment.tools)];
}
