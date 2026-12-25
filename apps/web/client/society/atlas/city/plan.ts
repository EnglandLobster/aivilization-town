import type { AtlasGround, AtlasMap } from '@aivilization/observability';
import { building, buildingOfPlace, styled, type Building, type Style } from './buildings';
import { hasGround, shrunk, SMALLER, type RecordedMap } from './record';
import { Ground, Line, mix, seed, stream, within, type Box, type P } from './shape';

/**
 * The town as it is drawn: one plan that streets, lots, traffic and people all read.
 *
 * Streets, water, lots and the square are the record's own, metre for metre: what a resident walks
 * is what is seen. The plan says what they look like, and puts background buildings (`decor`) on the
 * free frontage of the old town, which are scenery and stand for nobody. Beyond it the land lies
 * open until somebody builds there.
 */
export type StreetKind =
  | 'canal'
  | 'old'
  | 'avenue'
  | 'street'
  | 'lane'
  | 'path'
  | 'alley'
  | 'rural';
export const profile: Record<
  StreetKind,
  {
    road: number;
    walk: number;
    parking: number;
    /** A planted strip between the two ways. */ median?: number;
  }
> = {
  // Water between two quays to walk on. Nobody drives here, and streets cross it on bridges.
  // The main street of an old town: two small vans just pass each other.
  old: { road: 6.2, walk: 2.2, parking: 0 },
  canal: { road: 7, walk: 2.6, parking: 0 },
  avenue: { road: 20, walk: 5, parking: 2.2, median: 5 },
  street: { road: 11, walk: 3.6, parking: 2.1 },
  lane: { road: 7.6, walk: 2.6, parking: 1.9 },
  path: { road: 6.2, walk: 4.2, parking: 0 },
  alley: { road: 5.8, walk: 2, parking: 0 },
  rural: { road: 6.4, walk: 0, parking: 0 },
};
/** How far from the middle of a street its traffic keeps. */
export function driving(kind: StreetKind) {
  const { road, parking, median = 0 } = profile[kind];
  return (road / 2 - parking + median / 2) / 2;
}
/** How much goes on in a town for the length of its streets, 1 in one of eight kilometres. */
export const liveliness = (streets: readonly Street[]) =>
  Math.min(1.15, (streets.reduce((sum, s) => sum + s.line.length, 0) / 8000) ** 1.4);
/** Height of all water in a town: the river, and the canals that lead to it. */
export const waterline = -1.9;
/** A canal has a quay on its right; on its left the houses stand with their feet in the water. */
export const wet = (street: Street, side: number) => street.kind === 'canal' && side < 0;
/** The stretches of the town's own water that lie open, between the streets that bridge it. */
export function openWater(plan: Pick<TownPlan, 'streets' | 'junctions'>) {
  const span = ({ street, end }: { street: Street; end: 0 | 1 }) => {
    const j = plan.junctions.get(end ? street.to : street.from)!;
    const over = j.arms.filter((a) => a.street.kind !== 'canal').map((a) => profile[a.street.kind]);
    return over.length ? street.clear[end] + Math.max(...over.map((o) => o.walk)) + 0.4 : 0;
  };
  return plan.streets
    .filter((street) => street.kind === 'canal')
    .map((street) => ({
      street,
      from: span({ street, end: 0 }),
      to: street.line.length - span({ street, end: 1 }),
    }))
    .filter(({ from, to }) => to > from);
}
/** The town's main streets, whatever their width. */
export const isMain = (kind: StreetKind) =>
  kind === 'street' || kind === 'avenue' || kind === 'old';
export type Street = {
  readonly id: string;
  readonly kind: StreetKind;
  readonly line: Line;
  readonly from: string;
  readonly to: string;
  /** Metres at each end that belong to the junction. */
  readonly clear: readonly [number, number];
};
export type Junction = P & {
  readonly id: string;
  readonly arms: { readonly street: Street; readonly end: 0 | 1; readonly angle: number }[];
};
export type Lot = Box & {
  /** `place:ID`, `parcel:ID`, or `decor:N`. */
  readonly id: string;
  readonly building: Building;
  readonly variant: number;
  readonly door: P;
  /** 0 at the edge of the town, 1 on the square. */
  readonly centre: number;
  /** Height of its floor: on a slope a lot is levelled, and stands on a stone wall towards the valley. */
  readonly base: number;
};
export type Land = { readonly kind: string; readonly name: string; readonly box: Box };
export type TownPlan = {
  readonly streets: readonly Street[];
  readonly junctions: ReadonlyMap<string, Junction>;
  readonly lots: readonly Lot[];
  readonly places: ReadonlyMap<string, Lot>;
  readonly parcels: ReadonlyMap<string, Lot>;
  readonly square: Box;
  readonly park: Box | undefined;
  readonly lands: readonly Land[];
  readonly river: { readonly line: Line; readonly width: number } | undefined;
  /** The railway behind the station, and how far along it trains stop. Scenery. */
  readonly rail: { readonly line: Line; readonly stop: number } | undefined;
  /** Small bridges over the canals, where the houses leave room for them. */
  readonly bridges: readonly (P & { readonly angle: number })[];
  readonly core: { readonly w: number; readonly d: number };
  readonly ground: Ground;
  /** Where a point of the record stands in the drawn town. */
  readonly at: (x: number, y: number) => P;
  readonly character: Character;
  readonly level: Level;
  /** What was built up when the town opened, a circle about its middle. */
  readonly oldTown: P & { readonly r: number };
  /** Metres from the outermost streets of the town, 0 between them. */
  readonly outside: (p: P) => number;
};
/** How high the town's own ground lies: terraces from street to street, or all level. */
export class Level {
  static readonly n = 256;
  readonly data = new Float32Array(Level.n * Level.n);
  constructor(
    readonly half: { readonly x: number; readonly z: number },
    height: ((x: number, z: number) => number) | undefined,
  ) {
    const { n } = Level;
    if (height)
      for (let j = 0; j < n; j++)
        for (let i = 0; i < n; i++)
          this.data[j * n + i] = height(
            ((i + 0.5) / n) * 2 * half.x - half.x,
            ((j + 0.5) / n) * 2 * half.z - half.z,
          );
  }
  /** The same reading between the points that the graphics card takes. */
  at(x: number, z: number): number {
    const { n } = Level,
      { data, half } = this;
    const u = Math.max(0, Math.min(n - 1, ((x + half.x) / (2 * half.x)) * n - 0.5)),
      v = Math.max(0, Math.min(n - 1, ((z + half.z) / (2 * half.z)) * n - 0.5));
    const i = Math.min(n - 2, Math.floor(u)),
      j = Math.min(n - 2, Math.floor(v)),
      a = u - i,
      b = v - j,
      k = j * n + i;
    return (
      (data[k]! * (1 - a) + data[k + 1]! * a) * (1 - b) +
      (data[k + n]! * (1 - a) + data[k + n + 1]! * a) * b
    );
  }
}
/** What a town is built like: what stands along its streets, and the country around. Where its
 * streets and its water run is the record's to say. */
