/**
 * `town-road-network-v1`: a county-seat map with real coordinates (metres), a connected street
 * network of junction nodes and segments with lengths, place access points, blocks, land parcels
 * and bus lines. It is spatial definition data, not a simulation of traffic.
 *
 * The world's existing location graph only knows place-to-place walking durations, so the map is
 * compiled once into compressed walking links by `compileRoadNetworkLinks`: consecutive places
 * along the shortest road path are joined (junctions with no place in between are folded into one
 * edge). A route over those links therefore visits the street-front places it actually passes, and
 * its duration is the shortest road distance divided by the town's walking speed.
 *
 * Roads, lots and houses are drawn one to one. A town of some hundred people is a small part of the
 * one it stands for, so a map may say that its streets are walked slowly (`walkSpeedMPerSecond`).
 */
import type { ExplicitSpatialPlace } from './townSpatial';

export const TOWN_ROAD_NETWORK_VERSION = 'town-road-network-v1';
/** How fast people walk, against which a bicycle or a bus is faster. */
export const TOWN_WALKING_SPEED_M_PER_SECOND = 1.2;

export type RoadNetworkBlock = {
  readonly blockId: string;
  readonly name: string;
  readonly kind: 'street' | 'square' | 'lane' | 'riverside' | 'outer';
};

/** A piece of ground: its middle, and the way its front looks, to (sin, cos) of `facing`. */
export type RoadNetworkGround = {
  readonly x: number;
  readonly y: number;
  readonly widthM: number;
  readonly depthM: number;
  readonly facing: number;
};

export type RoadNetworkPlace = ExplicitSpatialPlace & {
  /** Where one steps from the street to its door, metres from the map's top-left. */
  readonly x?: number;
  readonly y?: number;
  readonly block?: string;
  /** What it stands on, beside the street. */
  readonly ground?: RoadNetworkGround;
};

export type RoadNetworkNode = {
  readonly nodeId: string;
  readonly x: number;
  readonly y: number;
  readonly kind: 'intersection' | 'frontage' | 'end' | 'stop';
  /** Above the lowest ground of the town, where it is not level. */
  readonly elevationM?: number;
};

export type RoadNetworkSegment = {
  readonly segmentId: string;
  readonly fromNodeId: string;
  readonly toNodeId: string;
  readonly lengthM: number;
  readonly name?: string;
  readonly kind: 'main' | 'street' | 'lane' | 'rural' | 'path';
  /** From the houses on one side to those on the other. */
  readonly widthM?: number;
  /** What may be built along it; absent: nothing. */
  readonly zone?: 'home' | 'shop' | 'work';
};

export type RoadNetworkWater = {
  readonly waterId: string;
  readonly name: string;
  readonly kind: 'river' | 'canal';
  readonly widthM: number;
  readonly points: readonly { readonly x: number; readonly y: number }[];
};

/** Roads the land has room for and nobody has laid yet, in stretches that open one at a time. */
export type RoadNetworkGrowth = {
  readonly roadNodes: readonly RoadNetworkNode[];
  readonly roadSegments: readonly (RoadNetworkSegment & { readonly stretchId: string })[];
};

export type RoadNetworkPlaceAccess = {
  readonly locationId: string;
  readonly roadNodeId: string;
  readonly accessM: number;
};

export type RoadNetworkParcel = {
  readonly parcelId: string;
  readonly x: number;
  readonly y: number;
  readonly widthM: number;
  readonly heightM: number;
  readonly areaSqm: number;
  readonly use: string;
  readonly block?: string;
  readonly locationId?: string;
  /** The way its front looks, about its middle; absent: south. */
  readonly facing?: number;
  readonly rentBand?: 'prime' | 'main' | 'side' | 'back' | 'outer';
};

export type RoadNetworkTransitLine = {
  readonly lineId: string;
  readonly name: string;
  readonly fromAreaId: string;
  readonly toAreaId: string;
  /** Two stop locations (the line's endpoints), in travel order. */
  readonly stops: readonly string[];
  readonly headwayMs: number;
  readonly seatCapacity: number;
  readonly farePerSegment: number;
  /** Wait for the next departure with a free seat instead of refusing when the next one is full. */
  readonly waitForNextSeat?: boolean;
};

export type RoadNetworkLandUse = {
  readonly useId: string;
  readonly name: string;
  readonly kind: 'farmland' | 'kiln' | 'sand-pit' | 'earth-pit' | 'woodland' | 'water';
  readonly x: number;
  readonly y: number;
  readonly widthM: number;
  readonly heightM: number;
  readonly areaSqm: number;
};

