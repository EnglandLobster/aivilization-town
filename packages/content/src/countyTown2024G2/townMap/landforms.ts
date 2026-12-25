/**
 * How a town lies on its land. Each landform draws the streets, the water and the outlying ground of
 * one town from a stream of random numbers, in metres round (0, 0), with the town's gate to the
 * east; `layoutOf` then faces it the way the town's road leaves. Roads are as wide and as far apart
 * as the houses between them need (`LAND_DEPTH_CELLS` of land from either side).
 *
 * - `plain`: a county seat on level ground. A grid of blocks, the square on the main street, the
 *   station and the workshops on the road that leaves, a river along one side.
 * - `bend`: a water town in the bend of a river. The main street follows the water round three
 *   sides, lanes run inward, a cut canal closes the neck and another leads to the middle.
 * - `valley`: a town along a stream in the hills. One long main street climbs beside the stream,
 *   shorter streets lie on terraces above it, and the pits are at the foot of the hills beyond.
 *
 * A way that is `later` is one the land has room for: the same rules drawn further out than the town
 * reaches when it opens. The town can grow that far and no further.
 */
import type { createSeededRandom } from '@aivilization/sim-core';
import { Track, type MapPoint } from '@aivilization/world';
import { between } from './corners';

export type Landform = 'plain' | 'bend' | 'valley';
export type Facing = 'east' | 'south' | 'west' | 'north';
/** What a stretch of street is for, which decides what settles along it. */
export type Quarter = 'high' | 'water' | 'home' | 'work' | 'gate' | 'out';
export type Way = {
  readonly key: string;
  readonly kind: 'main' | 'street' | 'lane' | 'path' | 'rural';
  readonly quarter: Quarter;
  readonly track: Track;
  /** The way it is part of, whose name it bears. */
  readonly of?: string;
  readonly later?: true;
};
export type Water = {
  readonly key: string;
  readonly kind: 'river' | 'canal';
  readonly widthM: number;
  readonly track: Track;
};
/** What lies outside the streets, each at the end of a country road. */
export const OUTLYING = ['farm', 'wood', 'kiln', 'cement'] as const;
export type Outlying = (typeof OUTLYING)[number];
export type Layout = {
  readonly ways: readonly Way[];
  readonly waters: readonly Water[];
  /** The middle of the town, on the main street. */
  readonly centre: MapPoint;
  readonly outlying: Readonly<Record<Outlying, MapPoint>>;
  /** Metres above the lowest ground, where the town is not level. */
  readonly height?: (p: MapPoint) => number;
};
type Random = ReturnType<typeof createSeededRandom>;

/** From the houses on one side to those on the other, by the kind of street. */
export const ROAD_WIDTHS: Readonly<Record<Landform, Readonly<Record<Way['kind'], number>>>> = {
  plain: { main: 30, street: 18.2, lane: 12.8, path: 14.6, rural: 11.2 },
  bend: { main: 10.6, street: 10.6, lane: 9.8, path: 14.6, rural: 11.2 },
  valley: { main: 10.6, street: 9.8, lane: 9.8, path: 14.6, rural: 11.2 },
};

const STEP_M = 12;
/** A line through a function of 0…1, in steps short enough to follow its bends. */
function curve(length: number, at: (t: number) => MapPoint, step = STEP_M): Track {
  const n = Math.max(1, Math.ceil(length / step));
  return new Track(Array.from({ length: n + 1 }, (_, i) => at(i / n)));
}
const straight = (a: MapPoint, b: MapPoint): Track =>
  curve(Math.hypot(b.x - a.x, b.y - a.y), (t) => ({
    x: between(a.x, b.x, t),
    y: between(a.y, b.y, t),
  }));