export type Character = {
  readonly style: Style;
  /** Metres from one small bridge over a canal to the next, 0 for none. */
  readonly bridges: number;
  /** Rows of houses behind those along the street. */
  readonly deep: number;
  /** Houses huddle in groups, each turned a little its own way, with trees and snow between. */
  readonly clustered?: boolean;
  /** What lines the water through the town, wall to wall, if not the same as elsewhere. */
  readonly stream?: readonly string[];
  /** Whether its ground rises from street to street, by the record. */
  readonly climb: boolean;
  /** Built banks on both sides of the river, lined with these. */
  readonly quays: readonly string[] | undefined;
  /** How far from the square the town is built high, in metres, and how high. */
  readonly radius: number;
  readonly tall: number;
  /** Metres kept free around a house standing by itself, at least and at most. */
  readonly apart: readonly [number, number];
  /** The share of detached houses on the outer streets. */
  readonly detached: number;
  /** Named as often as they are to be met. */
  readonly rows: readonly string[];
  readonly corners: readonly string[];
  readonly blocks: readonly string[];
  readonly houses: readonly string[];
  readonly farms: readonly string[];
  /** In the yards behind the fronts, the large ones first. */
  readonly yards: { readonly large: readonly string[]; readonly small: readonly string[] };
  /** What looks onto the square beside its town hall, bank and market. */
  readonly onSquare: readonly (readonly [id: string, side: 'west' | 'east', shift: number])[];
  readonly park: boolean;
  readonly station: string | undefined;
  readonly landmarks: readonly string[];
  /** What stands by the pits and the woods. */
  readonly works?: readonly (readonly [id: string, land: string])[];
  readonly hills: number;
  readonly forest: number;
};
const characters: Record<string, Omit<Character, 'climb'>> = {
  chengguan: {
    style: 'eu',
    bridges: 0,
    deep: 0,
    quays: undefined,
    radius: 270,
    tall: 1.15,
    apart: [2, 6],
    detached: 0.12,
    rows: [
      'tenement-b',
      'tenement-b',
      'row-h',
      'row-h',
      'row-g',
      'row-e',
      'row-c',
      'row-f',
      'row-b',
      'cafe',
    ],
    corners: ['corner-a', 'corner-b', 'apartment-c', 'office-c'],
    blocks: [
      'grand-block',
      'grand-block',
      'block-a',
      'apartment-a',
      'office-a',
      'office-b',
      'apartment-d',
      'apartment-b',
    ],
    houses: ['villa', 'home-4', 'home-3'],
    farms: ['farmhouse', 'cottage', 'cottage', 'barn', 'greenhouse', 'villa'],
    yards: {
      large: ['playground', 'yard-garden', 'yard-garden', 'yard-workshop', 'garage-row'],
      small: ['yard-house', 'yard-house', 'yard-garden'],
    },
    onSquare: [['church', 'west', -8]],
    park: true,
    station: 'railway-station',
    landmarks: [
      'opera-arcade',
      'hotel-grand',
      'department-store',
      'clock-gate',
      'theatre',
      'cinema',
      'monument',
      'flower-kiosk',
      'flower-kiosk',
      'library',
      'arcade',
      'police',
      'fire-station',
      'parking',
      'chapel',
      'hospital-big',
      'school-hall',
      'depot',
      'kiosk-cafe',
    ],
    hills: 0.35,
    forest: 0.4,
  },
  // The water town: low, white and black, narrow streets and canals between the river and the fields.
  hewan: {
    style: 'cn',
    bridges: 34,
    deep: 2,
    quays: ['cn-row-b', 'cn-row-b', 'cn-row-b', 'cn-shop-row', 'cn-row-b', 'cn-row-b', 'cn-row-c'],
    radius: 150,
    tall: 0.6,
    apart: [0.3, 1.2],
    detached: 0.12,
    rows: [
      'cn-row-a',
      'cn-row-a',
      'cn-row-d',
      'cn-row-d',
      'cn-row-c',
      'cn-row-e',
      'cn-shop-row',
      'cn-row-b',
    ],
    corners: ['cn-corner'],
    blocks: ['cn-shop-row', 'cn-home-a'],
    houses: ['cn-home-a', 'cn-home-a', 'cn-home-c', 'cn-home-b'],
    farms: ['cn-home-b', 'cn-home-a', 'cn-yard-house'],
    yards: { large: ['cn-home-a', 'cn-yard-house'], small: ['cn-yard-house'] },
    onSquare: [['cn-opera-stage', 'west', -8]],
    park: false,
    station: undefined,
    landmarks: [
      'cn-pagoda',
      'cn-temple',
      'cn-garden',
      'cn-ancestral',
      'cn-ancestral',
      'cn-apartment',
      'cn-apartment',
    ],
    works: [['timber-yard', 'woodland']],
    hills: 0.4,
    forest: 0.55,
  },
  // The town in the snow: it climbs in terraces along a stream, up to its inn and shrine.
  lingkou: {
    style: 'jp',
    bridges: 38,
    deep: 0,
    clustered: true,
    stream: [
      'jp-row-b',
      'jp-row-c',
      'jp-inn',
      'jp-teahouse',
      'jp-row-b',
      'jp-tavern',
      'jp-row-a',
      'jp-bathhouse',
    ],
    quays: undefined,
    radius: 80,
    tall: 0.45,
    apart: [0.4, 1.4],
    detached: 0.75,
    rows: ['jp-row-a', 'jp-row-a', 'jp-row-b', 'jp-row-b'],
    corners: ['jp-row-b'],
    blocks: ['jp-apartment', 'jp-gassho'],
    houses: ['jp-home-a', 'jp-home-c', 'jp-gassho', 'jp-home-b'],
    farms: ['jp-gassho', 'jp-gassho', 'jp-home-a'],
    yards: { large: ['jp-home-b', 'jp-yard-house'], small: ['jp-yard-house'] },
    onSquare: [['jp-bathhouse', 'west', -8]],
    park: false,
    station: 'jp-railway-station',
    landmarks: [
      'jp-ryokan',
      'jp-shrine',
      'jp-pagoda',
      'jp-onsen-pool',
      'jp-onsen-pool',
      'jp-bathhouse',
      'jp-fire-tower',
      'jp-ropeway-station',
      'jp-gassho',
    ],
    works: [
      ['mine-headframe', 'kiln'],
      ['ore-plant', 'kiln'],
      ['spoil-heap', 'earth-pit'],
      ['timber-yard', 'woodland'],
    ],
    hills: 2.1,
    forest: 1.9,
  },
};

