import type { BufferGeometry } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Building, Style as Manner } from './buildings';
import { Sculpt } from './sculpt';
import { stream } from './shape';

/**
 * The building that stands on a lot until its model is delivered: the same footprint and storeys,
 * in the materials of the same winter town.
 */
const snow = '#eef3fb';
const timber = '#3a2a24';
const warm = '#ffc271';
/** Lamps behind curtains are not all alike. */
const glows = ['#ffc88a', '#ffb765', '#ffd9a8', '#ffca80', '#f7a95c', '#ffe3c0'];
const walls = [
  '#e6d9bf',
  '#d9b77c',
  '#c98f74',
  '#b9c2ad',
  '#a9b9c6',
  '#e9e4da',
  '#c9a68e',
  '#d8c7a0',
];
const bricks = ['#9a4a38', '#8a4032', '#a65a42', '#7d4a3c', '#b0705a'];
const stones = ['#b9b0a2', '#a7a5a3', '#c6bca8'];
const roofs = ['#7d4338', '#6d3a30', '#4d5560', '#5b4a44', '#84503f', '#3f4b57', '#59606a'];
const cloths = ['#b3262e', '#1f6b4a', '#24507e', '#c98a1b', '#7a2d55'];

type Shape = {
  w: number;
  d: number;
  floors: number;
  wall: string;
  roof: string;
  kind: 'gable' | 'front' | 'mansard' | 'flat' | 'stepped' | 'saw';
  timbered?: boolean;
  shop?: string;
  sides?: boolean;
  sign?: boolean;
  bay?: number;
  high?: number;
  bulbs?: boolean;
};

function bulbs(s: Sculpt, w: number, y: number, z: number, n: number) {
  const colors = ['#ffd27a', '#ff5a3c', '#ffd27a', '#5ee08a'];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    s.lathe(
      colors[i % 4]!,
      -w / 2 + w * t,
      y - 0.3 * Math.sin(t * Math.PI * 3) ** 2,
      z,
      0.09,
      0.05,
      0.16,
      4,
      {
        glow: 0.9,
      },
    );
  }
}

