import { asLocationId, type LocationId } from '@aivilization/sim-core';
import { describe, expect, test } from 'vitest';

import type { WorldAgentTransitState, WorldLocationState } from './projection';
import {
  resolveSpatialRoute,
  travelSecondsFrom,
  TOWN_SPATIAL_CONGESTION_MAX_DELAY_RATIO,
  TOWN_SPATIAL_EDGE_DELAY_EXPONENT,
  TOWN_SPATIAL_EDGE_DELAY_FACTOR,
  TOWN_SPATIAL_EDGE_MAX_DELAY_RATIO,
  TOWN_SPATIAL_EDGE_REFERENCE_FLOW,
  type SpatialRoute,
} from './spatial';

// ---------------------------------------------------------------------------
// Test-only reference: the linear-minimum-scan Dijkstra that `resolveSpatialRoute`
// used before the binary heap (O(V²)), kept verbatim apart from its name. The
// heap version must return identical routes, path choice and tie-breaks included.
// ---------------------------------------------------------------------------

function resolveLinearScanReferenceRoute(input: {
  readonly locations: Readonly<Record<string, WorldLocationState>>;
  readonly fromLocationId: LocationId | null;
  readonly toLocationId: LocationId;
  readonly destinationOccupancy: number;
  readonly activeTransits?: readonly Pick<WorldAgentTransitState, 'routeLocationIds'>[];
}): SpatialRoute | null {
  const activeFlowByEdge = countActiveTransitFlowByEdge(input.activeTransits ?? []);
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
  const unvisited = new Set<LocationId>(
    Object.values(input.locations).map((location) => location.locationId),
  );

  while (unvisited.size > 0) {
    let currentLocationId: LocationId | undefined;
    let currentDistance = Number.POSITIVE_INFINITY;
    for (const locationId of unvisited) {
      const candidateDistance = distanceByLocation.get(locationId) ?? Number.POSITIVE_INFINITY;
      if (
        candidateDistance < currentDistance ||
        (candidateDistance === currentDistance &&
          (currentLocationId === undefined || locationId.localeCompare(currentLocationId) < 0))
      ) {
        currentLocationId = locationId;
        currentDistance = candidateDistance;
      }
    }
    if (currentLocationId === undefined || !Number.isFinite(currentDistance)) {
      break;
    }
    if (currentLocationId === input.toLocationId) {
      break;
    }
    unvisited.delete(currentLocationId);

    for (const connection of input.locations[currentLocationId]?.connections ?? []) {
      if (!unvisited.has(connection.targetLocationId)) {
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

function createDirectedEdgeKey(fromLocationId: LocationId, toLocationId: LocationId): string {
  return `${fromLocationId}\u0000${toLocationId}`;
}

function resolveEdgeCongestionMultiplier(activeTraversalCount: number): number {
  const delayRatio = Math.min(
    TOWN_SPATIAL_EDGE_MAX_DELAY_RATIO,
    TOWN_SPATIAL_EDGE_DELAY_FACTOR *
      (activeTraversalCount / TOWN_SPATIAL_EDGE_REFERENCE_FLOW) ** TOWN_SPATIAL_EDGE_DELAY_EXPONENT,
  );
  return 1 + delayRatio;
}

// ---------------------------------------------------------------------------
// Seeded random graphs
// ---------------------------------------------------------------------------

function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(random: () => number, values: readonly T[]): T {
  return values[Math.floor(random() * values.length)]!;
}

const PRECOMPOSED_E_ACUTE = 'é';
const DECOMPOSED_E_ACUTE = 'é';

// Ids whose localeCompare order differs from code-unit order (case, digits,
// accents), plus canonically equivalent spellings that localeCompare reports as
// equal, so every tie-break layer runs.
const ID_STEMS = [
  'a',
  'B',
  'b',
  PRECOMPOSED_E_ACUTE,
  DECOMPOSED_E_ACUTE,
  'loc-2',
  'loc-10',
  'Z',
  'z',
  'ä',
  '_x',
  '1',
];
const WEIGHTS = [1, 1, 2, 2, 3, 0.1, 0.2, 0.3, 7.5, 100];

type GraphEdge = { readonly targetLocationId: LocationId; readonly travelDurationSeconds: number };

type GeneratedGraph = {
  readonly locations: Readonly<Record<string, WorldLocationState>>;
  readonly locationIds: readonly LocationId[];
};

/**
 * `wellFormed` graphs satisfy the projection's spatial validation (reciprocal,
 * equal-duration, positive edges; no self-loops or duplicates). Raw graphs do
 * not: they add directed-only, zero-weight, self-loop, duplicate and dangling
 * edges, which `resolveSpatialRoute` still accepts as input.
 */
function generateGraph(random: () => number, wellFormed: boolean): GeneratedGraph {
  const nodeCount = 1 + Math.floor(random() * 40);
  const ids = new Set<string>();
  while (ids.size < nodeCount) {
    // Bare stems keep the accent and case collisions frequent; numbered ones add volume.
    ids.add(`${pick(random, ID_STEMS)}${random() < 0.3 ? '' : Math.floor(random() * 50)}`);
  }
  const locationIds = [...ids].map(asLocationId);
  const edges = new Map<LocationId, GraphEdge[]>();
  const connected = new Set<LocationId>();
  const addEdge = (from: LocationId, edge: GraphEdge): void => {
    edges.set(from, [...(edges.get(from) ?? []), edge]);
    connected.add(from);
  };
  const density = random() * 0.25;
  for (const [fromIndex, from] of locationIds.entries()) {
    for (const [toIndex, to] of locationIds.entries()) {
      if (wellFormed && toIndex <= fromIndex) continue;
      if (random() >= density) continue;
      if (from === to && random() < 0.7) continue;
      const travelDurationSeconds = pick(random, wellFormed ? WEIGHTS : [...WEIGHTS, 0]);
      addEdge(from, { targetLocationId: to, travelDurationSeconds });
      if (wellFormed) {
        addEdge(to, { targetLocationId: from, travelDurationSeconds });
      } else if (random() < 0.05) {
        addEdge(from, { targetLocationId: to, travelDurationSeconds: pick(random, WEIGHTS) });
      }
    }
    if (!wellFormed && random() < 0.05) {
      addEdge(from, { targetLocationId: asLocationId('dangling'), travelDurationSeconds: 1 });
    }
  }
  // Shuffle projection order so it is independent of id order.
  const projectionOrder = [...locationIds];
  for (let index = projectionOrder.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [projectionOrder[index], projectionOrder[swap]] = [
      projectionOrder[swap]!,
      projectionOrder[index]!,
    ];
  }
  const locations: Record<string, WorldLocationState> = {};
  for (const locationId of projectionOrder) {
    // Some isolated locations keep `connections` undefined (legacy direct
    // movement); others carry an empty list (graph member with no edges).
    const connections =
      edges.get(locationId) ?? (connected.has(locationId) || random() < 0.5 ? [] : undefined);
    locations[locationId] = {
      locationId,
      name: locationId,
      kind: 'social',
      activityAffinities: [],
      capacity: random() < 0.3 ? null : 1 + Math.floor(random() * 10),
      ...(connections === undefined ? {} : { connections }),
    };
  }
  return { locations, locationIds };
}

function generateActiveTransits(
  random: () => number,
  graph: GeneratedGraph,
): Pick<WorldAgentTransitState, 'routeLocationIds'>[] {
  const transits: Pick<WorldAgentTransitState, 'routeLocationIds'>[] = [];
  const transitCount = Math.floor(random() * 12);
  for (let index = 0; index < transitCount; index += 1) {
    const route = [pick(random, graph.locationIds)];
    const steps = Math.floor(random() * 5);
    for (let step = 0; step < steps; step += 1) {
      const connections = graph.locations[route[route.length - 1]!]?.connections ?? [];
      if (connections.length === 0) break;
      route.push(pick(random, connections).targetLocationId);
    }
    transits.push({ routeLocationIds: route });
  }
  return transits;
}

describe('heap Dijkstra equivalence with the linear-scan reference', () => {
  test.each([
    { wellFormed: true, firstSeed: 1 },
    { wellFormed: false, firstSeed: 100_001 },
  ])(
    'returns identical routes on seeded random graphs (well-formed: $wellFormed)',
    ({ wellFormed, firstSeed }) => {
      let compared = 0;
      let multiHop = 0;
      for (let seed = firstSeed; seed < firstSeed + 400; seed += 1) {
        const random = createSeededRandom(seed);
        const graph = generateGraph(random, wellFormed);
        const activeTransits = generateActiveTransits(random, graph);
        for (let query = 0; query < 8; query += 1) {
          const sourceDraw = random();
          const input = {
            locations: graph.locations,
            fromLocationId:
              sourceDraw < 0.04
                ? null
                : sourceDraw < 0.08
                  ? asLocationId('missing')
                  : pick(random, graph.locationIds),
            toLocationId: pick(random, graph.locationIds),
            destinationOccupancy: Math.floor(random() * 12),
            ...(random() < 0.2 ? {} : { activeTransits }),
          };
          const expected = resolveLinearScanReferenceRoute(input);
          const actual = resolveSpatialRoute(input);
          expect(actual, `seed ${seed} query ${query}`).toStrictEqual(expected);
          expect(JSON.stringify(actual)).toBe(JSON.stringify(expected));
          compared += 1;
          if (expected !== null && expected.locationIds.length > 2) multiHop += 1;
        }
      }
      expect(compared).toBe(3200);
      // Guard against a generator that never exercises multi-hop search.
      expect(multiHop).toBeGreaterThan(300);
    },
  );

  test('breaks equal-distance ties by id localeCompare, then by projection order', () => {
    expect(PRECOMPOSED_E_ACUTE).not.toBe(DECOMPOSED_E_ACUTE);
    expect(PRECOMPOSED_E_ACUTE.localeCompare(DECOMPOSED_E_ACUTE)).toBe(0);
    const location = (id: string, targets: readonly string[]): WorldLocationState => ({
      locationId: asLocationId(id),
      name: id,
      kind: 'social',
      activityAffinities: [],
      capacity: null,
      connections: targets.map((target) => ({
        targetLocationId: asLocationId(target),
        travelDurationSeconds: 1,
      })),
    });
    // Two equal-cost paths s -> via -> t whose via ids compare equal under
    // localeCompare, so projection order decides which one settles first.
    for (const [first, second] of [
      [PRECOMPOSED_E_ACUTE, DECOMPOSED_E_ACUTE],
      [DECOMPOSED_E_ACUTE, PRECOMPOSED_E_ACUTE],
    ] as const) {
      const locations = Object.fromEntries(
        [
          location('s', [first, second]),
          location(first, ['s', 't']),
          location(second, ['s', 't']),
          location('t', [first, second]),
        ].map((entry) => [entry.locationId, entry]),
      );
      const input = {
        locations,
        fromLocationId: asLocationId('s'),
        toLocationId: asLocationId('t'),
        destinationOccupancy: 0,
      };
      const route = resolveSpatialRoute(input);
      expect(route).toStrictEqual(resolveLinearScanReferenceRoute(input));
      expect(route?.locationIds).toEqual(['s', first, 't']);
    }
    // Ordinary ids tie-break by localeCompare, not by projection order.
    const locations = Object.fromEntries(
      [
        location('s', ['b', 'a']),
        location('b', ['s', 't']),
        location('a', ['s', 't']),
        location('t', ['b', 'a']),
      ].map((entry) => [entry.locationId, entry]),
    );
    expect(
      resolveSpatialRoute({
        locations,
        fromLocationId: asLocationId('s'),
        toLocationId: asLocationId('t'),
        destinationOccupancy: 0,
      })?.locationIds,
    ).toEqual(['s', 'a', 't']);
  });
});

/**
 * Test-only reference: the linear frontier scan `travelSecondsFrom` used before
 * the binary heap, kept verbatim apart from its name.
 */
function linearScanReferenceTravelSeconds(
  locations: Readonly<Record<string, WorldLocationState>>,
  fromLocationId: LocationId,
): ReadonlyMap<LocationId, number> {
  const settled = new Map<LocationId, number>();
  const frontier = new Map<LocationId, number>([[fromLocationId, 0]]);
  while (frontier.size > 0) {
    let current: LocationId | undefined;
    for (const [id, seconds] of frontier)
      if (current === undefined || seconds < frontier.get(current)!) current = id;
    const seconds = frontier.get(current!)!;
    frontier.delete(current!);
    settled.set(current!, seconds);
    for (const connection of locations[current!]?.connections ?? []) {
      if (settled.has(connection.targetLocationId)) continue;
      const candidate = seconds + connection.travelDurationSeconds;
      if (candidate < (frontier.get(connection.targetLocationId) ?? Number.POSITIVE_INFINITY))
        frontier.set(connection.targetLocationId, candidate);
    }
  }
  return settled;
}

describe('heap travel-seconds equivalence with the linear-scan reference', () => {
  test.each([
    { wellFormed: true, firstSeed: 200_001 },
    { wellFormed: false, firstSeed: 300_001 },
  ])(
    'returns identical distances in identical settle order (well-formed: $wellFormed)',
    ({ wellFormed, firstSeed }) => {
      let reached = 0;
      for (let seed = firstSeed; seed < firstSeed + 400; seed += 1) {
        const random = createSeededRandom(seed);
        const graph = generateGraph(random, wellFormed);
        for (let query = 0; query < 4; query += 1) {
          const from = random() < 0.05 ? asLocationId('missing') : pick(random, graph.locationIds);
          const expected = [...linearScanReferenceTravelSeconds(graph.locations, from)];
          const actual = [...travelSecondsFrom(graph.locations, from)];
          // Entry order matters: callers may iterate the map ("nearest first").
          expect(actual, `seed ${seed} query ${query}`).toStrictEqual(expected);
          reached += expected.length;
        }
      }
      expect(reached).toBeGreaterThan(3200);
    },
  );
});
