import type { AtlasGround, AtlasHouse, AtlasMap } from '@aivilization/observability';
import {
  building,
  buildingOfPlace,
  houseBuilding,
  styled,
  type Building,
  type Style,
} from './buildings';
import { hasGround, shrunk, SMALLER, type RecordedMap } from './record';
import { Ground, Line, mix, seed, stream, within, type Box, type P } from './shape';

/**
 * The town as it is drawn: one plan that streets, lots, traffic and people all read.
 *
 * Streets, water, lots, the square and the houses of ordinary people are the record's own, metre for
 * metre: what a resident walks is what is seen, and what stands there on a day stood there. The plan
 * says what they look like. Houses come and go while the plan stays (`settle`); it is drawn anew
 * when a road is opened.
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
  /** `place:ID`, `parcel:ID`, `house:ID` for ordinary people's, `decor:NAME` for the few put there for the picture. */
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
  /** What stands there now: everybody's lots, then the houses of ordinary people. */
  lots: readonly Lot[];
  readonly places: ReadonlyMap<string, Lot>;
  readonly parcels: ReadonlyMap<string, Lot>;
  readonly square: Box;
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
  /** Whether anybody lives about a point of the streets. */
  readonly lived: (p: P) => boolean;
  /** Takes in the houses of ordinary people as they stand now; true when any came or went. */
  readonly settle: (houses: readonly AtlasHouse[]) => boolean;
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
/** What a town is built like, and the country around. Where its streets and its water run and what
 * stands along them is the record's to say. */
export type Character = {
  readonly style: Style;
  /** Metres from one small bridge over a canal to the next, 0 for none. */
  readonly bridges: number;
  /** Whether its ground rises from street to street, by the record. */
  readonly climb: boolean;
  /** Built banks on both sides of the river. */
  readonly quays: boolean;
  /** How far from the square it is lively, in metres. */
  readonly radius: number;
  /** The station by its railway. */
  readonly station: string;
  /** What stands by the pits and the woods. */
  readonly works?: readonly (readonly [id: string, land: string])[];
  readonly hills: number;
  readonly forest: number;
};
const characters: Record<string, Omit<Character, 'climb'>> = {
  chengguan: {
    style: 'eu',
    bridges: 0,
    quays: false,
    radius: 270,
    station: 'railway-station',
    hills: 0.35,
    forest: 0.4,
  },
  // The water town: low, white and black, narrow streets and canals between the river and the fields.
  hewan: {
    style: 'cn',
    bridges: 34,
    quays: true,
    radius: 150,
    station: 'cn-bus-station',
    works: [['timber-yard', 'woodland']],
    hills: 0.4,
    forest: 0.55,
  },
  // The town in the snow: it climbs in terraces along a stream, up to its inn and shrine.
  lingkou: {
    style: 'jp',
    bridges: 38,
    quays: false,
    radius: 80,
    station: 'jp-railway-station',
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
  // The middle of the first streets lies at the origin, wherever later ones lead; of a town drawn
  // smaller, points come unshrunk.
  const { middle: origin } = map;
  const at = (x: number, y: number): P => ({ x: x - origin.x, z: y - origin.y });
  const size = old ? SMALLER : 1;
  const reaches = (of: (n: (typeof spread)[number]) => number) =>
    2 * Math.max(...spread.map((n) => Math.abs(of(n))));
  const core = { w: reaches((n) => n.x - origin.x), d: reaches((n) => n.y - origin.y) };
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
  const central = (p: P) =>
    Math.exp(-(((p.x - square.x) ** 2 + (p.z - square.z) ** 2) / character.radius ** 2));
  const own: Lot[] = [];
  const lotOf = (id: string, one: Building, box: Box): Lot => {
    const door = within(box, 0, box.d / 2 + 1);
    const edges = [-1, 1].flatMap((i) =>
      [-1, 1].map((k) => within(box, (i * box.w) / 2, (k * box.d) / 2)),
    );
    return {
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
  };
  const settle = (id: string, one: Building, box: Box): Lot => {
    const lot = lotOf(id, one, box);
    ground.take(box);
    own.push(lot);
    return lot;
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
  const bank = styled(style, 'bank'),
    bankId = 'place:institution:bank';
  if (map.bank) places.set('institution:bank', settle(bankId, bank, boxOf(map.bank, at)));

  // The railway passes outside the gate, with the station beside it. Scenery, but for the ground.
  let rail: TownPlan['rail'];
  if (map.rail) {
    const line = fine(
      map.rail.points.map((p) => at(p.x, p.y)),
      10,
    );
    const box = boxOf(map.rail.station, at);
    const station = building(character.station);
    settle('decor:station', station, { ...box, w: station.w, d: station.d });
    rail = { line, stop: line.nearest(box).s };
    lay(line, 13);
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
    if (ground.free(box)) settle('decor:' + id, one, box);
  }
  let stood = '';
  const rented = new Set<string>();
  const plan: TownPlan = {
    streets,
    junctions,
    lots: own,
    places,
    parcels,
    square,
    lands,
    river,
    bridges,
    rail,
    core,
    ground,
    at: (x, y) => at(x * size, y * size),
    outside,
    lived: (p) => plan.lots.some((lot) => Math.hypot(lot.x - p.x, lot.z - p.z) < 24 + lot.w / 2),
    settle(houses) {
      const stands = houses
        .map((house) => house.id + house.model + house.state + (house.flats ?? []).join())
        .sort()
        .join();
      if (stands === stood) return false;
      stood = stands;
      for (const id of rented) places.delete(id);
      rented.clear();
      plan.lots = [
        ...own,
        ...houses.map((house) => {
          const lot = lotOf('house:' + house.id, houseBuilding(house), boxOf(house, at));
          // A resident who rents a home there is at home in that house.
          for (const id of house.flats ?? []) {
            places.set(id, lot);
            rented.add(id);
          }
          return lot;
        }),
      ];
      return true;
    },
    character,
    level,
  };
  return plan;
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
