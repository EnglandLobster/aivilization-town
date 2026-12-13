import type { AtlasSite } from '@aivilization/observability';
import {
  type Miniatures,
  walls,
  door,
  windowPane,
  sidePanes,
  roof,
  terrace,
  mansard,
  garland,
  bench,
  clock,
  flag,
  disc,
  wood,
  cream,
  slate,
  brick,
  red,
  gold,
  fir,
  snow,
  blue,
  sides,
} from './architecture';

function colonnade(m: Miniatures, w: number, h: number, z: number) {
  for (let i = 0; i < 4; i++) {
    const x = ((i - 1.5) * w) / 3;
    m.part('post', cream, x, h / 2, z, 0.43, h, 0.43);
    for (const y of [0.49, h - 0.18]) m.box('#f7f0da', x, y, z, 0.65, 0.32, 0.66);
  }
  m.box(cream, 0, h, z - 0.36, w + 1.17, 0.33, 1.64);
  m.part('ridge', '#c49a63', 0, h + 0.81, z - 0.36, w + 1.16, 1.29, 1.55);
  for (const s of sides)
    m.box(
      cream,
      (s * (w + 1.16)) / 4,
      h + 0.87,
      z + 0.44,
      Math.hypot((w + 1.16) / 2, 1.29) + 0.16,
      0.19,
      0.24,
      -s * Math.atan2(1.29, (w + 1.16) / 2),
    );
}

export function townHall(m: Miniatures, site: AtlasSite) {
  walls(m, '#cb6950', 0, 0.96, 6.61, 4.86, 3.92);
  mansard(m, 0, 4.88, -1.02, 6.63, 3.95, 1.69, fir);
  for (const x of [-2.51, 2.51])
    for (const y of [1.45, 3.69]) windowPane(m, x, y, 0.96, 0.84, 1.42, wood);
  for (const y of [1.45, 3.69]) sidePanes(m, 3.3, -1.02, y, 3);
  door(m, 0, 1, fir, 1.69);
  colonnade(m, 3.13, 3.14, 1.99);
  m.sign(site.name, 0, 3.23, 2.51, 4.29, 0.71, fir);
  for (let i = 0; i < 3; i++)
    m.box('#c3b8a4', 0, 0.13 + i * 0.12, 2.35 - i * 0.23, 4.76 - i * 0.23, 0.19, 0.88);
  garland(m, 0, 2.88, 2.68, 4.11);
  m.box('#c0563e', 0, 6.35, 0.24, 2.49, 3.61, 2.48);
  for (const side of sides) m.box(cream, side * 1.14, 6.42, 1.45, 0.19, 3.21, 0.22);
  for (const y of [5.16, 7.94]) m.box(cream, 0, y, 0.24, 2.93, 0.27, 2.89);
  clock(m, 0, 6.59, 1.53, 1.97);
  m.part('gable', fir, 0, 9.41, 0.24, 3.36, 2.99, 3.36);
  m.part('gable', snow, 0, 9.89, 0.24, 2.48, 2.31, 2.48);
  flag(m, 0, 0.24, 12.13);
  return 12.49;
}

