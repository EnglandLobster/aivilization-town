import type { LocationId } from '@aivilization/sim-core';

import type { WorldAgentTransitState, WorldLocationState } from './projection';
import { directedEdgeKey } from './locationOccupancy';

export const TOWN_SPATIAL_GRAPH_POLICY_VERSION = 'town-spatial-graph-v2';
export const TOWN_SPATIAL_CONGESTION_MAX_DELAY_RATIO = 0.5;
export const TOWN_SPATIAL_EDGE_REFERENCE_FLOW = 2;
export const TOWN_SPATIAL_EDGE_DELAY_FACTOR = 0.15;
export const TOWN_SPATIAL_EDGE_DELAY_EXPONENT = 4;
export const TOWN_SPATIAL_EDGE_MAX_DELAY_RATIO = 2;

export type SpatialRouteEdgeFlow = {
  readonly fromLocationId: LocationId;
  readonly toLocationId: LocationId;
  /** Active traversals already committed before this route is selected. */
  readonly activeTraversalCount: number;
  readonly congestionMultiplier: number;
};

export type SpatialRoute = {
  readonly locationIds: readonly LocationId[];
  readonly edgeFlows: readonly SpatialRouteEdgeFlow[];
  readonly baseTravelDurationSeconds: number;
  readonly edgeCongestionMultiplier: number;
  readonly destinationCongestionMultiplier: number;
  readonly congestionMultiplier: number;
  readonly travelDurationSeconds: number;
};

export function createTownSpatialGraphPolicyManifest() {
  return {
    policyVersion: TOWN_SPATIAL_GRAPH_POLICY_VERSION,
    provenance: 'repository-design-calibrated-to-canonical-pixel-map',
    coordinateSystem: 'normalized-map-space-origin-top-left',
    routing: 'minimum-edge-congestion-adjusted-travel-duration',
    edgeSemantics: 'bidirectional-explicit-edges',
    capacitySemantics: 'destination-occupancy-reserved-at-move-commit',
    congestion: {
      destination: {
        basis: 'destination-occupancy-before-arrival-divided-by-capacity',
        maximumDelayRatio: TOWN_SPATIAL_CONGESTION_MAX_DELAY_RATIO,
      },
      edgeFlow: {
        accounting: 'each-active-transit-counts-on-every-directed-route-edge-until-arrival',
        formula: '1+min(maxDelayRatio,delayFactor*(activeFlow/referenceFlow)^exponent)',
        referenceFlow: TOWN_SPATIAL_EDGE_REFERENCE_FLOW,
        delayFactor: TOWN_SPATIAL_EDGE_DELAY_FACTOR,
        exponent: TOWN_SPATIAL_EDGE_DELAY_EXPONENT,
        maximumDelayRatio: TOWN_SPATIAL_EDGE_MAX_DELAY_RATIO,
      },
    },
    travelSettlement:
      'origin-retained-during-transit-destination-capacity-reserved-at-commit-arrival-event-emitted-when-clock-crosses-arrivesAt',
    unplacedAgentSemantics: 'first-placement-has-zero-travel-duration',
    legacyLocationSemantics: 'locations-without-connections-retain-direct-zero-duration-movement',
  } as const;
}

