/**
 * Industry feature selection from a town definition. A definition carrying `industry` terms
 * enables the use-space, transformation-law and product-registry keys from that one clause; a
 * definition without the part enables none and keeps its manifest bytes.
 */
import type { TownDefinition } from '@aivilization/world';
import { INDUSTRY_FEATURE_KEYS, type IndustryFeatureKey } from './featureRegistry';

export function enabledIndustryFeaturesOfDefinition(
  definition: TownDefinition | undefined,
): readonly IndustryFeatureKey[] {
  if (definition?.industry === undefined) return [];
  const on = new Set<IndustryFeatureKey>([
    'use-space-v1',
    'transformation-laws-v1',
    'product-registry-v1',
    'service-orders-v1',
    'demand-calls-v1',
    'factory-lines-v1',
  ]);
  return INDUSTRY_FEATURE_KEYS.filter((key) => on.has(key));
}
