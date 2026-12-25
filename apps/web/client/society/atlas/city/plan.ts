import type { AtlasMap } from '@aivilization/observability';
import { building, buildingOfPlace, styled, type Building, type Style } from './buildings';
import { Ground, Line, mix, seed, smooth, stream, within, type Box, type P } from './shape';

/**
 * The town as it is drawn: one plan that streets, lots, traffic and people all read.
 *
 * The record puts every address on a node of the road network, in the middle of the street, and
 * leaves 250 to 550 metres between streets. So the plan keeps the network's order and directions,
 * draws the blocks together to the size of an old town's, gives every street its width, and sets
 * each address back onto the frontage beside its own node. What is left of the frontage is filled
 * with background buildings (`decor`), which are scenery and stand for nobody.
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
  /** Added by the plan to close the grid, not in the record. */
  readonly scenery: boolean;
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
/**
 * The record gives all three towns one county map. What sets them apart is what each is built like
 * and how it grew: how its streets run, what stands along them, and the country around.
 */
export type Character = {
  readonly style: Style;
  /** Metres drawn for a metre of the record between streets, and the least a block measures. */
  readonly scale: number;
  readonly least: number;
  /** Turns the straight network of the record into this town's streets. */
  readonly bend: (x: number, z: number) => P;
  /** Another ring of streets around those of the record. */
  readonly ring: boolean;
  /** What the streets of the record are here: the one along the square, the others, the lanes. */
  readonly main: StreetKind;
  readonly street: StreetKind;
  readonly lane: StreetKind;
  /** Water through the middle of these blocks, counted from the west and from the north. */
  readonly canals: { readonly down: readonly number[]; readonly across: readonly number[] };
  /** Metres from one small bridge over a canal to the next, 0 for none. */
  readonly bridges: number;
  /** Rows of houses behind those along the street. */
  readonly deep: number;
  /** Houses huddle in groups, each turned a little its own way, with trees and snow between. */
  readonly clustered?: boolean;
  /** What lines the water through the town, wall to wall, if not the same as elsewhere. */
  readonly stream?: readonly string[];
  /** Metres the town climbs from one street to the next behind it. */
  readonly climb: number;
  /** Built banks on both sides of the river, lined with these. */
  readonly quays: readonly string[] | undefined;
  /** How wide the river is drawn. */
  readonly river: number;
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
  /** With the part of the way across the town, west to east and north to south, where it matters. */
  readonly landmarks: readonly (string | readonly [id: string, across: number, down: number])[];
  readonly hills: number;
  readonly forest: number;
  /** Multiplies the light of day and night. */
  readonly air: readonly [number, number, number];
};
const none = { down: [], across: [] };
const characters: Record<string, Character> = {
  chengguan: {
    style: 'eu',
    scale: 0.31,
    least: 66,
    bend: (x, z) => ({ x: x + 1.6 * Math.sin(z / 90), z: z + 2 * Math.sin(x / 140) }),
    ring: true,
    main: 'avenue',
    street: 'street',
    lane: 'lane',
    canals: none,
    bridges: 0,
    deep: 0,
    climb: 0,
    quays: undefined,
    river: 1,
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
      ['opera-arcade', 0.62, 0.42],
      'hotel-grand',
      'department-store',
      ['clock-gate', 0.3, 0.5],
      'theatre',
      ['cinema', 0.66, 0.55],
      ['monument', 0.47, 0.62],
      ['flower-kiosk', 0.55, 0.38],
      ['flower-kiosk', 0.4, 0.55],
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
    air: [1.03, 1, 0.96],
  },
  // The water town: low, white and black, narrow streets and canals between the river and the fields.
  hewan: {
    style: 'cn',
    scale: 0.26,
    least: 60,
    bend: (x, z) => ({
      x: x + 5 * Math.sin(z / 66 + 1) + 2 * Math.sin(z / 27),
      z: z + 52 * (Math.cos(x / 240) - 0.7) + 5 * Math.sin(x / 47),
    }),
    ring: false,
    main: 'old',
    street: 'old',
    lane: 'alley',
    canals: { down: [1, 4], across: [3] },
    bridges: 34,
    deep: 2,
    climb: 0,
    quays: ['cn-row-b', 'cn-row-b', 'cn-row-b', 'cn-shop-row', 'cn-row-b', 'cn-row-b', 'cn-row-c'],
    river: 0.95,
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
      ['cn-pagoda', 0.86, 0.12],
      ['cn-temple', 0.75, 0.2],
      ['cn-garden', 0.3, 0.4],
      ['cn-ancestral', 0.2, 0.75],
      ['cn-ancestral', 0.62, 0.7],
      ['cn-apartment', 0.05, 0.3],
      ['cn-apartment', 0.95, 0.75],
    ],
    hills: 0.4,
    forest: 0.55,
    air: [0.97, 1.0, 1.0],
  },
  // The town in the snow: it climbs in terraces along a stream, up to its inn and shrine.
  lingkou: {
    style: 'jp',
    scale: 0.235,
    least: 52,
    bend: (x, z) => ({
      x: x + 12 * Math.sin(z / 50 + 0.7) + 4 * Math.sin(z / 24 + x / 90),
      z: z + 9 * Math.sin(x / 62) + 4 * Math.sin(x / 29 + z / 80),
    }),
    ring: false,
    main: 'old',
    street: 'alley',
    lane: 'alley',
    canals: { down: [4], across: [] },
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
    climb: 7,
    quays: undefined,
    river: 0.55,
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
      ['jp-ryokan', 0.52, 0],
      ['jp-shrine', 0.72, 0],
      ['jp-pagoda', 0.8, 0.02],
      ['jp-onsen-pool', 0.42, 0.25],
      ['jp-onsen-pool', 0.6, 0.45],
      ['jp-bathhouse', 0.25, 0.8],
      ['jp-fire-tower', 0.44, 0.62],
      ['jp-ropeway-station', 0.03, 0.05],
      ['mine-headframe', 0.97, 0.05],
      ['ore-plant', 0.97, 0.3],
      ['spoil-heap', 0.98, 0.6],
      ['timber-yard', 0.05, 0.3],
      ['jp-gassho', 0.1, 0.5],
    ],
    hills: 2.1,
    forest: 1.9,
    air: [0.96, 0.99, 1.05],
  },
};