export function bank(m: Miniatures, site: AtlasSite) {
  walls(m, '#c7b293', 0, 0.91, 6.15, 4.59, 3.92);
  terrace(m, 0, 4.61, -1.05, 6.23, 3.99, slate);
  for (const s of sides) windowPane(m, s * 1.78, 1.96, 0.93, 0.97, 2.14, slate, blue);
  door(m, 0, 0.92, slate, 1.51);
  sidePanes(m, 3.08, -1.1, 2.31, 3, blue);
  colonnade(m, 5.51, 3.85, 1.99);
  m.sign(site.name, 0, 3.89, 2.58, 3.78, 0.84, slate);
  for (let i = 0; i < 3; i++)
    m.box('#b7aa97', 0, 0.16 + i * 0.11, 2.27 - i * 0.27, 6.5 - i * 0.25, 0.16, 1.04);
  m.part('ball', '#278077', 0, 4.76, -1.02, 4.46, 4.25, 3.95);
  m.part('post', gold, 0, 6.92, -1.02, 0.83, 0.51, 0.83);
  disc(m, gold, 0, 6.25, 1.35, 2.39, 0.36);
  disc(m, '#ffd663', 0, 6.25, 1.56, 2.01);
  for (const s of sides) {
    m.box(wood, s * 0.26, 6.67, 1.69, 0.14, 0.76, 0.08, -s * 0.78);
    m.box(wood, 0, 6.08 + s * 0.16, 1.69, 1.06, 0.12, 0.08);
  }
  m.box(wood, 0, 5.99, 1.7, 0.14, 0.96, 0.09);
  return 7.83;
}
function cross(m: Miniatures, x: number, y: number, z: number, size: number) {
  for (const a of [0, Math.PI / 2]) m.box(red, x, y, z, size * 0.36, size, 0.22, a);
}
export function clinic(m: Miniatures, site: AtlasSite) {
  walls(m, '#b4d9d3', 0, 0.86, 6.84, 4.98, 3.89);
  terrace(m, 0, 4.99, -1.09, 6.98, 3.94, fir);
  for (const s of sides)
    for (const y of [1.46, 3.72]) windowPane(m, s * 2.39, y, 0.86, 1.36, 1.38, fir, blue);
  for (const y of [1.46, 3.72]) sidePanes(m, 3.46, -1.08, y, 3, blue);
  walls(m, '#fffbef', 0, 1.84, 2.89, 6.15, 3.74);
  terrace(m, 0, 6.15, -0.05, 2.94, 3.75, red);
  door(m, 0, 1.86, fir, 1.85);
  terrace(m, 0, 2.54, 2.18, 3.14, 1.06, red);
  m.sign(site.name, 0, 3.19, 1.99, 3.42, 0.78, fir);
  cross(m, 0, 4.89, 1.95, 2.03);
  for (const a of [0, Math.PI / 2]) m.box(red, 0, 6.45, 0, 0.74, 0.14, 2.31, 0, a);
  // White rescue van with a roof beacon.
  m.box(snow, 2.63, 0.91, 1.96, 1.65, 1.34, 2.04);
  m.box(blue, 2.63, 1.23, 2.96, 1.52, 0.45, 0.12);
  m.box(blue, 3.45, 1.22, 2.51, 0.1, 0.43, 0.62);
  m.box(red, 2.63, 0.79, 1.96, 1.68, 0.18, 2.09);
  m.box('#2464b2', 2.63, 1.71, 2.38, 0.74, 0.23, 0.25);
  for (const z of [1.33, 2.59]) m.part('post', slate, 3.42, 0.46, z, 0.59, 0.31, 0.59, Math.PI / 2);
  return 6.83;
}

export function primary(m: Miniatures, site: AtlasSite) {
  walls(m, '#f2b64b', 0, 0.57, 6.41, 3.87, 3.51);
  roof(m, 0, 3.91, -1.18, 6.41, 3.54, 1.65, brick, true);
  windowPane(m, 1.19, 1.49, 0.58, 3.39, 1.53, blue);
  door(m, -1.97, 0.59, red);
  sidePanes(m, 3.21, -1.21, 1.61, 2);
  m.sign(site.name, 0, 3.14, 0.78, 4.02, 0.86, '#1e5181');
  // A bell tower and a row of coloured pencils at the playground.
  m.box(cream, -1.96, 5.43, -1.26, 1.81, 2.76, 1.89);
  m.box(wood, -1.96, 6.05, -0.29, 1.29, 1.17, 0.11);
  m.part('taper', gold, -1.96, 6.02, -0.1, 0.89, 0.81, 0.69);
  m.part('gable', red, -1.96, 7.63, -1.26, 2.24, 1.83, 2.27);
  flag(m, -1.96, -1.26, 9.43);
  for (const [i, color] of [red, gold, fir, blue].entries()) {
    const x = 0.81 + i * 0.66,
      h = 1.45 + i * 0.33;
    m.part('post', color, x, h / 2, 2.16, 0.56, h, 0.56);
    m.part('cone', cream, x, h + 0.37, 2.16, 0.56, 0.77, 0.56);
    m.part('cone', color, x, h + 0.68, 2.16, 0.24, 0.34, 0.24);
  }
  bench(m, -0.45, 1.89, 1.59);
  return 9.78;
}
export function secondary(m: Miniatures, site: AtlasSite) {
  walls(m, '#b35644', 0, 1.09, 6.76, 5.94, 4.34);
  roof(m, 0, 5.98, -1.08, 6.76, 4.34, 1.63, slate, true);
  for (const y of [1.6, 3.37, 5.13]) {
    for (const s of sides) windowPane(m, s * 2.34, y, 1.09, 1.49, 0.91, cream, blue);
    sidePanes(m, 3.39, -1.18, y, 3);
  }
  walls(m, cream, 0, 1.76, 2.41, 6.1, 2.24);
  roof(m, 0, 6.1, 0.64, 2.41, 2.24, 1.38, slate);
  clock(m, 0, 5.19, 1.86, 1.35);
  door(m, 0, 1.78, wood, 1.64);
  m.sign(site.name, 0, 3.14, 1.91, 3.42, 0.8, slate);
  for (const s of sides) {
    flag(m, s * 2.89, 2.29, 4.16, s === 1 ? blue : red);
    bench(m, s * 1.97, 2.08, 1.55);
  }
  return 8.13;
}

