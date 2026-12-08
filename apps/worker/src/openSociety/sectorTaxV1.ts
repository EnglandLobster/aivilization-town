/**
 * `sector-tax-v1` feature module (W1 Track E): the town's definition carries a schedule; the
 * feature maps process and good industry tags to its rate and threshold through the pure mechanism.
 * Activation validates the schedule here so a bad rate is refused before a town runs it; the public
 * `set-sector-tax` decision can later change the schedule inside the same code bounds.
 *
 * The feature adds no tool schema and no Skill page in W1 and is off by default.
 */
import { assertSectorTaxSchedule, type SectorTaxSchedule } from '@aivilization/economy';
import type { TownDefinition, W1Terms } from '@aivilization/world';
import { w1Feature, type W1FeatureKey, type W1FeatureRegistration } from './w1FeatureRegistry';

export const SECTOR_TAX_V1_KEY = 'sector-tax-v1' as const satisfies W1FeatureKey;

export const SECTOR_TAX_V1_REGISTRATION: W1FeatureRegistration = w1Feature(SECTOR_TAX_V1_KEY);

export type SectorTaxV1Terms = W1Terms['sectorTax'];

/** True only when the feature and every declared dependency are explicitly enabled. */
export function sectorTaxV1Active(enabled: readonly W1FeatureKey[]): boolean {
  const set = new Set(enabled);
  return (
    set.has(SECTOR_TAX_V1_KEY) &&
    SECTOR_TAX_V1_REGISTRATION.dependsOn.every((dependency) => set.has(dependency))
  );
}

/** The definition's sector-tax schedule, or undefined when the town carries no W1 part. */
export function sectorTaxV1Terms(definition: TownDefinition): SectorTaxV1Terms | undefined {
  return definition.w1?.sectorTax;
}

/**
 * The W1 contract already refuses a negative rate; activation repeats the check so a definition
 * edited around a validator still cannot enable a subsidy by accident.
 */
export function assertSectorTaxV1Terms(terms: SectorTaxSchedule): void {
  assertSectorTaxSchedule(terms);
  for (const item of terms.items)
    if (item.rateBps < 0) throw new Error('invalid-sector-tax-v1-terms:negative-rate');
}

/** The feature adds no catalog entry in W1; the reserved fragment stays empty. */
export function sectorTaxV1CatalogFragment(): {
  readonly feature: typeof SECTOR_TAX_V1_KEY;
  readonly tools: readonly unknown[];
  readonly skillPages: readonly string[];
} {
  return { feature: SECTOR_TAX_V1_KEY, tools: [], skillPages: [] };
}
