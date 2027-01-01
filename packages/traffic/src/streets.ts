/**
 * The one network everything in town moves on: the corners and doors of its streets, the pieces of
 * street between them, where every place has its door, and the bus lines. Whoever goes anywhere, on
 * foot or on wheels, goes along these pieces; a road that is opened is theirs from that moment.
 *
 * Nodes are only ever added at the end, so a way is written as the numbers of the nodes it passes
 * and means the same for as long as the town lives.
 */
import {
  openRoad,
  type MapPoint,
  type OpenedRoad,
  type RoadNetworkGrowth,
  type RoadNetworkNode,
  type RoadNetworkSegment,
  type RoadMap,
  type RoadNetworkWater,
} from '@aivilization/settlement';

/** Where something stands: at a node, or so many metres along the street from it. */
export type Stand = { readonly node: number; readonly metres: number };

export type StreetPiece = RoadNetworkSegment & {
  /** It lies over water, where there is no room beside the carriageway. */
  readonly bridge?: true;
};
export type Streets = {
  readonly nodes: readonly RoadNetworkNode[];
  readonly pieces: readonly StreetPiece[];
  /** Stretches the land has room for, not open yet. */
  readonly growth?: RoadNetworkGrowth;
  /** Where one steps from the street into a place. */
  readonly doors: Readonly<Record<string, Stand>>;
  /** Where the front of each lot is, for what will be built on it. */
  readonly lots: Readonly<Record<string, Stand & MapPoint & { readonly place?: string }>>;
};

/** A way between two neighbouring nodes, as an edge of the graph. */
export type Edge = {
  readonly a: number;
  readonly b: number;
  readonly metres: number;
  readonly widthM: number;
  readonly name: string;
  readonly kind: RoadNetworkSegment['kind'];
  readonly bridge: boolean;
};
export type StreetGraph = {
  readonly edges: readonly Edge[];
  /** By node: the edges that meet there. */
  readonly at: readonly (readonly number[])[];
};
const graphs = new WeakMap<Streets['pieces'], StreetGraph>();
export function graphOf(streets: Streets): StreetGraph {
  const known = graphs.get(streets.pieces);
  if (known !== undefined && known.at.length === streets.nodes.length) return known;
  const index = new Map(streets.nodes.map(({ nodeId }, i) => [nodeId, i]));
  const at: number[][] = streets.nodes.map(() => []);
  const edges = streets.pieces.map((piece, i): Edge => {
    const [a, b] = [index.get(piece.fromNodeId), index.get(piece.toNodeId)];
    if (a === undefined || b === undefined || a === b || !(piece.lengthM > 0))
      throw new Error(`streets-piece:${piece.segmentId}`);
    at[a]!.push(i);
    at[b]!.push(i);
    return {
      a,
      b,
      metres: piece.lengthM,
      widthM: piece.widthM ?? 5,
      name: piece.name ?? '',
      kind: piece.kind,
      bridge: piece.bridge === true,
    };
  });
  const graph = { edges, at };
  graphs.set(streets.pieces, graph);
  return graph;
}
/** The piece of street between two neighbouring nodes. */
export function edgeBetween({ edges, at }: StreetGraph, a: number, b: number): number {
  let best = -1;
  for (const i of at[a] ?? []) {
    const edge = edges[i]!;
    if ((edge.a === b || edge.b === b) && (best < 0 || edge.metres < edges[best]!.metres)) best = i;
  }
  if (best < 0) throw new Error(`streets-not-joined:${a}-${b}`);
  return best;
}

const crosses = (a: MapPoint, b: MapPoint, line: readonly MapPoint[]): boolean =>
  line.slice(1).some((q, i) => {
    const p = line[i]!;
    const side = (u: MapPoint, v: MapPoint, w: MapPoint) =>
      Math.sign((v.x - u.x) * (w.y - u.y) - (v.y - u.y) * (w.x - u.x));
    return side(a, b, p) !== side(a, b, q) && side(p, q, a) !== side(p, q, b);
  });