export const styleOf = (town: string): Style => characters[town]?.style ?? 'eu';
type Run = { readonly points: readonly P[]; readonly kind: StreetKind; from: string; to: string };

/** A street of the record as this plan draws it: by its width, from house to house. */
const kindOf = (kind: string, widthM: number): StreetKind =>
  kind === 'rural' || kind === 'path'
    ? kind
    : (['avenue', 'street', 'lane', 'old', 'alley'] as const).reduce((best, one) => {
        const off = (k: StreetKind) => Math.abs(profile[k].road + 2 * profile[k].walk - widthM);
        return off(one) < off(best) ? one : best;
      });

/** The streets of the record from one junction to the next, in the plan's own metres. */
function runsOf(map: RecordedMap, at: (x: number, y: number) => P): Run[] {
  const nodes = new Map(map.roadNodes.map((n) => [n.nodeId, at(n.x, n.y)]));
  const arms = new Map<string, { to: string; kind: StreetKind; i: number }[]>();
  map.roadSegments.forEach((s, i) => {
    const kind = kindOf(s.kind, s.widthM ?? 12.8);
    for (const [from, to] of [
      [s.fromNodeId, s.toNodeId],
      [s.toNodeId, s.fromNodeId],
    ] as const)
      arms.set(from, [...(arms.get(from) ?? []), { to, kind, i }]);
  });
  const passes = (id: string) => {
    const [a, b, more] = arms.get(id)!;
    return a && b && !more && a.kind === b.kind;
  };
  const done = new Set<number>(),
    runs: Run[] = [];
  const follow = (start: string) => {
    for (const first of arms.get(start)!) {
      if (done.has(first.i)) continue;
      const points = [nodes.get(start)!];
      let arm = first;
      for (;;) {
        done.add(arm.i);
        points.push(nodes.get(arm.to)!);
        if (!passes(arm.to) || arm.to === start) break;
        arm = arms.get(arm.to)!.find((one) => one.i !== arm.i)!;
      }
      runs.push({ points, kind: first.kind, from: start, to: arm.to });
    }
  };
  for (const id of arms.keys()) if (!passes(id)) follow(id);
  // What is left runs in a ring.
  for (const id of arms.keys()) follow(id);
  return runs;
}

/** Cuts the canals and the streets that bridge them where they meet, so both know the bridge. */
function bridged(runs: readonly Run[], canals: readonly (readonly P[])[]): Run[] {
  let streets = [...runs];
  const water: Run[] = [];
  canals.forEach((points, n) => {
    const line = new Line(points);
    const cuts: { s: number; id: string; p: P }[] = [];
    streets = streets.flatMap((run) => {
      const out: Run[] = [];
      let { from } = run,
        piece: P[] = [run.points[0]!];
      for (let i = 1; i < run.points.length; i++) {
        const a = run.points[i - 1]!,
          b = run.points[i]!;
        const hit = meets(a, b, points);
        if (hit) {
          const id = `canal-${n}-${cuts.length}`;
          cuts.push({ s: line.nearest(hit).s, id, p: hit });
          out.push({ ...run, points: [...piece, hit], from, to: id });
          piece = [hit];
          from = id;
        }
        piece.push(b);
      }
      return [...out, { ...run, points: piece, from, to: run.to }];
    });
    cuts.sort((a, b) => a.s - b.s);
    const ends = [
      { s: 0, id: `canal-${n}-start`, p: points[0]! },
      ...cuts,
      { s: line.length, id: `canal-${n}-end`, p: points.at(-1)! },
    ];
    for (let i = 1; i < ends.length; i++) {
      const [a, b] = [ends[i - 1]!, ends[i]!];
      if (b.s - a.s < 0.5) continue;
      const between = points.filter((_, k) => line.at[k]! > a.s + 1 && line.at[k]! < b.s - 1);
      water.push({ points: [a.p, ...between, b.p], kind: 'canal', from: a.id, to: b.id });
    }
  });
  return [...streets, ...water];
}
/** Where a stretch from `a` to `b` crosses a line. */
function meets(a: P, b: P, line: readonly P[]): P | undefined {
  for (let i = 1; i < line.length; i++) {
    const [p, q] = [line[i - 1]!, line[i]!];
    const ux = b.x - a.x,
      uz = b.z - a.z,
      vx = q.x - p.x,
      vz = q.z - p.z,
      cross = ux * vz - uz * vx;
    if (Math.abs(cross) < 1e-6) continue;
    const t = ((p.x - a.x) * vz - (p.z - a.z) * vx) / cross,
      w = ((p.x - a.x) * uz - (p.z - a.z) * ux) / cross;
    if (t > 0 && t <= 1 && w >= 0 && w <= 1) return { x: a.x + ux * t, z: a.z + uz * t };
  }
  return undefined;
}