/** One wall of windows, drawn in the frame of a side: x along it, z out of it. */
function facade(
  s: Sculpt,
  width: number,
  style: Shape,
  from: number,
  rand: () => number,
  front: boolean,
) {
  const high = style.high ?? 3;
  const n = Math.max(1, Math.round((width - 1) / (style.bay ?? 2.3)));
  const step = (width - 0.8) / n;
  const trim = style.timbered ? timber : '#e9e2d2';
  for (let f = from; f < style.floors; f++) {
    const y = f * high + 0.95;
    for (let i = 0; i < n; i++) {
      const x = (i - (n - 1) / 2) * step,
        w = Math.min(1.15, step * 0.55),
        h = 1.55,
        cell = 0.04 + rand() * 0.95;
      s.box(trim, x, y - 0.14, 0.04, w + 0.34, h + 0.3, 0.1);
      s.box(glows[Math.floor(cell * 97) % glows.length]!, x, y, 0.09, w, h, 0.06, {
        glow: 1,
        cell,
      });
      s.box('#4a3a31', x, y, 0.14, 0.07, h, 0.05);
      s.box('#4a3a31', x, y + h * 0.58, 0.14, w, 0.07, 0.05);
      s.box(snow, x, y - 0.16, 0.16, w + 0.3, 0.09, 0.24);
      if (front && !style.timbered && rand() < 0.3)
        for (const side of [-1, 1])
          s.box('#2d5a4a', x + side * (w / 2 + 0.3), y, 0.08, 0.3, h, 0.07);
    }
    if (style.timbered) {
      s.box(timber, 0, f * high - 0.12, 0.05, width, 0.26, 0.14);
      for (let i = 0; i <= n; i++)
        s.box(timber, (i - n / 2) * step, f * high, 0.03, 0.2, high, 0.12);
    } else s.box('#ddd4c2', 0, f * high - 0.08, 0.05, width, 0.16, 0.14);
  }
}
function ground(s: Sculpt, style: Shape, rand: () => number) {
  const { w } = style;
  if (style.shop) {
    s.box('#33261f', 0, 0, 0.04, w - 0.3, 2.75, 0.14);
    const n = Math.max(2, Math.round(w / 3)),
      step = (w - 0.7) / n,
      door = Math.floor(rand() * n);
    for (let i = 0; i < n; i++) {
      const x = (i - (n - 1) / 2) * step;
      if (i === door) {
        s.box(style.shop, x, 0, 0.12, 1.1, 2.2, 0.08);
        s.box(warm, x, 0.9, 0.17, 0.72, 1.05, 0.05, { glow: 0.9 });
      } else {
        s.box(style.shop, x, 0, 0.13, step - 0.3, 0.55, 0.08);
        s.box('#ffce85', x, 0.6, 0.12, step - 0.4, 1.75, 0.07, { glow: 1 });
      }
    }
    // A striped awning with snow on its top edge.
    const strips = Math.max(5, Math.round(w / 0.7));
    for (let i = 0; i < strips; i++) {
      const x0 = -w / 2 + 0.2 + ((w - 0.4) * i) / strips,
        x1 = x0 + (w - 0.4) / strips;
      s.face(
        [
          [x0, 2.45, 1.25],
          [x1, 2.45, 1.25],
          [x1, 3.05, 0.12],
          [x0, 3.05, 0.12],
        ],
        i % 2 ? '#efe6d6' : style.shop,
      );
    }
    s.box(snow, 0, 3.02, 0.16, w - 0.3, 0.12, 0.3);
    s.box('#2a1d1a', 0, 3.1, 0.1, w * 0.72, 0.62, 0.16);
    if (style.sign) s.box('#ffd891', 0, 3.2, 0.15, w * 0.66, 0.42, 0.1, { glow: 0.35 });
    bulbs(s, w - 0.5, 2.5, 1.3, Math.round(w * 1.2));
  } else {
    const n = Math.max(1, Math.round((w - 1) / 2.4)),
      step = (w - 0.8) / n,
      door = Math.floor(n / 2);
    for (let i = 0; i < n; i++) {
      const x = (i - (n - 1) / 2) * step;
      if (i === door) {
        s.box('#e9e2d2', x, 0, 0.05, 1.5, 2.5, 0.12);
        s.box(cloths[Math.floor(rand() * 3)]!, x, 0.1, 0.12, 1.05, 2.1, 0.08);
        s.lathe('#2f6b3c', x, 1.35, 0.24, 0.3, 0.22, 0.12, 8);
        s.box('#8b857c', x, 0, 0.55, 1.7, 0.16, 0.8);
        s.box('#ffdf9c', x + 0.95, 2, 0.2, 0.2, 0.3, 0.2, { glow: 1 });
      } else {
        s.box('#e9e2d2', x, 0.8, 0.04, 1.45, 1.75, 0.1);
        s.box(warm, x, 0.92, 0.09, 1.1, 1.5, 0.06, { glow: 1, cell: 0.05 + rand() * 0.9 });
        s.box('#4a3a31', x, 0.92, 0.14, 0.07, 1.5, 0.05);
      }
    }
  }
}
function chimney(s: Sculpt, x: number, y: number, z: number, h = 1.7) {
  s.box('#7d4436', x, y, z, 0.8, h, 0.7);
  s.box(snow, x, y + h, z, 0.95, 0.16, 0.85);
  s.lathe('#b86a4b', x, y + h, z, 0.16, 0.14, 0.45, 6);
}
function roof(s: Sculpt, style: Shape, rand: () => number) {
  const { w, d } = style,
    y = style.floors * (style.high ?? 3);
  s.at();
  if (style.kind === 'flat') {
    s.box('#cfc6b4', 0, y, 0, w + 0.35, 0.45, d + 0.35);
    s.box(snow, 0, y + 0.45, 0, w - 0.3, 0.12, d - 0.3);
    for (let i = 0; i < 3; i++)
      s.box('#8d949c', (rand() - 0.5) * w * 0.6, y + 0.5, (rand() - 0.5) * d * 0.5, 1.8, 1.1, 1.5);
    return;
  }
  if (style.kind === 'mansard') {
    const h = 2.9,
      inset = 1.35;
    s.box('#e3dac8', 0, y - 0.1, 0, w + 0.5, 0.35, d + 0.5);
    s.lathe(style.roof, 0, y + 0.25, 0, 1, 1, 0.01, 4);
    const [a, b] = [w / 2 + 0.1, d / 2 + 0.1],
      [c, e] = [w / 2 - inset, d / 2 - inset];
    const [lo, hi] = [y + 0.25, y + h];
    s.face(
      [
        [-a, lo, b],
        [a, lo, b],
        [c, hi, e],
        [-c, hi, e],
      ],
      style.roof,
    );
    s.face(
      [
        [a, lo, -b],
        [-a, lo, -b],
        [-c, hi, -e],
        [c, hi, -e],
      ],
      style.roof,
    );
    s.face(
      [
        [a, lo, b],
        [a, lo, -b],
        [c, hi, -e],
        [c, hi, e],
      ],
      style.roof,
    );
    s.face(
      [
        [-a, lo, -b],
        [-a, lo, b],
        [-c, hi, e],
        [-c, hi, -e],
      ],
      style.roof,
    );
    s.box(snow, 0, hi, 0, c * 2 + 0.3, 0.28, e * 2 + 0.3);
    const n = Math.max(2, Math.round(w / 3.2));
    for (let i = 0; i < n; i++)
      for (const side of [1, -1]) {
        const x = ((i - (n - 1) / 2) * (w - 1.4)) / n;
        s.box('#e3dac8', x, y + 0.6, side * (d / 2 - 0.55), 1.4, 1.7, 1.1);
        s.box(warm, x, y + 0.85, side * (d / 2 + 0.02), 0.85, 1.15, 0.08, {
          glow: 1,
          cell: 0.1 + rand() * 0.85,
        });
        s.box(snow, x, y + 2.3, side * (d / 2 - 0.5), 1.65, 0.2, 1.35);
      }
    chimney(s, w * 0.3, hi, 0);
    chimney(s, -w * 0.32, hi, 0.5);
    return;
  }
  if (style.kind === 'saw') {
    const n = Math.max(2, Math.round(d / 5)),
      step = d / n;
    for (let i = 0; i < n; i++) {
      const z1 = d / 2 - i * step,
        z0 = z1 - step,
        [a, lo, hi] = [w / 2, y, y + 2.4];
      s.face(
        [
          [-a, lo, z1],
          [a, lo, z1],
          [a, hi, z0],
          [-a, hi, z0],
        ],
        '#dfe7f1',
      );
      s.face(
        [
          [a, lo, z0],
          [-a, lo, z0],
          [-a, hi, z0],
          [a, hi, z0],
        ],
        '#ffd59a',
        { glow: 0.55 },
      );
      s.face(
        [
          [a, lo, z1],
          [a, lo, z0],
          [a, hi, z0],
        ],
        style.wall,
      );
      s.face(
        [
          [-a, lo, z0],
          [-a, lo, z1],
          [-a, hi, z0],
        ],
        style.wall,
      );
    }
    return;
  }
  const turned = style.kind === 'front' || style.kind === 'stepped';
  const [rw, rd] = turned ? [d, w] : [w, d];
  const h = Math.min(rd * 0.46, 5.4);
  s.at(0, 0, 0, turned ? Math.PI / 2 : 0);
  s.gable(style.roof, style.wall, 0, y, 0, rw, h, rd, turned ? 0.2 : 0.4);
  // Snow lies on the upper part of both slopes and leaves the eaves bare, in uneven tongues.
  const slope = h / (rd / 2),
    n = Math.max(3, Math.round(rw / 1.7));
  for (const side of [1, -1])
    for (let i = 0; i < n; i++) {
      const x0 = -rw / 2 - 0.15 + ((rw + 0.3) * i) / n,
        x1 = x0 + (rw + 0.3) / n,
        reach = rd * (0.24 + rand() * 0.25),
        lift = 0.34;
      const a: [number, number, number] = [x0, y + h - reach * slope + lift, side * reach],
        b: [number, number, number] = [x1, y + h - reach * slope + lift, side * reach],
        c: [number, number, number] = [x1, y + h + lift, 0],
        e: [number, number, number] = [x0, y + h + lift, 0];
      s.face(side > 0 ? [a, b, c, e] : [b, a, e, c], snow);
      const under = (p: [number, number, number]): [number, number, number] => [
        p[0],
        p[1] - 0.18,
        p[2],
      ];
      s.face(side > 0 ? [under(a), under(b), b, a] : [under(b), under(a), a, b], '#cbd9ec');
    }
  s.at();
  if (style.kind === 'stepped') {
    const steps = 4;
    for (const side of [1, -1])
      for (let i = 0; i < steps; i++) {
        const sw = w * (1 - i / steps);
        s.box(style.wall, 0, y + (h * i) / steps, side * (d / 2 - 0.2), sw, h / steps + 0.45, 0.42);
        for (const e of [1, -1])
          s.box(
            snow,
            (e * (sw - w / steps / 2)) / 2,
            y + (h * (i + 1)) / steps + 0.45,
            side * (d / 2 - 0.2),
            w / steps / 2 + 0.1,
            0.14,
            0.52,
          );
      }
    s.at(0, y + h * 0.12, d / 2);
    s.box('#e9e2d2', 0, 0, 0.03, 1.2, 1.7, 0.1);
    s.box(warm, 0, 0.12, 0.08, 0.85, 1.4, 0.08, { glow: 1, cell: rand() });
  } else if (!turned && d > 8) {
    const dormers = Math.max(1, Math.round(w / 4.2));
    for (let i = 0; i < dormers; i++) {
      const x = ((i - (dormers - 1) / 2) * w) / dormers,
        z = d / 2 - 1.7;
      s.at(x, y + 0.55, z);
      s.box(style.wall, 0, 0, 0, 1.5, 1.6, 2);
      s.box(warm, 0, 0.35, 1, 0.85, 1.05, 0.1, { glow: 1, cell: 0.1 + rand() * 0.85 });
      s.at(x, y + 0.55, z, Math.PI / 2);
      s.gable(snow, style.wall, 0, 1.6, 0, 2.2, 0.8, 1.5, 0.22);
    }
  }
  s.at();
  chimney(s, w * 0.3, y + h * 0.55, turned ? -d * 0.2 : -d * 0.12, h * 0.6 + 0.7);
}

