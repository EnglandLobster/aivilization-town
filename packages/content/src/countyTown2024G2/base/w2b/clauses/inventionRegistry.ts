/**
 * `invention-registry-v1` for `county-town-2024-v2b`.
 *
 * The root artifacts are the definition's own recipes; a variant must cite one of them (or another
 * registered variant). The registration fee is a transfer to the treasury, charged only after the
 * T1/T2 review passes. `W2bTerms` carries no registry clause (the registry contract lives in
 * `knowledge`), so this file states the definition data in a local shape that the founding code
 * validates with `assertInventionRecord`.
 */
export type InventionRegistryClause = {
  readonly feature: 'invention-registry-v1';
  readonly rootArtifactIds: readonly string[];
  readonly registrationFee: number;
  /** The share of a product family's trial settings the calibration script treats as reachable. */
  readonly calibrationDiscoveries: number;
};

export const INVENTION_REGISTRY_CLAUSE: InventionRegistryClause = {
  feature: 'invention-registry-v1',
  rootArtifactIds: ['recipe:noodles', 'recipe:bricks', 'recipe:flour'],
  registrationFee: 2000,
  calibrationDiscoveries: 6,
};