/** A country road: it wanders a little to one side on its way. */
const wander = (a: MapPoint, b: MapPoint, bow: number): Track => {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  return curve(
    length,
    (t) => {
      const off = bow * Math.sin(Math.PI * t) + bow * 0.4 * Math.sin(3 * Math.PI * t);
      return {
        x: between(a.x, b.x, t) - ((b.y - a.y) / length) * off,
        y: between(a.y, b.y, t) + ((b.x - a.x) / length) * off,
      };
    },
    22,
  );
};
const drawn = (rng: Random) => ({
  /** Between two numbers. */
  range: (a: number, b: number) => between(a, b, rng.nextFloat()),
  /** A whole number, both ends included. */
  whole: (a: number, b: number) => a + Math.floor(rng.nextFloat() * (b - a + 1)),
  sign: () => (rng.nextFloat() < 0.5 ? -1 : 1),
});

function plain(rng: Random): Layout {
  const { range, whole, sign } = drawn(rng);
  const blocks = (n: number, from: number, to: number) => {
    const out = [0];
    for (let i = 0; i < n; i += 1) out.push(out[i]! + range(from, to));
    return out;
  };
  // How far the town reaches when it opens: some blocks of the grid, two beyond them left open.
  const wide = whole(4, 5);
  const deep = whole(3, 4);
  const [w0, n0] = [2, 2];
  const ys = blocks(deep + n0 + 1, 82, 94);
  const [w, e] = [w0, w0 + wide];
  const block = w + Math.floor((wide - 1) / 2);
  // The square with the market and the bank on either side of it takes a wide block.
  const room = range(38, 44);
  const xs = blocks(wide + w0 + 1, 80, 96).map((x, i) => (i > block ? x + room : x));
  // The river keeps the town from growing to its side.
  const [n, s] = [n0, n0 + deep];
  const main = n + Math.floor((deep + whole(0, 1)) / 2);
  const phase = range(0, 6);
  /** No street of an old town is quite straight. */
  const bowed = (x: number, y: number): MapPoint => ({
    x: x + 3 * Math.sin(y / 90 + phase),
    y: y + 4 * Math.sin(x / 125 + phase),
  });
  const line = (x0: number, y0: number, x1: number, y1: number) =>
    curve(Math.hypot(x1 - x0, y1 - y0), (t) => bowed(between(x0, x1, t), between(y0, y1, t)));
  const ways: Way[] = [];
  const row = (y: number, from: number, to: number) => line(from, y, to, y);
  const column = (x: number, from: number, to: number) => line(x, from, x, to);
  const put = (key: string, kind: Way['kind'], quarter: Quarter, track: Track) =>
    ways.push({ key, kind, quarter, track });
  const later = (key: string, of: string, kind: Way['kind'], quarter: Quarter, track: Track) =>
    ways.push({ key, of, kind, quarter, track, later: true });
  const [X, Y] = [(i: number) => xs[i]!, (j: number) => ys[j]!];
  const mainY = Y(main);
  const yard = X(e + 1);
  const gate = yard + range(62, 80);
  put('main', 'main', 'high', row(mainY, X(w), X(e)));
  put('gate', 'main', 'gate', row(mainY, X(e), gate));
  for (let j = n; j <= s; j += 1) {
    if (j === main) continue;
    const edge = j === n || j === s;
    // A street the whole width, or a lane that stops one short of the edge.
    const whole_ = edge || rng.nextFloat() < 0.45;
    const cut = whole(0, 1);
    const [from, to] = whole_ ? [w, e] : [w + cut, e - (1 - cut)];
    put(`row-${j}`, edge ? 'street' : 'lane', 'home', row(Y(j), X(from), X(to)));
    if (from === w) later(`row-${j}-w`, `row-${j}`, 'lane', 'home', row(Y(j), X(0), X(w)));
  }
  for (let j = 0; j < n; j += 1)
    later(`north-${j}`, `north-${j}`, j === 0 ? 'street' : 'lane', 'home', row(Y(j), X(0), X(e)));
  for (let i = 0; i < w; i += 1)
    later(`west-${i}`, `west-${i}`, i === 0 ? 'street' : 'lane', 'home', column(X(i), Y(0), Y(s)));
  for (let i = w; i <= e; i += 1) {
    const edge = i === w || i === e;
    const beside = i === block || i === block + 1;
    if (edge || beside) {
      const wideOne = edge || i === block + 1;
      put(
        `col-${i}`,
        wideOne ? 'street' : 'lane',
        i === e ? 'work' : 'home',
        column(X(i), Y(n), Y(s)),
      );
      later(`col-${i}-n`, `col-${i}`, 'lane', 'home', column(X(i), Y(0), Y(n)));
      continue;
    }
    // North and south of the main street a lane need not go on in the same line.
    for (const [half, from, to] of [
      ['n', n, main],
      ['s', main, s],
    ] as const)
      put(
        `col-${i}${half}`,
        'lane',
        'home',
        column(X(i) + (wide > 4 ? range(-9, 9) : 0), Y(from), Y(to)),
      );
  }
  // The workshops and the station stand outside the grid, on the road that leaves.
  put('yard', 'street', 'work', column(yard, Y(main - 1), Y(main + 1)));
  put('yard-n', 'street', 'work', row(Y(main - 1), X(e), yard));
  put('yard-s', 'street', 'work', row(Y(main + 1), X(e), yard));
  if (main - 1 > n) later('yard-far', 'yard', 'street', 'work', column(yard, Y(n), Y(main - 1)));
  if (main - 1 > n) later('yard-top', `row-${n}`, 'street', 'work', row(Y(n), X(e), yard));
  if (main + 1 < s) {
    later('yard-low', 'yard', 'street', 'work', column(yard, Y(main + 1), Y(s)));
    later('yard-end', `row-${s}`, 'street', 'work', row(Y(s), X(e), yard));
  }
  const widthM = range(20, 32);
  const bank = Y(s) + range(62, 70);
  const river = bank + widthM / 2 + 24;
  put('bank', 'path', 'water', row(bank, X(w + 1), X(e - 1)));
  later('bank-w', 'bank', 'path', 'water', row(bank, X(0), X(w + 1)));
  later('quay-w', 'west-0', 'lane', 'water', column(X(0), Y(s), bank));
  for (const i of new Set([w + 1, e - 1]))
    put(`quay-${i}`, 'lane', 'water', column(X(i), Y(s), bank));
  // The road to the fields goes out along what may become the main street's other end.
  put('west-road', 'rural', 'home', row(mainY, X(0), X(w)));
  const farm = { x: X(0) - range(120, 160), y: mainY + range(-40, 40) };
  put('farm', 'rural', 'out', wander(bowed(X(0), mainY), farm, 14));
  const up = whole(w + 1, e - 1);
  const woodFrom = up === block || up === block + 1 ? up : block + 1;
  const wood = { x: X(woodFrom) + range(-60, 60), y: Y(0) - range(120, 170) };
  // The same for the road to the woods, north through the blocks that are to come.
  ways.splice(
    ways.findIndex((way) => way.key === `col-${woodFrom}-n`),
    1,
    {
      key: 'north-road',
      kind: 'rural',
      quarter: 'home',
      track: column(X(woodFrom), Y(0), Y(n)),
    },
  );
  put('wood', 'rural', 'out', wander(bowed(X(woodFrom), Y(0)), wood, 20));
  const top = bowed(yard, Y(main - 1));
  const kiln = { x: yard + range(150, 200), y: Y(main - 1) - range(190, 240) };
  const cement = { x: yard + range(210, 260), y: Y(main - 1) - range(70, 95) };
  put('kiln', 'rural', 'out', wander(top, kiln, 18));
  put('cement', 'rural', 'out', wander(top, cement, -10));
  const leaves = bowed(gate, mainY);
  put('away', 'rural', 'out', wander(leaves, { x: gate + 420, y: mainY + range(-20, 90) }, 14));
  const middle = (X(0) + X(e)) / 2;
  const reach = (X(e) - X(0)) / 2 + 60;
  return {
    ways,
    waters: [
      {
        key: 'river',
        kind: 'river',
        widthM,
        track: curve(1900, (t) => {
          const x = middle + between(-950, 950, t);
          const away = Math.max(0, Math.abs(x - middle) - reach);
          return { x, y: bowed(x, river).y + away * 0.12 + 16 * Math.sin(away / 110) };
        }),
      },
    ],
    centre: bowed((X(block) + X(block + 1)) / 2, mainY),
    outlying: { farm, wood, kiln, cement },
  };
}

