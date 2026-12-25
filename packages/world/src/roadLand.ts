/**
 * Land as the streets cut it, for a map drawn one to one (`town-road-network-v1` with `streets` of a
 * known width). Along both sides of every street that may be built on, the ground is laid out in
 * cells of one size, a few deep. What a road, water, the square or somebody's lot already covers is
 * not there; cells side by side join into a lot of any width. Nothing of this is stored: it follows
 * from the roads, the water and the lots of the map, so it is right again after each of them changes.
 *
 * A street that can go on ends in a road head. `extendRoads` opens the next stretch the land allows
 * (`growth`, drawn with the town), whose ground is then cut like any other.
 */
import type {
  RoadNetworkGround,
  RoadNetworkMap,
  RoadNetworkNode,
  RoadNetworkSegment,
} from './townRoadNetwork';

/** The side of a cell, metres. */
export const LAND_CELL_M = 5;
/** How far from the street land is laid out. */
export const LAND_DEPTH_CELLS = 6;

export type MapPoint = { readonly x: number; readonly y: number };

/** A line walked by its length. */
export class Track {
  readonly at: readonly number[];
  constructor(readonly points: readonly MapPoint[]) {
    const at = [0];
    for (let i = 1; i < points.length; i += 1)
      at.push(
        at[i - 1]! + Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y),
      );
    this.at = at;
  }
  get length(): number {
    return this.at.at(-1)!;
  }
  /** The point `s` metres along and the way the line runs there, as a unit vector. */
  sample(s: number): MapPoint & { readonly tx: number; readonly ty: number } {
    let i = 1;
    while (i < this.at.length - 1 && this.at[i]! < s) i += 1;
    const a = this.points[i - 1]!;
    const b = this.points[i]!;
    const length = this.at[i]! - this.at[i - 1]! || 1;
    const t = Math.max(0, Math.min(1, (s - this.at[i - 1]!) / length));
    return {
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      tx: (b.x - a.x) / length,
      ty: (b.y - a.y) / length,
    };
  }
  nearest(p: MapPoint): { readonly s: number; readonly distance: number } {
    let best = { s: 0, distance: Infinity };
    for (let i = 1; i < this.points.length; i += 1) {
      const a = this.points[i - 1]!;
      const b = this.points[i]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const along = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1);
      const t = Math.max(0, Math.min(1, along));
      const distance = Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t);
      if (distance < best.distance)
        best = { s: this.at[i - 1]! + t * (this.at[i]! - this.at[i - 1]!), distance };
    }
    return best;
  }
}

function apart(a: RoadNetworkGround, b: RoadNetworkGround): boolean {
  const c = Math.cos(a.facing);
  const s = Math.sin(a.facing);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const tc = Math.abs(Math.cos(b.facing - a.facing));
  const ts = Math.abs(Math.sin(b.facing - a.facing));
  return (
    Math.abs(dx * c - dy * s) >= (a.widthM + b.widthM * tc + b.depthM * ts) / 2 ||
    Math.abs(dx * s + dy * c) >= (a.depthM + b.depthM * tc + b.widthM * ts) / 2
  );
}

