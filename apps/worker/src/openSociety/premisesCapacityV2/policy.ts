/**
 * The `premises-capacity-v2` feature directory (W1 Track A). The switch is the presence of
 * `w1.capacity`; the code understands three capacity semantics and every facility kind is data.
 */
import type { PremisesCapacityTermsV2 } from '@aivilization/premises';
import type { TownDefinition } from '@aivilization/world';

export function premisesCapacityV2Enabled(definition: Pick<TownDefinition, 'w1'>): boolean {
  return definition.w1?.capacity !== undefined;
}

/** The facility kinds and capacity blocks a chosen town supplies, or `undefined` when off. */
export function premisesCapacityTermsOf(
  definition: Pick<TownDefinition, 'w1'>,
): PremisesCapacityTermsV2 | undefined {
  return definition.w1?.capacity;
}
