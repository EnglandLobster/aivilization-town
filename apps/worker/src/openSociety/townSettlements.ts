import type { WorldProjection } from '@aivilization/world';
import type { OpenSocietyManifest } from './types';

/**
 * The number of settlements the town was founded with, from the manifest that recorded it:
 * `provenance.townDistricts` for the replicated districts layout, or the settlement areas that
 * hold places for an explicit layout. Districts are a founding input and no runtime event adds
 * one, so this is the authoritative count for an implicit-walking decision.
 */
export function townSettlementCount(manifest: OpenSocietyManifest): number {
  const recorded = manifest.provenance.townDistricts;
  if (recorded !== undefined) {
    const count = Number(recorded);
    if (Number.isSafeInteger(count) && count >= 1) return count;
  }
  const areas = new Set<string>();
  for (const location of Object.values(manifest.initialWorld.locations))
    if (location.areaId !== undefined) areas.add(location.areaId);
  return areas.size > 0 ? areas.size : 1;
}

/**
 * The only town where walking needs no choice: exactly one settlement and no public transport.
 * A two-settlement town without transit still has two ways to live there, so its residents must
 * name how they travel.
 */
export function soleSettlementWithoutTransit(
  manifest: OpenSocietyManifest,
  world: Pick<WorldProjection, 'publicTransit'>,
): boolean {
  return townSettlementCount(manifest) === 1 && world.publicTransit === undefined;
}