export function vocational(m: Miniatures, site: AtlasSite) {
  walls(m, '#678f99', -1.33, 1.24, 4.13, 5.08, 4.09);
  terrace(m, -1.33, 5.11, -0.81, 4.19, 4.24, slate);
  for (const y of [1.51, 3.96]) windowPane(m, -1.33, y, 1.25, 3.51, 1.15, slate);
  walls(m, '#e99c44', 2.06, 1.54, 2.66, 3.32, 4.56);
  roof(m, 2.06, 3.36, -0.74, 2.66, 4.56, 1.16, slate);
  door(m, 2.06, 1.55, slate, 1.5);
  sidePanes(m, 3.41, -0.75, 1.63, 3);
  m.sign(site.name, -1.34, 2.76, 1.45, 4.04, 0.79, slate);
  // Open book at the edge of the training wing and a large brass cog.
  for (const s of sides) {
    m.box(fir, -1.33 + s * 0.89, 5.89, -0.54, 1.91, 0.43, 2.52, s * 0.39);
    m.box(cream, -1.33 + s * 0.83, 6.11, -0.54, 1.73, 0.24, 2.36, s * 0.39);
    for (let i = 0; i < 4; i++)
      m.box(wood, -1.33 + s * 0.82, 6.26, -1.18 + i * 0.39, 1.26, 0.03, 0.11, s * 0.39);
  }
  m.part('ring', gold, -1.68, 1.43, 2.11, 2.16, 2.16, 2.56);
  for (let i = 0; i < 10; i++) {
    const a = (i * Math.PI) / 5;
    m.box(gold, -1.68 + Math.cos(a) * 1.03, 1.43 + Math.sin(a) * 1.03, 2.11, 0.42, 0.31, 0.32, a);
  }
  return 6.92;
}

export function gym(m: Miniatures, site: AtlasSite) {
  walls(m, '#447fa6', 0, 1.27, 6.69, 2.84, 4.34);
  m.part('barrel', slate, 0, 4.31, -0.91, 7.06, 3.11, 4.71);
  m.part('barrel', snow, 0, 4.56, -0.91, 6.91, 2.9, 4.51);
  for (const z of [-2.64, -1.78, -0.92, -0.06, 0.8])
    m.part('barrel', blue, 0, 4.64, z, 6.92, 2.98, 0.17);
  for (const s of sides) windowPane(m, s * 2.13, 1.22, 1.27, 1.43, 1.35);
  door(m, 0, 1.27, slate, 1.61);
  m.sign(site.name, 0, 2.79, 1.46, 3.92, 0.78, slate);
  m.part('ball', '#e87c22', 0, 4.49, 1.35, 2.15, 2.15, 2.15);
  for (const a of [0, Math.PI / 2])
    m.part('ring', wood, 0, 4.49, 1.35, 2.27, 2.27, 0.81, 0, a, Math.PI / 2 - a);
  m.box(slate, 2.69, 1.58, 2.14, 0.13, 3, 0.15);
  m.box(cream, 2.69, 2.99, 2.14, 1.75, 1.33, 0.14);
  m.part('ring', red, 2.69, 2.71, 2.65, 0.99, 0.99, 1, 0, 0, Math.PI / 2);
  return 6.68;
}
