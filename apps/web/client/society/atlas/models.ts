import type { AtlasSite } from '@aivilization/observability';
import type { Miniatures } from './geometry';
import { seed } from './layout';

const snow = '#fffaff',
  wood = '#5a3430',
  warm = '#ffcd68',
  cream = '#fff0d3',
  fir = '#135753',
  brick = '#ae4731';
const facades = [
  '#e58757',
  '#e4b361',
  '#ce5440',
  '#91beb8',
  '#f6d899',
  '#f6afb0',
  '#a8bbd7',
  '#98b899',
];
const roofs = ['#952d22', '#254861', '#864334', '#1e6063', '#904756'];

export function pine(m: Miniatures, x: number, z: number, h: number, festive = false) {
  m.part('post', wood, x, h * 0.17, z, h * 0.075, h * 0.34, h * 0.075);
  for (let i = 0; i < 3; i++) {
    const w = h * (0.56 - i * 0.115),
      y = h * (0.38 + i * 0.19);
    m.part('cone', i % 2 ? fir : '#1d6158', x, y, z, w, h * 0.49, w);
    m.part('cone', snow, x, y + h * 0.065, z, w * 0.87, h * 0.43, w * 0.87);
    if (festive)
      for (let j = 0; j < 15; j++) {
        const a = (j * 2 * Math.PI) / 15;
        m.part(
          'post',
          [warm, '#fb3626', '#ffc326'][j % 3]!,
          x + Math.cos(a) * w * 0.49,
          y - h * 0.215,
          z + Math.sin(a) * w * 0.49,
          0.29,
          0.32,
          0.29,
        );
      }
  }
  if (festive) {
    for (const angle of [0, Math.PI / 4]) m.box('#ffbb12', x, h * 1.07, z, 0.77, 0.77, 0.32, angle);
    for (let i = 0; i < 6; i++) {
      const px = x + Math.sin(i) * 1.9,
        pz = z + Math.cos(i) * 1.9;
      m.box(i % 2 ? '#f03225' : fir, px, 0.4, pz, 0.88, 0.78, 0.84);
      m.box(warm, px, 0.4, pz, 0.17, 0.8, 0.86);
    }
  }
}

function roof(m: Miniatures, x: number, y: number, z: number, w: number, d: number, color: string) {
  const slope = Math.atan(0.69),
    width = w / 2 + 0.43;
  // The triangular end walls sit under the eaves.
  for (let i = 0; i < 10; i++)
    m.box(cream, x, y + (i + 0.5) * w * 0.034, z, w * (1 - i / 10), w * 0.035, d);
  for (const side of [-1, 1]) {
    const cx = x + (side * width) / 2,
      cy = y + width * 0.31;
    m.box(color, cx, cy, z, width / Math.cos(slope) + 0.19, 0.36, d + 0.68, -side * slope);
    m.box(snow, cx, cy + 0.23, z, width / Math.cos(slope) + 0.05, 0.19, d + 0.53, -side * slope);
    if (w > 4.8 && side === 1) {
      m.box(color, cx, cy + 0.35, z + 0.48, 1.18, 0.16, 1.34, -slope);
      m.box('#7393ac', cx, cy + 0.45, z + 0.48, 0.99, 0.14, 1.1, -slope);
      m.box(cream, cx, cy + 0.54, z + 0.48, 0.95, 0.07, 0.08, -slope);
    }
  }
  m.box(color, x, y + width * 0.687, z, 0.24, 0.25, d + 0.7);
  m.box(wood, x, y + 0.52, z + d / 2 + 0.03, 0.14, 1.13, 0.14);
  m.box(wood, x, y + 0.31, z + d / 2 + 0.03, w * 0.76, 0.11, 0.13);
}

