/**
 * Roads are the one thing that has to be given to a town for it to grow: whether a stretch the land
 * was drawn with is opened or somebody lays a road of any course, it joins the streets there are,
 * and the ground on both sides of it is cut and built on by the same rules as everywhere.
 */
import { refusal, type RefusalReason } from '@aivilization/sim-core';
import {
  CoveredGround,
  extendRoads,
  Track,
  type LandMap,
  type MapPoint,
  type RoadMap,
} from './land';
import type { House, SettlementState } from './model';
import type { RoadNetworkGround, RoadNetworkNode, RoadNetworkSegment } from './roads';
import './refusals';

/** A road laid by hand: its middle, from a street that was there. */
export type LaidRoad = {
  readonly roadId: string;
  readonly name: string;
  readonly kind: 'main' | 'street' | 'lane';
  readonly widthM: number;
  readonly zone: NonNullable<RoadNetworkSegment['zone']>;
  readonly points: readonly MapPoint[];
};
/** A stretch of the map's own (`growth`), by its ID, or a road laid by hand. */
export type OpenedRoad = string | LaidRoad;

/** A road begins on a street when it is drawn to begin this near to one. */
const REACH_M = 12;
const LEAST_M = 25;
const STEP_M = 5;
const cm = (value: number) => Math.round(value * 100) / 100;
const far = (a: MapPoint, b: MapPoint) => Math.hypot(a.x - b.x, a.y - b.y);

type Segment = RoadNetworkSegment;
type Ends = ReadonlyMap<string, RoadNetworkNode>;
const endsOf = (map: RoadMap): Ends => new Map(map.roadNodes.map((node) => [node.nodeId, node]));
const lineOf = (segment: Segment, at: Ends): Track =>
  new Track([at.get(segment.fromNodeId)!, at.get(segment.toNodeId)!]);

/** The nearest point of the streets, and the piece of street it lies on. */
function onStreet(map: RoadMap, p: MapPoint) {
  const at = endsOf(map);
  let best: { segment: Segment; point: MapPoint; distance: number } | undefined;
  for (const segment of map.roadSegments) {
    const line = lineOf(segment, at);
    const { s, distance } = line.nearest(p);
    if (best === undefined || distance < best.distance) {
      const { x, y } = line.sample(s);
      best = { segment, point: { x: cm(x), y: cm(y) }, distance };
    }
  }
  return best;
}

/** Where a stretch from `a` to `b` crosses another. */
function crossing(a: MapPoint, b: MapPoint, p: MapPoint, q: MapPoint): MapPoint | undefined {
  const [ux, uy, vx, vy] = [b.x - a.x, b.y - a.y, q.x - p.x, q.y - p.y];
  const across = ux * vy - uy * vx;
  if (Math.abs(across) < 1e-9) return undefined;
  const t = ((p.x - a.x) * vy - (p.y - a.y) * vx) / across;
  const w = ((p.x - a.x) * uy - (p.y - a.y) * ux) / across;
  return t >= 0 && t <= 1 && w >= 0 && w <= 1
    ? { x: cm(a.x + ux * t), y: cm(a.y + uy * t) }
    : undefined;
}

/** Whether a road of this width would run into another line of the map. */
const meetsLine = (road: Track, widthM: number, line: readonly MapPoint[], lineM: number) => {
  const covered = new CoveredGround();
  covered.coverLine(line, lineM);
  return pieces(road, widthM).some((piece) => !covered.free(piece));
};
/** The ground of a road, piece by piece. */
function pieces(road: Track, widthM: number): RoadNetworkGround[] {
  const n = Math.max(1, Math.ceil(road.length / STEP_M));
  return Array.from({ length: n }, (_, i) => {
    const p = road.sample(((i + 0.5) * road.length) / n);
    return {
      x: p.x,
      y: p.y,
      widthM,
      depthM: road.length / n,
      facing: Math.atan2(p.tx, p.ty),
    };
  });
}

/**
 * Whether a road can be laid where it is drawn, and the road as it will lie: its ends on the streets
 * they were drawn to. It may cross streets; not water, nor the square, a railway, or ground somebody
 * has or has built on.
 */