function bend(rng: Random): Layout {
  const { range, whole, sign } = drawn(rng);
  const widthM = range(28, 38);
  const radius = range(178, 194);
  const leg = range(80, 110);
  /** Round the bend at `inland` metres from the middle of the river; `a` from north by west. */
  const arc = (inland: number, a: number): MapPoint => ({
    x: -(radius - inland) * Math.sin(a),
    y: -(radius - inland) * Math.cos(a),
  });
  /** Down one leg, round the bend and back along the other. */
  const round = (inland: number, out: number): Track => {
    const r = radius - inland;
    const turn = Math.PI * r;
    const length = turn + 2 * out;
    return curve(
      length,
      (t) => {
        const s = t * length;
        if (s < out) return { x: out - s, y: -r };
        if (s > out + turn) return { x: s - out - turn, y: r };
        return arc(inland, (s - out) / r);
      },
      9,
    );
  };
  const first = widthM / 2 + 24;
  const second = first + range(72, 76);
  const [outer, inner] = [radius - first, radius - second];
  const neck = leg * range(0.5, 0.62);
  const close = leg + 34;
  const half = sign();
  const ways: Way[] = [];
  const put = (key: string, kind: Way['kind'], quarter: Quarter, track: Track) =>
    ways.push({ key, kind, quarter, track });
  const later = (key: string, of: string, kind: Way['kind'], quarter: Quarter, track: Track) =>
    ways.push({ key, of, kind, quarter, track, later: true });
  put('main', 'main', 'high', round(first, close));
  put('second', 'street', 'home', round(second, close));
  put('middle', 'street', 'home', straight({ x: -inner, y: 0 }, { x: close, y: 0 }));
  put('close', 'street', 'work', straight({ x: close, y: -outer }, { x: close, y: outer }));
  // The square opens inland of the water street, part of the way round the bend.
  const square = Math.PI / 2 + half * range(0.72, 0.92);
  const inlet = -half * 22;
  const lanes = whole(5, 6);
  for (let i = 0; i <= lanes; i += 1) {
    const a = (Math.PI * (i + 0.5)) / (lanes + 1);
    // No lane where the square is, nor in the canal that comes in from the west.
    if (Math.abs(a - square) < 80 / outer) continue;
    if (Math.abs(-outer * Math.cos(a) - inlet) < 22) continue;
    put(`lane-${i}`, 'lane', 'home', straight(arc(first, a), arc(second, a)));
  }
  for (const side of [-1, 1]) {
    put(
      `leg-${side}`,
      'lane',
      'home',
      straight({ x: 10, y: side * outer }, { x: 10, y: side * inner }),
    );
    const x = range(-12, 0);
    put(`cross-${side}`, 'lane', 'home', straight({ x, y: side * inner }, { x, y: 0 }));
  }
  // Over the water: two bridges, and a street along the other bank between them.
  const over = -(widthM / 2 + 24);
  const beyond = over - 72;
  const turn = (a: number) => Math.PI / 2 - half * a;
  const along = (inland: number, from: number, to: number) =>
    curve(
      (radius - inland) * Math.abs(to - from),
      (t) => arc(inland, turn(between(from, to, t))),
      9,
    );
  const spread = range(0.62, 0.74);
  put('far', 'street', 'water', along(over, 0.16, spread));
  for (const [i, a] of [0.16, spread].entries())
    put(`bridge-${i}`, 'lane', 'water', straight(arc(first, turn(a)), arc(over, turn(a))));
  later('far-on', 'far', 'street', 'home', along(over, spread, spread + 0.75));
  later('far-back', 'far', 'street', 'home', along(over, -0.55, 0.16));
  later('outer', 'outer', 'street', 'home', along(beyond, -0.55, spread + 0.75));
  for (const a of [-0.55, -0.2, spread + 0.38, spread + 0.75])
    later(
      `rim-${a.toFixed(2)}`,
      'rim',
      'lane',
      'home',
      straight(arc(over, turn(a)), arc(beyond, turn(a))),
    );
  // Roads to the woods and the fields go out past where the other bank may be built on.
  const wood = arc(over - range(225, 270), turn(spread - 0.12));
  const farm = arc(over - range(180, 220), turn(0.05));
  put('wood-road', 'rural', 'home', straight(arc(over, turn(spread)), arc(beyond, turn(spread))));
  put('farm-road', 'rural', 'home', straight(arc(over, turn(0.16)), arc(beyond, turn(0.16))));
  put('wood', 'rural', 'out', wander(arc(beyond, turn(spread)), wood, 14));
  put('farm', 'rural', 'out', wander(arc(beyond, turn(0.16)), farm, 9));
  // Beyond the cut the neck is level ground, where the town goes on in blocks.
  const east = [close + 76, close + 152];
  const gate = { x: east[0]!, y: 0 };
  const end = east[1]!;
  put('gate', 'main', 'gate', straight({ x: close, y: 0 }, gate));
  put('gate-road', 'rural', 'work', straight(gate, { x: end, y: 0 }));
  for (const [i, x] of east.entries())
    later(
      `east-${i}`,
      `east-${i}`,
      'lane',
      i === 0 ? 'work' : 'home',
      straight({ x, y: -outer }, { x, y: outer }),
    );
  for (const side of [-1, 1]) {
    later(
      `main-on-${side}`,
      'main',
      'street',
      'work',
      straight({ x: close, y: side * outer }, { x: end, y: side * outer }),
    );
    later(
      `second-on-${side}`,
      'second',
      'lane',
      'home',
      straight({ x: close, y: side * inner }, { x: end, y: side * inner }),
    );
  }
  const out = { x: end, y: 0 };
  const kiln = { x: end + range(170, 210), y: -half * range(120, 150) };
  const cement = { x: end + range(180, 220), y: half * range(80, 120) };
  put('kiln', 'rural', 'out', wander(out, kiln, 14));
  put('cement', 'rural', 'out', wander(out, cement, 12));
  put('away', 'rural', 'out', wander(out, { x: end + 420, y: half * range(-30, 10) }, 10 * half));
  const flare = range(0.5, 0.75);
  return {
    ways,
    waters: [
      {
        key: 'river',
        kind: 'river',
        widthM,
        track: curve(
          Math.PI * radius + 1500,
          (t) => {
            // Beyond the town both ends swing away from each other.
            const bendM = Math.PI * radius;
            const total = bendM + 1500;
            const s = t * total - total / 2;
            const past = Math.abs(s) - bendM / 2;
            if (past <= 0) return arc(0, Math.PI / 2 + s / radius);
            const straightOn = Math.min(past, leg + 175);
            const away = past - straightOn;
            const swing = 190;
            const turned = Math.min(away / swing, flare);
            const rest = Math.max(0, away - flare * swing);
            return {
              x: straightOn + swing * Math.sin(turned) + rest * Math.cos(flare),
              y: Math.sign(s) * (radius + swing * (1 - Math.cos(turned)) + rest * Math.sin(flare)),
            };
          },
          8,
        ),
      },
      {
        key: 'neck',
        kind: 'canal',
        widthM: 7,
        track: straight({ x: neck, y: -radius }, { x: neck, y: radius }),
      },
      {
        key: 'inlet',
        kind: 'canal',
        widthM: 7,
        track: straight({ x: -radius, y: inlet }, { x: neck, y: inlet }),
      },
    ],
    centre: arc(first, square),
    outlying: { farm, wood, kiln, cement },
  };
}