function clockTower(m: Miniatures, y: number) {
  m.box('#d17446', 0, y + 1.2, 0, 2.5, 4, 2.5);
  for (const h of [0.02, 2.98]) m.box(cream, 0, y + h, 0, 2.85, 0.28, 2.85);
  for (const [r, color, offset] of [
    [1.98, wood, 0],
    [1.72, cream, 0.07],
  ] as const)
    m.part('post', color, 0, y + 1.54, 1.26 + offset, r, 0.12, r, 0, 0, Math.PI / 2);
  m.box(wood, 0, y + 1.84, 1.43, 0.12, 0.72, 0.1);
  m.box(wood, 0.24, y + 1.54, 1.43, 0.58, 0.11, 0.1);
  m.part('gable', fir, 0, y + 4.68, 0, 3.38, 3.15, 3.38);
  m.part('gable', snow, 0, y + 4.98, 0, 3.2, 3.02, 3.2);
  m.part('post', wood, 0, y + 6.65, 0, 0.1, 1.23, 0.1);
  m.box('#e63827', 0.55, y + 6.99, 0, 1.1, 0.55, 0.11);
}

function chalet(m: Miniatures, site: AtlasSite) {
  const n = seed(site.id);
  const hall = /政府|市政|town hall/i.test(site.name);
  const school = site.kind === 'education',
    clinic = site.kind === 'healthcare',
    factory = site.kind === 'production';
  const shop = ['food', 'market'].includes(site.kind);
  const w = hall || school ? 6.1 : factory ? 5.5 : 4.4 + (n % 5) * 0.28,
    d = factory ? 4.6 : 4;
  const h = hall ? 5.1 : school ? 4.8 : factory ? 3.25 : shop ? 3 + (n % 2) * 1.48 : 3.74 + (n % 3);
  const color = hall
    ? '#e18c5d'
    : clinic
      ? '#f8ebcf'
      : factory
        ? '#bd674c'
        : facades[n % facades.length]!;
  const trim = roofs[(n >>> 4) % roofs.length]!;
  m.box(color, 0, h / 2, 0, w, h, d);
  m.box('#8a7a71', 0, 0.26, 0, w + 0.2, 0.46, d + 0.2);
  for (const side of [-1, 1]) {
    m.box(cream, side * (w / 2 - 0.09), h / 2, d / 2, 0.22, h, 0.18);
    for (const y of h > 4 ? [1.3, 3.19] : [1.38]) {
      const light = (n + side) % 3 === 0 ? '#56809a' : warm;
      const x = side * w * 0.31;
      m.box(trim, x, y, d / 2, 1.19, 1.39, 0.18);
      m.box(light, x, y, d / 2 + 0.08, 0.82, 1.02, 0.06);
      m.box(wood, x, y, d / 2 + 0.13, 0.075, 1.03, 0.06);
      m.box(cream, x, y - 0.63, d / 2 + 0.14, 1.28, 0.11, 0.35);
      for (const z of [-1, 0.99]) {
        m.box(wood, (side * w) / 2, y, z, 0.19, 1.32, 1.05);
        m.box(light, side * (w / 2 + 0.06), y, z, 0.11, 1.03, 0.78);
        m.box(cream, side * (w / 2 + 0.09), y - 0.56, z, 0.23, 0.11, 1.19);
      }
    }
  }
  m.box(wood, 0, 1, d / 2 + 0.03, 1.12, 2.15, 0.25);
  m.box(trim, 0, 1, d / 2 + 0.17, 0.91, 1.91, 0.08);
  m.box(warm, 0, 1.45, d / 2 + 0.21, 0.58, 0.55, 0.09);
  m.box(cream, 0, h - 0.08, 0, w + 0.22, 0.23, d + 0.25);
  if (h > 4) m.box(cream, 0, 2.3, 0, w + 0.11, 0.14, d + 0.17);
  roof(m, 0, h, 0, w, d, trim);
  if (hall) clockTower(m, h + 1.52);
  else if (factory) {
    const tall = 5.7 + (n % 4);
    m.part('post', brick, -2, tall / 2, -1.55, 0.92, tall, 0.92);
    for (const dh of [0, 0.64]) m.part('post', cream, -2, tall - dh, -1.55, 1, 0.25, 1);
    m.part('post', wood, -2, tall + 0.14, -1.55, 0.72, 0.06, 0.72);
    m.box('#66584f', 0, h - 0.51, d / 2 + 0.04, w, 0.22, 0.17);
    for (let j = -1; j <= 1; j++)
      m.box('#fee5ac', j * 0.63, h - 0.55, d / 2 + 0.19, 0.4, 0.3, 0.07);
    for (let i = 0; i < 3; i++) m.box('#b98249', 3.17, 0.54, i - 1, 0.81, 1, 0.9);
  } else {
    m.box(brick, 1.2, h + 1.13, -0.96, 0.76, 2.46, 0.7);
    m.box(snow, 1.2, h + 2.37, -0.96, 0.89, 0.22, 0.82);
  }
  if (site.kind === 'residence') {
    const rail = h > 4 ? 2.65 : 2.45;
    m.box(wood, 0, rail - 0.22, 2.34, w * 0.94, 0.16, 0.76);
    m.box(wood, 0, rail + 0.33, 2.69, w * 0.94, 0.11, 0.14);
    for (let j = -6; j <= 6; j++) m.box(wood, j * w * 0.071, rail, 2.68, 0.084, 0.68, 0.1);
    for (const side of [-1, 1]) m.box(fir, side * 1.19, rail + 0.34, 2.79, 0.73, 0.33, 0.28);
  }
  if (shop) {
    for (let i = 0; i < 11; i++)
      m.box(
        i % 2 ? cream : n % 2 ? '#ce2729' : fir,
        ((i - 5) * w) / 11,
        2.15,
        d / 2 + 0.46,
        w / 11 + 0.005,
        0.22,
        1.14,
        0,
        0,
        0.35,
      );
  } else if (clinic) {
    for (const a of [0, Math.PI / 2])
      m.box('#dd1b2b', 0, h + 0.55, d / 2 + 0.2, 0.38, 1.35, 0.17, a);
  } else if (school || hall) {
    for (const x of [-1.18, 1.18]) m.part('post', cream, x, 1.24, 2.53, 0.31, 2.5, 0.31);
    m.box(trim, 0, 2.53, 2.48, 3.4, 0.23, 1.32);
    m.box(snow, 0, 2.7, 2.48, 3.46, 0.15, 1.38);
  }
  return h + (hall ? 8 : 2.2);
}

