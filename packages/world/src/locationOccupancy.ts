import { differenceIndex, registerTableIndex, type LocationId } from '@aivilization/sim-core';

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

const NO_AGENTS: readonly WorldAgentState[] = [];

const occupantsByAgents = registerTableIndex(
  new WeakMap<AgentsRecord, ReadonlyMap<LocationId, WorldAgentState[]>>(),
);

/**
 * Agents whose current location is `locationId`, in projection order (the order
 * of `Object.values(agents)`), so filters and stable sorts over the result match
 * a full scan exactly.
 */
export function listAgentsAtLocation(
  agents: AgentsRecord,
  locationId: LocationId,
): readonly WorldAgentState[] {
  let index = occupantsByAgents.get(agents);
  if (index === undefined) {
    const occupants = new Map<LocationId, WorldAgentState[]>();
    for (const agent of Object.values(agents)) {
      if (agent.locationId === null) continue;
      const present = occupants.get(agent.locationId);
      if (present === undefined) occupants.set(agent.locationId, [agent]);
      else present.push(agent);
    }
    occupantsByAgents.set(agents, occupants);
    index = occupants;
  }
  return index.get(locationId) ?? NO_AGENTS;
}

/**
 * In-flight travels, kept current by difference (W5.F, RFC W5 §7.1 E5): the per-destination
 * reservations and the per-directed-edge flows every move decision reads. The transit table is
 * replaced by each commit that starts or ends a journey, so a per-identity memo was rebuilt from
 * every route of every traveller on each move; `differenceIndex` moves only the changed journeys'
 * counts. Counts are integers keyed by destination and edge: exactly the full rebuild's values.
 */
type TransitDerived = {
  readonly reservations: Map<LocationId, number>;
  readonly flows: Map<string, number>;
};

/** The key of one directed edge in `activeTransitFlows`. */
export function directedEdgeKey(fromLocationId: LocationId, toLocationId: LocationId): string {
  return `${fromLocationId}\u0000${toLocationId}`;
}

const bump = <K>(map: Map<K, number>, key: K, delta: number): void => {
  const next = (map.get(key) ?? 0) + delta;
  if (next === 0) map.delete(key);
  else map.set(key, next);
};
const countTransit = (index: TransitDerived, transit: WorldAgentTransitState, delta: 1 | -1) => {
  bump(index.reservations, transit.toLocationId, delta);
  const route = transit.routeLocationIds;
  for (let step = 0; step < route.length - 1; step += 1)
    bump(index.flows, directedEdgeKey(route[step]!, route[step + 1]!), delta);
};
const transitDerived = differenceIndex<WorldAgentTransitState, TransitDerived>({
  create: () => ({ reservations: new Map(), flows: new Map() }),
  add: (index, _id, transit) => countTransit(index, transit, 1),
  remove: (index, _id, transit) => countTransit(index, transit, -1),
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
  return transitDerived(transitByAgent, 'transit').reservations.get(locationId) ?? 0;
}

/**
 * Travellers on each directed edge (`directedEdgeKey`) of every in-flight route: the flows a
 * route's congestion reads. Read it at once; the map follows the next table read.
 */
export function activeTransitFlows(
  transitByAgent: TransitRecord | undefined,
): ReadonlyMap<string, number> {
  return transitByAgent === undefined ? new Map() : transitDerived(transitByAgent, 'transit').flows;
}