export function decideRoad(input: {
  /** The map with every road that is open. */
  readonly map: LandMap;
  readonly houses: readonly House[];
  readonly road: LaidRoad;
}):
  | { readonly accepted: true; readonly road: LaidRoad }
  | { readonly accepted: false; readonly reason: RefusalReason } {
  const { map, houses } = input;
  const { points, widthM, roadId } = input.road;
  const no = (reason: RefusalReason) => ({ accepted: false, reason }) as const;
  if (
    points.length < 2 ||
    points.some(({ x, y }) => !Number.isFinite(x) || !Number.isFinite(y)) ||
    !(widthM >= 6 && widthM <= 40)
  )
    return no(refusal('road:shape'));
  if (map.roadNodes.some(({ nodeId }) => nodeId.startsWith(`node-${roadId}-`)))
    return no(refusal('road:exists', { roadId }));
  const start = onStreet(map, points[0]!);
  if (start === undefined || start.distance > REACH_M)
    return no(refusal('road:not-joined', { metres: Math.round(start?.distance ?? 0) }));
  const end = onStreet(map, points.at(-1)!);
  const joins = end !== undefined && end.distance <= REACH_M;
  const laid = [
    start.point,
    ...points.slice(1, -1).map(({ x, y }) => ({ x: cm(x), y: cm(y) })),
    joins ? end.point : { x: cm(points.at(-1)!.x), y: cm(points.at(-1)!.y) },
  ];
  const track = new Track(laid);
  if (track.length < LEAST_M) return no(refusal('road:too-short', { metres: LEAST_M }));
  /** Metres from the start where a thing is hit first. */
  const hit = (ground: RoadNetworkGround): number | undefined => {
    const one = new CoveredGround();
    one.cover(ground);
    const i = pieces(track, widthM).findIndex((piece) => !one.free(piece));
    return i < 0 ? undefined : Math.round(i * (track.length / pieces(track, widthM).length));
  };
  for (const { name, points: line, widthM: waterM } of map.waters ?? [])
    if (meetsLine(track, widthM, line, waterM))
      return no(refusal('road:in-water', { water: name }));
  if (map.rail !== undefined && meetsLine(track, widthM, map.rail.points, 6))
    return no(refusal('road:on-ground', { what: '铁路', metres: 0 }));
  const taken: { readonly what: string; readonly ground: RoadNetworkGround }[] = [
    ...(map.square === undefined ? [] : [{ what: '广场', ground: map.square }]),
    ...(map.bank === undefined ? [] : [{ what: '银行', ground: map.bank }]),
    ...(map.rail === undefined ? [] : [{ what: '火车站', ground: map.rail.station }]),
    ...map.places.flatMap(({ ground, name = '一处地点' }) =>
      ground === undefined ? [] : [{ what: name, ground }],
    ),
    ...map.parcels.map(({ parcelId = '', x, y, widthM: w, heightM: d, facing = 0 }) => ({
      what: `地块 ${parcelId}`,
      ground: { x: x + w / 2, y: y + d / 2, widthM: w, depthM: d, facing },
    })),
    ...houses.map(({ houseId, street, ground }) => ({
      what: `${street}上的一栋普通住宅（${houseId}）`,
      ground,
    })),
  ];
  for (const { what, ground } of taken) {
    const metres = hit(ground);
    if (metres !== undefined) return no(refusal('road:on-ground', { what, metres }));
  }
  const road = { ...input.road, points: laid };
  // Beside a street it does not make a second one: it crosses or it leaves.
  const at = endsOf(map);
  let along = 0;
  for (const piece of pieces(track, widthM)) {
    const beside = map.roadSegments.some((segment) => {
      const line = lineOf(segment, at);
      const p = line.sample(0);
      const turned = Math.abs(Math.sin(Math.atan2(p.tx, p.ty) - piece.facing));
      return (
        turned < 0.4 &&
        line.nearest(piece).distance < ((segment.widthM ?? 5) + widthM) / 2 &&
        line.nearest(piece).s > 0 &&
        line.nearest(piece).s < line.length
      );
    });
    along += beside ? piece.depthM : 0;
  }
  if (along > 2 * STEP_M) return no(refusal('road:along-a-street', { metres: Math.round(along) }));
  return { accepted: true, road };
}

/** The streets with one of them cut in two at a point, or as they are where it has an end there. */
function cut(map: RoadMap, segment: Segment, p: MapPoint, nodeId: string) {
  const at = endsOf(map);
  for (const id of [segment.fromNodeId, segment.toNodeId])
    if (far(at.get(id)!, p) < 1) return { map, nodeId: id };
  const [a, b] = [at.get(segment.fromNodeId)!, at.get(segment.toNodeId)!];
  const share = far(a, p) / (far(a, b) || 1);
  const node: RoadNetworkNode = {
    nodeId,
    ...p,
    kind: 'intersection',
    ...(a.elevationM === undefined || b.elevationM === undefined
      ? {}
      : { elevationM: cm(a.elevationM + (b.elevationM - a.elevationM) * share) }),
  };
  const part = (half: 'a' | 'b', fromNodeId: string, toNodeId: string, lengthM: number) => ({
    ...segment,
    segmentId: `${segment.segmentId}${half}`,
    fromNodeId,
    toNodeId,
    lengthM: cm(lengthM),
  });
  return {
    nodeId,
    map: {
      ...map,
      roadNodes: [...map.roadNodes, node],
      roadSegments: map.roadSegments.flatMap((one) =>
        one === segment
          ? [part('a', a.nodeId, nodeId, far(a, p)), part('b', nodeId, b.nodeId, far(p, b))]
          : [one],
      ),
    },
  };
}