export function resolveSpatialRoute(input: {
  readonly locations: Readonly<Record<string, WorldLocationState>>;
  readonly fromLocationId: LocationId | null;
  readonly toLocationId: LocationId;
  readonly destinationOccupancy: number;
  readonly activeTransits?: readonly Pick<WorldAgentTransitState, 'routeLocationIds'>[];
  /** The same flows precomputed (`activeTransitFlows`); takes the place of `activeTransits`. */
  readonly activeFlowByEdge?: ReadonlyMap<string, number>;
}): SpatialRoute | null {
  const activeFlowByEdge =
    input.activeFlowByEdge ?? countActiveTransitFlowByEdge(input.activeTransits ?? []);
  if (input.fromLocationId === null) {
    return createRoute({
      locationIds: [input.toLocationId],
      baseTravelDurationSeconds: 0,
      edgeAdjustedTravelDurationSeconds: 0,
      destination: input.locations[input.toLocationId],
      destinationOccupancy: 0,
      activeFlowByEdge,
    });
  }

  const source = input.locations[input.fromLocationId];
  const destination = input.locations[input.toLocationId];
  if (source === undefined || destination === undefined) {
    return null;
  }

  if (source.connections === undefined && destination.connections === undefined) {
    return createRoute({
      locationIds: [input.fromLocationId, input.toLocationId],
      baseTravelDurationSeconds: 0,
      edgeAdjustedTravelDurationSeconds: 0,
      destination,
      destinationOccupancy: input.destinationOccupancy,
      activeFlowByEdge,
    });
  }

  const distanceByLocation = new Map<LocationId, number>([[input.fromLocationId, 0]]);
  const baseDistanceByLocation = new Map<LocationId, number>([[input.fromLocationId, 0]]);
  const previousByLocation = new Map<LocationId, LocationId>();
  // Binary-heap Dijkstra, O(V + E log V). Settlement order is (distance, id
  // localeCompare, projection order), the order the former linear minimum scan
  // used: projection order breaks only ties localeCompare reports as equal.
  const positionByLocation = new Map<LocationId, number>();
  for (const location of Object.values(input.locations)) {
    if (!positionByLocation.has(location.locationId)) {
      positionByLocation.set(location.locationId, positionByLocation.size);
    }
  }
  const visited = new Set<LocationId>();
  const frontier = new BinaryMinHeap<RouteFrontierEntry>((left, right) => {
    if (left.distance !== right.distance) return left.distance < right.distance;
    const order = left.locationId.localeCompare(right.locationId);
    return order !== 0 ? order < 0 : left.position < right.position;
  });
  const enqueue = (locationId: LocationId, distance: number): void => {
    const position = positionByLocation.get(locationId);
    if (position !== undefined) frontier.push({ locationId, distance, position });
  };
  enqueue(input.fromLocationId, 0);

  // Lazy deletion: a location is re-pushed whenever its distance strictly drops,
  // so the first entry popped for it carries its final distance and later ones
  // are stale.
  for (let entry = frontier.pop(); entry !== undefined; entry = frontier.pop()) {
    const currentLocationId = entry.locationId;
    const currentDistance = entry.distance;
    if (visited.has(currentLocationId)) {
      continue;
    }
    if (!Number.isFinite(currentDistance)) {
      break;
    }
    if (currentLocationId === input.toLocationId) {
      break;
    }
    visited.add(currentLocationId);

    for (const connection of input.locations[currentLocationId]?.connections ?? []) {
      if (
        visited.has(connection.targetLocationId) ||
        !positionByLocation.has(connection.targetLocationId)
      ) {
        continue;
      }
      const edgeFlow =
        activeFlowByEdge.get(
          createDirectedEdgeKey(currentLocationId, connection.targetLocationId),
        ) ?? 0;
      const candidateDistance =
        currentDistance +
        connection.travelDurationSeconds * resolveEdgeCongestionMultiplier(edgeFlow);
      const knownDistance =
        distanceByLocation.get(connection.targetLocationId) ?? Number.POSITIVE_INFINITY;
      if (candidateDistance < knownDistance) {
        distanceByLocation.set(connection.targetLocationId, candidateDistance);
        baseDistanceByLocation.set(
          connection.targetLocationId,
          (baseDistanceByLocation.get(currentLocationId) ?? 0) + connection.travelDurationSeconds,
        );
        previousByLocation.set(connection.targetLocationId, currentLocationId);
        enqueue(connection.targetLocationId, candidateDistance);
      }
    }
  }

  const edgeAdjustedTravelDurationSeconds = distanceByLocation.get(input.toLocationId);
  const baseTravelDurationSeconds = baseDistanceByLocation.get(input.toLocationId);
  if (edgeAdjustedTravelDurationSeconds === undefined || baseTravelDurationSeconds === undefined) {
    return null;
  }

  const reversedPath: LocationId[] = [input.toLocationId];
  let cursor = input.toLocationId;
  while (cursor !== input.fromLocationId) {
    const previous = previousByLocation.get(cursor);
    if (previous === undefined) {
      return null;
    }
    reversedPath.push(previous);
    cursor = previous;
  }

  return createRoute({
    locationIds: reversedPath.reverse(),
    baseTravelDurationSeconds,
    edgeAdjustedTravelDurationSeconds,
    destination,
    destinationOccupancy: input.destinationOccupancy,
    activeFlowByEdge,
  });
}

/**
 * Uncongested travel seconds from one location to every reachable one over explicit connections,
 * for "nearest first" reads. Unreachable locations are absent; a route still decides each journey.
 */
export function travelSecondsFrom(
  locations: Readonly<Record<string, WorldLocationState>>,
  fromLocationId: LocationId,
): ReadonlyMap<LocationId, number> {
  // Binary-heap Dijkstra, O(E log V). Equal distances settle in the order the
  // locations first entered the frontier, as the former linear scan over the
  // frontier map did, so the settled map's values and iteration order are unchanged.
  const settled = new Map<LocationId, number>();
  const frontierSeconds = new Map<LocationId, number>();
  const frontierOrder = new Map<LocationId, number>();
  const frontier = new BinaryMinHeap<{
    readonly locationId: LocationId;
    readonly seconds: number;
    readonly order: number;
  }>((left, right) =>
    left.seconds !== right.seconds ? left.seconds < right.seconds : left.order < right.order,
  );
  const enqueue = (locationId: LocationId, seconds: number): void => {
    let order = frontierOrder.get(locationId);
    if (order === undefined) {
      order = frontierOrder.size;
      frontierOrder.set(locationId, order);
    }
    frontierSeconds.set(locationId, seconds);
    frontier.push({ locationId, seconds, order });
  };
  enqueue(fromLocationId, 0);
  for (let entry = frontier.pop(); entry !== undefined; entry = frontier.pop()) {
    const current = entry.locationId;
    // Lazy deletion: settled locations and superseded distances are stale entries.
    if (settled.has(current) || frontierSeconds.get(current) !== entry.seconds) continue;
    const seconds = entry.seconds;
    settled.set(current, seconds);
    for (const connection of locations[current]?.connections ?? []) {
      if (settled.has(connection.targetLocationId)) continue;
      const candidate = seconds + connection.travelDurationSeconds;
      if (
        candidate < (frontierSeconds.get(connection.targetLocationId) ?? Number.POSITIVE_INFINITY)
      )
        enqueue(connection.targetLocationId, candidate);
    }
  }
  return settled;
}