export const styleOf = (town: string): Style => characters[town]?.style ?? 'eu';
type Seg = { a: P; b: P; kind: StreetKind; scenery: boolean };
const key = (p: P) => Math.round(p.x) + ',' + Math.round(p.z);

/** Between streets the plan keeps a block's room, beyond the last ones the country is drawn in. */
function axis(
  stops: readonly number[],
  outer: number,
  { scale, least }: Character,
  /** Blocks with water through them need the room of two rows more. */
  wet: readonly number[],
) {
  const out = [0];
  for (let i = 1; i < stops.length; i++)
    out.push(
      out[i - 1]! + Math.max(wet.includes(i) ? 76 : least, (stops[i]! - stops[i - 1]!) * scale),
    );
  const mid = out.at(-1)! / 2;
  return (v: number) => {
    if (v <= stops[0]!) return (v - stops[0]!) * outer - mid;
    for (let i = 1; i < stops.length; i++)
      if (v <= stops[i]!)
        return mix(out[i - 1]!, out[i]!, (v - stops[i - 1]!) / (stops[i]! - stops[i - 1]!)) - mid;
    return (v - stops.at(-1)!) * outer + mid;
  };
}

/** Streets of the record, the lines that run through the town, and what closes the grid. */
function network(map: AtlasMap, character: Character) {
  const nodes = new Map(map.roadNodes.map((n) => [n.nodeId, { x: n.x, z: n.y }]));
  const real: Seg[] = map.roadSegments.map((s) => ({
    a: nodes.get(s.fromNodeId)!,
    b: nodes.get(s.toNodeId)!,
    kind: s.kind === 'street' || s.kind === 'rural' || s.kind === 'path' ? s.kind : 'lane',
    scenery: false,
  }));
  const inner = real.filter((s) => s.kind !== 'rural');
  const along = (vertical: boolean) => {
    const sums = new Map<number, { length: number; kind: StreetKind }>();
    for (const { a, b, kind } of inner) {
      if (vertical ? a.x !== b.x : a.z !== b.z) continue;
      const at = vertical ? a.x : a.z,
        had = sums.get(at);
      const length = Math.abs(a.x - b.x) + Math.abs(a.z - b.z);
      sums.set(at, { length: (had?.length ?? 0) + length, kind: had?.kind ?? kind });
    }
    const longest = Math.max(...[...sums.values()].map((s) => s.length));
    return {
      major: [...sums].filter(([, s]) => s.length > longest * 0.45).sort(([a], [b]) => a - b),
      minor: [...sums].filter(([, s]) => s.length <= longest * 0.45).map(([at]) => at),
    };
  };
  const xs = along(true),
    zs = along(false);
  const zMajor = zs.major.map(([z]) => z);
  const west = Math.min(
    xs.major[0]![0],
    ...inner
      .filter((s) => zMajor.includes(s.a.z) && s.a.z === s.b.z)
      .flatMap((s) => [s.a.x, s.b.x]),
  );
  const lines = [...xs.major.map(([x, s]) => ({ at: x, kind: s.kind }))];
  if (west < lines[0]!.at) lines.unshift({ at: west, kind: 'lane' });
  if (character.ring) {
    lines.unshift({ at: lines[0]!.at - 260, kind: 'lane' });
    lines.push({ at: lines.at(-1)!.at + 260, kind: 'lane' });
  }
  const xStops = lines.map((l) => l.at),
    zStops = character.ring ? [zMajor[0]! - 260, ...zMajor] : zMajor;
  const placeX = axis(xStops, 0.26, character, character.canals.down),
    water = map.landUses.find((l) => l.kind === 'water');
  const south = zStops.at(-1)!;
  // The river keeps its distance from the last street, and the country beyond it is drawn in.
  const toWater = water ? (water.y - south) * 0.3 : 0,
    waterWidth = water ? water.heightM * 0.27 * character.river : 0;
  const inTown = axis(zStops, 0.16, character, character.canals.across);
  const placeZ = (z: number) => {
    if (!water || z <= south) return inTown(z);
    if (z <= water.y) return inTown(south) + (z - south) * 0.3;
    if (z <= water.y + water.heightM)
      return inTown(south) + toWater + ((z - water.y) / water.heightM) * waterWidth;
    return inTown(south) + toWater + waterWidth + (z - water.y - water.heightM) * 0.16;
  };
  const segments = [...real];
  const fill = (a: P, b: P, kind: StreetKind) => {
    // Only the stretches no street of the record covers.
    const vertical = a.x === b.x;
    const from = vertical ? a.z : a.x,
      to = vertical ? b.z : b.x;
    const cuts = segments
      .filter((s) => (vertical ? s.a.x === a.x && s.b.x === a.x : s.a.z === a.z && s.b.z === a.z))
      .map((s) =>
        vertical
          ? [Math.min(s.a.z, s.b.z), Math.max(s.a.z, s.b.z)]
          : [Math.min(s.a.x, s.b.x), Math.max(s.a.x, s.b.x)],
      )
      .sort((p, q) => p[0]! - q[0]!);
    let at = from;
    const add = (p: number, q: number) => {
      if (q - p < 1) return;
      segments.push({
        a: vertical ? { x: a.x, z: p } : { x: p, z: a.z },
        b: vertical ? { x: a.x, z: q } : { x: q, z: a.z },
        kind,
        scenery: true,
      });
    };
    for (const [p, q] of cuts) {
      if (q! <= at || p! >= to) continue;
      add(at, p!);
      at = Math.max(at, q!);
    }
    add(at, to);
  };
  for (const { at, kind } of lines)
    fill({ x: at, z: zStops[0]! }, { x: at, z: south }, kind === 'path' ? 'path' : 'lane');
  for (const [z, { kind }] of zs.major)
    fill({ x: xStops[0]!, z }, { x: xStops.at(-1)!, z }, kind === 'street' ? 'lane' : kind);
  if (character.ring)
    fill({ x: xStops[0]!, z: zStops[0]! }, { x: xStops.at(-1)!, z: zStops[0]! }, 'lane');
  // The far bank has a street of its own, and every second street of the town leads over to it.
  const bank = water && character.quays ? water.y + water.heightM + 260 : undefined;
  if (bank) {
    fill({ x: xStops[0]!, z: bank }, { x: xStops.at(-1)!, z: bank }, 'lane');
    xStops.forEach((x, i) => {
      if (i % 2) fill({ x, z: south }, { x, z: bank }, 'lane');
    });
  }
  const { down, across } = character.canals;
  for (const i of down)
    if (xStops[i]) {
      const x = (xStops[i - 1]! + xStops[i]!) / 2;
      fill({ x, z: zStops[0]! }, { x, z: water ? water.y : south }, 'canal');
    }
  for (const j of across)
    if (zStops[j]) {
      const z = (zStops[j - 1]! + zStops[j]!) / 2;
      fill({ x: xStops[0]!, z }, { x: xStops.at(-1)!, z }, 'canal');
    }
  // A block longer than an old town's is cut by an alley; the square's block keeps its room.
  const square = map.blocks.find((one) => one.kind === 'square')?.blockId;
  const onSquare = map.places.filter((p) => p.block === square && p.x !== undefined);
  const main = zs.major
    .map(([z, s]) => ({
      z,
      n: onSquare.filter((p) => p.y === z).length + (s.kind === 'street' ? 0.5 : 0),
    }))
    .sort((a, b) => b.n - a.n)[0]!.z;
  const mainPlaces = onSquare.filter((p) => p.y === main);
  const mean = mainPlaces.length
    ? mainPlaces.reduce((sum, p) => sum + p.x!, 0) / mainPlaces.length
    : (xStops[0]! + xStops.at(-1)!) / 2;
  const beyond = Math.max(
    1,
    xStops.findIndex((x) => x > mean),
  );
  const squareX = (xStops[beyond - 1]! + xStops[beyond]!) / 2;
  const middle = (low: number, high: number, minor: readonly number[]) =>
    minor.filter((v) => v > mix(low, high, 0.25) && v < mix(low, high, 0.75))[0] ??
    (low + high) / 2;
  for (let i = 1; i < xStops.length; i++)
    for (let j = 1; j < zStops.length; j++) {
      const x0 = xStops[i - 1]!,
        x1 = xStops[i]!,
        z0 = zStops[j - 1]!,
        z1 = zStops[j]!;
      if (squareX > x0 && squareX < x1 && z1 === main) continue;
      if (placeX(x1) - placeX(x0) > 125 && !down.includes(i)) {
        const x = middle(x0, x1, xs.minor);
        fill({ x, z: z0 }, { x, z: z1 }, 'alley');
      }
      if (placeZ(z1) - placeZ(z0) > 105 && !across.includes(j)) {
        const z = middle(z0, z1, zs.minor);
        fill({ x: x0, z }, { x: x1, z }, 'alley');
      }
    }
  for (const s of segments)
    if (s.kind === 'street' || s.kind === 'lane')
      s.kind =
        s.a.z === main && s.b.z === main && s.a.x !== s.b.x ? character.main : character[s.kind];
  return { segments, placeX, placeZ, xStops, zStops, main, squareX, water, bank };
}