function house(s: Sculpt, style: Shape, rand: () => number) {
  const { w, d, floors } = style,
    h = floors * (style.high ?? 3);
  s.box('#8f8a82', 0, 0, 0, w + 0.1, 0.45, d + 0.1);
  s.box(style.wall, 0, 0, 0, w, h, d);
  s.at(0, 0, d / 2);
  ground(s, style, rand);
  facade(s, w, style, 1, rand, true);
  s.at(0, 0, -d / 2, Math.PI);
  facade(s, w, style, 0, rand, false);
  if (style.sides)
    for (const side of [1, -1]) {
      s.at((side * w) / 2, 0, 0, (side * Math.PI) / 2);
      facade(s, d, style, 0, rand, false);
    }
  s.at();
  if (style.bulbs) bulbs(s, w, h - 0.05, d / 2 + 0.45, Math.round(w * 1.3));
  roof(s, style, rand);
}

function spire(s: Sculpt, x: number, z: number, r: number, h: number, wall: string, cap: string) {
  s.box(wall, x, 0, z, r * 2, h, r * 2);
  for (const [dx, dz, yaw] of [
    [0, r, 0],
    [0, -r, Math.PI],
    [r, 0, Math.PI / 2],
    [-r, 0, -Math.PI / 2],
  ] as const) {
    s.at(x + dx, 0, z + dz, yaw);
    s.box('#fff0c4', 0, h - 3, 0.04, r * 0.95, r * 0.95, 0.1, { glow: 0.75 });
    s.box(warm, 0, h * 0.45, 0.04, 0.8, 2.6, 0.1, { glow: 0.8 });
    s.box('#e9e2d2', 0, h - 0.3, 0.1, r * 2 + 0.3, 0.4, 0.3);
  }
  s.at();
  s.lathe(cap, x, h, z, r * 1.5, 0, r * 4.4, 4, {}, Math.PI / 4);
  s.lathe(snow, x, h + r * 1.6, z, r * 0.98, 0, r * 2.9, 4, {}, Math.PI / 4);
  s.lathe('#ffd36b', x, h + r * 4.3, z, 0.22, 0, 1.3, 5, { glow: 0.8 });
}
function stack(s: Sculpt, x: number, z: number, h: number) {
  s.lathe('#8f4a3a', x, 0, z, 1.25, 0.8, h, 10);
  s.lathe('#d9d2c4', x, h - 1.4, z, 0.92, 0.9, 0.5, 10);
  s.lathe(snow, x, h, z, 0.9, 0.86, 0.15, 10);
}
function crates(s: Sculpt, x: number, z: number, n: number, color: string, rand: () => number) {
  for (let i = 0; i < n; i++)
    s.box(
      color,
      x + (i % 3) * 1.25,
      i > 4 ? 1.05 : 0,
      z + Math.floor((i % 6) / 3) * 1.25,
      1.05,
      0.9 + rand() * 0.2,
      1.05,
    );
}
/** A yard behind a fence, open to the street. */
function fence(s: Sculpt, w: number, d: number, color = '#6b4a36') {
  const bar = (x: number, z: number, l: number, turned: boolean) => {
    for (const y of [0.45, 0.95]) s.box(color, x, y, z, turned ? 0.07 : l, 0.1, turned ? l : 0.07);
    s.box(snow, x, 1.06, z, turned ? 0.12 : l, 0.07, turned ? l : 0.12);
    for (let i = 0; i <= Math.round(l / 2); i++) {
      const t = (i / Math.round(l / 2) - 0.5) * l;
      s.box(color, turned ? x : x + t, 0, turned ? z + t : z, 0.13, 1.2, 0.13);
    }
  };
  bar(0, -d / 2 + 0.1, w - 0.2, false);
  bar(-w / 2 + 0.1, 0, d - 0.2, true);
  bar(w / 2 - 0.1, 0, d - 0.2, true);
  for (const side of [1, -1]) bar(side * (w / 4 + 0.7), d / 2 - 0.1, w / 2 - 1.8, false);
}
function pine(s: Sculpt, x: number, z: number, h: number, lit = false) {
  const tiers = lit ? 7 : 4;
  s.lathe('#4b3629', x, 0, z, h * 0.04, h * 0.03, h * 0.2, 5);
  for (let i = 0; i < tiers; i++) {
    const r = h * (0.29 - (0.23 * i) / tiers),
      y = h * (0.11 + (0.72 * i) / tiers);
    s.lathe(i % 2 ? '#1d4a37' : '#235440', x, y, z, r, 0, h * 0.3, lit ? 14 : 8, {}, i);
    if (!lit) s.lathe('#dfe9f5', x, y + h * 0.1, z, r * 0.68, 0, h * 0.21, 8, {}, i + 0.3);
  }
  if (!lit) return;
  for (let i = 0; i < 210; i++) {
    const t = Math.sqrt(1 - i / 210),
      r = h * (0.045 + 0.225 * t),
      a = i * 2.39996;
    s.lathe(
      ['#ffd27a', '#ffd27a', '#ff5a40', '#ffe9b8', '#7fd0ff'][i % 5]!,
      x + Math.sin(a) * r,
      h * (0.95 - 0.8 * t),
      z + Math.cos(a) * r,
      0.17,
      0.08,
      0.27,
      5,
      { glow: 1 },
    );
  }
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2;
    s.at(x + Math.sin(a) * 0.35, h * 1.06 + Math.cos(a) * 0.35, z, 0, 0, -a);
    s.lathe('#fff0b8', 0, 0, 0, 0.32, 0, 1.1, 4, { glow: 1 });
  }
  s.at();
}