function createRoute(input: {
  readonly locationIds: readonly LocationId[];
  readonly baseTravelDurationSeconds: number;
  readonly edgeAdjustedTravelDurationSeconds: number;
  readonly destination: WorldLocationState | undefined;
  readonly destinationOccupancy: number;
  readonly activeFlowByEdge: ReadonlyMap<string, number>;
}): SpatialRoute {
  const occupancyRatio =
    input.destination?.capacity === null || input.destination?.capacity === undefined
      ? 0
      : Math.min(1, input.destinationOccupancy / input.destination.capacity);
  const destinationCongestionMultiplier =
    1 + occupancyRatio * TOWN_SPATIAL_CONGESTION_MAX_DELAY_RATIO;
  const edgeCongestionMultiplier =
    input.baseTravelDurationSeconds === 0
      ? 1
      : input.edgeAdjustedTravelDurationSeconds / input.baseTravelDurationSeconds;
  const congestionMultiplier = edgeCongestionMultiplier * destinationCongestionMultiplier;
  const edgeFlows = input.locationIds.slice(0, -1).map((fromLocationId, index) => {
    const toLocationId = input.locationIds[index + 1]!;
    const activeTraversalCount =
      input.activeFlowByEdge.get(createDirectedEdgeKey(fromLocationId, toLocationId)) ?? 0;
    return {
      fromLocationId,
      toLocationId,
      activeTraversalCount,
      congestionMultiplier: resolveEdgeCongestionMultiplier(activeTraversalCount),
    };
  });
  return {
    locationIds: [...input.locationIds],
    edgeFlows,
    baseTravelDurationSeconds: input.baseTravelDurationSeconds,
    edgeCongestionMultiplier,
    destinationCongestionMultiplier,
    congestionMultiplier,
    travelDurationSeconds: Math.ceil(
      input.edgeAdjustedTravelDurationSeconds * destinationCongestionMultiplier,
    ),
  };
}

function countActiveTransitFlowByEdge(
  activeTransits: readonly Pick<WorldAgentTransitState, 'routeLocationIds'>[],
): ReadonlyMap<string, number> {
  const flowByEdge = new Map<string, number>();
  for (const transit of activeTransits) {
    for (let index = 0; index < transit.routeLocationIds.length - 1; index += 1) {
      const fromLocationId = transit.routeLocationIds[index]!;
      const toLocationId = transit.routeLocationIds[index + 1]!;
      const edgeKey = createDirectedEdgeKey(fromLocationId, toLocationId);
      flowByEdge.set(edgeKey, (flowByEdge.get(edgeKey) ?? 0) + 1);
    }
  }
  return flowByEdge;
}

/** The one edge key the flows use (`locationOccupancy.ts` counts flows under the same key). */
const createDirectedEdgeKey = directedEdgeKey;

function resolveEdgeCongestionMultiplier(activeTraversalCount: number): number {
  const delayRatio = Math.min(
    TOWN_SPATIAL_EDGE_MAX_DELAY_RATIO,
    TOWN_SPATIAL_EDGE_DELAY_FACTOR *
      (activeTraversalCount / TOWN_SPATIAL_EDGE_REFERENCE_FLOW) ** TOWN_SPATIAL_EDGE_DELAY_EXPONENT,
  );
  return 1 + delayRatio;
}

type RouteFrontierEntry = {
  readonly locationId: LocationId;
  readonly distance: number;
  readonly position: number;
};

/** Array-backed binary min-heap ordered by a strict "comes before" predicate. */
class BinaryMinHeap<T> {
  private readonly items: T[] = [];

  constructor(private readonly before: (left: T, right: T) => boolean) {}

  push(item: T): void {
    const items = this.items;
    let index = items.length;
    items.push(item);
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (!this.before(item, items[parent]!)) break;
      items[index] = items[parent]!;
      index = parent;
    }
    items[index] = item;
  }

  pop(): T | undefined {
    const items = this.items;
    const top = items[0];
    const last = items.pop();
    if (top === undefined || last === undefined || items.length === 0) return top;
    let index = 0;
    for (;;) {
      const left = index * 2 + 1;
      if (left >= items.length) break;
      const right = left + 1;
      const child = right < items.length && this.before(items[right]!, items[left]!) ? right : left;
      if (!this.before(items[child]!, last)) break;
      items[index] = items[child]!;
      index = child;
    }
    items[index] = last;
    return top;
  }
}