function valley(rng: Random): Layout {
  const { range, sign } = drawn(rng);
  const widthM = range(9, 13);
  const [reach, wind, phase] = [range(18, 25), range(78, 92), range(0, 6)];
  const follows = (off: number) => Math.max(0.25, 1 - Math.abs(off) / 210);
  const bends = (x: number) => reach * Math.sin(x / wind + phase);
  /** The stream winds; the higher a street lies above it, the less it follows. */
  const at = (x: number, off: number): MapPoint => ({ x, y: off + bends(x) * follows(off) });
  const along = (from: number, to: number, off: number) =>
    curve(Math.abs(to - from) * 1.1, (t) => at(between(from, to, t), off), 9);
  const [top, mouth] = [-range(200, 225), range(205, 230)];
  const main = 24;
  const terrace = main + range(76, 80);
  const upper = terrace + range(62, 66);
  const crest = upper + 62;
  const over = -range(25, 28);
  const slope = over - range(60, 66);
  const brow = slope - 62;
  const first = [-range(150, 175), range(95, 115)] as const;
  const second = [first[0] + range(30, 50), first[1] - range(55, 75)] as const;
  const other = [-range(115, 140), mouth - 20] as const;
  const behind = [-range(75, 95), range(45, 65)] as const;
  const ways: Way[] = [];
  const put = (key: string, kind: Way['kind'], quarter: Quarter, track: Track) =>
    ways.push({ key, kind, quarter, track });
  const later = (key: string, of: string, kind: Way['kind'], quarter: Quarter, track: Track) =>
    ways.push({ key, of, kind, quarter, track, later: true });
  const works = mouth - 105;
  put('main', 'main', 'high', along(top, works, main));
  put('gate', 'main', 'gate', along(works, mouth, main));
  put('terrace', 'street', 'home', along(...first, terrace));
  put('upper', 'lane', 'home', along(...second, upper));
  put('over', 'street', 'water', along(other[0], works, over));
  put('yard', 'street', 'work', along(works, other[1], over));
  put('slope', 'lane', 'home', along(...behind, slope));
  /** Steep lanes climb slantwise from one street to the next. */
  const steep = (x: number, from: number, to: number, slant: number) =>
    straight(at(x, from), at(x + slant, to));
  // The square lies where the street runs straightest.
  const middle = Array.from({ length: 9 }, (_, i) => -70 + i * 7).sort(
    (a, b) => Math.abs(Math.cos(a / wind + phase)) - Math.abs(Math.cos(b / wind + phase)),
  )[0]!;
  const spaced = (from: number, to: number, n: number) =>
    Array.from({ length: n }, (_, i) => between(from, to, i / (n - 1)));
  // The square keeps its room between the main street and the terrace.
  const beside = [middle - 64, middle + 64];
  [first[0], ...beside, first[1]].forEach((x, i) =>
    put(`steps-${i}`, 'lane', 'home', steep(x, main, terrace, i === 1 ? -6 : i === 2 ? 6 : 0)),
  );
  spaced(...second, 3).forEach((x, i) =>
    put(`stair-${i}`, 'lane', 'home', steep(x, terrace, upper, i === 1 ? sign() * 8 : 0)),
  );
  spaced(...other, 5).forEach((x, i) =>
    put(`bridge-${i}`, 'lane', 'water', steep(x, main, over, 0)),
  );
  spaced(...behind, 3).forEach((x, i) =>
    put(`rise-${i}`, 'lane', 'home', steep(x, over, slope, i === 1 ? 8 : 0)),
  );
  // Up and down the valley and higher on both sides, as far as the slopes can still be built on.
  const [head, foot] = [top - 90, mouth + 90];
  put('main-up', 'rural', 'home', along(head, top, main));
  put('main-down', 'rural', 'work', along(mouth, foot, main));
  later('terrace-up', 'terrace', 'lane', 'home', along(head, first[0], terrace));
  later('terrace-down', 'terrace', 'lane', 'home', along(first[1], foot, terrace));
  later('upper-up', 'upper', 'lane', 'home', along(head + 40, second[0], upper));
  later('upper-down', 'upper', 'lane', 'home', along(second[1], mouth, upper));
  later('over-up', 'over', 'lane', 'home', along(head, other[0], over));
  later('slope-up', 'slope', 'lane', 'home', along(head + 30, behind[0], slope));
  later('slope-down', 'slope', 'lane', 'home', along(behind[1], mouth, slope));
  later('crest', 'crest', 'lane', 'home', along(second[0], mouth - 40, crest));
  later('brow', 'brow', 'lane', 'home', along(behind[0] - 40, mouth - 60, brow));
  for (const [i, [x, from, to]] of (
    [
      [head, main, terrace],
      [head, main, over],
      [foot, main, terrace],
      [head + 40, terrace, upper],
      [mouth, terrace, upper],
      [mouth - 40, upper, crest],
      [head + 30, over, slope],
      [other[1], over, slope],
      [behind[0] - 40, slope, brow],
      [mouth - 60, slope, brow],
    ] as const
  ).entries())
    later(`climb-${i}`, 'climb', 'lane', 'home', steep(x, from, to, 0));
  // The road to the woods climbs over both terraces to come.
  const woodAt = second[0];
  put('wood-road', 'rural', 'home', steep(woodAt, upper, crest, 0));
  const kiln = { x: head - range(150, 185), y: range(105, 140) };
  const cement = { x: head - range(145, 180), y: -range(80, 115) };
  const farm = { x: foot + range(120, 160), y: range(75, 105) };
  const wood = { x: woodAt + range(-40, 20), y: crest + range(120, 150) };
  put('kiln', 'rural', 'out', wander(at(head, main), kiln, 12));
  put('cement', 'rural', 'out', wander(at(head, main), cement, 9));
  put('farm', 'rural', 'out', wander(at(foot, main), farm, 10));
  put('wood', 'rural', 'out', wander(at(woodAt, crest), wood, 16));
  put('away', 'rural', 'out', wander(at(foot, main), { x: foot + 400, y: -range(5, 50) }, -14));
  /** Two metres in a hundred along the stream, and a step from each street up to the next. */
  const height = (p: MapPoint) => {
    const off = p.y - bends(p.x) * follows(p.y);
    const down = Math.max(0, Math.min(1, (foot + 40 - p.x) / (foot + 40 - head)));
    const levels = off > 0 ? [main, terrace, upper, crest] : [-over, -slope, -brow];
    const steps = levels
      .slice(1)
      .reduce(
        (sum, level, i) =>
          sum + Math.max(0, Math.min(1, (Math.abs(off) - levels[i]!) / (level - levels[i]!))),
        0,
      );
    return 11 * down + 7 * steps;
  };
  return {
    ways,
    waters: [
      {
        key: 'river',
        kind: 'river',
        widthM,
        track: curve(1900, (t) => at(between(-950, 950, t), 0), 9),
      },
    ],
    centre: at(middle, main),
    outlying: { farm, wood, kiln, cement },
    height,
  };
}