/** The network a town opens with, from its map. */
export function streetsOf(map: {
  readonly roadNodes: readonly RoadNetworkNode[];
  readonly roadSegments: readonly RoadNetworkSegment[];
  readonly growth?: RoadNetworkGrowth;
  readonly waters?: readonly RoadNetworkWater[];
  readonly placeAccess: readonly {
    readonly locationId: string;
    readonly roadNodeId: string;
    readonly accessM: number;
  }[];
  readonly parcels: readonly {
    readonly parcelId: string;
    readonly x: number;
    readonly y: number;
    readonly widthM: number;
    readonly heightM: number;
    readonly facing?: number;
    /** The place that stands on it. */
    readonly locationId?: string;
  }[];
}): Streets {
  const { roadNodes, growth, waters = [] } = map;
  const at = new Map(
    [...roadNodes, ...(growth?.roadNodes ?? [])].map((node) => [node.nodeId, node]),
  );
  const over = <T extends RoadNetworkSegment>(piece: T): T => {
    const [a, b] = [at.get(piece.fromNodeId), at.get(piece.toNodeId)];
    return a !== undefined && b !== undefined && waters.some((one) => crosses(a, b, one.points))
      ? { ...piece, bridge: true }
      : piece;
  };
  const index = new Map(roadNodes.map(({ nodeId }, i) => [nodeId, i]));
  const bare: Streets = {
    nodes: roadNodes,
    pieces: map.roadSegments.map(over),
    ...(growth === undefined
      ? {}
      : { growth: { ...growth, roadSegments: growth.roadSegments.map(over) } }),
    doors: Object.fromEntries(
      map.placeAccess.map(({ locationId, roadNodeId, accessM }) => {
        const node = index.get(roadNodeId);
        if (node === undefined) throw new Error(`streets-door:${locationId}`);
        return [locationId, { node, metres: accessM }];
      }),
    ),
    lots: {},
  };
  const streets: Streets = {
    ...bare,
    lots: Object.fromEntries(
      map.parcels.map(({ parcelId, x, y, widthM, heightM, facing = 0, locationId: place }) => {
        const front = {
          x: x + widthM / 2 + (Math.sin(facing) * heightM) / 2,
          y: y + heightM / 2 + (Math.cos(facing) * heightM) / 2,
        };
        return [
          parcelId,
          { ...standAt(bare, front), ...front, ...(place === undefined ? {} : { place }) },
        ];
      }),
    ),
  };
  assertJoined(streets);
  return streets;
}
/** Every door can be reached from every other. */
function assertJoined(streets: Streets): void {
  const { edges, at } = graphOf(streets);
  const [first] = Object.values(streets.doors);
  if (first === undefined) return;
  const seen = new Set([first.node]);
  for (const node of seen)
    for (const i of at[node]!) seen.add(edges[i]!.a === node ? edges[i]!.b : edges[i]!.a);
  for (const [id, { node }] of Object.entries(streets.doors))
    if (!seen.has(node)) throw new Error(`streets-cut-off:${id}`);
}

/** The network with one more road, whoever opened it. */
export function withRoad(streets: Streets, road: OpenedRoad): Streets {
  const map: RoadMap = {
    roadNodes: streets.nodes,
    roadSegments: streets.pieces,
    ...(streets.growth === undefined ? {} : { growth: streets.growth }),
  };
  const next = openRoad(map, road);
  return {
    ...streets,
    nodes: next.roadNodes,
    pieces: next.roadSegments,
    ...(next.growth === undefined ? {} : { growth: next.growth }),
  };
}

type Nearest = { readonly index: number; readonly t: number; readonly distance: number };
/** Of a network, by point and street: a town asks for the same few hundred places every hour. */
const nearest = new WeakMap<StreetGraph, Map<string, Nearest>>();
/** The nearest piece of street to a point of the ground, on its own street where that is known. */
function nearestPiece(streets: Streets, p: MapPoint, street?: string) {
  const graph = graphOf(streets);
  const { edges } = graph;
  let known = nearest.get(graph);
  if (known === undefined) nearest.set(graph, (known = new Map()));
  const key = `${p.x},${p.y},${street ?? ''}`;
  const found = known.get(key);
  if (found !== undefined) return { edge: edges[found.index]!, ...found };
  let best: Nearest | undefined;
  edges.forEach((edge, index) => {
    const [a, b] = [streets.nodes[edge.a]!, streets.nodes[edge.b]!];
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const along = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1);
    const t = Math.max(0, Math.min(1, along));
    const distance =
      Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t) +
      (street === undefined || street === edge.name ? 0 : 1_000);
    if (best === undefined || distance < best.distance) best = { index, t, distance };
  });
  if (best === undefined) throw new Error('streets-none');
  known.set(key, best);
  return { edge: edges[(best as Nearest).index]!, ...(best as Nearest) };
}
/** Where on the network a point of the ground is reached: the nearest street, and along it. */
export function standAt(streets: Streets, p: MapPoint, street?: string): Stand {
  const { edge, t } = nearestPiece(streets, p, street);
  const cm = (metres: number) => Math.round(metres * 100) / 100;
  return t <= 0.5
    ? { node: edge.a, metres: cm(edge.metres * t) }
    : { node: edge.b, metres: cm(edge.metres * (1 - t)) };
}
/** The piece of street a point of the ground is on. */
export const pieceAt = (streets: Streets, p: MapPoint, street?: string): StreetPiece =>
  streets.pieces[nearestPiece(streets, p, street).index]!;