/** What covers the ground already. */
export class CoveredGround {
  private readonly squares = new Map<string, RoadNetworkGround[]>();
  private *keys({ x, y, widthM, depthM }: RoadNetworkGround): Iterable<string> {
    const r = Math.hypot(widthM, depthM) / 2;
    const size = 30;
    for (let i = Math.floor((x - r) / size); i <= Math.floor((x + r) / size); i += 1)
      for (let j = Math.floor((y - r) / size); j <= Math.floor((y + r) / size); j += 1)
        yield `${i}/${j}`;
  }
  free(ground: RoadNetworkGround): boolean {
    for (const key of this.keys(ground))
      if (this.squares.get(key)?.some((other) => !apart(ground, other) && !apart(other, ground)))
        return false;
    return true;
  }
  cover(ground: RoadNetworkGround): void {
    for (const key of this.keys(ground)) {
      const here = this.squares.get(key);
      if (here === undefined) this.squares.set(key, [ground]);
      else here.push(ground);
    }
  }
  /** A road or a watercourse, `widthM` wide. */
  coverLine(points: readonly MapPoint[], widthM: number): void {
    for (let i = 1; i < points.length; i += 1) {
      const a = points[i - 1]!;
      const b = points[i]!;
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      const n = Math.max(1, Math.ceil(length / 60));
      for (let k = 0; k < n; k += 1)
        this.cover({
          x: a.x + ((b.x - a.x) * (k + 0.5)) / n,
          y: a.y + ((b.y - a.y) * (k + 0.5)) / n,
          widthM,
          depthM: length / n + 0.4,
          facing: Math.atan2(b.x - a.x, b.y - a.y),
        });
    }
  }
}

/** The ground `s` metres along a road on one side of it (1: on the right), front to the road. */
export function besideRoad(
  track: Track,
  s: number,
  side: 1 | -1,
  roadM: number,
  { widthM, depthM, back = 0 }: { widthM: number; depthM: number; back?: number },
): RoadNetworkGround {
  const p = track.sample(s);
  const [nx, ny] = [-p.ty * side, p.tx * side];
  const off = roadM / 2 + back + depthM / 2;
  return {
    x: p.x + nx * off,
    y: p.y + ny * off,
    widthM,
    depthM,
    facing: Math.atan2(-nx, -ny),
  };
}

/** A street from one corner to the next. */
export type RoadStretch = {
  readonly name: string;
  readonly widthM: number;
  readonly zone: NonNullable<RoadNetworkSegment['zone']>;
  readonly track: Track;
  /** Whether another street meets it there. */
  readonly corner: readonly [boolean, boolean];
};
export function roadStretches(
  nodes: readonly RoadNetworkNode[],
  segments: readonly RoadNetworkSegment[],
): RoadStretch[] {
  const at = new Map(nodes.map((node) => [node.nodeId, node]));
  const arms = new Map<string, RoadNetworkSegment[]>();
  for (const segment of segments)
    for (const id of [segment.fromNodeId, segment.toNodeId])
      arms.set(id, [...(arms.get(id) ?? []), segment]);
  const same = (a: RoadNetworkSegment, b: RoadNetworkSegment) =>
    a.name === b.name && a.kind === b.kind && a.zone === b.zone && a.widthM === b.widthM;
  const goesOn = (id: string) => {
    const here = arms.get(id)!;
    return here.length === 2 && same(here[0]!, here[1]!);
  };
  const done = new Set<string>();
  const out: RoadStretch[] = [];
  for (const [start, here] of arms) {
    if (goesOn(start)) continue;
    for (const first of here) {
      if (done.has(first.segmentId) || first.zone === undefined || first.widthM === undefined)
        continue;
      const points = [at.get(start)!];
      let segment = first;
      let id = start;
      for (;;) {
        done.add(segment.segmentId);
        id = segment.fromNodeId === id ? segment.toNodeId : segment.fromNodeId;
        points.push(at.get(id)!);
        if (!goesOn(id)) break;
        segment = arms.get(id)!.find((one) => one !== segment)!;
      }
      out.push({
        name: first.name ?? '',
        widthM: first.widthM,
        zone: first.zone,
        track: new Track(points),
        corner: [arms.get(start)!.length > 1, arms.get(id)!.length > 1],
      });
    }
  }
  return out;
}

