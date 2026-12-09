/**
 * `land-tenure-v1` feature module (W1 Track E): what a town turns on, what definition clauses it
 * reads and what it refuses at activation. The registry row lives in `w1FeatureRegistry.ts`; this
 * module only names the row and validates the town's `w1.land` terms against the pure mechanism.
 *
 * The feature adds no tool schema and no Skill page in W1 (RFC §5.4): the resident surface grows
 * at the integration point, not in a track. With the feature off, this module is unreachable from
 * the default town and contributes nothing.
 */
import { createLandTenureLedger } from '@aivilization/premises';
import type { TownDefinition, W1Terms } from '@aivilization/world';
import { w1Feature, type W1FeatureKey, type W1FeatureRegistration } from './w1FeatureRegistry';

export const LAND_TENURE_V1_KEY = 'land-tenure-v1' as const satisfies W1FeatureKey;

/** The registry row this module owns; a test ties the two so a rename cannot drift. */
export const LAND_TENURE_V1_REGISTRATION: W1FeatureRegistration = w1Feature(LAND_TENURE_V1_KEY);

export type LandTenureV1Terms = Extract<W1Terms, { readonly land: unknown }>['land'];

/** True only when the feature and every declared dependency are explicitly enabled. */
export function landTenureV1Active(enabled: readonly W1FeatureKey[]): boolean {
  const set = new Set(enabled);
  return (
    set.has(LAND_TENURE_V1_KEY) &&
    LAND_TENURE_V1_REGISTRATION.dependsOn.every((dependency) => set.has(dependency))
  );
}

/** The definition's land clauses, or undefined when the town carries no W1 part. */
export function landTenureV1Terms(definition: TownDefinition): LandTenureV1Terms | undefined {
  return definition.w1?.land;
}

/**
 * A town's founding parcels and leases must form one valid ledger before the feature may run:
 * unique parcels, every lease naming a known parcel, and at most one root use right per parcel.
 */
export function assertLandTenureV1Terms(terms: LandTenureV1Terms): void {
  if (terms.version !== 'land-tenure-v1') throw new Error('invalid-land-tenure-v1-terms:version');
  createLandTenureLedger(terms.parcels, terms.leases);
}

/** The feature adds no catalog entry in W1; the reserved fragment stays empty. */
export function landTenureV1CatalogFragment(): {
  readonly feature: typeof LAND_TENURE_V1_KEY;
  readonly tools: readonly unknown[];
  readonly skillPages: readonly string[];
} {
  return { feature: LAND_TENURE_V1_KEY, tools: [], skillPages: [] };
}
