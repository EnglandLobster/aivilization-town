/**
 * Structural aliases for the county data. `content` may import `@aivilization/world` but not the
 * `materials`, `premises` or `society` packages directly (WORKSPACE_LAYERS). These aliases take
 * the exact shapes from the composed definition, so every value is still checked against the
 * owning context's type without a second copy of it.
 */
import type { TownDefinition } from '@aivilization/world';

export type CountyW1Terms = NonNullable<TownDefinition['w1']>;
export type CountyProcessCatalog = CountyW1Terms['production'];
export type CountyProcessRecipe = CountyProcessCatalog['recipes'][number];
export type CountyProcessSkillTier = CountyProcessRecipe['skillRequirements'][number]['tier'];
export type CountyPremisesTerms = TownDefinition['premises'];
export type CountyCapacityTerms = CountyW1Terms['capacity'];
export type CountyLandParcel = CountyW1Terms['land']['parcels'][number];
export type CountyLeaseTerms = CountyW1Terms['land']['leases'][number];