/** A line with a point at least every few metres, for what is laid along it. */
function fine(points: readonly P[], step = 5): Line {
  const out: P[] = [points[0]!];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!,
      b = points[i]!,
      n = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.z - a.z) / step));
    for (let k = 1; k <= n; k++) out.push({ x: mix(a.x, b.x, k / n), z: mix(a.z, b.z, k / n) });
  }
  return new Line(out);
}

/** The height of the ground from that of the streets on it: level along each, sloping between. */
function levelOf(
  map: RecordedMap,
  at: (x: number, y: number) => P,
  half: { readonly x: number; readonly z: number },
): Level {
  const up = new Map(map.roadNodes.map((n) => [n.nodeId, n.elevationM]));
  if (![...up.values()].some((h) => h)) return new Level(half, undefined);
  const nodes = new Map(map.roadNodes.map((n) => [n.nodeId, at(n.x, n.y)]));
  const spots = map.roadSegments.flatMap((s) => {
    const a = nodes.get(s.fromNodeId)!,
      b = nodes.get(s.toNodeId)!,
      [ha, hb] = [up.get(s.fromNodeId) ?? 0, up.get(s.toNodeId) ?? 0],
      n = Math.max(1, Math.round(s.lengthM / 9));
    return Array.from({ length: n }, (_, k) => {
      const t = (k + 0.5) / n;
      return { x: mix(a.x, b.x, t), z: mix(a.z, b.z, t), h: mix(ha, hb, t) };
    });
  });
  return new Level(half, (x, z) => {
    let sum = 0,
      weight = 0;
    for (const p of spots) {
      const d = (p.x - x) ** 2 + (p.z - z) ** 2 + 6,
        w = 1 / (d * d);
      sum += p.h * w;
      weight += w;
    }
    return sum / weight;
  });
}

/** A piece of the record's ground in the plan's own metres. */
const boxOf = (g: AtlasGround, at: (x: number, y: number) => P): Box => ({
  ...at(g.x, g.y),
  w: g.widthM,
  d: g.depthM,
  angle: g.facing,
});

/** For a map without lots (`record.ts`): the nearest free ground beside the street of each. */
function lotsBeside(
  map: RecordedMap,
  at: (x: number, y: number) => P,
  streets: readonly Street[],
  ground: Ground,
  buildingAt: (id: string) => Building,
  plot: Building,
) {
  const wanted = [
    ...map.places.flatMap((p) =>
      p.x === undefined || p.y === undefined
        ? []
        : [{ id: 'place:' + p.locationId, p: at(p.x, p.y), one: buildingAt(p.locationId) }],
    ),
    ...map.parcels
      .filter((p) => p.use !== 'commons')
      .map((p) => ({ id: 'parcel:' + p.parcelId, p: at(p.x, p.y), one: plot })),
  ];
  return wanted.flatMap(({ id, p, one }) => {
    const near = streets
      .map((street) => ({ street, ...street.line.nearest(p) }))
      .sort((a, b) => a.distance - b.distance);
    for (const { street, s } of near)
      for (let off = 0; off < 60; off += 2)
        for (const t of [s + off, s - off]) {
          if (t < 0 || t > street.line.length) continue;
          const { road, walk } = profile[street.kind];
          for (const side of [1, -1]) {
            const q = street.line.sample(t, side * (road / 2 + (walk || 2.4) + 0.3 + one.d / 2));
            const angle = Math.atan2(q.tz * side, -q.tx * side);
            const box: Box = { x: q.x, z: q.z, w: one.w, d: one.d, angle };
            if (!ground.free(box)) continue;
            ground.take(box);
            return [{ id, one, box }];
          }
        }
    return [];
  });
}