function mill(m: Miniatures) {
  m.part('post', '#f4ddbb', 0, 2.85, 0, 4.47, 5.7, 4.47);
  m.part('cone', brick, 0, 7.02, 0, 5.55, 3.48, 5.55);
  m.part('cone', snow, 0, 7.35, 0, 5.12, 3.2, 5.12);
  m.box(wood, 0, 1.1, 2.19, 1.04, 2.05, 0.2);
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + 0.55;
    m.box(wood, Math.cos(a) * 1.83, 5 + Math.sin(a) * 1.83, 2.64, 3.8, 0.18, 0.14, a);
    m.box('#ffdf91', Math.cos(a) * 2.42, 5 + Math.sin(a) * 2.42, 2.76, 2.13, 0.69, 0.12, a);
  }
  m.part('post', brick, 0, 5, 2.81, 0.72, 0.4, 0.72, 0, 0, Math.PI / 2);
  return 9;
}

function market(m: Miniatures) {
  for (const side of [-1, 1])
    for (const row of [-1, 1]) {
      const x = side * 1.83,
        z = row * 1.6;
      m.box(wood, x, 0.61, z, 2.89, 1.2, 1.7);
      for (const end of [-1, 1]) m.box(wood, x + end * 1.26, 1.39, z, 0.14, 2.78, 0.14);
      for (let i = -3; i <= 3; i++)
        m.box(
          i % 2 ? cream : side === row ? fir : brick,
          x + 0.45 * i,
          2.74,
          z,
          0.45,
          0.18,
          2.64,
          0,
          0,
          0.33,
        );
      for (let i = -2; i <= 2; i++)
        m.box(i % 2 ? '#f99723' : '#87aa3e', x + 0.48 * i, 1.3, z + 0.55, 0.41, 0.31, 0.57);
    }
  return 3.25;
}

// Per-address model entry point. A model returns its label height, in local metres.
export type BuildingModel = (m: Miniatures, site: AtlasSite) => number;
const models = new Map<string, BuildingModel>([
  ['place:county-market', market],
  ['place:county-mill', mill],
  [
    'place:county-gate',
    (m) => {
      pine(m, 0, 0, 8, true);
      return 9;
    },
  ],
]);
export function buildSite(m: Miniatures, site: AtlasSite, overrides = models) {
  return (overrides.get(site.id) ?? chalet)(m, site);
}