/** The tree on the square, and nothing of anybody's record. */
export function festiveTree(): BufferGeometry {
  const s = new Sculpt();
  pine(s, 0, 0, 15, true);
  s.lathe('#7c2f2a', 0, 0, 0, 1.6, 1.6, 0.7, 10);
  return s.build();
}
/** Land with nothing on it yet: a fence, snow and a board. */
export function emptyLot(w: number, d: number, style: Manner): BufferGeometry {
  const s = new Sculpt();
  if (style !== 'eu') {
    if (style === 'jp') {
      // A garden asleep: clipped pines, stones and a lantern under round caps of snow.
      s.lathe(snow, 0, 0, 0, Math.min(w, d) * 0.5, Math.min(w, d) * 0.36, 0.45, 14);
      for (let i = 0; i < 9; i++) {
        const a = i * 2.4,
          r = 1.2 + Math.sqrt(i) * 1.35,
          [x, z] = [Math.sin(a) * r, Math.cos(a) * r * 0.8];
        if (i % 3 === 0) pine(s, x, z, 2.6 + (i % 4) * 0.8);
        else {
          const k = 0.5 + (i % 4) * 0.22;
          s.lathe('#4d5257', x, 0.2, z, k, k * 0.7, k * 0.9, 7);
          s.lathe(snow, x, 0.2 + k * 0.8, z, k * 0.85, k * 0.3, k * 0.45, 9);
        }
      }
      s.lathe('#6d7174', 1.6, 0.3, 2.8, 0.2, 0.16, 1.1, 6);
      s.lathe('#ffd894', 1.6, 1.4, 2.8, 0.24, 0.24, 0.32, 6, { glow: 1 });
      s.lathe(snow, 1.6, 1.72, 2.8, 0.5, 0.12, 0.34, 8);
      return s.build();
    }
    // A walled yard: grain and washing dry here, or the snow lies deep.
    const [wall, cap] = style === 'cn' ? ['#e4e1da', '#33373c'] : ['#6d5140', '#f2f6fc'];
    s.box(
      style === 'cn' ? '#8c9091' : snow,
      0,
      0,
      0,
      w - 0.4,
      style === 'cn' ? 0.06 : 0.35,
      d - 0.4,
    );
    const side = (x: number, z: number, lw: number, ld: number) => {
      s.box(wall!, x, 0, z, lw, 1.5, ld);
      s.box(cap!, x, 1.5, z, lw + 0.2, 0.2, ld + 0.2);
    };
    side(0, -d / 2 + 0.2, w - 0.2, 0.26);
    for (const k of [-1, 1]) {
      side(k * (w / 2 - 0.2), 0, 0.26, d - 0.3);
      side(k * (w / 4 + 0.7), d / 2 - 0.2, w / 2 - 1.8, 0.26);
    }
    if (style === 'cn') {
      for (let i = 0; i < 6; i++) {
        const [x, z] = [((i % 3) - 1) * 3.2, i < 3 ? 1.6 : -1.4];
        s.lathe(['#a98a5c', '#8a5a40', '#b9a27a'][i % 3]!, x, 0.35, z, 0.75, 0.7, 0.08, 12);
        s.lathe('#7c5230', x, 0, z, 0.1, 0.1, 0.35, 5);
      }
      for (const x of [-w * 0.3, w * 0.3]) s.lathe('#8a7a52', x, 0, -d * 0.36, 0.05, 0.04, 2.6, 5);
      s.box('#8a7a52', 0, 2.5, -d * 0.36, w * 0.6, 0.06, 0.06);
      ['#24507e', '#e4e1da', '#a33b22', '#35526b'].forEach((color, i) =>
        s.box(color, (i - 1.5) * w * 0.14, 1.3, -d * 0.36, w * 0.11, 1.2, 0.04),
      );
      for (const x of [-1, 1]) s.lathe('#5b3f30', x * w * 0.38, 0, d * 0.3, 0.42, 0.34, 0.9, 9);
    }
    return s.build();
  }
  // Till then it is a kitchen garden under the snow.
  s.box(snow, 0, 0, 0, w - 0.3, 0.05, d - 0.3);
  const rows = Math.floor((d - 3) / 1.5);
  for (let i = 0; i < rows; i++) {
    const z = -d / 2 + 1.6 + i * 1.5;
    s.box('#6a5545', -0.6, 0.05, z, w - 4, 0.16, 0.8);
    s.box(i % 2 ? '#4f6b3f' : '#dfe8f2', -0.6, 0.21, z, w - 4.4, 0.1, 0.42);
  }
  fence(s, w, d);
  s.box('#6b4a36', w * 0.28, 0, d / 2 - 1.2, 0.12, 1.9, 0.12);
  s.box('#d9c9a4', w * 0.28, 1.2, d / 2 - 1.1, 1.5, 0.8, 0.08);
  s.box(snow, w * 0.28, 2, d / 2 - 1.1, 1.6, 0.1, 0.16);
  return s.build();
}

