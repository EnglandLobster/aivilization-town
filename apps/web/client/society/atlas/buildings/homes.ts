import type { AtlasSite } from '@aivilization/observability';
import {
  type Miniatures,
  walls,
  door,
  windowPane,
  sidePanes,
  roof,
  mansard,
  garland,
  bench,
  chimney,
  pine,
  disc,
  wood,
  oak,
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

function balcony(m: Miniatures, x: number, y: number, z: number, w: number) {
  m.box(wood, x, y, z + 0.37, w, 0.16, 0.87);
  m.box(wood, x, y + 0.63, z + 0.8, w, 0.14, 0.14);
  for (let i = 0; i <= 12; i++)
    m.box(oak, x + (i / 12 - 0.5) * (w - 0.1), y + 0.32, z + 0.8, 0.092, 0.68, 0.12);
  garland(m, x, y + 0.61, z + 0.92, w);
}
function fence(m: Miniatures, x: number, z: number, w: number, color = wood) {
  m.box(color, x, 0.57, z, w, 0.16, 0.17);
  for (let i = 0; i <= Math.ceil(w * 2); i++)
    m.box(color, x + (i / Math.ceil(w * 2) - 0.5) * w, 0.51, z, 0.16, 0.95, 0.17);
  m.box(snow, x, 1.01, z, w + 0.16, 0.09, 0.19);
}
function turret(m: Miniatures, x: number, z: number, h: number, color: string) {
  m.part('post', cream, x, h / 2, z, 2.14, h, 2.14);
  for (const y of [1.68, h - 1.27]) windowPane(m, x, y, z + 1.06, 0.65, 1.26, color);
  m.part('cone', color, x, h + 1.33, z, 2.83, 2.85, 2.83);
  m.part('cone', snow, x, h + 1.91, z, 1.84, 1.98, 1.84);
  m.part('ball', gold, x, h + 2.99, z, 0.31, 0.31, 0.31);
}
export function inn(m: Miniatures, site: AtlasSite) {
  walls(m, '#c8645a', -0.34, 1.31, 5.83, 6.73, 4.25);
  mansard(m, -0.34, 6.75, -0.82, 5.92, 4.32, 2.12, '#653954');
  turret(m, 2.39, 0.76, 6.83, '#653954');
  for (const y of [3.59, 5.77]) {
    for (const x of [-2.41, -0.88, 0.66]) windowPane(m, x, y, 1.31, 0.89, 1.11);
    balcony(m, -0.92, y - 0.87, 1.44, 4.42);
    sidePanes(m, 2.61, -1.63, y, 2);
  }
  door(m, -0.91, 1.33, wood, 1.46);
  m.box('#a72939', -0.91, 0.14, 2.25, 1.81, 0.11, 1.71);
  m.sign(site.name, -0.89, 2.56, 2.44, 4.03, 0.69, '#6d243a');
  m.sign('HOTEL', -0.59, 7.26, 1.42, 3.48, 0.83, '#6d243a');
  pine(m, -2.74, 2.29, 2.36, true);
  return 10.17;
}
function chalet(m: Miniatures) {
  walls(m, '#c27539', -0.22, 1.25, 5.06, 4.52, 4.27);
  roof(m, -0.22, 4.56, -0.89, 5.26, 4.4, 2.44, brick);
  for (const s of sides) {
    for (const y of [1.38, 3.63]) windowPane(m, -0.22 + s * 1.47, y, 1.26, 1.13, 1.15);
    m.box(wood, -0.22 + s * 1.01, 5.5, 1.43, 0.19, 2.51, 0.19, s * 0.72);
  }
  door(m, -0.22, 1.27, fir);
  sidePanes(m, 2.34, -0.91, 3.62, 3);
  balcony(m, -0.22, 2.58, 1.37, 5.19);
  chimney(m, -1.74, -1.62, 6.57);
  pine(m, 3.05, 1.68, 3.84);
  return 7.43;
}
function twins(m: Miniatures) {
  for (const s of sides) {
    const h = s === 1 ? 4.92 : 3.51,
      x = s * 1.52;
    const trim = s === 1 ? fir : brick;
    walls(m, s === 1 ? '#80b6ad' : '#efbe6f', x, 1.53, 2.94, h, 4.11);
    roof(m, x, h, -0.52, 2.52, 4.09, 1.83, trim);
    door(m, x, 1.54, trim);
    if (h > 4) windowPane(m, x, 3.73, 1.55, 1.36, 1.27);
    disc(m, trim, x, h + 0.46, 1.79, 0.64);
    disc(m, cream, x, h + 0.46, 1.89, 0.44);
  }
  sidePanes(m, 3.01, -0.58, 3.64, 2);
  chimney(m, 0, -1.53, 5.91);
  fence(m, 0, 2.59, 1.18, cream);
  return 7.07;
}
function cottage(m: Miniatures) {
  walls(m, '#a4bea0', -0.69, 1.46, 4, 2.91, 4.28);
  roof(m, -0.69, 2.92, -0.68, 4.1, 4.28, 2.32, fir, true);
  door(m, 0.28, 1.46);
  windowPane(m, -1.57, 1.46, 1.46, 1.2, 1.22);
  chimney(m, -2.01, -1.62, 5.23);
  // A glazed winter garden and a snowman in the front yard.
  walls(m, '#99c3ce', 2.23, 1.08, 1.98, 2.04, 3.14);
  m.box('#95caca', 2.23, 2.4, -0.49, 2.29, 0.15, 3.35, -0.31);
  for (const z of [-2.03, -1, 0, 1]) {
    m.box(cream, 2.24, 2.49, z, 2.32, 0.13, 0.14, -0.31);
    m.box(cream, 3.25, 1.12, z, 0.14, 2.07, 0.14);
  }
  m.part('ball', snow, 2.31, 0.73, 2.18, 1.38, 1.4, 1.38);
  m.part('ball', snow, 2.31, 1.61, 2.18, 0.97, 0.99, 0.97);
  m.part('post', red, 2.31, 1.21, 2.18, 1.01, 0.18, 1.01);
  m.part('cone', '#f27e25', 2.31, 1.6, 2.76, 0.23, 0.49, 0.23, 0, 0, Math.PI / 2);
  for (const s of sides) disc(m, wood, 2.31 + s * 0.17, 1.79, 2.61, 0.11, 0.1);
  pine(m, -2.95, 1.73, 3.21);
  return 5.95;
}
function villa(m: Miniatures) {
  walls(m, '#e29a94', -0.42, 1.12, 4.76, 4.86, 4.15);
  mansard(m, -0.42, 4.9, -0.94, 4.83, 4.2, 1.84, '#49385c');
  turret(m, 1.96, 1.06, 5.26, '#49385c');
  for (const y of [1.47, 3.62]) windowPane(m, -1.92, y, 1.13, 0.99, 1.31);
  windowPane(m, -0.13, 3.62, 1.13, 1.05, 1.31);
  door(m, -0.13, 1.14, '#713447');
  pine(m, -2.93, -1.81, 5.25);
  fence(m, -2.17, 2.37, 2.14, cream);
  return 8.74;
}
function cabin(m: Miniatures) {
  for (let i = 0; i < 9; i++) {
    m.part('post', i % 2 ? wood : oak, -0.33, i * 0.32 + 0.27, 1.24, 0.37, 4.98, 0.37, Math.PI / 2);
    for (const s of sides) disc(m, oak, -0.33 + s * 2.13, i * 0.32 + 0.27, -0.49, 0.38, 4.41);
  }
  roof(m, -0.33, 3.08, -0.57, 4.77, 4.15, 2.12, red);
  chimney(m, 1.14, -1.42, 5.35, slate);
  door(m, -1.36, 1.44, red);
  windowPane(m, 0.47, 1.53, 1.45, 1.56, 1.19, cream);
  pine(m, -3.07, -1.67, 4.65);
  pine(m, 2.74, 0.33, 4.35);
  bench(m, 0.92, 2.51);
  return 6.39;
}
function townhouse(m: Miniatures) {
  walls(m, '#85a9c4', -0.75, 1.47, 3.98, 6.69, 4.71);
  roof(m, -0.75, 6.69, -0.88, 3.97, 4.71, 1.85, slate);
  for (let i = 0; i < 4; i++)
    m.box('#80a0ba', -0.75, 6.94 + i * 0.51, 1.75, 4.19 - i * 0.99, 0.59, 0.36);
  for (const y of [3.49, 5.64]) {
    for (const s of sides) windowPane(m, -0.75 + s * 0.94, y, 1.47, 0.94, 1.14, cream);
    sidePanes(m, 1.25, -0.89, y, 3);
  }
  door(m, -1.68, 1.48, red);
  windowPane(m, 0.22, 1.36, 1.48, 1.16, 1.17);
  chimney(m, 0.32, -2.35, 8.32);
  pine(m, 2.47, -2.03, 5.68);
  fence(m, 2.33, 2.16, 2.04, slate);
  return 9.04;
}
function courtyard(m: Miniatures) {
  for (const s of sides) {
    const x = s * 2.22;
    walls(m, '#ecb66d', x, 1.97, 2.28, 3.12, 4.77);
    roof(m, x, 3.13, -0.43, 2.31, 4.76, 1.3, brick);
    windowPane(m, x, 1.58, 1.97, 1.13, 1.46, fir);
  }
  walls(m, cream, 0, -0.54, 2.14, 3.11, 2.34);
  roof(m, 0, 3.11, -1.71, 2.25, 2.22, 1.17, brick, true);
  door(m, 0, -0.53, fir);
  for (const s of sides) m.part('post', fir, s * 0.96, 1.38, 1.91, 0.17, 2.58, 0.17);
  garland(m, 0, 2.74, 1.97, 2.13);
  sidePanes(m, 3.37, -0.41, 1.42, 3);
  return 4.93;
}
function boathouse(m: Miniatures) {
  walls(m, '#b84740', -0.51, 1.53, 4.61, 3.31, 4.24);
  roof(m, -0.51, 3.33, -0.59, 4.64, 4.31, 1.43, slate, true);
  for (let i = -3; i <= 3; i++) m.box(cream, -0.51 + i * 0.66, 1.86, 1.57, 0.09, 2.71, 0.16);
  door(m, -1.58, 1.63, slate);
  windowPane(m, 0.61, 1.69, 1.62, 1.38, 1.21, cream, blue);
  chimney(m, -1.87, -1.11, 5.21);
  m.part('ring', cream, 0.61, 2.85, 1.83, 0.93, 0.93, 1.92);
  for (let i = 0; i < 5; i++) m.box(oak, 2.59, 0.44, -2.01 + i * 0.87, 1.76, 0.66, 0.42);
  m.part('ball', slate, 2.59, 0.89, -0.23, 1.37, 0.95, 4.29);
  m.part('ball', gold, 2.59, 1.14, -0.23, 1.29, 0.83, 4.09);
  pine(m, -3.02, 1.43, 3.55);
  return 5.86;
}
export const homes = [
  chalet,
  twins,
  cottage,
  villa,
  cabin,
  townhouse,
  courtyard,
  boathouse,
] as const;
