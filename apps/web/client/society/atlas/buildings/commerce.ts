import type { AtlasSite } from '@aivilization/observability';
import {
  type Miniatures,
  walls,
  door,
  windowPane,
  sidePanes,
  awning,
  roof,
  terrace,
  mansard,
  garland,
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
import { crates, roller } from './industry';

export function grocery(m: Miniatures, site: AtlasSite) {
  walls(m, '#e7bd66', -0.84, 1.38, 4.28, 3.14, 3.88);
  roof(m, -0.84, 3.15, -0.56, 4.28, 3.88, 1.53, fir, true);
  door(m, 0.43, 1.39, fir);
  windowPane(m, -1.61, 1.39, 1.38, 1.98, 1.33, fir);
  awning(m, -0.84, 2.44, 1.4, 4.62, fir);
  m.sign(site.firms[0]?.name ?? site.name, -0.84, 3.29, 1.92, 3.78, 0.88, fir);
  // Product shelves, apples, newspaper rack and parcel pile.
  for (let i = 0; i < 3; i++) {
    const x = -2.47 + i * 0.82;
    m.box(oak, x, 0.54, 2.09, 0.78, 0.84, 0.83);
    for (const s of sides)
      for (const t of sides)
        m.part(
          'ball',
          [red, gold, '#95b345'][i]!,
          x + 0.18 * s,
          1.04,
          2.09 + 0.19 * t,
          0.39,
          0.4,
          0.41,
        );
  }
  m.box(brick, 2.41, 1.33, 0.91, 1.35, 2.48, 1.14);
  for (let k = 0; k < 3; k++) m.box(cream, 2.41, 1.14 + k * 0.48, 1.49, 1.06, 0.33, 0.13);
  terrace(m, 2.41, 2.56, 0.91, 1.34, 1.14, brick);
  crates(m, 2.54, -1.04);
  crates(m, 1.98, -2.29, 1);
  garland(m, -0.84, 2.19, 2.48, 4.38);
  return 5.06;
}

export function supermarket(m: Miniatures, site: AtlasSite) {
  walls(m, '#f5e9d5', 0, 1.36, 6.95, 3.74, 4.69);
  terrace(m, 0, 3.81, -0.99, 6.99, 4.75, '#247473');
  m.box(fir, 0, 3.18, -0.99, 7.18, 0.93, 4.91);
  for (const s of sides) windowPane(m, s * 2.24, 1.47, 1.36, 1.94, 1.84, slate, blue);
  sidePanes(m, 3.49, -1.13, 1.58, 3, blue);
  door(m, 0, 1.41, slate, 1.91);
  m.box(gold, 0, 2.56, 1.89, 7.21, 0.16, 1.28);
  m.sign(site.name, 0, 3.26, 1.54, 4.93, 1.05, fir);
  // Roof shopping trolley, casters, pushing handle and basket slats.
  for (const s of sides) disc(m, slate, s, 4.37, -0.12, 0.63, 0.61);
  m.box(fir, 0, 4.77, -0.12, 3.22, 0.25, 0.32);
  m.box(fir, -1.56, 5.57, -0.12, 0.22, 2.06, 0.26, 0.29);
  m.box(red, -2.04, 6.49, -0.12, 0.91, 0.25, 0.32);
  for (let i = -2; i <= 2; i++)
    m.box(gold, 0.18 + i * 0.6, 5.47, -0.12, 0.19, 1.42, 0.32, -i * 0.09);
  m.box(gold, 0.19, 6.12, -0.12, 3.16, 0.23, 0.32);
  m.box(gold, 0.19, 5.39, -0.12, 2.96, 0.16, 0.32);
  for (let i = 0; i < 3; i++) crates(m, 1.37 + i * 0.99, 2.2, 1);
  return 6.86;
}

export function barber(m: Miniatures, site: AtlasSite) {
  walls(m, '#79b9c0', -0.76, 1.49, 4.36, 4.96, 4.32);
  mansard(m, -0.76, 5, -0.67, 4.36, 4.32, 1.55, slate);
  for (const s of sides) windowPane(m, -0.76 + s, 4.11, 1.49, 1.04, 1.04, slate);
  sidePanes(m, 1.43, -0.61, 1.52, 2);
  windowPane(m, -1.54, 1.35, 1.49, 1.87, 1.49, slate, blue);
  door(m, 0.44, 1.49, red);
  m.sign(site.name, -0.76, 2.92, 1.69, 4.19, 0.82, slate);
  awning(m, -0.76, 2.25, 1.51, 4.59, red);
  m.box(slate, 2.51, 0.47, 0.32, 1.55, 0.83, 1.53);
  for (let i = 0; i < 12; i++)
    m.part('post', [red, cream, blue, cream][i % 4]!, 2.51, 1 + i * 0.36, 0.32, 1.21, 0.37, 1.21);
  for (const y of [0.96, 5.28]) m.part('post', slate, 2.51, y, 0.32, 1.37, 0.21, 1.37);
  m.part('ball', cream, 2.51, 5.82, 0.32, 1.13, 1.23, 1.13);
  return 6.95;
}

function dress(m: Miniatures, x: number, y: number, z: number, color: string) {
  m.part('taper', color, x, y - 0.27, z, 0.99, 0.87, 0.58);
  m.box(color, x, y + 0.32, z, 0.59, 0.47, 0.37);
  m.box(gold, x, y + 0.09, z, 0.64, 0.1, 0.43);
  for (const s of sides) m.box(color, x + s * 0.37, y + 0.34, z, 0.29, 0.39, 0.3, s * 0.36);
  m.part('ball', oak, x, y + 0.71, z, 0.33, 0.34, 0.33);
}
export function boutique(m: Miniatures, site: AtlasSite) {
  walls(m, '#e3a5a8', 0, 1.27, 5.88, 4.91, 4.08);
  for (const s of sides) {
    roof(m, s * 1.51, 4.95, -0.77, 2.57, 4.12, 1.79, '#803757');
    windowPane(m, s * 1.51, 4.22, 1.27, 1.19, 0.98, '#803757');
    windowPane(m, s * 1.91, 1.39, 1.27, 1.69, 1.91, wood, slate);
    dress(m, s * 1.91, 1.26, 1.87, s === 1 ? '#ed667d' : '#4ab7b4');
    m.box(cream, s * 1.91, 0.33, 1.78, 1.78, 0.44, 0.95);
  }
  sidePanes(m, 2.95, -0.74, 1.5, 3);
  door(m, 0, 1.29, '#803757');
  awning(m, 0, 2.57, 1.37, 6.1, '#a1356c', 13);
  m.sign(site.name, 0, 3.28, 1.43, 3.58, 0.83, '#752647');
  for (const s of sides) m.box(gold, s * 0.65, 5.94, 1.67, 1.65, 0.13, 0.15, -s * 0.51);
  m.box(gold, 0, 5.55, 1.67, 2.96, 0.13, 0.16);
  m.part('ring', gold, 0, 6.67, 1.67, 0.79, 0.79, 1.08);
  return 7.41;
}
export function tailor(m: Miniatures, site: AtlasSite) {
  walls(m, '#b17c8d', 0, 1.51, 5.42, 3.38, 4.47);
  terrace(m, 0, 3.39, -0.71, 5.56, 4.56, '#582c4c');
  windowPane(m, -1.04, 1.31, 1.51, 2.62, 1.47, slate);
  door(m, 1.61, 1.51);
  sidePanes(m, 2.72, -0.76, 1.39, 3);
  m.sign(site.name, 0, 2.86, 1.69, 4.05, 0.78, '#632d59');
  // Vintage sewing machine.
  m.box(wood, 0, 3.83, -0.24, 4.57, 0.36, 1.58);
  m.box('#245054', 1.19, 4.89, -0.24, 1.04, 2.28, 1.06);
  m.box('#245054', 0, 5.87, -0.24, 3.59, 0.79, 1.06);
  m.box('#245054', -1.53, 5.39, -0.24, 0.68, 1.61, 1.06);
  m.box(slate, -1.52, 4.32, -0.24, 0.09, 0.79, 0.1);
  m.part('ring', gold, 1.89, 5.54, -0.24, 1.89, 1.83, 2.27);
  m.part('post', red, 0.54, 6.66, -0.24, 0.56, 0.89, 0.56);
  for (let i = 0; i < 4; i++)
    m.box([fir, red, blue, gold][i]!, -1.11, 0.31 + i * 0.28, 2.29, 2.34 - i * 0.18, 0.25, 0.86);
  return 7.51;
}

export function furniture(m: Miniatures, site: AtlasSite) {
  walls(m, '#bd7747', 0, 0.74, 6.73, 3.71, 4.04);
  roof(m, 0, 3.72, -1.26, 6.77, 4.04, 1.18, slate, true);
  windowPane(m, 1.21, 1.51, 0.74, 3.48, 1.95, wood, blue);
  door(m, -1.97, 0.74);
  sidePanes(m, 3.37, -1.28, 1.46, 3);
  m.sign(site.name, 0, 3.03, 0.92, 4.61, 0.83, wood);
  const sofa = '#308887';
  m.box(sofa, 1.22, 0.67, 1.97, 3.52, 0.67, 1.15);
  m.box(sofa, 1.22, 1.27, 1.42, 3.52, 1.25, 0.43);
  for (const s of sides) {
    m.box(sofa, 1.22 + s * 1.68, 1.04, 1.97, 0.36, 0.99, 1.24);
    m.box(gold, 1.22 + s, 1.38, 1.74, 0.61, 0.67, 0.31, s * 0.19);
    m.box(wood, s * 0.83, 5.05, -0.82, 0.27, 1.99, 0.87);
  }
  m.box(oak, 0, 5.89, -0.82, 2.25, 0.33, 1.23);
  m.box(oak, 0, 6.63, -1.36, 2.24, 1.59, 0.31);
  return 7.72;
}

export function appliances(m: Miniatures, site: AtlasSite) {
  walls(m, '#739bb9', 0, 1.29, 5.91, 3.91, 4.19);
  terrace(m, 0, 3.93, -0.81, 5.96, 4.27, slate);
  door(m, -1.84, 1.29, slate);
  windowPane(m, 0.99, 1.5, 1.29, 3.19, 1.82, slate, blue);
  m.sign(site.name, 0, 3.24, 1.44, 4.67, 0.91, slate);
  sidePanes(m, 2.97, -0.82, 1.6, 3);
  for (const x of [0.12, 1.81]) {
    m.box(snow, x, 0.94, 2, 1.39, 1.63, 1.06);
    disc(m, slate, x, 0.82, 2.53, 1.01);
    disc(m, blue, x, 0.82, 2.62, 0.74);
    m.box(fir, x, 1.52, 2.56, 0.73, 0.19, 0.06);
  }
  m.box(wood, 0, 5.37, -0.55, 3.93, 2.5, 1.12);
  for (let i = 0; i < 6; i++)
    m.box(
      [cream, gold, blue, fir, red, '#913b75'][i]!,
      i * 0.45 - 1.39,
      5.38,
      0.05,
      0.46,
      1.87,
      0.14,
    );
  for (const s of sides) {
    disc(m, cream, 1.43, 5.43 + s * 0.48, 0, 0.42);
    m.box(slate, s * 0.56, 7.02, -0.55, 0.11, 1.52, 0.1, -s * 0.83);
  }
  return 7.84;
}

export function repair(m: Miniatures, site: AtlasSite) {
  walls(m, '#e49437', 0, 1.45, 5.88, 3.67, 4.32);
  m.part('saw', slate, 0, 4.22, -0.74, 6.31, 1.24, 4.51);
  m.box(snow, 0, 4.36, -0.74, 6.36, 0.13, 4.61, -0.19);
  roller(m, -1.16, 1.46, 2.95, 2.46);
  door(m, 1.74, 1.45, slate);
  sidePanes(m, 2.96, -0.74, 1.69, 2);
  m.sign(site.name, 0, 3.13, 1.69, 4, 0.83, slate);
  for (const s of sides) {
    m.box(slate, 0, 5.55, 0.31, 0.38, 4.01, 0.42, s * 0.78);
    m.part('ring', slate, -s * 1.59, 7.13, 0.31, 1.29, 1.29, 3.26);
    m.box(brick, s * 1.17, 4.38, 0.31, 0.55, 1.31, 0.52, s * 0.78);
  }
  crates(m, 3.01, 2, 1);
  return 8.04;
}