export type RoadNetworkMap = {
  readonly mapId: string;
  readonly mapBounds: { readonly widthM: number; readonly heightM: number };
  readonly walkSpeedMPerSecond: number;
  readonly blocks: readonly RoadNetworkBlock[];
  readonly places: readonly RoadNetworkPlace[];
  readonly roadNodes: readonly RoadNetworkNode[];
  readonly roadSegments: readonly RoadNetworkSegment[];
  readonly placeAccess: readonly RoadNetworkPlaceAccess[];
  readonly parcels: readonly RoadNetworkParcel[];
  readonly transitLines: readonly RoadNetworkTransitLine[];
  readonly landUses: readonly RoadNetworkLandUse[];
  readonly waters?: readonly RoadNetworkWater[];
  readonly square?: RoadNetworkGround;
  /** What was built up when the town opened: a circle about its middle. Beyond lies open land. */
  readonly oldTown?: { readonly x: number; readonly y: number; readonly radiusM: number };
  readonly growth?: RoadNetworkGrowth;
};

export type CompiledRoadLink = {
  readonly from: string;
  readonly to: string;
  readonly travelDurationSeconds: number;
};

type GraphEdge = { readonly to: string; readonly meters: number };

/**
 * Compress the map's road graph into place-to-place walking connections. For every place, Dijkstra
 * stops at the first other place it reaches (other places are terminals, not through-vertices), so
 * the resulting edges are exactly the place segments of a road walk with junctions folded in.
 * Every edge is emitted once (lexicographic `from < to`) with its walking duration in whole seconds.
 */
