import { asLocationId } from '@aivilization/sim-core';
import { travelSecondsFrom, type WorldProjection } from '@aivilization/world';

/**
 * Uncongested travel seconds from the resident's current place (null when unreachable). Reads of
 * places, homes, sources and land list nearest first, so a page stays local in a large town.
 */
export function travelFromResident(
  world: WorldProjection,
  actorId: string,
): (locationId: string) => number | null {
  const here = world.agents[actorId]?.locationId;
  const seconds = here ? travelSecondsFrom(world.locations, here) : new Map<string, number>();
  return (locationId) => seconds.get(asLocationId(locationId)) ?? null;
}
/** Stable: equal distances keep their given order; unreachable places go last. */
export function nearestFirst<T>(
  world: WorldProjection,
  actorId: string,
  items: readonly T[],
  locationOf: (item: T) => string,
): T[] {
  const travel = travelFromResident(world, actorId);
  return items
    .map((item) => ({ item, seconds: travel(locationOf(item)) ?? Number.POSITIVE_INFINITY }))
    .sort((a, b) => (a.seconds === b.seconds ? 0 : a.seconds < b.seconds ? -1 : 1))
    .map(({ item }) => item);
}