/** How high the ground lies where nothing says so: as the streets about it do. */
function heightAt(nodes: readonly RoadNetworkNode[], p: MapPoint): number | undefined {
  let sum = 0;
  let weight = 0;
  for (const node of nodes) {
    if (node.elevationM === undefined) return undefined;
    const w = 1 / ((node.x - p.x) ** 2 + (node.y - p.y) ** 2 + 25) ** 2;
    sum += node.elevationM * w;
    weight += w;
  }
  return weight === 0 ? undefined : cm(sum / weight);
}

/** The map with a laid road in it, joined to every street it meets. */
export function layRoad<T extends RoadMap>(before: T, road: LaidRoad): T {
  const { roadId, name, kind, widthM, zone, points } = road;
  let map: RoadMap = before;
  let made = 0;
  const nextId = () => `node-${roadId}-${(made += 1)}`;
  const [first, last] = [points[0]!, points.at(-1)!];
  const stops: { readonly s: number; readonly nodeId: string }[] = [];
  const track = new Track(points);
  const join = (p: MapPoint, segment: Segment) => {
    const done = cut(map, segment, p, nextId());
    map = done.map;
    if (!stops.some((stop) => stop.nodeId === done.nodeId))
      stops.push({ s: track.nearest(p).s, nodeId: done.nodeId });
  };
  for (const end of [first, last]) {
    const on = onStreet(map, end);
    if (on !== undefined && on.distance < 0.5) join(on.point, on.segment);
  }
  for (let i = 1; i < points.length; i += 1)
    for (;;) {
      const at = endsOf(map);
      const met = map.roadSegments
        .map((segment) => ({
          segment,
          p: crossing(
            points[i - 1]!,
            points[i]!,
            at.get(segment.fromNodeId)!,
            at.get(segment.toNodeId)!,
          ),
        }))
        .find(
          ({ p }) => p !== undefined && !stops.some((stop) => far(at.get(stop.nodeId)!, p) < 2),
        );
      if (met?.p === undefined) break;
      join(met.p, met.segment);
    }
  const { roadNodes } = map;
  const inside = points.flatMap((p, i): { s: number; nodeId: string }[] => {
    const s = track.at[i]!;
    if (stops.some((stop) => Math.abs(stop.s - s) < 2)) return [];
    const nodeId = nextId();
    const elevationM = heightAt(roadNodes, p);
    map = {
      ...map,
      roadNodes: [
        ...map.roadNodes,
        {
          nodeId,
          x: p.x,
          y: p.y,
          kind: i === points.length - 1 ? 'end' : 'intersection',
          ...(elevationM === undefined ? {} : { elevationM }),
        },
      ],
    };
    return [{ s, nodeId }];
  });
  const line = [...stops, ...inside].sort((a, b) => a.s - b.s);
  const at = endsOf(map);
  const segments = line.slice(1).map((stop, i): Segment => {
    const from = line[i]!;
    return {
      segmentId: `seg-${roadId}-${i + 1}`,
      fromNodeId: from.nodeId,
      toNodeId: stop.nodeId,
      lengthM: cm(far(at.get(from.nodeId)!, at.get(stop.nodeId)!)),
      name,
      kind,
      widthM,
      zone,
    };
  });
  const { growth } = map;
  // Stretches still to come that would run into it are not to come any more.
  const later = new Map(
    [...(growth?.roadNodes ?? []), ...map.roadNodes].map((node) => [node.nodeId, node]),
  );
  const lost = new Set(
    (growth?.roadSegments ?? [])
      .filter((one) =>
        meetsLine(
          track,
          widthM,
          [later.get(one.fromNodeId)!, later.get(one.toNodeId)!],
          one.widthM ?? 5,
        ),
      )
      .map(({ stretchId }) => stretchId),
  );
  return {
    ...map,
    roadSegments: [...map.roadSegments, ...segments],
    ...(growth === undefined
      ? {}
      : {
          growth: {
            ...growth,
            roadSegments: growth.roadSegments.filter(({ stretchId }) => !lost.has(stretchId)),
          },
        }),
  } as RoadMap as T;
}

/** The map with one more road, wherever it comes from. */
export const openRoad = <T extends RoadMap>(map: T, road: OpenedRoad): T =>
  typeof road === 'string' ? extendRoads(map, road) : layRoad(map, road);

/** The town with a road laid in it. */
export const withLaidRoad = (state: SettlementState, road: LaidRoad): SettlementState => ({
  ...state,
  roads: [...state.roads, road],
});
