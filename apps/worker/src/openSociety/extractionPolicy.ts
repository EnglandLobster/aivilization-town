import {
  assertMaterialSourceOrigin,
  foundingRawSources,
  type MaterialSourceOrigin,
  type MaterialSourceSeed,
} from '@aivilization/materials';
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

/** The declaration is operator input, not resident text or inferred source history. */
export function parseMaterialEndowment(value: unknown): {
  origin: MaterialSourceOrigin;
  sources: MaterialSourceSeed[];
} {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).sort().join(',') !== 'origin,sources' ||
    !('origin' in value) ||
    !('sources' in value) ||
    !Array.isArray(value.sources)
  )
    throw Error('invalid-material-endowment-declaration');
  assertMaterialSourceOrigin(value.origin);
  const sources = value.sources.map((s: unknown): MaterialSourceSeed => {
    if (
      !s ||
      typeof s !== 'object' ||
      Array.isArray(s) ||
      Object.keys(s).sort().join(',') !==
        'capacity,commodity,energyCost,id,initialQuantity,locationId,satietyCost,workMs' ||
      !('id' in s) ||
      typeof s.id !== 'string' ||
      !('locationId' in s) ||
      typeof s.locationId !== 'string' ||
      !('commodity' in s) ||
      typeof s.commodity !== 'string' ||
      !('initialQuantity' in s) ||
      typeof s.initialQuantity !== 'number' ||
      !('workMs' in s) ||
      typeof s.workMs !== 'number' ||
      !('energyCost' in s) ||
      typeof s.energyCost !== 'number' ||
      !('satietyCost' in s) ||
      typeof s.satietyCost !== 'number' ||
      !('capacity' in s) ||
      typeof s.capacity !== 'number'
    )
      throw Error('invalid-material-endowment-source');
    return {
      id: s.id,
      locationId: s.locationId,
      commodity: s.commodity,
      initialQuantity: s.initialQuantity,
      workMs: s.workMs,
      energyCost: s.energyCost,
      satietyCost: s.satietyCost,
      capacity: s.capacity,
    };
  });
  return { origin: { ...value.origin }, sources };
}
