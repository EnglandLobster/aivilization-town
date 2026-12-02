import type { FeatureKey } from '@aivilization/world';

/**
 * The experimental features an open town runs with resident commerce: commitments become matters,
 * residents raise and sign petitions, and the bulletin board is open. Their terms come from the
 * town's definition.
 */
export const OPEN_TOWN_COMMERCE_FEATURES = [
  'socialMatters',
  'townCollectiveAction',
  'townBulletin',
] as const satisfies readonly FeatureKey[];

/**
 * Every feature whose terms an open town with these mechanisms reads from its definition: the
 * commerce features, and town-governance's bounds for the public authority's fiscal settings.
 */
export function openTownFeatures(town: {
  readonly publicGovernance: boolean;
  readonly residentCommerce: boolean;
}): FeatureKey[] {
  return [
    ...(town.residentCommerce ? OPEN_TOWN_COMMERCE_FEATURES : []),
    ...(town.publicGovernance ? (['townGovernance'] as const) : []),
  ];
}
