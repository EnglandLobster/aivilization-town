import { registerTableIndex, type LocationId } from '@aivilization/sim-core';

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

const reservationsByTransits = registerTableIndex(
  new WeakMap<TransitRecord, ReadonlyMap<LocationId, number>>(),
);

/** In-flight travels bound for `locationId` (capacity they have already reserved). */
export function countTransitReservations(
  transitByAgent: TransitRecord | undefined,
  locationId: LocationId,
): number {
  if (transitByAgent === undefined) return 0;
  let index = reservationsByTransits.get(transitByAgent);
  if (index === undefined) {
    const reservations = new Map<LocationId, number>();
    for (const transit of Object.values(transitByAgent)) {
      reservations.set(transit.toLocationId, (reservations.get(transit.toLocationId) ?? 0) + 1);
    }
    reservationsByTransits.set(transitByAgent, reservations);
    index = reservations;
  }
  return index.get(locationId) ?? 0;
}