const signed: Record<string, string> = {
  noodles: '#b3262e',
  supermarket: '#1f6b4a',
  grocery: '#c98a1b',
  boutique: '#7a2d55',
  'furniture-shop': '#7c5230',
  'appliance-shop': '#24507e',
  barber: '#b3262e',
  'repair-shop': '#3f5a6b',
  canteen: '#a33b22',
  teahouse: '#2f6b4a',
  tavern: '#6b2430',
  tofu: '#d9cfb4',
  butcher: '#a33b22',
  tailor: '#24507e',
  'post-house': '#1c5779',
  'card-house': '#6b2430',
  inn: '#7c2f2a',
  bank: '#2a3a4a',
};

export function standIn(
  one: Building,
  variant: number,
): { geometry: BufferGeometry; height: number } {
  const rand = stream(one.id + '/' + variant);
  const s = new Sculpt();
  const any = <T>(list: readonly T[]) => list[Math.floor(rand() * list.length)]!;
  const abroad = /^(cn|jp)-/u.exec(one.id)?.[1];
  const { floors } = one,
    id = one.id.replace(/^(?:cn|jp)-/u, ''),
    w = one.w - 0.1,
    d = one.d - 0.1;
  const plain: Shape = {
    w,
    d: d - 2.7,
    floors,
    wall: any(
      abroad === 'cn'
        ? ['#e8e6e0', '#dedcd6']
        : abroad === 'jp'
          ? ['#5b4334', '#e3dccb', '#6d5140']
          : walls,
    ),
    roof: any(abroad ? ['#2f3338', '#3a3f44'] : roofs),
    kind: 'gable',
  };
  const back = () => s.at();
  const signs = signed[id];
  if (id === 'yard-garden' || id === 'playground') {
    fence(s, w, d);
    s.box('#8b8a8c', 0, 0.02, 0, 1.3, 0.05, d - 0.6);
    s.box('#8b8a8c', 0, 0.02, 0, w - 0.6, 0.05, 1.3);
    if (id === 'playground') {
      s.box('#b3262e', -w * 0.25, 0, -d * 0.2, 0.2, 2.6, 0.2);
      s.at(-w * 0.25, 1.2, 0, 0, 0.6);
      s.box('#c98a1b', 0, 0, 0, 0.8, 0.12, 3.6);
      s.at();
      for (const x of [1.4, 4.6]) s.box('#24507e', x, 0, d * 0.22, 0.14, 2.4, 0.14);
      s.box('#24507e', 3, 2.4, d * 0.22, 3.4, 0.14, 0.14);
    } else
      for (const [x, z] of [
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ] as const) {
        s.box('#6b4a36', x * w * 0.25, 0, z * d * 0.25, w * 0.3, 0.3, d * 0.28);
        s.box(snow, x * w * 0.25, 0.3, z * d * 0.25, w * 0.28, 0.08, d * 0.26);
        if ((x + z + variant) % 2 === 0) pine(s, x * w * 0.25, z * d * 0.25, 3 + rand());
      }
  } else if (id === 'garage-row') {
    s.box(any(bricks), 0, 0, 0, w - 0.4, 2.7, d - 0.6);
    s.box(snow, 0, 2.7, 0, w, 0.25, d - 0.2);
    for (let i = 0; i < 5; i++)
      s.box(cloths[(i + variant) % cloths.length]!, (i - 2) * 3.4, 0, d / 2 - 0.28, 2.6, 2.2, 0.1);
  } else if (id === 'church' || id === 'chapel') {
    const big = id === 'church';
    const [nw, nh] = big ? [w * 0.62, 11] : [w * 0.8, 5];
    s.box('#b9b0a2', 0, 0, -d * 0.06, nw, nh, d * 0.84);
    s.at(0, 0, -d * 0.06, Math.PI / 2);
    s.gable('#4a5561', '#b9b0a2', 0, nh, 0, d * 0.84, nw * 0.72, nw, 0.4);
    s.gable(snow, snow, 0, nh + nw * 0.3, 0, d * 0.82, nw * 0.47, nw * 0.6, 0);
    const n = big ? 6 : 3;
    for (const side of [1, -1])
      for (let i = 0; i < n; i++) {
        s.at(
          (side * nw) / 2,
          0,
          -d * 0.06 + ((i - (n - 1) / 2) * (d * 0.8)) / n,
          (side * Math.PI) / 2,
        );
        s.box(i % 2 ? '#ffb45e' : '#ff8f6b', 0, nh * 0.25, 0.05, 1.1, nh * 0.5, 0.1, { glow: 0.9 });
        if (big) {
          s.box('#a7a5a3', d * 0.066, 0, 1, 0.8, nh * 0.8, 2);
          s.box(snow, d * 0.066, nh * 0.8, 1, 0.9, 0.18, 2.1);
        }
      }
    back();
    spire(s, 0, d / 2 - (big ? 3.4 : 1.7), big ? 3 : 1.4, big ? 21 : 8, '#c1b8a9', '#42505c');
    s.box('#4a2f22', 0, 0, d / 2 - 0.35, big ? 2.2 : 1.2, big ? 3.6 : 2.3, 0.2);
    s.lathe('#ffb45e', 0, big ? 6 : 4, d / 2 - 0.5, big ? 1.5 : 0.6, big ? 1.5 : 0.6, 0.12, 12, {
      glow: 0.9,
    });
  } else if (id === 'market' || id === 'bus-station' || id === 'freight-station') {
    // An open hall: posts, a long roof, and what goes on beneath it.
    const high = 5;
    for (let i = 0; i <= 5; i++)
      for (const side of [1, -1])
        s.box('#35505a', (i / 5 - 0.5) * (w - 1), 0, side * (d / 2 - 1), 0.3, high, 0.3);
    s.gable('#41626b', '#c9d4d8', 0, high, 0, w, 3, d - 0.9, 0.3);
    s.gable(snow, snow, 0, high + 1.4, 0, w - 0.6, 1.95, d * 0.58, 0);
    bulbs(s, w, high - 0.1, d / 2 - 0.4, Math.round(w));
    s.box('#1e3038', 0, high - 0.2, d / 2 - 0.2, w * 0.5, 1.1, 0.2);
    s.box('#ffd891', 0, high, d / 2 - 0.08, w * 0.46, 0.7, 0.1, { glow: 0.5 });
    if (id === 'market')
      for (let i = 0; i < 12; i++) {
        const x = ((i % 6) / 5 - 0.5) * (w - 4),
          z = i < 6 ? 3.6 : -2.6,
          cloth = cloths[i % cloths.length]!;
        s.box('#7c5230', x, 0, z, 2.6, 0.9, 1.3);
        s.box(any(['#d98a2b', '#6f9a3c', '#c9423a', '#e6d9bf']), x, 0.9, z, 2.3, 0.28, 1);
        s.face(
          [
            [x - 1.5, 2.3, z + 1.3],
            [x + 1.5, 2.3, z + 1.3],
            [x + 1.5, 2.9, z - 0.8],
            [x - 1.5, 2.9, z - 0.8],
          ],
          cloth,
        );
        s.lathe('#ffe2a0', x, 2, z, 0.16, 0.12, 0.25, 6, { glow: 1 });
      }
    else {
      s.box('#d9c9a4', 0, 0, -d / 2 + 3, w - 3, 3.6, 4);
      s.at(0, 0, -d / 2 + 5);
      facade(s, w - 3, { ...plain, floors: 1 }, 0, rand, false);
      back();
      if (id === 'freight-station') crates(s, -w / 3, 1, 9, '#9a6a3c', rand);
      else for (let i = 0; i < 4; i++) s.box('#7c5230', (i - 1.5) * 5, 0, 4.5, 2.4, 0.5, 0.6);
    }
  } else if (
    [
      'factory-a',
      'factory-b',
      'depot',
      'textile',
      'cement',
      'brickworks',
      'warehouse',
      'power',
      'waterworks',
      'transport',
    ].includes(id)
  ) {
    const body: Shape = {
      ...plain,
      w: w * 0.74,
      d: d * 0.7,
      floors: Math.max(1, floors - 1),
      high: 3.8,
      wall: any(bricks),
      kind:
        id === 'textile' || id === 'warehouse' || id === 'factory-a'
          ? 'saw'
          : id === 'power'
            ? 'flat'
            : 'gable',
      roof: '#4d5560',
      sides: true,
      bay: 3,
    };
    s.box(body.wall, -w * 0.11, 0, -d * 0.1, body.w, body.floors * 3.8, body.d);
    for (const [x, z, yaw, l] of [
      [-w * 0.11, -d * 0.1 + body.d / 2, 0, body.w],
      [-w * 0.11, -d * 0.1 - body.d / 2, Math.PI, body.w],
      [-w * 0.11 - body.w / 2, -d * 0.1, -Math.PI / 2, body.d],
      [-w * 0.11 + body.w / 2, -d * 0.1, Math.PI / 2, body.d],
    ] as const) {
      s.at(x, 0, z, yaw);
      facade(s, l, body, 0, rand, false);
    }
    const y = body.floors * 3.8;
    s.at(-w * 0.11, 0, -d * 0.1);
    if (body.kind === 'saw') {
      const n = 3,
        step = body.d / n;
      for (let i = 0; i < n; i++) {
        const z1 = body.d / 2 - i * step,
          z0 = z1 - step,
          a = body.w / 2;
        s.face(
          [
            [-a, y, z1],
            [a, y, z1],
            [a, y + 2.4, z0],
            [-a, y + 2.4, z0],
          ],
          '#e2eaf4',
        );
        s.face(
          [
            [a, y, z0],
            [-a, y, z0],
            [-a, y + 2.4, z0],
            [a, y + 2.4, z0],
          ],
          '#ffd59a',
          { glow: 0.6 },
        );
        s.face(
          [
            [a, y, z1],
            [a, y, z0],
            [a, y + 2.4, z0],
          ],
          body.wall,
        );
        s.face(
          [
            [-a, y, z0],
            [-a, y, z1],
            [-a, y + 2.4, z0],
          ],
          body.wall,
        );
      }
    } else {
      s.gable('#4d5560', body.wall, 0, y, 0, body.w, 2.6, body.d, 0.3);
      s.gable(snow, snow, 0, y + 0.9, 0, body.w - 0.5, 2, body.d * 0.68, 0);
    }
    back();
    if (id === 'cement')
      for (let i = 0; i < 3; i++) {
        s.lathe('#b8bcc0', w * 0.36, 0, (i - 1) * 6, 2.3, 2.3, 11, 14);
        s.lathe(snow, w * 0.36, 11, (i - 1) * 6, 2.4, 0.3, 1.5, 14);
      }
    else if (id === 'transport')
      for (let i = 0; i < 3; i++) {
        s.box(['#24507e', '#b3262e', '#c98a1b'][i]!, w * 0.36, 0.5, (i - 1) * 5, 2.4, 2.4, 4.2);
        s.box(snow, w * 0.36, 2.9, (i - 1) * 5, 2.4, 0.14, 4.2);
      }
    else if (id === 'power')
      for (let i = 0; i < 3; i++) {
        s.box('#6d7b84', w * 0.36, 0, (i - 1) * 5, 2.2, 2.6, 2.2);
        for (const k of [-0.6, 0, 0.6])
          s.lathe('#c8a46b', w * 0.36 + k, 2.6, (i - 1) * 5, 0.14, 0.1, 1.3, 6);
      }
    else {
      stack(s, w * 0.37, -d * 0.25, 17);
      crates(s, w * 0.28, d * 0.12, 9, id === 'brickworks' ? '#a65a42' : '#9a6a3c', rand);
    }
  } else if (['farm', 'farmhouse', 'barn', 'home-2', 'greenhouse'].includes(id)) {
    if (id === 'greenhouse') {
      s.box('#d6e6e4', 0, 0, 0, w - 1, 2, d - 1, { glow: 0.22 });
      s.gable('#e6f0f2', '#d6e6e4', 0, 2, 0, w - 1, 2.2, d - 1, 0.1);
      for (let i = 0; i <= 8; i++)
        s.box('#f3f5f2', (i / 8 - 0.5) * (w - 1), 0, 0, 0.14, 2.1, d - 0.9);
    } else {
      const [bw, bd] = id === 'barn' ? [w - 1, d - 1.4] : [w * 0.55, d * 0.42];
      const red = any(['#8c3230', '#7d4a34', '#8f5a3a']);
      s.at(0, 0, id === 'barn' ? 0 : -d * 0.24);
      s.box(red, 0, 0, 0, bw, 4, bd);
      s.gable('#4d5560', red, 0, 4, 0, bw, 3, bd);
      s.gable(snow, snow, 0, 5, 0, bw - 0.4, 2.35, bd * 0.68, 0);
      s.box('#e9e2d2', 0, 0, bd / 2, 3, 3.2, 0.12);
      s.box(red, 0, 0.15, bd / 2 + 0.05, 2.7, 2.9, 0.12);
      s.box(warm, 0, 4.3, bd / 2 + 0.02, 0.9, 0.9, 0.12, { glow: 0.9 });
      back();
      if (id !== 'barn') {
        fence(s, w, d);
        s.at(id.startsWith('farm') ? w * 0.26 : -w * 0.2, 0, d * 0.2);
        house(
          s,
          {
            ...plain,
            w: id.startsWith('farm') ? 9 : 7.5,
            d: id.startsWith('farm') ? 7.5 : 5.5,
            floors: 2,
            sides: true,
          },
          rand,
        );
        back();
        if (id.startsWith('farm')) {
          s.lathe('#b8bcc0', -w * 0.36, 0, -d * 0.1, 1.9, 1.9, 8, 12);
          s.lathe('#8c3230', -w * 0.36, 8, -d * 0.1, 2, 0, 1.9, 12);
          for (let i = 0; i < 5; i++)
            s.lathe('#c9a45c', -w * 0.3 + i * 1.7, 0, d * 0.25, 0.8, 0.8, 1.3, 9);
        }
      }
    }
  } else if (id === 'woodlot' || id === 'carpentry' || id === 'sand-yard' || id === 'fishpond') {
    fence(s, w, d);
    s.at(-w * 0.2, 0, -d * 0.2);
    house(
      s,
      { ...plain, w: w * 0.42, d: d * 0.4, floors: 1, wall: '#8a5f3f', sides: true, bulbs: true },
      rand,
    );
    back();
    if (id === 'fishpond') {
      s.lathe('#2f5f7d', w * 0.14, 0.05, d * 0.14, w * 0.3, w * 0.3, 0.05, 18);
      s.lathe('#a9c8dc', w * 0.2, 0.1, d * 0.1, w * 0.13, w * 0.12, 0.05, 9);
      s.box('#7c5230', w * 0.14, 0.15, d * 0.32, 1.6, 0.2, 6);
    } else if (id === 'sand-yard')
      for (let i = 0; i < 3; i++) {
        s.lathe('#c9a45c', (i - 0.6) * 6.5, 0, d * 0.18, 3, 0, 3.2, 10);
        s.lathe(snow, (i - 0.6) * 6.5, 1.9, d * 0.18, 1.25, 0, 1.4, 10);
      }
    else
      for (let i = 0; i < 9; i++) {
        const row = i < 4 ? 0 : i < 7 ? 1 : 2,
          k = i < 4 ? i : i < 7 ? i - 3.5 : i - 6;
        s.at(w * 0.2, 0.45 + row * 0.78, d * 0.05 + k * 0.92, 0, 0, Math.PI / 2);
        s.lathe('#8a5f3f', 0, -4, 0, 0.45, 0.45, 8, 8);
      }
  } else if (id === 'worksite') {
    fence(s, w, d, '#b0702a');
    s.box('#9a5a44', 0, 0, 0, w * 0.6, 3 + variant * 2.4, d * 0.55);
    for (let f = 0; f < 2 + variant; f++) {
      s.box('#b98a54', 0, 2.6 * (f + 1), 0, w * 0.76, 0.14, d * 0.74);
      for (const x of [-1, 0, 1])
        for (const z of [-1, 1])
          s.box('#8d949c', x * w * 0.37, 2.6 * f, z * d * 0.36, 0.12, 2.7, 0.12);
    }
    s.box('#d9a11f', w * 0.38, 0, -d * 0.3, 0.7, 17, 0.7);
    s.box('#d9a11f', w * 0.05, 16.4, -d * 0.3, 15, 0.6, 0.6);
    s.lathe('#ff5a3c', w * 0.38, 17, -d * 0.3, 0.2, 0.1, 0.4, 6, { glow: 1 });
  } else if (id === 'water-tower' || id === 'city-gate') {
    if (id === 'city-gate') {
      for (const side of [1, -1]) spire(s, side * (w / 2 - 2.4), 0, 2.2, 11, '#a7a5a3', '#7a3328');
      s.box('#a7a5a3', 0, 5, 0, w - 8, 4.4, 4);
      for (let i = 0; i < 5; i++) s.box('#a7a5a3', (i - 2) * 2.4, 9.4, 0, 1.3, 1, 4.1);
      bulbs(s, w - 9, 5, 2.2, 14);
    } else {
      s.lathe('#8a4032', 0, 0, 0, 3.2, 2.7, 13, 12);
      s.lathe('#9a4a38', 0, 13, 0, 4.4, 4.4, 5, 12);
      s.lathe('#4d5560', 0, 18, 0, 4.8, 0, 4, 12);
      s.lathe(snow, 0, 19.3, 0, 3.3, 0, 2.9, 12);
      for (let i = 0; i < 6; i++)
        s.at(0, 0, 0, (i * Math.PI) / 3).box(warm, 0, 14.6, 4.3, 0.9, 1.6, 0.2, { glow: 0.8 });
    }
  } else if (one.role === 'block' && one.d >= 30) {
    // A whole block around its yard: four rows in different colours.
    const deep = 9;
    for (const [x, z, yaw, l] of [
      [0, d / 2 - deep / 2, 0, w],
      [0, -d / 2 + deep / 2, Math.PI, w],
      [w / 2 - deep / 2, 0, Math.PI / 2, d - deep * 2],
      [-w / 2 + deep / 2, 0, -Math.PI / 2, d - deep * 2],
    ] as const) {
      const parts = Math.max(1, Math.round(l / 10));
      for (let i = 0; i < parts; i++) {
        const t = ((i - (parts - 1) / 2) * l) / parts;
        const wall = any([...walls, ...bricks]);
        const f = floors - (rand() < 0.4 ? 1 : 0),
          h = f * 3;
        const px = x + t * Math.cos(yaw),
          pz = z - t * Math.sin(yaw);
        const style: Shape = {
          ...plain,
          w: l / parts - 0.05,
          d: deep,
          floors: f,
          wall,
          roof: any(abroad ? ['#2f3338', '#3a3f44'] : roofs),
        };
        s.at(px, 0, pz, yaw);
        s.box(wall, 0, 0, 0, style.w, h, deep);
        s.gable(style.roof, wall, 0, h, 0, style.w, 3.4, deep, 0.25);
        s.gable(snow, snow, 0, h + 1.35, 0, style.w - 0.3, 2.3, deep * 0.66, 0);
        for (const side of [1, -1]) {
          s.at(
            px + (Math.sin(yaw) * side * deep) / 2,
            0,
            pz + (Math.cos(yaw) * side * deep) / 2,
            yaw + (side < 0 ? Math.PI : 0),
          );
          if (side > 0) ground(s, rand() < 0.5 ? { ...style, shop: any(cloths) } : style, rand);
          facade(s, style.w, style, side > 0 ? 1 : 0, rand, side > 0);
        }
      }
    }
    back();
    pine(s, 0, 0, 7);
    pine(s, 4, 2.5, 5);
  } else {
    const row = one.role === 'row';
    const tall = floors >= 5;
    const shop =
      signs ??
      (id === 'row-c' ||
      ['cafe', 'bakery', 'flower-book', 'arcade', 'department-store'].includes(id) ||
      one.role === 'corner'
        ? any(cloths)
        : undefined);
    const wall =
      id === 'row-b' || id === 'fire-station'
        ? any(bricks)
        : id === 'row-d'
          ? any(['#c9715a', '#d9a441', '#6f94a8', '#8aa381', '#b8687a', '#e0d2b0'])
          : id === 'office-b' || id === 'parking' || id === 'apartment-b'
            ? any(['#8d98a3', '#a7a5a3', '#b5a48e'])
            : one.role === 'landmark' || id === 'bank' || id === 'town-hall' || id === 'office-a'
              ? any(stones)
              : any(
                  abroad === 'cn'
                    ? ['#e8e6e0', '#dedcd6']
                    : abroad === 'jp'
                      ? ['#5b4334', '#e3dccb', '#6d5140']
                      : walls,
                );
    const kind: Shape['kind'] =
      id === 'row-b'
        ? 'stepped'
        : id === 'office-b' ||
            id === 'apartment-b' ||
            id === 'parking' ||
            id === 'gym' ||
            id === 'supermarket'
          ? 'flat'
          : tall || one.role === 'corner' || id === 'hotel-grand' || id === 'inn'
            ? 'mansard'
            : id === 'row-d' || (row && rand() < 0.3)
              ? 'front'
              : 'gable';
    const yard = one.role === 'house',
      small = one.role === 'yard';
    const style: Shape = {
      w: yard ? w - 2.4 : w - (row ? 0 : 0.5),
      high: id === 'yard-shed' ? 2.4 : 3,
      d: d - (yard ? 3.6 : small ? 1 : 2.7),
      floors,
      wall,
      roof: any(abroad ? ['#2f3338', '#3a3f44'] : roofs),
      kind,
      sides: !row,
      timbered:
        id === 'row-a' || (id === 'cafe' && variant === 0) || (id === 'home-1' && variant === 1),
      bulbs: row ? rand() < 0.6 : rand() < 0.4,
      sign: true,
      ...(shop ? { shop } : {}),
    };
    if (yard) fence(s, w, d);
    s.at(0, 0, yard ? -0.4 : -0.9);
    // The body keeps clear of the lot's edge by the depth of its awning and steps.
    const body = new Sculpt();
    house(body, style, rand);
    return placed(body, yard ? -0.4 : -0.55, s, id, one, d);
  }
  const height = s.top;
  return { geometry: s.build(), height };
}

