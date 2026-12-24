import type { OpenSocietyManifest } from './types';

/**
 * How many settlements the town was founded with: the areas that hold places. No runtime event adds
 * one, so this is the count for an implicit-walking decision.
 */
export function townSettlementCount(manifest: OpenSocietyManifest): number {
  const areas = new Set<string>();
  for (const location of Object.values(manifest.initialWorld.locations))
    if (location.areaId !== undefined) areas.add(location.areaId);
  return areas.size > 0 ? areas.size : 1;
}