/** Cuts the lines where they meet, then joins what runs straight on between two junctions. */
function planar(segments: readonly Seg[]) {
  const pieces: Seg[] = [];
  for (const s of segments) {
    const vertical = s.a.x === s.b.x,
      level = s.a.z === s.b.z;
    const cuts: P[] = [s.a, s.b];
    if (vertical || level)
      for (const o of segments) {
        if (o === s) continue;
        for (const p of [o.a, o.b]) if (vertical ? p.x === s.a.x : p.z === s.a.z) cuts.push(p);
        if (vertical && o.a.z === o.b.z) cuts.push({ x: s.a.x, z: o.a.z });
        if (level && o.a.x === o.b.x) cuts.push({ x: o.a.x, z: s.a.z });
      }
    for (const o of segments) {
      // A slanting road of the record crosses the plan's own streets somewhere between their ends.
      const ux = s.b.x - s.a.x,
        uz = s.b.z - s.a.z,
        vx = o.b.x - o.a.x,
        vz = o.b.z - o.a.z,
        cross = ux * vz - uz * vx;
      if (o === s || (!s.scenery && !o.scenery) || Math.abs(cross) < 1) continue;
      const t = ((o.a.x - s.a.x) * vz - (o.a.z - s.a.z) * vx) / cross;
      cuts.push({ x: s.a.x + ux * t, z: s.a.z + uz * t });
    }
    const dx = s.b.x - s.a.x,
      dz = s.b.z - s.a.z,
      l = dx * dx + dz * dz;
    const meets = (p: P) =>
      p === s.a ||
      p === s.b ||
      segments.some((o) => {
        if (o === s) return false;
        const ox = o.b.x - o.a.x,
          oz = o.b.z - o.a.z,
          ol = ox * ox + oz * oz,
          t = ((p.x - o.a.x) * ox + (p.z - o.a.z) * oz) / ol;
        return t >= 0 && t <= 1 && Math.hypot(o.a.x + ox * t - p.x, o.a.z + oz * t - p.z) < 0.5;
      });
    const ts = [
      ...new Set(
        cuts
          .map((p) => ({ p, t: ((p.x - s.a.x) * dx + (p.z - s.a.z) * dz) / l }))
          .filter(({ p, t }) => t >= 0 && t <= 1 && meets(p))
          .map(({ t }) => Math.round(t * 1e6) / 1e6),
      ),
    ].sort((a, b) => a - b);
    for (let i = 1; i < ts.length; i++)
      pieces.push({
        ...s,
        a: { x: s.a.x + dx * ts[i - 1]!, z: s.a.z + dz * ts[i - 1]! },
        b: { x: s.a.x + dx * ts[i]!, z: s.a.z + dz * ts[i]! },
      });
  }
  const unique = new Map<string, Seg>();
  for (const s of pieces) {
    const id = [key(s.a), key(s.b)].sort().join('|');
    if (!unique.has(id)) unique.set(id, s);
  }
  const at = new Map<string, Seg[]>();
  for (const s of unique.values())
    for (const p of [s.a, s.b]) at.set(key(p), [...(at.get(key(p)) ?? []), s]);
  const straight = (p: string) => {
    const [a, b, more] = at.get(p)!;
    if (!a || !b || more || a.kind !== b.kind || a.scenery !== b.scenery) return false;
    const p1 = key(a.a) === p ? a.b : a.a,
      p2 = key(b.a) === p ? b.b : b.a,
      o = key(a.a) === p ? a.a : a.b;
    const cross = (p1.x - o.x) * (p2.z - o.z) - (p1.z - o.z) * (p2.x - o.x);
    return Math.abs(cross) < 1;
  };
  const runs: { points: P[]; kind: StreetKind; scenery: boolean }[] = [];
  const done = new Set<Seg>();
  for (const [start, list] of at) {
    if (straight(start)) continue;
    for (let s of list) {
      if (done.has(s)) continue;
      let p = start;
      const points = [key(s.a) === p ? s.a : s.b];
      const { kind, scenery } = s;
      for (;;) {
        done.add(s);
        const next = key(s.a) === p ? s.b : s.a;
        points.push(next);
        p = key(next);
        if (!straight(p)) break;
        s = at.get(p)!.find((one) => one !== s)!;
      }
      runs.push({ points, kind, scenery });
    }
  }
  return runs;
}