const landforms: Readonly<Record<Landform, (rng: Random) => Layout>> = { plain, bend, valley };

/** The town as its land shapes it, with its gate to the side its road leaves by. */
export function layoutOf(landform: Landform, faces: Facing, rng: Random): Layout {
  const { range, sign } = drawn(rng);
  const mirror = sign();
  const angle =
    ({ east: 0, south: 1, west: 2, north: 3 }[faces] * Math.PI) / 2 + range(-0.06, 0.06);
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const turn = (p: MapPoint): MapPoint => ({
    x: p.x * c - p.y * mirror * s,
    y: p.x * s + p.y * mirror * c,
  });
  const back = (p: MapPoint): MapPoint => ({
    x: p.x * c + p.y * s,
    y: (p.y * c - p.x * s) * mirror,
  });
  const made = landforms[landform](rng);
  const turned = <T extends { readonly track: Track }>(one: T): T => ({
    ...one,
    track: new Track(one.track.points.map(turn)),
  });
  const { height } = made;
  return {
    ways: made.ways.map(turned),
    waters: made.waters.map(turned),
    centre: turn(made.centre),
    outlying: Object.fromEntries(
      OUTLYING.map((key) => [key, turn(made.outlying[key])]),
    ) as Layout['outlying'],
    ...(height === undefined ? {} : { height: (p: MapPoint) => height(back(p)) }),
  };
}
