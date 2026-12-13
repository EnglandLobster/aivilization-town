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
  garland,
  barrel,
  bench,
  chimney,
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

export function noodles(m: Miniatures, site: AtlasSite) {
  // Vermilion corner shop. The bowl and the hanging noodles read even from overhead.
  walls(m, '#d65537', -0.32, 1.45, 5.4, 3.66, 4.3);
  terrace(m, -0.32, 3.7, -0.7, 5.5, 4.5, wood);
  windowPane(m, -1.34, 1.35, 1.45, 2.64, 1.41);
  door(m, 1.16, 1.45);
  sidePanes(m, 2.38, -0.7, 1.33, 3);
  m.sign(site.name, -0.32, 3.12, 1.57, 4.5, 0.85, '#771f19');
  awning(m, -0.32, 2.44, 1.49, 5.45, red, 13);
  for (const s of sides) {
    const x = s * 2.5 - 0.32;
    m.part('post', wood, x, 1.21, 2.31, 0.13, 2.34, 0.13);
    m.part('bulb', '#ff5132', x, 1.97, 2.39, 0.64, 0.86, 0.64);
    m.glow(x, 1.97, 2.54, 3.4, '#ff3810', 0.79);
    m.part('post', gold, x, 1.94, 2.39, 0.25, 1.15, 0.25);
  }
  const z = -0.58;
  m.part('bowl', '#ecf4eb', 0, 4.67, z, 3.57, 1.51, 3.57);
  m.part('post', '#305277', 0, 5.24, z, 3.5, 0.19, 3.5);
  m.part('post', '#b4592c', 0, 5.45, z, 3.06, 0.1, 3.06);
  for (let i = 0; i < 5; i++) {
    m.part(
      'ring',
      '#ffd55b',
      0,
      5.54,
      z,
      2.73 - i * 0.43,
      2.73 - i * 0.43,
      1.32,
      0,
      0,
      Math.PI / 2,
    );
    m.part('pane', '#ffdb72', -0.46 + i * 0.2, 6.19, z, 0.145, 1.45, 0.17);
  }
  for (const s of sides) {
    m.box(wood, 0.81, 6.94 + s * 0.13, z + s * 0.12, 3.42, 0.12, 0.12, 0.24);
    m.part('ball', fir, 0.98, 5.59, z + s * 0.46, 0.44, 0.23, 0.51);
  }
  m.part('ball', cream, -0.65, 5.59, 0.19, 0.95, 0.23, 0.66);
  m.part('ball', gold, -0.65, 5.73, 0.19, 0.47, 0.13, 0.42);
  m.glow(0, 5.85, 0.05, 3.87, '#ffaf21', 0.32);
  bench(m, 2.93, 1.37, 1.35);
  return 7.7;
}

export function tofu(m: Miniatures, site: AtlasSite) {
  walls(m, '#e8dbb4', -1.06, 1.51, 4.05, 3.48, 4.36);
  roof(m, -1.06, 3.5, -0.67, 4.05, 4.36, 1.48, fir, true);
  windowPane(m, -1.93, 1.36, 1.51, 1.46, 1.44, fir);
  door(m, 0, 1.51, fir);
  m.sign(site.name, -1.05, 2.78, 1.65, 3.8, 0.81, fir);
  // Open pressing shed with a screw press, a millstone and a tray of curds.
  for (const x of [1.18, 3.35]) m.box(wood, x, 1.31, -0.09, 0.21, 2.63, 0.21);
  m.box(wood, 2.26, 2.65, -0.09, 2.82, 0.24, 0.32);
  m.part('post', slate, 2.26, 2.29, -0.09, 0.24, 1.75, 0.24);
  m.box(oak, 2.26, 3.13, -0.09, 1.47, 0.16, 0.18);
  m.box(oak, 2.26, 1.42, -0.09, 1.81, 0.29, 1.23);
  for (const y of [0.49, 1]) m.part('post', '#858687', 2.26, y, -0.09, 1.7, 0.46, 1.7);
  barrel(m, 2.91, -2.04, 1.76);
  barrel(m, 1.81, -2.08);
  for (const [x, y, z] of [
    [2.22, 0.98, 1.96],
    [-1.06, 5.17, -0.67],
  ] as const) {
    m.box(oak, x, y, z, 2.53, 0.34, 1.58);
    for (let i = -1; i <= 1; i++)
      for (const s of sides)
        m.box('#fff1c5', x + 0.77 * i, y + 0.51, z + s * 0.37, 0.69, 0.69, 0.67);
  }
  m.box(wood, 2.22, 0.51, 1.96, 2.13, 0.8, 1.36);
  chimney(m, -2.51, -1.54, 5.21, slate);
  return 6.25;
}