/** Moves a finished body back on its lot and gives the civic ones their tower. */
function placed(body: Sculpt, z: number, yard: Sculpt, id: string, one: Building, d: number) {
  if (id === 'town-hall') spire(body, 0, d / 2 - 4.2, 2.2, 15, '#c6bca8', '#3f6b5c');
  if (id === 'railway-station' || id === 'fire-station')
    spire(body, one.w * 0.3, 0, 2, 13, '#b9b0a2', '#4a5561');
  if (one.role === 'corner' && one.id === 'corner-a') {
    body.lathe('#d8c7a0', one.w / 2 - 2.2, 0, d / 2 - 3.6, 2, 2, one.floors * 3 + 1.5, 8);
    body.lathe('#3f6b5c', one.w / 2 - 2.2, one.floors * 3 + 1.5, d / 2 - 3.6, 2.4, 0, 4.6, 8);
    body.lathe(snow, one.w / 2 - 2.2, one.floors * 3 + 3.2, d / 2 - 3.6, 1.55, 0, 3, 8);
  }
  const geometry = body.build().translate(0, 0, z);
  const fenceTop = yard.top;
  if (fenceTop === 0) return { geometry, height: body.top };
  return { geometry: join([geometry, yard.build()]), height: body.top };
}

function join(parts: BufferGeometry[]): BufferGeometry {
  const merged = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  merged.computeBoundingSphere();
  return merged;
}
