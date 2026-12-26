import { differenceIndex, type LocationId } from '@aivilization/sim-core';

import type { WorldAgentState, WorldAgentTransitState } from './projection';

/**
 * Location-keyed views of who is where, derived from the projection instead of
 * scanning every agent per check. Each index is memoized on the immutable
 * record it is built from (reducers replace a record rather than mutate it), so
 * it costs one pass per record revision, never enters persisted state, and
 * cannot change projection, event or checkpoint bytes.
 */

type AgentsRecord = Readonly<Record<string, WorldAgentState>>;
type TransitRecord = Readonly<Record<string, WorldAgentTransitState>>;

const bump = <K>(map: Map<K, number>, key: K, delta: number): void => {
  const next = (map.get(key) ?? 0) + delta;
  if (next === 0) map.delete(key);
  else map.set(key, next);
};
/** How many are under way to each place, kept current by difference. */
const comingTo = differenceIndex<WorldAgentTransitState, Map<LocationId, number>>({
  create: () => new Map(),
  add: (index, _id, { toLocationId }) => bump(index, toLocationId, 1),
  remove: (index, _id, { toLocationId }) => bump(index, toLocationId, -1),
});

/**
 * Agents per current location, kept current by difference: the occupancy a move decision checks
 * against capacity (a count, so the same as `listAgentsAtLocation(...).length`).
 */
const occupancyDerived = differenceIndex<WorldAgentState, Map<LocationId, number>>({
  create: () => new Map(),
  add: (index, _id, agent) => {
    if (agent.locationId !== null) bump(index, agent.locationId, 1);
  },
  remove: (index, _id, agent) => {
    if (agent.locationId !== null) bump(index, agent.locationId, -1);
  },
});

/** How many agents are at `locationId` now. */
export function countAgentsAtLocation(agents: AgentsRecord, locationId: LocationId): number {
  return occupancyDerived(agents, 'agents').get(locationId) ?? 0;
}

/** In-flight travels bound for `locationId` (capacity they have already reserved). */
export function countTransitReservations(
  transitByAgent: TransitRecord | undefined,
  locationId: LocationId,
): number {
  if (transitByAgent === undefined) return 0;
  return comingTo(transitByAgent, 'transit').get(locationId) ?? 0;
}