export function diningHall(m: Miniatures, site: AtlasSite) {
  walls(m, '#eeaf54', 0, 1.18, 6.55, 3.19, 4.13);
  for (const s of sides) {
    windowPane(m, s * 2.02, 1.41, 1.18, 1.94, 1.37, '#206d67');
    bench(m, s * 2.09, 2.14);
    m.part('barrel', fir, s * 1.66, 3.91, -0.86, 3.5, 1.6, 4.66);
    m.part('barrel', snow, s * 1.66, 4.09, -0.86, 3.39, 1.57, 4.37);
  }
  door(m, 0, 1.18, wood, 1.41);
  m.sign(site.name, 0, 2.76, 1.38, 4.83, 0.79, '#943724');
  sidePanes(m, 3.28, -0.94, 1.54, 3);
  // Stockpot, handles and lid.
  m.part('post', red, 0, 4.42, 0.3, 2.46, 1.99, 2.46);
  for (const s of sides) m.box(wood, s * 1.43, 5.18, 0.3, 0.78, 0.26, 0.39);
  m.part('ball', '#dde1df', 0, 5.51, 0.3, 2.77, 0.61, 2.77);
  m.part('post', slate, 0, 5.92, 0.3, 0.48, 0.33, 0.48);
  chimney(m, -2.69, -2.46, 5.52);
  return 6.35;
}

export function tea(m: Miniatures, site: AtlasSite) {
  // Copper conservatory, china teapot and a pair of cafe tables.
  m.part('post', fir, 0, 1.65, -0.66, 5.23, 3.25, 5.23);
  m.part('litPost', '#ffc967', 0, 1.55, -0.66, 5.32, 1.99, 5.32);
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6;
    m.bulb(Math.sin(a) * 2.79, 3.04, -0.66 + Math.cos(a) * 2.79, 0.17);
    m.pool(Math.sin(a) * 2.94, -0.66 + Math.cos(a) * 2.94, 3.5, 3.5, 0.4);
    m.part('post', fir, Math.sin(a) * 2.65, 1.59, -0.66 + Math.cos(a) * 2.65, 0.17, 3.24, 0.17);
  }
  m.part('post', gold, 0, 3.18, -0.66, 5.65, 0.17, 5.65);
  m.part('cone', '#28897c', 0, 4.39, -0.66, 6.19, 2.37, 6.19);
  m.part('cone', snow, 0, 4.8, -0.66, 4.66, 1.79, 4.66);
  door(m, 0, 1.99, fir);
  m.sign(site.name, 0, 2.75, 2.17, 3.46, 0.83, fir);
  m.part('ball', '#68baa9', 0, 5.69, -0.67, 2.52, 1.98, 2.04);
  m.part('ring', fir, 1.14, 5.72, -0.67, 1.43, 1.41, 2.18);
  m.part('taper', fir, -1.35, 5.98, -0.67, 0.7, 1.88, 0.7, 0.95);
  m.part('post', fir, 0, 6.56, -0.67, 1.55, 0.21, 1.55);
  m.bulb(0, 6.83, -0.67, 0.34);
  for (const side of sides) {
    const x = side * 2.53;
    m.part('post', wood, x, 0.61, 1.91, 0.23, 1.11, 0.23);
    m.part('post', oak, x, 1.17, 1.91, 1.31, 0.14, 1.31);
    m.part('bowl', cream, x, 1.37, 1.91, 0.38, 0.29, 0.38);
    m.part('post', fir, x + side * 0.74, 0.46, 2.39, 0.67, 0.69, 0.67);
  }
  return 7.25;
}

export function tavern(m: Miniatures, site: AtlasSite) {
  walls(m, '#e8a655', -0.54, 1.69, 4.88, 4.85, 4.29);
  roof(m, -0.54, 4.87, -0.46, 4.88, 4.29, 2.43, '#782c2f');
  chimney(m, -2.17, -1.6, 7.29, brick);
  for (const x of [-2.84, -0.54, 1.75]) m.box(wood, x, 3.71, 1.75, 0.17, 2.38, 0.15);
  for (const y of [2.38, 4.73]) m.box(wood, -0.54, y, 1.75, 4.96, 0.26, 0.19);
  for (const s of sides) {
    m.box(wood, -0.54 + s * 1.05, 5.75, 1.78, 0.16, 2.7, 0.18, s * 0.77);
    windowPane(m, -0.54 + 1.16 * s, 3.73, 1.73, 1.19, 1.17);
    windowPane(m, -0.54 + 1.49 * s, 1.38, 1.73, 1.1, 1.22);
  }
  sidePanes(m, 1.9, -0.47, 3.62, 3);
  door(m, -0.54, 1.69, '#592632');
  garland(m, -0.54, 4.77, 1.97, 4.55);
  m.sign(site.name, -0.54, 2.69, 2.02, 3.17, 0.77, '#5c2930');
  for (const z of [-1.69, -0.61, 0.47, 1.55]) barrel(m, 2.72, z);
  // Bracket-mounted tankard with foam.
  m.box(wood, 2.38, 4.81, 1.22, 2.43, 0.14, 0.18);
  m.part('post', '#f9991e', 2.65, 3.48, 1.28, 1.27, 1.7, 1.27);
  m.part('ring', gold, 3.21, 3.55, 1.28, 1.07, 1.11, 1.87);
  for (let i = 0; i < 6; i++)
    m.part(
      'ball',
      cream,
      2.65 + Math.sin(i) * 0.46,
      4.31,
      1.28 + Math.cos(i) * 0.46,
      0.71,
      0.59,
      0.71,
    );
  return 7.8;
}