/** The ground no lot can be laid on: every road there is or is to come, the water and the square. */
export function roadsAndWater(
  map: Pick<RoadNetworkMap, 'roadNodes' | 'roadSegments' | 'growth' | 'waters' | 'square'>,
): CoveredGround {
  const covered = new CoveredGround();
  const at = new Map(
    [...map.roadNodes, ...(map.growth?.roadNodes ?? [])].map((node) => [node.nodeId, node]),
  );
  for (const segment of [...map.roadSegments, ...(map.growth?.roadSegments ?? [])])
    covered.coverLine(
      [at.get(segment.fromNodeId)!, at.get(segment.toNodeId)!],
      segment.widthM ?? LAND_CELL_M,
    );
  for (const water of map.waters ?? []) covered.coverLine(water.points, water.widthM + 2);
  if (map.square !== undefined) covered.cover(map.square);
  return covered;
}

/** Ground side by side along one side of a street, on which nothing is laid out yet. */
export type LandStrip = {
  readonly street: string;
  /** What may be built there: homes, shops with homes over them, or workshops. */
  readonly zone: RoadStretch['zone'];
  /** Whether the first or the last of the cells lies on a corner. */
  readonly corner: readonly [boolean, boolean];
  /** One for each cell of the frontage, in order; `depthCells` reach back from the street. */
  readonly columns: readonly {
    /** The middle of its front, at the edge of the street. */
    readonly x: number;
    readonly y: number;
    readonly facing: number;
    readonly depthCells: number;
  }[];
};

/** What a map still has to build on, along the roads that are open. */
export function openLand(map: RoadNetworkMap): readonly LandStrip[] {
  const covered = roadsAndWater(map);
  for (const place of map.places) if (place.ground !== undefined) covered.cover(place.ground);
  for (const parcel of map.parcels)
    covered.cover({
      x: parcel.x + parcel.widthM / 2,
      y: parcel.y + parcel.heightM / 2,
      widthM: parcel.widthM,
      depthM: parcel.heightM,
      facing: parcel.facing ?? 0,
    });
  const sides = roadStretches(map.roadNodes, map.roadSegments).flatMap((road) =>
    ([1, -1] as const).map((side) => ({
      road,
      side,
      depth: Array.from({ length: Math.floor(road.track.length / LAND_CELL_M) }, () => 0),
    })),
  );
  // Row by row from the street, so that what lies between two streets goes to the nearer one.
  for (let row = 0; row < LAND_DEPTH_CELLS; row += 1)
    for (const { road, side, depth } of sides)
      depth.forEach((reached, i) => {
        if (reached !== row) return;
        const cell = besideRoad(road.track, (i + 0.5) * LAND_CELL_M, side, road.widthM, {
          widthM: LAND_CELL_M - 0.6,
          depthM: LAND_CELL_M - 0.6,
          back: row * LAND_CELL_M + 0.3,
        });
        if (!covered.free(cell)) return;
        covered.cover(cell);
        depth[i] = row + 1;
      });
  const strips: LandStrip[] = [];
  for (const { road, side, depth } of sides) {
    const first = depth.findIndex((cells) => cells > 0);
    const last = depth.reduce((found, cells, i) => (cells > 0 ? i : found), -1);
    for (let i = 0; i < depth.length; i += 1) {
      if (depth[i] === 0) continue;
      let end = i;
      while (end < depth.length && depth[end]! > 0) end += 1;
      strips.push({
        street: road.name,
        zone: road.zone,
        // Within three cells of the crossing: nearer than that is the other street's own width.
        corner: [
          road.corner[0] && i === first && i <= 3,
          road.corner[1] && end - 1 === last && depth.length - end <= 3,
        ],
        columns: depth.slice(i, end).map((depthCells, k) => {
          const front = besideRoad(road.track, (i + k + 0.5) * LAND_CELL_M, side, road.widthM, {
            widthM: 0,
            depthM: 0,
          });
          return { x: front.x, y: front.y, facing: front.facing, depthCells };
        }),
      });
      i = end;
    }
  }
  return strips;
}

