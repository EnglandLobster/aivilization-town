import { createMaterialsPolicy, foundingProcessingRecipes } from '@aivilization/materials';
import type { TownDefinition } from '@aivilization/world';

/**
 * The town's physical processing model: every goods recipe with inputs, timed by the town's
 * materials terms (v0: legacy material ratios and costs, one recipe second = one simulation minute;
 * no instant rewards or wealth gate). Founding snapshots it into the world.
 */
export function materialsPolicyOf(
  definition: Pick<TownDefinition, 'economy' | 'materials' | 'scale'>,
) {
  return createMaterialsPolicy(
    foundingProcessingRecipes(definition.materials, definition.economy.goods.recipes),
    definition.scale?.materials,
  );
}