export function market(m: Miniatures, site: AtlasSite) {
  m.box('#d9b48e', 0, 0.12, 0, 6.86, 0.08, 5.71);
  for (const side of sides)
    for (const row of sides) {
      const x = side * 1.87,
        z = row * 1.5;
      m.box(wood, x, 0.61, z, 2.89, 1.12, 1.42);
      for (const end of sides) m.box(wood, x + end * 1.31, 1.46, z, 0.12, 2.88, 0.13);
      for (let i = -3; i <= 3; i++) {
        const stripe = i % 2 ? cream : side === row ? fir : brick;
        m.box(stripe, x + 0.45 * i, 2.81, z, 0.45, 0.16, 2.4, 0, 0, 0.33);
        m.box(stripe, x + 0.45 * i, 2.31, z + 1.12, 0.45, 0.32, 0.09);
      }
      for (let i = -2; i <= 2; i++)
        for (const s of sides)
          m.part(
            'ball',
            row === 1 ? (side === 1 ? '#9bb637' : '#f59a23') : red,
            x + 0.48 * i,
            1.34,
            z + 0.3 * s,
            0.42,
            0.45,
            0.49,
          );
    }
  for (const x of [-1.94, 1.94]) m.box(wood, x, 3.19, 1.54, 0.18, 2.14, 0.15);
  m.sign(site.name, 0, 3.85, 1.59, 4.15, 0.87, fir);
  garland(m, 0, 3.48, 1.73, 4.15);
  return 4.6;
}

export function oilPress(m: Miniatures, site: AtlasSite) {
  walls(m, '#dda340', -1.28, 1.42, 3.73, 3.41, 4.23);
  roof(m, -1.28, 3.42, -0.69, 3.73, 4.23, 1.97, wood);
  door(m, -2.15, 1.42);
  windowPane(m, -0.52, 1.39, 1.42, 1.01, 1.05);
  m.sign(site.name, -1.26, 2.89, 1.59, 3.06, 0.79, wood);
  for (const x of [1.35, 2.78]) {
    m.part('post', gold, x, 1.82, -1.69, 1.39, 3.5, 1.39);
    m.part('cone', slate, x, 3.81, -1.69, 1.58, 0.56, 1.58);
    barrel(m, x, 2.16);
  }
  m.part('ring', wood, 2, 1.9, 0.68, 3.22, 3.22, 3.55);
  for (let i = 0; i < 6; i++) m.box(oak, 2, 1.9, 0.68, 2.99, 0.13, 0.23, (i * Math.PI) / 6);
  disc(m, slate, 2, 1.9, 0.68, 0.62, 0.78);
  return 5.85;
}

export function butcher(m: Miniatures, site: AtlasSite) {
  walls(m, '#e9c7ae', 0, 1.21, 6.36, 3.18, 4.21);
  m.part('barrel', brick, 0, 3.99, -0.91, 6.94, 1.75, 4.84);
  m.part('barrel', snow, 0, 4.19, -0.91, 6.74, 1.63, 4.57);
  m.sign(site.name, -0.36, 2.75, 1.35, 4.94, 0.79, '#9b3230');
  for (const x of [-1.95, 0]) windowPane(m, x, 1.38, 1.21, 1.46, 1.18, red, blue);
  door(m, 2.03, 1.22, slate);
  sidePanes(m, 3.18, -0.92, 1.43, 3, blue);
  m.box('#becbd6', -1.38, 0.77, 2.07, 3.15, 1.26, 1.1);
  m.box('#93c4d9', -1.38, 1.47, 2.07, 3.15, 0.16, 1.12);
  // Ceramic trade emblem on the curved roof.
  m.part('ball', '#ff9d88', 0, 5.19, -0.2, 2.26, 1.87, 1.92);
  for (const s of sides) {
    m.part('cone', '#db7265', s * 0.71, 6.05, -0.14, 0.87, 1, 0.61, -s * 0.46);
    disc(m, wood, s * 0.46, 5.47, 0.61, 0.18, 0.26);
    disc(m, brick, s * 0.18, 5.11, 1, 0.12, 0.24);
  }
  m.part('ball', '#e67f74', 0, 5.11, 0.75, 1.06, 0.64, 0.62);
  return 6.85;
}