export function townPlan(record: AtlasMap, town: string): TownPlan {
  const looks = characters[town] ?? characters['chengguan']!,
    { style } = looks;
  const old = !hasGround(record);
  const map = hasGround(record) ? record : shrunk(record);
  const inner = new Set(
    map.roadSegments.filter((s) => s.kind !== 'rural').flatMap((s) => [s.fromNodeId, s.toNodeId]),
  );
  const spread = map.roadNodes.filter((n) => inner.has(n.nodeId));
  const [x0, x1, y0, y1] = [
    Math.min(...spread.map((n) => n.x)),
    Math.max(...spread.map((n) => n.x)),
    Math.min(...spread.map((n) => n.y)),
    Math.max(...spread.map((n) => n.y)),
  ];
  // The middle of the streets lies at the origin; of a town drawn smaller, points come unshrunk.
  const at = (x: number, y: number): P => ({ x: x - (x0 + x1) / 2, z: y - (y0 + y1) / 2 });
  const size = old ? SMALLER : 1;
  const core = { w: x1 - x0, d: y1 - y0 };
  const outside = (p: P) =>
    Math.hypot(Math.max(0, Math.abs(p.x) - core.w / 2), Math.max(0, Math.abs(p.z) - core.d / 2));
  const level = levelOf(map, at, { x: core.w / 2 + 130, z: core.d / 2 + 160 });
  const character: Character = { ...looks, climb: level.data.some((h) => h !== 0) };

  // A canal comes out of the river: it begins at the bank.
  const flows = map.waters.map((w) => ({
    ...w,
    line: new Line(w.points.map((p) => at(p.x, p.y))),
  }));
  const main = flows.filter((w) => w.kind === 'river').sort((a, b) => b.widthM - a.widthM)[0];
  const canals = flows
    .filter((w) => w.kind === 'canal')
    .map(({ line }) => {
      const wetAt = (p: P) => main && main.line.nearest(p).distance < main.widthM / 2 - 1;
      const { points } = fine(line.points, 2);
      const from = points.findIndex((p) => !wetAt(p)),
        to = points.length - 1 - [...points].reverse().findIndex((p) => !wetAt(p));
      return new Line(points.slice(Math.max(0, from), to + 1)).points;
    });
  const halves = new Map<string, { half: number; angle: number; water: boolean }[]>();
  const heading = (line: Line, end: 0 | 1) => {
    const p = line.sample(end ? line.length - 0.1 : 0.1);
    return end ? Math.atan2(-p.tx, -p.tz) : Math.atan2(p.tx, p.tz);
  };
  const drafts = bridged(runsOf(map, at), canals).map((run, i) => {
    const line = fine(run.points);
    for (const [node, end] of [
      [run.from, 0],
      [run.to, 1],
    ] as const)
      halves.set(node, [
        ...(halves.get(node) ?? []),
        {
          half: profile[run.kind].road / 2,
          angle: heading(line, end),
          water: run.kind === 'canal',
        },
      ]);
    return { ...run, line, id: 's' + i };
  });
  // A street does not stop for the water it bridges.
  const clearance = (node: string, angle: number, dry: boolean) =>
    Math.max(
      0,
      ...halves
        .get(node)!
        .filter((o) => !(dry && o.water) && Math.abs(Math.sin(o.angle - angle)) > 0.5)
        .map((o) => o.half / Math.abs(Math.sin(o.angle - angle)) + 0.6),
    );
  const streets: Street[] = drafts.map(({ id, kind, line, from, to }) => ({
    id,
    kind,
    line,
    from,
    to,
    clear: [
      clearance(from, heading(line, 0), kind !== 'canal'),
      clearance(to, heading(line, 1), kind !== 'canal'),
    ],
  }));
  const junctions = new Map<string, Junction>();
  for (const street of streets)
    for (const [id, end] of [
      [street.from, 0],
      [street.to, 1],
    ] as const) {
      const p = street.line.points[end ? street.line.points.length - 1 : 0]!;
      const junction = junctions.get(id) ?? { id, x: p.x, z: p.z, arms: [] };
      junction.arms.push({ street, end, angle: heading(street.line, end) });
      junctions.set(id, junction);
    }
  for (const j of junctions.values()) j.arms.sort((a, b) => a.angle - b.angle);

  // What stands is only ever put where nothing is: carriageways, pavements and the river first.
  const ground = new Ground();
  const lay = (line: Line, w: number) => {
    for (let i = 1; i < line.points.length; i++) {
      const a = line.points[i - 1]!,
        b = line.points[i]!;
      ground.take({
        x: (a.x + b.x) / 2,
        z: (a.z + b.z) / 2,
        w,
        d: Math.hypot(b.x - a.x, b.z - a.z) + 0.4,
        angle: Math.atan2(b.x - a.x, b.z - a.z),
      });
    }
  };
  for (const s of streets) {
    const { road, walk } = profile[s.kind];
    if (s.kind === 'canal') {
      const n = Math.max(1, Math.round(s.line.length / 5));
      const middle = Array.from({ length: n + 1 }, (_, i) =>
        s.line.sample((s.line.length * i) / n, walk / 2),
      );
      lay(new Line(middle), road + walk);
    } else lay(s.line, road + 2 * walk);
  }
  const bridges: (P & { angle: number })[] = [];
  if (character.bridges)
    for (const { street, from, to } of openWater({ streets, junctions }))
      for (let s = from + 12; s < to - 8; s += character.bridges) {
        const p = street.line.sample(s),
          angle = Math.atan2(p.tx, p.tz) + Math.PI / 2;
        bridges.push({ x: p.x, z: p.z, angle });
        // Its foot on the far side comes out in a lane between two houses.
        ground.take({ x: p.x, z: p.z, w: 3.4, d: profile.canal.road + 26, angle });
      }
  let river: TownPlan['river'];
  if (main) {
    // Beyond the map it flows on the way it was flowing.
    const { points } = main.line,
      [a, b] = [points[0]!, points[1]!],
      [y, z] = [points.at(-2)!, points.at(-1)!];
    const on = (from: P, to: P): P => {
      const l = Math.hypot(to.x - from.x, to.z - from.z);
      return { x: to.x + ((to.x - from.x) / l) * 1500, z: to.z + ((to.z - from.z) / l) * 1500 };
    };
    river = { line: fine([on(b, a), ...points, on(y, z)], 10), width: main.widthM };
    lay(river.line, main.widthM + 1.2);
  }

  const square: Box = boxOf(map.square, at);
  const middle = at(map.oldTown.x, map.oldTown.y);
  const reach = map.oldTown.radiusM;
  const central = (p: P) =>
    Math.exp(-(((p.x - middle.x) ** 2 + (p.z - middle.z) ** 2) / character.radius ** 2));
  /** Within what was built up when the town opened; its edge is no circle. */
  const built = (p: P) =>
    Math.hypot(p.x - middle.x, p.z - middle.z) <
    reach * (0.94 + 0.1 * Math.sin(Math.atan2(p.z - middle.z, p.x - middle.x) * 5 + seed(town)));
  const lots: Lot[] = [];
  const settle = (id: string, one: Building, box: Box): Lot => {
    const door = within(box, 0, box.d / 2 + 1);
    const edges = [-1, 1].flatMap((i) =>
      [-1, 1].map((k) => within(box, (i * box.w) / 2, (k * box.d) / 2)),
    );
    const lot: Lot = {
      ...box,
      id,
      building: one,
      variant: seed(town + id) % one.variants,
      door,
      base: Math.max(
        level.at(door.x, door.z),
        Math.max(...edges.map((p) => level.at(p.x, p.z))) - 0.25,
      ),
      centre: central(box),
    };
    ground.take(box);
    lots.push(lot);
    return lot;
  };
  /** The footprint behind the pavement `s` metres along one side of a street, if it is free. */
  const beside = (street: Street, s: number, side: number, w: number, d: number, back = 0) => {
    const { road, walk } = profile[street.kind];
    const p = street.line.sample(s);
    const nx = -p.tz * side,
      nz = p.tx * side;
    const feet = wet(street, side);
    for (const step of [0.08, 0.4, 0.9]) {
      const off = road / 2 + (feet ? 0 : walk || 2.4) + back + step + d / 2;
      const box: Box = {
        x: p.x + nx * off,
        z: p.z + nz * off,
        w,
        d,
        // With the back in the water the front looks at the lane behind.
        angle: feet ? Math.atan2(nx, nz) : Math.atan2(-nx, -nz),
      };
      if (ground.free(box)) return box;
    }
    return undefined;
  };

  ground.take(square);
  // Everybody's own ground first: nothing else is put there.
  const places = new Map<string, Lot>(),
    parcels = new Map<string, Lot>();
  const plot = styled(style, 'new-building');
  const buildingAt = (id: string) => buildingOfPlace(style, id) ?? plot;
  if (old) {
    const beds = lotsBeside(map, at, streets, ground, buildingAt, plot);
    for (const { id, one, box } of beds) {
      const lot = settle(id, one, box);
      (id.startsWith('place:') ? places : parcels).set(id.slice(id.indexOf(':') + 1), lot);
    }
  } else {
    for (const place of map.places) {
      if (!place.ground) continue;
      const one = buildingAt(place.locationId),
        whole = boxOf(place.ground, at);
      // The house stands at the front of its ground, with its yard behind.
      const box = {
        ...within(whole, 0, (whole.d - Math.min(one.d, whole.d)) / 2),
        w: Math.min(one.w, whole.w),
        d: Math.min(one.d, whole.d),
        angle: whole.angle,
      };
      places.set(place.locationId, settle('place:' + place.locationId, one, box));
      ground.take(whole);
    }
    for (const parcel of map.parcels) {
      if (parcel.use === 'commons') continue;
      const { x, y, widthM, heightM: depthM, facing = 0 } = parcel;
      const box = boxOf({ x: x + widthM / 2, y: y + depthM / 2, widthM, depthM, facing }, at);
      parcels.set(parcel.parcelId, settle('parcel:' + parcel.parcelId, plot, box));
    }
  }
  const facing = (one: Building, side: 'west' | 'east', shift: number): Box => {
    const { w, d } = one,
      out = square.w / 2 + d / 2 + 0.2;
    return {
      ...within(square, side === 'west' ? -out : out, shift),
      w,
      d,
      angle: square.angle + (side === 'west' ? Math.PI / 2 : -Math.PI / 2),
    };
  };
  /** Along one side of the square, as near to `shift` as there is room. */
  const onto = (id: string, one: Building, side: 'west' | 'east', shift: number) => {
    for (const step of [0, -2, 2, -4, 4, -6, 6, -9, 9]) {
      const box = facing(one, side, shift + step);
      if (ground.free(box)) return settle(id, one, box);
    }
    return undefined;
  };
  for (const [id, side, shift] of character.onSquare)
    onto('decor:' + id, building(id), side, shift);
  const bank = styled(style, 'bank'),
    bankId = 'place:institution:bank';

  /** The free frontage nearest to a point: along its own street first, then around the corner. */
  const nearest = (p: P, one: Building, slack: number): Box | undefined => {
    const near = streets
      .filter((street) => street.kind !== 'rural')
      .map((street) => ({ street, ...street.line.nearest(p) }))
      .sort((a, b) => a.distance - b.distance);
    const far = near[0]!.distance + slack;
    let best: { box: Box; cost: number } | undefined;
    for (const { street, s, distance } of near) {
      if (distance > far) break;
      for (const side of [1, -1]) {
        if (wet(street, side)) continue;
        for (let off = 0; off < 90; off += 1.5) {
          const cost = off + distance - near[0]!.distance;
          if (best && cost >= best.cost) break;
          const hit = [1, -1]
            .map((sign) => s + sign * off)
            .filter((t) => t >= 0 && t <= street.line.length)
            .map((t) => beside(street, t, side, one.w, one.d))
            .find((box) => box);
          if (hit) {
            best = { box: hit, cost };
            break;
          }
        }
      }
    }
    return best?.box;
  };
  const vault =
    onto(bankId, bank, 'west', 9) ??
    [30, 60, 120, 400].reduce<Lot | undefined>((found, more) => {
      const box = found ? undefined : nearest(middle, bank, more);
      return found ?? (box && settle(bankId, bank, box));
    }, undefined);
  if (vault) places.set('institution:bank', vault);

  // The railway passes outside the gate, across the road that leaves, with the station beside it.
  let rail: TownPlan['rail'];
  const gate = places.get('county-gate');
  if (character.station && gate) {
    const station = building(character.station);
    const road = streets
      .filter((street) => street.kind !== 'canal')
      .map((street) => ({ street, ...street.line.nearest(gate.door) }))
      .sort((a, b) => a.distance - b.distance)[0]!;
    const way = road.street.line.sample(road.s),
      ahead = Math.sign(way.tx * (way.x - middle.x) + way.tz * (way.z - middle.z)) || 1,
      out = { x: way.tx * ahead, z: way.tz * ahead };
    for (let far = 24; far < 240 && !rail; far += 6) {
      const line = fine(
        [-1250, -500, 0, 500, 1250].map((t) => {
          const away = far + (Math.abs(t) > 600 ? 60 : 0);
          return { x: way.x + out.x * away - out.z * t, z: way.z + out.z * away + out.x * t };
        }),
        10,
      );
      const clear =
        lots.every((l) => line.nearest(l).distance > 5 + Math.hypot(l.w, l.d) / 2) &&
        map.landUses.every((l) => {
          const p = at(l.x + l.widthM / 2, l.y + l.heightM / 2);
          return line.nearest(p).distance > 6 + Math.hypot(l.widthM, l.heightM) / 2;
        });
      if (!clear) continue;
      const middleOf = line.nearest(way).s;
      for (const t of [36, -36, 50, -50, 70, -70]) {
        const p = line.sample(middleOf + t);
        const box: Box = {
          x: p.x - out.x * (station.d / 2 + 7),
          z: p.z - out.z * (station.d / 2 + 7),
          w: station.w,
          d: station.d,
          angle: Math.atan2(-out.x, -out.z),
        };
        if (!ground.free(box)) continue;
        settle('decor:station', station, box);
        rail = { line, stop: middleOf + t };
        lay(line, 13);
        break;
      }
    }
  }

  // A park takes the free ground nearest the square.
  let park: Box | undefined;
  for (let far = 50; character.park && !park && far < reach; far += 8)
    for (let k = 0; k < 24 && !park; k++) {
      const p = {
        x: middle.x + Math.cos((k / 24) * Math.PI * 2) * far,
        z: middle.z + Math.sin((k / 24) * Math.PI * 2) * far,
      };
      const box: Box = { ...p, w: 46, d: 38, angle: square.angle };
      if (ground.free(box)) park = box;
    }
  if (park) ground.take(park);

  const rand = stream(town + '/fill');
  let count = 0;
  const decor = (one: Building, box: Box) => settle('decor:' + count++, one, box);
  if (river && character.quays) {
    // Both banks: warehouses with their gables to the water, houses on stilts, the mill, the fish.
    const { line, width } = river;
    const quay = [...character.quays];
    for (const side of [-1, 1]) {
      let n = side < 0 ? 0 : 3;
      for (let s = 0; s < line.length; ) {
        const one = building(quay[n % quay.length]!);
        const q = line.sample(
          Math.min(line.length, s + one.w / 2),
          side * (width / 2 + 0.9 + one.d / 2),
        );
        if (!built(q)) {
          s += 8;
          continue;
        }
        const box: Box = {
          x: q.x,
          z: q.z,
          w: one.w,
          d: one.d,
          angle: Math.atan2(-q.tz * side, q.tx * side),
        };
        if (!ground.free(box)) {
          s += 3;
          continue;
        }
        decor(one, box);
        s += one.w + (n % 6 === 5 ? 5 : 0.15);
        n++;
      }
    }
  }
  // Landmarks look for their own spot, the first of them nearest the square.
  character.landmarks.forEach((id, n) => {
    const one = building(id),
      far = 45 + (reach - 60) * (n / character.landmarks.length);
    const box = nearest(
      { x: middle.x + Math.cos(n * 2.4) * far, z: middle.z + Math.sin(n * 2.4) * far },
      one,
      40,
    );
    if (box && built(box)) decor(one, box);
  });

  const of = (ids: readonly string[]) => ids.map(building);
  const rows = of(character.rows),
    corners = of(character.corners),
    blocks = of(character.blocks),
    houses = of(character.houses),
    works = of(character.farms);
  const least = Math.min(...rows.map((one) => one.w)),
    slim = rows.filter((one) => one.w === least);
  const somewhere = (): P => ({
    x: middle.x + (rand() * 2 - 1) * reach * 1.05,
    z: middle.z + (rand() * 2 - 1) * reach * 1.05,
  });
  const pick = <T>(list: readonly T[]) => list[Math.floor(rand() * list.length)]!;
  const order = [...streets].sort(
    (a, b) => central(b.line.sample(b.line.length / 2)) - central(a.line.sample(a.line.length / 2)),
  );
  /** Turns a house a little its own way and draws it back, where there is room for that. */
  const askew = (box: Box): Box => {
    for (const k of [1, 0.5]) {
      const back = rand() * 3 * k,
        turned = {
          ...box,
          x: box.x - Math.sin(box.angle) * back,
          z: box.z - Math.cos(box.angle) * back,
          angle: box.angle + (rand() - 0.5) * 0.62 * k,
        };
      if (ground.free(turned)) return turned;
    }
    return box;
  };
  if (character.stream) {
    const along = of(character.stream);
    for (const street of order.filter((x) => x.kind === 'canal'))
      for (const side of [1, -1])
        for (let s = street.clear[0], n = side > 0 ? 0 : 3; s < street.line.length; ) {
          const box = [along[n % along.length]!, along[0]!, pick(slim)]
            .map((one) => ({ one, box: beside(street, s + one.w / 2, side, one.w, one.d) }))
            .find((x) => x.box && built(x.box) && s + x.one.w < street.line.length);
          if (box) {
            decor(box.one, box.box!);
            s += box.one.w + 0.2;
            n++;
          } else s += 1;
        }
  }
  for (const street of order) {
    const length = street.line.length;
    for (const side of [1, -1]) {
      let group = character.clustered ? 2 + Math.floor(rand() * 4) : 0;
      let s = street.clear[0];
      let last = '';
      while (s < length) {
        const p = street.line.sample(Math.min(length, s + 5));
        if (!built(p)) {
          s += 6;
          continue;
        }
        const c = central(p) * character.tall;
        const rural = street.kind === 'rural';
        const suburb = rural || c < 0.12;
        const choices: Building[] = [];
        if (rural) choices.push(pick(rand() < 0.35 ? works : houses));
        else if (!isMain(street.kind) && rand() < character.detached * (suburb ? 1 : 1 - c))
          choices.push(pick(houses));
        else {
          const start = s < street.clear[0] + 1.5 || s > length - street.clear[1] - 26;
          if (start && rand() < 0.75) choices.push(pick(corners));
          if (rand() < 0.1 + c * 0.4 && !suburb)
            choices.push(pick(c > 0.45 ? blocks : blocks.filter((one) => one.floors <= 5)));
          let row = pick(rows);
          if (row.id === last && row.role !== 'row') row = pick(rows);
          choices.push(row);
        }
        if (!rural) choices.push(pick(slim));
        let placed = false;
        for (const one of choices) {
          const house = one.role === 'house' || one.role === 'works';
          const gap = house ? mix(...character.apart, rand()) : 0;
          const box = beside(
            street,
            s + one.w / 2 + gap,
            side,
            one.w,
            one.d,
            house && style === 'eu' ? 1.5 + rand() * 2 : 0,
          );
          if (!box || s + one.w > length + 6) continue;
          decor(one, character.clustered && !rural ? askew(box) : box);
          if (character.clustered && --group <= 0) {
            group = 2 + Math.floor(rand() * 4);
            s += 6 + rand() * 9;
          }
          last = one.id;
          s +=
            one.w +
            gap +
            (one.role === 'row' || one.role === 'corner' ? 0.12 : house ? character.apart[0] : 1.2);
          placed = true;
          break;
        }
        if (!placed) s += 1;
      }
    }
  }

  if (character.clustered)
    for (let i = 0; i < 420; i++) {
      const p = somewhere();
      if (!built(p)) continue;
      const facing = (rand() - 0.5) * 2.4;
      let left = 2 + Math.floor(rand() * 4);
      for (let k = 0; k < 9 && left; k++) {
        const one = pick(rand() < 0.6 ? houses : rows),
          a = rand() * 6.28,
          r = k ? 9 + rand() * 6 : 0;
        const box: Box = {
          x: p.x + Math.sin(a) * r,
          z: p.z + Math.cos(a) * r,
          w: one.w,
          d: one.d,
          angle: facing + (rand() - 0.5) * 0.7,
        };
        if (!ground.free({ ...box, w: one.w + 0.8, d: one.d + 0.8 })) continue;
        decor(one, box);
        left--;
      }
    }
  // One house stands behind the other, with a lane to walk through between them.
  for (let deep = 1; deep <= character.deep; deep++)
    for (const street of order) {
      if (street.kind === 'rural') continue;
      for (const side of [1, -1])
        for (let s = street.clear[0]; s < street.line.length; ) {
          const one = pick(rand() < 0.3 ? houses : rows);
          const box = [2.3, 3.4, 4.6]
            .map((lane) => beside(street, s + one.w / 2, side, one.w, one.d, deep * (12 + lane)))
            .find((b) => b);
          if (box && built(box) && s + one.w < street.line.length) {
            decor(one, box);
            s += one.w + 0.12;
          } else s += 1.5;
        }
    }

  // Behind the street fronts a block is as full as its streets.
  const large = of(character.yards.large),
    small = of(character.yards.small),
    [shed] = of([style === 'eu' ? 'yard-shed' : `${style}-yard-house`]);
  const inTown = streets.filter((s) => s.kind !== 'rural');
  const met = new Map<Building, number>();
  for (let i = 0; i < 5200; i++) {
    const p = somewhere();
    if (!built(p)) continue;
    // The large ones go first, the small ones find what room is left.
    const late = i / 5200;
    const one = late < 0.3 ? pick(large) : late < 0.75 ? pick(small) : shed!;
    if (one.id === 'playground' && (met.get(one) ?? 0) > 3) continue;
    // Room to walk round it, checked before the streets are searched for the way it should face.
    const gap = one === shed ? 1.2 : Math.min(2.6, 0.8 + character.apart[0]);
    if (!ground.free({ ...p, w: one.w * 0.8, d: one.d * 0.8, angle: 0 })) continue;
    const near = inTown
      .map((street) => ({ street, ...street.line.nearest(p) }))
      .sort((a, b) => a.distance - b.distance)[0]!;
    const q = near.street.line.sample(near.s);
    const angle = Math.atan2(q.x - p.x, q.z - p.z) + (Math.floor(rand() * 4) * Math.PI) / 2;
    if (!ground.free({ ...p, w: one.w + gap, d: one.d + gap, angle })) continue;
    met.set(one, (met.get(one) ?? 0) + 1);
    decor(one, { ...p, w: one.w, d: one.d, angle });
  }

  const lands = map.landUses.map((l): Land => {
    const p = at(l.x + l.widthM / 2, l.y + l.heightM / 2);
    return { kind: l.kind, name: l.name, box: { ...p, w: l.widthM, d: l.heightM, angle: 0 } };
  });
  for (const [n, [id, kind]] of (character.works ?? []).entries()) {
    const land = lands.find((l) => l.kind === kind),
      one = building(id);
    if (!land) continue;
    const box: Box = {
      ...within(land.box, (n % 2 ? 0.24 : -0.24) * land.box.w, 0),
      w: one.w,
      d: one.d,
      angle: 0,
    };
    if (ground.free(box)) decor(one, box);
  }
  return {
    streets,
    junctions,
    lots,
    places,
    parcels,
    square,
    park,
    lands,
    river,
    bridges,
    rail,
    core,
    ground,
    at: (x, y) => at(x * size, y * size),
    outside,
    oldTown: { ...middle, r: reach },
    character,
    level,
  };
}

/** Where streets cross the river. */
export function crossings(plan: TownPlan) {
  const { river } = plan;
  if (!river) return [];
  return plan.streets
    .filter((street) => street.kind !== 'canal')
    .flatMap((street) => {
      const hit = street.line.points.findIndex((p) => river.line.nearest(p).distance < 6);
      if (hit < 0) return [];
      // The middle of the bridge is where the two middles meet.
      let at = street.line.at[hit]!;
      for (let k = -14; k <= 14; k++) {
        const s = street.line.at[hit]! + k * 0.5;
        const near = (x: number) => river.line.nearest(street.line.sample(x)).distance;
        if (near(s) < near(at)) at = s;
      }
      return [{ street, at }];
    });
}