export function townPlan(map: AtlasMap, town: string): TownPlan {
  const character = characters[town] ?? characters['chengguan']!;
  const net = network(map, character);
  const { placeX, placeZ } = net,
    { bend, style } = character;
  const at = (x: number, y: number) => bend(placeX(x), placeZ(y));
  const trace = (points: readonly P[]) => {
    const out: P[] = [];
    points.forEach((p, i) => {
      const q = points[i + 1];
      if (!q) {
        out.push(at(p.x, p.z));
        return;
      }
      const n = Math.max(
        1,
        Math.ceil(Math.hypot(placeX(q.x) - placeX(p.x), placeZ(q.z) - placeZ(p.z)) / 5),
      );
      for (let k = 0; k < n; k++) out.push(at(mix(p.x, q.x, k / n), mix(p.z, q.z, k / n)));
    });
    return new Line(out);
  };

  const corner = at(net.xStops.at(-1)!, net.zStops.at(-1)!),
    other = at(net.xStops[0]!, net.zStops[0]!);
  const steps = net.zStops.map(placeZ);
  const level = new Level(
    { x: (corner.x - other.x) / 2 + 130, z: (corner.z - other.z) / 2 + 160 },
    character.climb
      ? (x, z) => {
          // Back from the bent town to the straight one, where each street lies on one height.
          let u = { x, z };
          for (let k = 0; k < 8; k++) {
            const b = bend(u.x, u.z);
            u = { x: x - (b.x - u.x), z: z - (b.z - u.z) };
          }
          return steps.reduce(
            (sum, north, j) =>
              j + 1 < steps.length
                ? sum + character.climb * (1 - smooth(north + 8, steps[j + 1]! - 8, u.z))
                : sum,
            0,
          );
        }
      : undefined,
  );
  const runs = planar(net.segments);
  const halves = new Map<string, { half: number; angle: number; water: boolean }[]>();
  const heading = (line: Line, end: 0 | 1) => {
    const p = line.sample(end ? line.length - 0.1 : 0.1);
    return end ? Math.atan2(-p.tx, -p.tz) : Math.atan2(p.tx, p.tz);
  };
  const drafts = runs.map((r, i) => {
    const line = trace(r.points);
    const draft = { ...r, line, id: 's' + i, from: key(r.points[0]!), to: key(r.points.at(-1)!) };
    for (const [node, end] of [
      [draft.from, 0],
      [draft.to, 1],
    ] as const)
      halves.set(node, [
        ...(halves.get(node) ?? []),
        {
          half: profile[r.kind].road / 2,
          angle: heading(line, end),
          water: r.kind === 'canal',
        },
      ]);
    return draft;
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
  const streets: Street[] = drafts.map(({ id, kind, scenery, line, from, to }) => ({
    id,
    kind,
    scenery,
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
  if (net.water) {
    const { water } = net;
    const z = (placeZ(water.y) + placeZ(water.y + water.heightM)) / 2,
      width = placeZ(water.y + water.heightM) - placeZ(water.y);
    const reach = Math.abs(placeX(net.xStops[0]!)) + 60;
    const points: P[] = [];
    for (let x = -1500; x <= 1500; x += 12) {
      const away = smooth(reach, reach + 420, Math.abs(x));
      points.push(bend(x, z + away * (70 * Math.sin(x / 210 + 0.8) + 26 * Math.sin(x / 90))));
    }
    river = { line: new Line(points), width };
    lay(river.line, width + (character.quays ? 1.2 : 7));
  }

  const middle = at(net.squareX, net.main);
  const central = (p: P) =>
    Math.exp(-(((p.x - middle.x) ** 2 + (p.z - middle.z) ** 2) / character.radius ** 2));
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

  // The square opens north of the main street, so its town hall looks at whoever looks at the town.
  const mainStreet = streets

    .filter((s) => isMain(s.kind))
    .map((street) => ({ street, near: street.line.nearest(middle) }))
    .sort((a, b) => a.near.distance - b.near.distance)[0]!;
  const front = mainStreet.street.line.sample(mainStreet.near.s);
  const north = front.tx > 0 ? -1 : 1;
  const depth = 35;
  const span = 58;
  const edge = profile[mainStreet.street.kind].road / 2 + profile[mainStreet.street.kind].walk;
  const square: Box = {
    x: front.x - front.tz * north * (edge + depth / 2),
    z: front.z + front.tx * north * (edge + depth / 2),
    w: span,
    d: depth,
    angle: Math.atan2(front.tz * north, -front.tx * north),
  };
  ground.take(square);
  const facing = (one: Building, side: 'back' | 'west' | 'east', shift: number): Box => {
    const { w, d } = one;
    const c = Math.cos(square.angle),
      s = Math.sin(square.angle);
    const [lx, lz, a] =
      side === 'back'
        ? [shift, -depth / 2 - d / 2 - 0.2, 0]
        : side === 'west'
          ? [-span / 2 - d / 2 - 0.2, shift, Math.PI / 2]
          : [span / 2 + d / 2 + 0.2, shift, -Math.PI / 2];
    return {
      x: square.x + lx * c + lz * s,
      z: square.z - lx * s + lz * c,
      w,
      d,
      angle: square.angle + a,
    };
  };
  const taken = new Set<string>();
  /** Along one side of the square, as near to `shift` as there is room. */
  const onto = (id: string, one: Building, side: 'back' | 'west' | 'east', shift: number) => {
    for (const step of [0, -2, 2, -4, 4, -6, 6, -9, 9]) {
      const box = facing(one, side, shift + step);
      if (!ground.free(box)) continue;
      settle(id, one, box);
      taken.add(id);
      return;
    }
  };
  const named = (kind: string) =>
    map.places.find(
      (p) =>
        p.locationId.endsWith(kind) &&
        p.block === map.blocks.find((x) => x.kind === 'square')?.blockId,
    )?.locationId;
  const hall = named('county-office'),
    market = named('county-market');
  if (hall) onto('place:' + hall, styled(style, 'town-hall'), 'back', 0);
  for (const [id, side, shift] of character.onSquare)
    onto('decor:' + id, building(id), side, shift);
  onto('place:institution:bank', styled(style, 'bank'), 'west', 9);
  if (market) onto('place:' + market, styled(style, 'market'), 'east', 4);

  /** The free frontage nearest to a point: along its own street first, then around the corner. */
  const nearest = (p: P, one: Building, slack: number): Box | undefined => {
    const near = streets
      .map((street) => ({ street, ...street.line.nearest(p) }))
      .sort((a, b) => a.distance - b.distance);
    const reach = near[0]!.distance + slack;
    let best: { box: Box; cost: number } | undefined;
    for (const { street, s, distance } of near) {
      if (distance > reach) break;
      const rank = isMain(street.kind) ? 0 : street.scenery ? 14 : 6;
      for (const side of [north, -north]) {
        if (wet(street, side)) continue;
        for (let off = 0; off < 90; off += 1.5) {
          const cost = off + rank + (distance - near[0]!.distance) + (side === north ? 0 : 1);
          if (best && cost >= best.cost) break;
          let hit: Box | undefined;
          for (const sign of [1, -1]) {
            const t = s + sign * off;
            if (t < 0 || t > street.line.length) continue;
            hit = beside(street, t, side, one.w, one.d);
            if (hit) break;
          }
          if (hit) {
            best = { box: hit, cost };
            break;
          }
        }
      }
    }
    return best?.box;
  };
  const places = new Map<string, Lot>(),
    parcels = new Map<string, Lot>();
  // The station keeps to the outer side of the northern street, with room for the rails behind it.
  const station = character.station ? building(character.station) : undefined;
  if (station) {
    const goal = at(mix(net.xStops[0]!, net.xStops.at(-1)!, 0.3), net.zStops[0]!);
    let best: { box: Box; far: number } | undefined;
    for (const street of streets) {
      if (street.kind === 'rural' || street.line.nearest(goal).distance > 160) continue;
      for (let s = 0; s < street.line.length; s += 3)
        for (const side of [1, -1]) {
          const box = beside(street, s, side, station.w, station.d);
          if (!box || Math.cos(box.angle) < 0.8 || box.z > goal.z) continue;
          const far = Math.hypot(box.x - goal.x, box.z - goal.z);
          if (!best || far < best.far) best = { box, far };
        }
    }
    if (best) settle('decor:station', station, best.box);
  }
  /** Every address and every parcel of the record gets a lot, further along if its own street is full. */
  const surely = (p: P, one: Building, slack: number) => {
    for (const more of [slack, 60, 120, 400]) {
      const box = nearest(p, one, more);
      if (box) return box;
    }
    return undefined;
  };
  if (!taken.has('place:institution:bank')) {
    const box = surely(middle, styled(style, 'bank'), 30);
    if (box) settle('place:institution:bank', styled(style, 'bank'), box);
  }
  for (const place of map.places) {
    const id = 'place:' + place.locationId;
    if (place.x === undefined || place.y === undefined || taken.has(id)) continue;
    const one = buildingOfPlace(style, place.locationId) ?? styled(style, 'new-building');
    const box = surely(at(place.x, place.y), one, 8);
    if (box) settle(id, one, box);
  }
  // Land the town grants, and land beside a home or a shop, keeps a lot until something is built.
  const plot = styled(style, 'new-building');
  const granted = (id: string) => id.includes('-grant-');
  for (const parcel of [...map.parcels].sort(
    (a, b) => Number(granted(b.parcelId)) - Number(granted(a.parcelId)),
  )) {
    if (parcel.use === 'commons') continue;
    const p = at(parcel.x + parcel.widthM / 2, parcel.y + parcel.heightM / 2);
    const box = surely(p, plot, 30);
    if (box) settle('parcel:' + parcel.parcelId, plot, box);
  }
  for (const lot of lots) {
    const [kind, id] = [
      lot.id.slice(0, lot.id.indexOf(':')),
      lot.id.slice(lot.id.indexOf(':') + 1),
    ];
    if (kind === 'place') places.set(id, lot);
    if (kind === 'parcel') parcels.set(id, lot);
  }

  // A park takes the block nearest the square where nobody lives by the record.
  let park: Box | undefined;
  for (let i = 1; character.park && i < net.xStops.length; i++)
    for (let j = 1; j < net.zStops.length; j++) {
      const p = at(
        (net.xStops[i - 1]! + net.xStops[i]!) / 2,
        (net.zStops[j - 1]! + net.zStops[j]!) / 2,
      );
      for (const [w, d] of [
        [58, 44],
        [48, 40],
      ] as const) {
        const box: Box = { x: p.x, z: p.z, w, d, angle: 0 };
        if (!ground.free(box)) continue;
        if (
          !park ||
          Math.hypot(p.x - middle.x, p.z - middle.z) <
            Math.hypot(park.x - middle.x, park.z - middle.z)
        )
          park = box;
        break;
      }
    }
  if (park) ground.take(park);

  const rand = stream(town + '/fill');
  let count = 0;
  const decor = (one: Building, box: Box) => settle('decor:' + count++, one, box);
  // Landmarks look for their own spot: the grand ones by the square, the useful ones further out.
  const inner = new Set(['hotel-grand', 'department-store', 'theatre', 'library', 'arcade']);
  const town0 = at(net.xStops[0]!, net.zStops[0]!),
    town1 = at(net.xStops.at(-1)!, net.zStops.at(-1)!);
  if (river && character.quays) {
    // Both banks: warehouses with their gables to the water, houses on stilts, the mill, the fish.
    const { line, width } = river;
    const quay = [...character.quays];
    for (const side of [-1, 1]) {
      let n = side < 0 ? 0 : 3;
      for (let s = 0; s < line.length; ) {
        const p = line.sample(s);
        const one = building(quay[n % quay.length]!);
        if (Math.abs(p.x) > (town1.x - town0.x) / 2 + 10) {
          s += 8;
          continue;
        }
        const q = line.sample(
          Math.min(line.length, s + one.w / 2),
          side * (width / 2 + 0.9 + one.d / 2),
        );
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
  character.landmarks.forEach((entry, n) => {
    const [id, across, down] = typeof entry === 'string' ? [entry] : entry;
    if (lots.some((l) => l.building.id === id) && across === undefined) return;
    const one = building(id);
    const goal =
      across !== undefined
        ? { x: mix(town0.x, town1.x, across), z: mix(town0.z, town1.z, down!) }
        : inner.has(id)
          ? { x: middle.x + Math.cos(n * 2.4) * 85, z: middle.z + Math.sin(n * 2.4) * 45 }
          : {
              x: mix(town0.x, town1.x, 0.14 + ((n * 0.37) % 0.74)),
              z: mix(town0.z, town1.z, 0.12 + ((n * 0.61) % 0.78)),
            };
    const box = nearest(goal, one, 40);
    if (box) decor(one, box);
  });

  // The railway passes north of everything that stands along the northern street.
  let rail: TownPlan['rail'];
  const halt = station && lots.find((l) => l.building === station);
  if (halt) {
    const reach = town1.x - town0.x;
    const beside = lots.filter((l) => Math.abs(l.x) < reach / 2 + 60 && l.z > halt.z - 40);
    const z = Math.min(...beside.map((l) => l.z - Math.hypot(l.w, l.d) / 2)) - 4;
    const points: P[] = [];
    for (let x = -1250; x <= 1250; x += 10) {
      const away = smooth(reach / 2 + 40, 1100, Math.abs(x));
      points.push({ x, z: z - away * (45 + 40 * Math.sin(x / 260)) });
    }
    const line = new Line(points);
    const wide = lots.some((l) => line.nearest(l).distance < 3 + Math.min(l.w, l.d) / 2);
    if (!wide) {
      rail = { line, stop: line.nearest(halt).s };
      lay(line, 13);
    }
  }

  const of = (ids: readonly string[]) => ids.map(building);
  const rows = of(character.rows),
    corners = of(character.corners),
    blocks = of(character.blocks),
    houses = of(character.houses),
    works = of(character.farms);
  const least = Math.min(...rows.map((one) => one.w)),
    slim = rows.filter((one) => one.w === least);
  const pick = <T>(list: readonly T[]) => list[Math.floor(rand() * list.length)]!;
  const inside = (p: P) =>
    p.x > town0.x + 8 && p.x < town1.x - 8 && p.z > town0.z + 8 && p.z < town1.z - 8;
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
            .find((x) => x.box && s + x.one.w < street.line.length);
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
        const c = central(p) * character.tall;
        const beyond = { x: p.x - p.tz * side * 24, z: p.z + p.tx * side * 24 };
        const rural = street.kind === 'rural';
        const suburb = rural || !inside(beyond);
        const choices: Building[] = [];
        if (rural) {
          // A ribbon of farms and houses that thins out with the distance from the town.
          const far = Math.hypot(p.x - middle.x, p.z - middle.z);
          if (rand() > smooth(420, 190, far) * 0.75) {
            s += 9;
            continue;
          }
          choices.push(rand() < 0.35 ? pick(works) : pick(houses));
        } else if (!isMain(street.kind) && rand() < character.detached * (suburb ? 1 : 1 - c))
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
      const p = at(
        mix(net.xStops[0]!, net.xStops.at(-1)!, rand()),
        mix(net.zStops[0]!, net.zStops.at(-1)!, rand()),
      );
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
          if (box && s + one.w < street.line.length) {
            decor(one, box);
            s += one.w + 0.12;
          } else s += 1.5;
        }
    }

  // Behind the street fronts a block is as full as its streets.
  const large = of(character.yards.large),
    small = of(character.yards.small),
    [shed] = of([style === 'eu' ? 'yard-shed' : `${style}-yard-house`]);
  const core = streets.filter((s) => s.kind !== 'rural');
  const met = new Map<Building, number>();
  for (let i = 0; i < 5200; i++) {
    const p = at(
      mix(net.xStops[0]!, net.xStops.at(-1)!, rand()),
      mix(net.zStops[0]!, net.zStops.at(-1)!, rand()),
    );
    // The large ones go first, the small ones find what room is left.
    const late = i / 5200;
    const one = late < 0.3 ? pick(large) : late < 0.75 ? pick(small) : shed!;
    if (one.id === 'playground' && (met.get(one) ?? 0) > 3) continue;
    // Room to walk round it, checked before the streets are searched for the way it should face.
    const gap = one === shed ? 1.2 : Math.min(2.6, 0.8 + character.apart[0]);
    if (!ground.free({ ...p, w: one.w * 0.8, d: one.d * 0.8, angle: 0 })) continue;
    const near = core
      .map((street) => ({ street, ...street.line.nearest(p) }))
      .sort((a, b) => a.distance - b.distance)[0]!;
    const q = near.street.line.sample(near.s);
    const angle = Math.atan2(q.x - p.x, q.z - p.z) + (Math.floor(rand() * 4) * Math.PI) / 2;
    if (!ground.free({ ...p, w: one.w + gap, d: one.d + gap, angle })) continue;
    met.set(one, (met.get(one) ?? 0) + 1);
    decor(one, { ...p, w: one.w, d: one.d, angle });
  }

  const lands = map.landUses
    .filter((l) => l.kind !== 'water')
    .map((l): Land => {
      const x0 = placeX(l.x),
        x1 = placeX(l.x + l.widthM),
        z0 = placeZ(l.y),
        z1 = placeZ(l.y + l.heightM);
      const p = bend((x0 + x1) / 2, (z0 + z1) / 2);
      return { kind: l.kind, name: l.name, box: { ...p, w: x1 - x0, d: z1 - z0, angle: 0 } };
    });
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
    core: { w: town1.x - town0.x, d: town1.z - town0.z },
    ground,
    at,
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