/** Some cells of a strip side by side, joined into one lot as deep as the shallowest of them. */
export function joinedLot(
  strip: LandStrip,
  from: number,
  cells: number,
  mostCells: number = LAND_DEPTH_CELLS,
): RoadNetworkGround | undefined {
  const columns = strip.columns.slice(from, from + cells);
  if (cells < 1 || columns.length < cells) return undefined;
  const depthM = LAND_CELL_M * Math.min(mostCells, ...columns.map((one) => one.depthCells));
  const [a, b] = [columns[0]!, columns.at(-1)!];
  const middle = columns[Math.floor(cells / 2)]!;
  const facing =
    cells < 2
      ? middle.facing
      : (() => {
          // Square to the line from its first cell to its last, on the side they face.
          const across = Math.atan2(b.x - a.x, b.y - a.y) + Math.PI / 2;
          return Math.cos(across - middle.facing) > 0 ? across : across + Math.PI;
        })();
  return {
    x: (a.x + b.x) / 2 - (Math.sin(facing) * depthM) / 2,
    y: (a.y + b.y) / 2 - (Math.cos(facing) * depthM) / 2,
    widthM: cells * LAND_CELL_M,
    depthM,
    facing,
  };
}

/** The stretches that can be opened now, each with the road heads it goes on from. */
export function roadHeads(
  map: Pick<RoadNetworkMap, 'roadNodes' | 'growth'>,
): readonly { readonly stretchId: string; readonly nodeIds: readonly string[] }[] {
  const open = new Set(map.roadNodes.map((node) => node.nodeId));
  const heads = new Map<string, Set<string>>();
  for (const { stretchId, fromNodeId, toNodeId } of map.growth?.roadSegments ?? [])
    for (const id of [fromNodeId, toNodeId])
      if (open.has(id)) heads.set(stretchId, (heads.get(stretchId) ?? new Set()).add(id));
  return [...heads].map(([stretchId, ids]) => ({ stretchId, nodeIds: [...ids] }));
}

/** The map with one more stretch of road, joined to the streets it goes on from. */
export function extendRoads<
  T extends Pick<RoadNetworkMap, 'roadNodes' | 'roadSegments' | 'growth'>,
>(map: T, stretchId: string): T {
  const { growth } = map;
  if (growth === undefined || !roadHeads(map).some((head) => head.stretchId === stretchId))
    throw new Error(`road-not-open-there:${stretchId}`);
  const added = growth.roadSegments.filter((segment) => segment.stretchId === stretchId);
  const wanted = new Set(added.flatMap(({ fromNodeId, toNodeId }) => [fromNodeId, toNodeId]));
  const open = new Set(map.roadNodes.map((node) => node.nodeId));
  return {
    ...map,
    roadNodes: [
      ...map.roadNodes,
      ...growth.roadNodes.filter(({ nodeId }) => wanted.has(nodeId) && !open.has(nodeId)),
    ],
    roadSegments: [
      ...map.roadSegments,
      ...added.map(({ stretchId: _stretch, ...segment }) => {
        void _stretch;
        return segment;
      }),
    ],
    growth: {
      ...growth,
      roadSegments: growth.roadSegments.filter((segment) => segment.stretchId !== stretchId),
    },
  };
}

/** The map with a stretch opened wherever it lies, and those that lead to it. */
export function extendRoadsTo<
  T extends Pick<RoadNetworkMap, 'roadNodes' | 'roadSegments' | 'growth'>,
>(map: T, stretchId: string): T {
  // Each stretch that can be opened, by the ones opened before it, until the wanted one is reached.
  let ways: { readonly map: T; readonly last: string }[] = [{ map, last: '' }];
  const seen = new Set<string>();
  while (ways.length > 0) {
    const next: typeof ways = [];
    for (const way of ways) {
      if (way.last === stretchId) return way.map;
      for (const head of roadHeads(way.map)) {
        if (seen.has(head.stretchId)) continue;
        seen.add(head.stretchId);
        next.push({ map: extendRoads(way.map, head.stretchId), last: head.stretchId });
      }
    }
    ways = next;
  }
  throw new Error(`road-not-open-there:${stretchId}`);
}
