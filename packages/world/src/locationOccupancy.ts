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

/**
 * In-flight travels, derived once and then kept current by difference (W5.F, RFC W5 §7.1 E5): the
 * per-destination reservations and the per-directed-edge flows every move decision reads. The
 * transit table is replaced by each commit that starts or ends a journey, so a per-identity memo was
 * rebuilt from every route of every traveller on each move. Instead one derived view follows the
 * table last read: a new table is compared entry by entry (same object, skipped) and only changed
 * journeys move their counts. Counts are integers keyed by destination and edge, so the values are
 * exactly the full rebuild's whatever the visiting order. `fresh` is a registered table index, so a
 * table written in place is compared again before its next read.
 */
type TransitDerived = {
  readonly entries: Map<string, WorldAgentTransitState>;
  readonly reservations: Map<LocationId, number>;
  readonly flows: Map<string, number>;
};
let followed: TransitRecord | undefined;
const derived: TransitDerived = { entries: new Map(), reservations: new Map(), flows: new Map() };
const fresh = registerTableIndex(new WeakMap<TransitRecord, true>());

/** The key of one directed edge in `activeTransitFlows`. */
export function directedEdgeKey(fromLocationId: LocationId, toLocationId: LocationId): string {
  return `${fromLocationId}\u0000${toLocationId}`;
}

function count(transit: WorldAgentTransitState, delta: 1 | -1): void {
  const bump = <K>(map: Map<K, number>, key: K) => {
    const next = (map.get(key) ?? 0) + delta;
    if (next === 0) map.delete(key);
    else map.set(key, next);
  };
  bump(derived.reservations, transit.toLocationId);
  const route = transit.routeLocationIds;
  for (let index = 0; index < route.length - 1; index += 1)
    bump(derived.flows, directedEdgeKey(route[index]!, route[index + 1]!));
}

function transitDerived(transitByAgent: TransitRecord): TransitDerived {
  if (followed === transitByAgent && fresh.has(transitByAgent)) return derived;
  const { entries } = derived;
  let size = 0;
  for (const id of Object.keys(transitByAgent)) {
    size += 1;
    const transit = transitByAgent[id]!;
    const before = entries.get(id);
    if (before === transit) continue;
    if (before !== undefined) count(before, -1);
    count(transit, 1);
    entries.set(id, transit);
  }
  if (entries.size !== size)
    for (const [id, transit] of entries)
      if (!Object.hasOwn(transitByAgent, id)) {
        count(transit, -1);
        entries.delete(id);
      }
  followed = transitByAgent;
  fresh.set(transitByAgent, true);
  return derived;
}

/** In-flight travels bound for `locationId` (capacity they have already reserved). */
export function countTransitReservations(
  transitByAgent: TransitRecord | undefined,
  locationId: LocationId,
): number {
  if (transitByAgent === undefined) return 0;
  return transitDerived(transitByAgent).reservations.get(locationId) ?? 0;
}

/**
 * Travellers on each directed edge (`directedEdgeKey`) of every in-flight route: the flows a
 * route's congestion reads. Read it at once; the map follows the next table read.
 */
export function activeTransitFlows(
  transitByAgent: TransitRecord | undefined,
): ReadonlyMap<string, number> {
  return transitByAgent === undefined ? new Map() : transitDerived(transitByAgent).flows;
}
