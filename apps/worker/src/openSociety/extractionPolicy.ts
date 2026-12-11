import { foundingRawSources, type MaterialSourceSeed } from '@aivilization/materials';
import type { FoundedTownLayout, TownDefinition, WorldProjection } from '@aivilization/world';
export const EXTRACTION_SEED_VERSION = 'explicit-finite-material-sources-v1';
/**
 * Explicit coarse initial resource area in each settlement (district) under the town's source rule
 * (`materials.sources`): one finite source per raw recipe at the settlement's first production
 * place; no inferred history, automatic regeneration or duplicate legacy pool. A settlement's
 * sources depend only on that settlement, so one added later gets the same land.
 */
export function seedOpenMaterialSources(
  world: WorldProjection,
  layout: Pick<FoundedTownLayout, 'settlements'>,
  definition: Pick<TownDefinition, 'economy' | 'materials'>,
): readonly MaterialSourceSeed[] {
  let places = 0;
  const sources = layout.settlements.flatMap((settlement) => {
    const place = settlement.places.find(({ location }) => location.kind === 'production');
    if (place === undefined) return [];
    places += 1;
    const location = world.locations[place.location.locationId];
    if (location?.kind !== 'production')
      throw Error('finite-material-sources-require-production-location');
    return foundingRawSources(
      definition.materials,
      definition.economy.goods.recipes,
      location.locationId,
      settlement.localId,
    );
  });
  if (places === 0) throw Error('finite-material-sources-require-production-location');
  return sources;
}
