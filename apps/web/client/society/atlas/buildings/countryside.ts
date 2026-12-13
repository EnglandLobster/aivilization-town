import type { AtlasSite } from '@aivilization/observability';
import {
  type Miniatures,
  roof,
  pine,
  walls,
  windowPane,
  door,
  disc,
  wood,
  oak,
  brick,
  gold,
  cream,
  fir,
  slate,
  snow,
  red,
  blue,
} from './architecture';
import { logs } from './industry';

export function mill(m: Miniatures, site: AtlasSite) {
  m.part('taper', '#f4ddbb', 0, 2.86, -0.43, 4.83, 5.71, 4.83);
  m.part('cone', brick, 0, 6.98, -0.43, 4.43, 3.01, 4.43);
  m.part('cone', snow, 0, 7.46, -0.43, 3.47, 2.38, 3.47);
  door(m, 0, 1.84, wood);
  m.sign(site.name, 0, 2.39, 1.83, 2.79, 0.66, wood);
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + 0.72;
    const spoke = (c: string, r: number, offset: number, z: number, w: number, h: number) =>
      m.box(
        c,
        Math.cos(a) * r - Math.sin(a) * offset,
        5.55 + Math.sin(a) * r + Math.cos(a) * offset,
        z,
        w,
        h,
        0.11,
        a,
      );
    spoke(wood, 1.94, 0, 2.26, 3.97, 0.19);
    for (let k = 1; k <= 7; k++) {
      const r = k * 0.54;
      m.bulb(Math.cos(a) * r, 5.55 + Math.sin(a) * r, 2.41, 0.13);
    }
    spoke('#ffe6a3', 2.56, 0.48, 2.25, 2.55, 0.79);
    spoke(oak, 2.56, 0.91, 2.34, 2.55, 0.12);
    for (let j = 0; j < 5; j++) spoke(oak, 1.31 + j * 0.62, 0.46, 2.36, 0.09, 0.86);
  }
  disc(m, wood, 0, 5.55, 1.86, 0.53, 1.42);
  disc(m, brick, 0, 5.55, 2.55, 0.84, 0.37);
  m.bulb(0, 5.55, 2.79, 0.36);
  for (let i = 0; i < 3; i++)
    m.part('ball', '#e5c28c', 2.69, 0.63, -0.18 + i * 0.86, 0.96, 1.19, 0.81);
  return 9.96;
}

export function farm(m: Miniatures, site: AtlasSite) {
  // Ridged soil and straw bales are scenery. No harvest or stock is inferred.
  for (let i = 0; i < 10; i++) {
    const x = -3.1 + 0.69 * i;
    m.box('#805538', x, 0.16, 0.79, 0.64, 0.13, 4.21);
    m.box(snow, x + 0.18, 0.25, 0.82, 0.25, 0.13, 4.09);
    for (let j = 0; j < 6; j++)
      m.part('cone', '#80a354', x - 0.11, 0.39, -0.86 + 0.64 * j, 0.4, 0.45, 0.58);
  }
  walls(m, '#bc392c', -1.72, -0.83, 3.25, 2.34, 2.28);
  roof(m, -1.72, 2.37, -1.97, 3.25, 2.29, 1.47, wood);
  m.box(wood, -1.71, 1.07, -0.78, 1.77, 1.77, 0.12);
  for (const s of [-1, 1]) m.box(cream, -1.71, 1.07, -0.67, 2.3, 0.11, 0.09, (s * Math.PI) / 4);
  m.sign(site.name, -1.72, 2.53, -0.53, 3.64, 0.71, fir);
  for (const x of [-2.94, -0.47]) {
    m.bulb(x, 1.68, -0.62, 0.27);
    m.pool(x, -0.32, 5.42, 4.12, 0.56, 0.32);
  }
  m.part('post', '#a9b8b8', 0.94, 2.02, -2.16, 1.61, 4.04, 1.61);
  m.part('ball', slate, 0.94, 4.04, -2.16, 1.7, 1.35, 1.7);
  m.part('ball', snow, 0.94, 4.33, -2.16, 1.53, 1.01, 1.53);
  for (let i = 0; i < 3; i++)
    disc(m, gold, 2.75, 0.64 + (i === 2 ? 0.88 : 0), -1.13 - (i % 2) * 1.13, 1.03, 1.04);
  return 5.12;
}

export function woodlot(m: Miniatures, site: AtlasSite) {
  for (let i = 0; i < 8; i++)
    pine(m, ((i % 4) - 1.5) * 1.68, i < 4 ? -2.2 : 0.26, i < 4 ? 5.13 + (i % 3) : 3.65 + (i % 2));
  logs(m, 1.57, 1.54);
  for (const x of [-2.7, -0.51]) m.box(wood, x, 1, 2.17, 0.15, 1.91, 0.15);
  m.sign(site.name, -1.6, 1.87, 2.17, 2.9, 0.81, fir);
  return 7.62;
}
export function fishpond(m: Miniatures, site: AtlasSite) {
  m.part('post', '#79c1d5', 0, 0.14, 0, 7.48, 0.14, 5.96);
  m.part('post', '#2f8296', 0.64, 0.22, 0.24, 4.42, 0.06, 3.25);
  walls(m, '#7291ac', -2.02, -0.65, 2.33, 2.21, 2.11);
  roof(m, -2.02, 2.22, -1.71, 2.33, 2.11, 1.02, fir);
  windowPane(m, -2.02, 1.38, -0.65, 1.18, 0.82, wood, blue);
  for (let i = 0; i < 9; i++) m.box(oak, -1.41, 0.34, -0.32 + i * 0.32, 1.65, 0.17, 0.29);
  for (const z of [0, 2.21]) m.part('post', wood, -0.52, 0.55, z, 0.15, 0.97, 0.15);
  m.part('ring', red, -0.52, 0.91, 2.28, 0.96, 0.96, 1.58);
  m.sign(site.name, -2.03, 2.33, -0.49, 2.96, 0.72, slate);
  for (const x of [1.09, 2.41]) m.box(wood, x, 0.89, -1.22, 0.11, 1.62, 0.15);
  m.box('#dfcfac', 1.75, 1.27, -1.23, 1.34, 0.81, 0.1);
  return 3.61;
}