export function compileRoadNetworkLinks(
  map: Pick<
    RoadNetworkMap,
    'places' | 'roadNodes' | 'roadSegments' | 'placeAccess' | 'walkSpeedMPerSecond'
  > & { readonly mapId?: string },
): readonly CompiledRoadLink[] {
  const nodeIds = new Set(map.roadNodes.map((node) => node.nodeId));
  const placeIds = new Set(map.places.map((place) => place.locationId));
  if (!(map.walkSpeedMPerSecond > 0)) throw new Error('road-network-walk-speed');
  // A place whose access is zero distance and that sits directly on its road node is that node:
  // walking along the street then passes through the place (useful for street-front shops).
  const nodeToPlace = new Map<string, string>();
  const placeAccess = new Map(map.placeAccess.map((entry) => [entry.locationId, entry]));
  for (const place of map.places) {
    const access = placeAccess.get(place.locationId);
    if (access === undefined) throw new Error(`road-network-missing-access:${place.locationId}`);
    if (!nodeIds.has(access.roadNodeId))
      throw new Error(`road-network-unknown-access-node:${place.locationId}`);
    if (access.accessM === 0) {
      const existing = nodeToPlace.get(access.roadNodeId);
      if (existing !== undefined && existing !== place.locationId)
        throw new Error(`road-network-shared-frontage:${access.roadNodeId}`);
      nodeToPlace.set(access.roadNodeId, place.locationId);
    }
  }
  const vertexOfNode = (nodeId: string) => nodeToPlace.get(nodeId) ?? `node:${nodeId}`;
  const graph = new Map<string, GraphEdge[]>();
  const addEdge = (from: string, to: string, meters: number) => {
    if (from === to) return;
    const list = graph.get(from) ?? [];
    list.push({ to, meters });
    graph.set(from, list);
  };
  const placeVertex = (locationId: string) => locationId;
  for (const node of map.roadNodes) {
    const vertex = vertexOfNode(node.nodeId);
    if (!graph.has(vertex)) graph.set(vertex, []);
  }
  for (const segment of map.roadSegments) {
    if (!Number.isFinite(segment.lengthM) || !(segment.lengthM > 0))
      throw new Error(`road-network-segment-length:${segment.segmentId}`);
    const from = vertexOfNode(segment.fromNodeId);
    const to = vertexOfNode(segment.toNodeId);
    if (from === to) throw new Error(`road-network-segment-self:${segment.segmentId}`);
    addEdge(from, to, segment.lengthM);
    addEdge(to, from, segment.lengthM);
  }
  for (const place of map.places) {
    const access = placeAccess.get(place.locationId)!;
    const vertex = placeVertex(place.locationId);
    if (!graph.has(vertex)) graph.set(vertex, []);
    if (access.accessM === 0) {
      if (vertexOfNode(access.roadNodeId) !== vertex)
        throw new Error(`road-network-access-collision:${place.locationId}`);
      continue;
    }
    if (!(access.accessM > 0)) throw new Error(`road-network-access-distance:${place.locationId}`);
    const nodeVertex = vertexOfNode(access.roadNodeId);
    addEdge(vertex, nodeVertex, access.accessM);
    addEdge(nodeVertex, vertex, access.accessM);
  }
  for (const list of graph.values()) list.sort((a, b) => a.to.localeCompare(b.to, 'en'));

  const links = new Map<string, { from: string; to: string; meters: number }>();
  const orderedPlaces = [...placeIds].sort((a, b) => a.localeCompare(b, 'en'));
  for (const source of orderedPlaces) {
    const distance = new Map<string, number>();
    const visited = new Set<string>();
    const queue: { vertex: string; meters: number }[] = [{ vertex: source, meters: 0 }];
    const push = (vertex: string, meters: number) => {
      const known = distance.get(vertex);
      if (known !== undefined && known <= meters) return;
      distance.set(vertex, meters);
      // Small map: a linear frontier is deterministic and fast enough.
      queue.push({ vertex, meters });
    };
    push(source, 0);
    while (queue.length > 0) {
      let best = 0;
      for (let index = 1; index < queue.length; index += 1) {
        const candidate = queue[index]!;
        const current = queue[best]!;
        if (
          candidate.meters < current.meters ||
          (candidate.meters === current.meters &&
            candidate.vertex.localeCompare(current.vertex, 'en') <
              current.vertex.localeCompare(current.vertex, 'en'))
        )
          best = index;
      }
      const current = queue.splice(best, 1)[0]!;
      if (visited.has(current.vertex)) continue;
      if (distance.get(current.vertex) !== current.meters) continue;
      visited.add(current.vertex);
      if (current.vertex !== source && placeIds.has(current.vertex)) {
        const key =
          source < current.vertex ? `${source}|${current.vertex}` : `${current.vertex}|${source}`;
        const known = links.get(key);
        if (known === undefined || current.meters < known.meters)
          links.set(key, {
            from: source < current.vertex ? source : current.vertex,
            to: source < current.vertex ? current.vertex : source,
            meters: current.meters,
          });
        continue;
      }
      for (const edge of graph.get(current.vertex) ?? []) {
        if (visited.has(edge.to)) continue;
        push(edge.to, current.meters + edge.meters);
      }
    }
  }
  const out: CompiledRoadLink[] = [];
  for (const { from, to, meters } of [...links.values()].sort(
    (left, right) =>
      left.from.localeCompare(right.from, 'en') || left.to.localeCompare(right.to, 'en'),
  )) {
    const travelDurationSeconds = Math.max(1, Math.ceil(meters / map.walkSpeedMPerSecond));
    out.push({ from, to, travelDurationSeconds });
  }
  if (out.length === 0) throw new Error('road-network-disconnected');
  return out;
}

/**
 * Uncongested road metres between two places (for bus timetables and map reads); undefined when
 * either place is unknown or disconnected. Uses the same compressed links as the world walk graph.
 */
export function roadTravelSeconds(
  map: Pick<
    RoadNetworkMap,
    'places' | 'roadNodes' | 'roadSegments' | 'placeAccess' | 'walkSpeedMPerSecond'
  >,
  fromLocationId: string,
  toLocationId: string,
): number | undefined {
  if (fromLocationId === toLocationId) return 0;
  const links = compileRoadNetworkLinks(map);
  const adjacency = new Map<string, { to: string; seconds: number }[]>();
  for (const link of links) {
    for (const [from, to] of [
      [link.from, link.to],
      [link.to, link.from],
    ] as const) {
      const list = adjacency.get(from) ?? [];
      list.push({ to, seconds: link.travelDurationSeconds });
      adjacency.set(from, list);
    }
  }
  const distance = new Map<string, number>([[fromLocationId, 0]]);
  const visited = new Set<string>();
  for (;;) {
    let current: string | undefined;
    let best = Number.POSITIVE_INFINITY;
    for (const [id, seconds] of distance) {
      if (!visited.has(id) && seconds < best) {
        best = seconds;
        current = id;
      }
    }
    if (current === undefined) return undefined;
    if (current === toLocationId) return best;
    visited.add(current);
    for (const edge of adjacency.get(current) ?? []) {
      const candidate = best + edge.seconds;
      if (candidate < (distance.get(edge.to) ?? Number.POSITIVE_INFINITY))
        distance.set(edge.to, candidate);
    }
  }
}
