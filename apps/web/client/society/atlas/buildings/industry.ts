import type { AtlasSite } from '@aivilization/observability';
import {
  type Miniatures,
  sidePanes,
  windowPane,
  door,
  walls,
  roof,
  terrace,
  disc,
  chimney,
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

export function stack(m: Miniatures, x: number, z: number, h: number, color: string, w = 1.1) {
  m.part('taper', color, x, h / 2, z, w, h, w);
  for (const y of [h - 1.1, h - 0.52]) m.part('post', cream, x, y, z, w * 0.73, 0.26, w * 0.73);
  m.part('post', slate, x, h, z, w * 0.87, 0.31, w * 0.87);
  m.part('post', '#342526', x, h + 0.16, z, w * 0.55, 0.056, w * 0.55);
  m.bulb(x + w * 0.32, h + 0.22, z, 0.2, '#ff6866', '#ff3022');
}
export function roller(m: Miniatures, x: number, z: number, w: number, h: number) {
  m.box(slate, x, h / 2, z, w, h, 0.19);
  for (let i = 0; i < 8; i++)
    m.box('#9cabb8', x, (h * (i + 0.52)) / 8, z + 0.12, w - 0.21, h / 8 - 0.04, 0.14);
}
export function crates(m: Miniatures, x: number, z: number, n = 2) {
  for (let i = 0; i < n; i++) {
    const y = i * 0.83 + 0.53;
    m.box('#c78446', x, y, z, 1, 0.78, 0.95);
    for (const s of sides) m.box(wood, x + s * 0.3, y, z, 0.09, 0.81, 1);
    m.box('#ffe2ae', x, y, z + 0.48, 0.38, 0.22, 0.04);
  }
}
function sawRoof(
  m: Miniatures,
  x: number,
  y: number,
  z: number,
  w: number,
  d: number,
  color: string,
  n: number,
) {
  const span = w / n;
  for (let i = 0; i < n; i++) {
    const cx = x + span * (i + 0.5) - w / 2;
    m.part('saw', color, cx, y + 0.69, z, span, 1.41, d);
    m.box(snow, cx, y + 0.81, z, Math.hypot(span, 1.41), 0.15, d + 0.14, -Math.atan(1.41 / span));
    m.box(blue, cx - span * 0.32, y + 0.45, z + d / 2, span * 0.23, 0.52, 0.09);
  }
}

export function brickworks(m: Miniatures, site: AtlasSite) {
  // Round beehive kilns, refractory arches and outdoor brick pallets.
  stack(m, -2.65, -2.31, 8.15, brick, 1.48);
  stack(m, -1.05, -2.24, 6.65, '#9d4335', 1.19);
  for (const s of sides) {
    const x = 1.58 * s;
    m.part('post', brick, x, 1.17, 0, 3.05, 2.29, 3.05);
    m.part('ball', '#c76136', x, 2.19, 0, 3.08, 2.66, 3.08);
    m.part('ball', snow, x, 2.94, 0, 2.52, 1.43, 2.52);
    m.part('post', wood, x, 3.71, 0, 0.91, 0.58, 0.91);
    for (let i = 0; i < 7; i++)
      m.box(
        '#efb979',
        x + Math.cos((i * Math.PI) / 6) * 0.79,
        1.11 + Math.sin((i * Math.PI) / 6) * 0.76,
        1.42,
        0.36,
        0.35,
        0.31,
        (i * Math.PI) / 6,
      );
    disc(m, wood, x, 1.11, 1.55, 1.17);
    m.box(wood, x, 0.63, 1.54, 1.2, 1, 0.21);
    m.glow(x, 0.71, 1.76, 4.68, '#ff4e17', 0.98);
    m.pool(x, 2.18, 4.21, 6.43, 0.87, 0.13, '#ff6827');
    m.part('pane', '#ffbf3e', x, 0.57, 1.67, 0.83, 0.61, 0.08);
  }
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 5; j++)
      m.box(
        j % 2 ? brick : '#bf532e',
        2.1 + (i - 1.5) * 0.65,
        0.26 + 0.29 * j,
        2.33,
        0.6,
        0.26,
        0.77,
      );
  m.sign(site.name, -1.58, 2.42, 1.62, 3.49, 0.72, '#7a3020');
  return 8.53;
}

export function cement(m: Miniatures, site: AtlasSite) {
  walls(m, '#727f8a', -1.57, 1.66, 3.39, 3.76, 4.27);
  terrace(m, -1.57, 3.8, -0.48, 3.39, 4.33, slate);
  roller(m, -1.57, 1.67, 2.42, 2.46);
  for (const x of [-2.94, -0.2]) {
    m.bulb(x, 2.35, 1.87, 0.28);
    m.pool(x, 2.48, 3.78, 4.67);
  }
  m.sign(site.name, -1.57, 3.07, 1.85, 3.44, 0.79, slate);
  for (const x of [1.14, 2.88]) {
    for (const s of sides) m.box(slate, x + 0.58 * s, 1.52, -0.81, 0.17, 2.93, 1.2);
    m.part('bowl', '#adb7be', x, 2.18, -0.81, 1.68, 1.57, 1.68);
    m.part('post', '#d4d4cd', x, 4.91, -0.81, 1.68, 4.07, 1.68);
    m.part('post', '#ea913b', x, 6.18, -0.81, 1.69, 0.71, 1.69);
    m.part('cone', slate, x, 7.38, -0.81, 1.88, 0.93, 1.88);
    m.part('cone', snow, x, 7.6, -0.81, 1.53, 0.74, 1.53);
  }
  m.box(slate, 0.68, 6.81, -1.85, 4.99, 0.23, 0.59);
  for (let i = 0; i < 6; i++)
    m.box(cream, 1.96, 0.29 + i * 0.29, 1.78, 1.6, 0.25, 0.93, 0, i % 2 ? 0.12 : 0);
  return 8.19;
}

export function logs(m: Miniatures, x: number, z: number) {
  for (let j = 0; j < 3; j++)
    for (let i = 0; i < 4 - j; i++) {
      const dx = x + (i - (3 - j) / 2) * 0.52,
        y = 0.41 + j * 0.46;
      disc(m, wood, dx, y, z, 0.52, 2.53);
      disc(m, '#daa36c', dx, y, z + 1.27, 0.43, 0.04);
      disc(m, oak, dx, y, z + 1.31, 0.26, 0.03);
    }
}
export function carpentry(m: Miniatures, site: AtlasSite) {
  walls(m, '#c98248', -1.43, 1.41, 3.76, 3.24, 4.57);
  for (let i = 0; i < 13; i++) m.box('#79442b', -1.43, 0.31 + 0.22 * i, 1.42, 3.75, 0.056, 0.11);
  roof(m, -1.43, 3.27, -0.87, 3.76, 4.57, 1.91, wood);
  door(m, -1.45, 1.49, fir, 1.98);
  m.sign(site.name, -1.43, 2.85, 1.69, 3.86, 0.74, wood);
  // Sawblade and open timber lean-to.
  disc(m, slate, -1.43, 4.09, 1.68, 1.14);
  for (let i = 0; i < 12; i++)
    m.box('#b7c7cf', -1.43, 4.09, 1.67, 1.54, 0.18, 0.1, (i * Math.PI) / 12);
  disc(m, gold, -1.43, 4.09, 1.86, 0.39);
  for (const z of [-2.65, 0.11]) m.box(wood, 3.06, 1.39, z, 0.22, 2.68, 0.22);
  m.box(wood, 1.82, 2.92, -1.32, 3.31, 0.23, 3.38, -0.26);
  m.box(snow, 1.82, 3.07, -1.32, 3.25, 0.14, 3.29, -0.26);
  logs(m, 1.95, 1.39);
  chimney(m, -2.51, -2, 5.61, brick);
  return 6.09;
}

export function forge(m: Miniatures, site: AtlasSite) {
  walls(m, '#906555', -0.57, 1.22, 5.52, 3.01, 4.15);
  sawRoof(m, -0.57, 3.04, -0.84, 5.74, 4.34, slate, 2);
  stack(m, 2.68, -1.87, 6.53, slate, 1.56);
  m.box(wood, -1.88, 1.19, 1.25, 2.05, 2.19, 0.33);
  m.glow(-1.88, 1.07, 1.67, 5.62, '#ff3c10', 0.73);
  m.pool(-1.88, 2.27, 4.62, 5.72, 0.78, 0.12, '#ff6423');
  m.part('pane', '#ff8c29', -1.88, 0.91, 1.43, 1.61, 1.39, 0.09);
  for (let i = -2; i <= 2; i++) m.box(slate, -1.88 + i * 0.34, 1.08, 1.52, 0.08, 1.85, 0.09);
  door(m, 0.64, 1.26);
  m.sign(site.name, -0.53, 2.73, 1.45, 4.32, 0.76, slate);
  // A sprocket and anvil on the paved apron.
  m.part('ring', gold, 2.44, 2.33, 1.25, 2.58, 2.58, 3);
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6;
    m.box(gold, 2.44 + Math.cos(a) * 1.26, 2.33 + Math.sin(a) * 1.26, 1.25, 0.42, 0.32, 0.37, a);
    if (i < 3) m.box(slate, 2.44, 2.33, 1.25, 2.05, 0.21, 0.19, a * 2);
  }
  disc(m, slate, 2.44, 2.33, 1.25, 0.82, 0.64);
  m.part('taper', slate, -1.12, 0.59, 2.19, 1.16, 1.08, 0.89);
  m.box(slate, -1.12, 1.15, 2.19, 1.69, 0.41, 0.79);
  m.part('cone', slate, -2.19, 1.16, 2.19, 0.49, 0.79, 0.52, Math.PI / 2);
  return 7;
}

export function power(m: Miniatures, site: AtlasSite) {
  walls(m, '#687d97', -1.78, 1.15, 3.35, 3.1, 4.09);
  terrace(m, -1.78, 3.13, -0.91, 3.42, 4.28, slate);
  windowPane(m, -1.78, 1.38, 1.15, 2.68, 1.24, slate);
  m.sign(site.name, -1.78, 2.67, 1.36, 3.21, 0.76, slate);
  // Lattice pylon and ceramic insulators.
  for (const s of sides) {
    m.box(slate, 1.87 + s * 0.94, 3.89, -1.51, 0.23, 7.93, 0.24, s * 0.13);
    for (let j = 0; j < 3; j++)
      m.box(slate, 1.87, 1.35 + j * 1.97, -1.51, 0.14, 2.81, 0.14, s * 0.78);
    for (const h of [6.01, 7.56]) {
      m.box(slate, 1.87, h, -1.51, 4.09, 0.21, 0.25);
      for (let i = 0; i < 4; i++)
        m.part('post', '#69b9bd', 1.87 + s * 1.72, h - 0.21 - i * 0.18, -1.51, 0.43, 0.13, 0.43);
    }
  }
  for (const x of [1, 2.7]) {
    m.box(slate, x, 1.06, 0.92, 1.41, 1.81, 1.99);
    for (let i = -3; i <= 3; i++) m.box('#a6bbc1', x + i * 0.19, 1.04, 1.91, 0.1, 1.57, 0.28);
    for (const s of sides) m.part('post', red, x + s * 0.37, 2.24, 0.92, 0.23, 0.62, 0.23);
  }
  m.box(slate, -1.76, 4.78, 0.17, 0.23, 2.96, 0.21);
  disc(m, slate, -1.76, 5.03, 0.31, 2.68);
  m.glow(-1.76, 5.03, 0.65, 4.81, '#ffb83e', 0.44);
  for (const s of sides) m.bulb(1.87 + s * 1.72, 7.73, -1.51, 0.22, '#ff605c', '#ff2028');
  for (const s of sides)
    m.part('pane', '#ffdd5a', -1.76 - s * 0.11, 5.03 + s * 0.49, 0.54, 0.44, 1.34, 0.18, -0.56);
  m.part('pane', '#ffdd5a', -1.76, 5.03, 0.55, 1.04, 0.35, 0.19);
  return 8;
}

export function warehouse(m: Miniatures, site: AtlasSite) {
  walls(m, '#648ba3', 0, 0.74, 6.76, 3.39, 3.91);
  roof(m, 0, 3.39, -1.23, 6.78, 3.91, 0.91, slate);
  for (const s of sides) {
    roller(m, s * 1.63, 0.75, 2.59, 2.53);
    m.box('#f0b541', s * 3.11, 1.25, 0.89, 0.17, 2.36, 0.15);
  }
  sidePanes(m, 3.38, -1.21, 2.42, 3, blue);
  m.sign(site.name, 0, 3.07, 0.97, 4.11, 0.78, slate);
  for (let i = 0; i < 3; i++) crates(m, -2.69 + i * 1.1, 1.88, i === 0 ? 3 : 1);
  crates(m, 2.58, 2.15);
  return 4.77;
}

function truck(m: Miniatures, x: number, z: number, color: string) {
  m.box(slate, x, 0.62, z, 1.89, 0.35, 3.99);
  m.box(color, x, 1.39, z + 1.19, 1.89, 1.34, 1.51);
  m.box(blue, x, 1.69, z + 1.96, 1.61, 0.52, 0.05);
  m.box(cream, x, 2.08, z + 1.16, 1.97, 0.16, 1.71);
  m.box('#e3dbc6', x, 1.51, z - 0.91, 2.02, 1.89, 2.48);
  m.box(color, x, 1.87, z - 0.91, 2.04, 0.31, 2.52);
  for (const s of sides) {
    for (const axle of [-1.35, 1.3])
      m.part('post', '#202635', x + s * 0.92, 0.54, z + axle, 0.78, 0.36, 0.78, Math.PI / 2);
    m.box('#ffe285', x + s * 0.67, 1.07, z + 1.97, 0.34, 0.22, 0.1);
  }
  m.box(slate, x, 0.72, z + 2.01, 2.01, 0.18, 0.15);
}
export function transport(m: Miniatures, site: AtlasSite) {
  m.box('#9ba7ad', 0, 0.12, 0, 7.13, 0.06, 5.71);
  walls(m, '#c17a47', -2.21, 0.59, 2.35, 3.64, 3.53);
  terrace(m, -2.21, 3.67, -1.16, 2.43, 3.61, red);
  door(m, -2.21, 0.59);
  windowPane(m, -2.21, 2.96, 0.59, 1.64, 0.72);
  for (const x of [-0.79, 1.52, 3.69]) m.box(cream, x, 0.17, 0, 0.09, 0.06, 5.12);
  for (const x of [-0.73, 3.54]) m.box(slate, x, 1.8, -1.18, 0.19, 3.51, 0.19);
  m.sign(site.name, 1.41, 3.48, -1.11, 4.59, 0.89, brick);
  truck(m, 0.34, 0.56, red);
  truck(m, 2.59, -0.54, fir);
  return 4.25;
}

export function textile(m: Miniatures, site: AtlasSite) {
  walls(m, '#cd9b78', 0, 1.21, 6.47, 3.78, 4.37);
  sawRoof(m, 0, 3.79, -0.98, 6.76, 4.69, fir, 3);
  sidePanes(m, 3.24, -0.99, 1.57, 3);
  windowPane(m, -1.54, 1.45, 1.21, 2.35, 1.64);
  door(m, 1.41, 1.21);
  m.sign(site.name, 0, 3.12, 1.43, 4.49, 0.8, fir);
  for (const [i, color] of [fir, red, gold].entries()) {
    for (const h of [0.35, 1.77]) m.part('post', wood, -2.5 + i, h, 2.18, 0.99, 0.16, 0.99);
    m.part('post', color, -2.5 + i, 1.01, 2.18, 0.78, 1.38, 0.78);
  }
  stack(m, -2.47, -2.23, 7.27, brick);
  return 7.6;
}

export function materialsYard(m: Miniatures, site: AtlasSite) {
  const fill = site.firms[0]?.productionRecipeId === 'dig-clay' ? '#bf684c' : '#d9b376';
  walls(m, '#a08764', -1.96, 0.8, 2.91, 3.3, 3.47);
  terrace(m, -1.96, 3.35, -0.94, 2.91, 3.47, slate);
  door(m, -1.96, 0.81, slate);
  m.sign(site.name, -1.96, 2.85, 1.02, 3.14, 0.79, slate);
  for (const x of [0.56, 2.86]) m.box(slate, x, 1.87, -1.52, 0.21, 3.56, 0.21);
  m.part('bowl', gold, 1.71, 3.43, -1.52, 3.26, 2.15, 3.26);
  m.part('cone', fill, 1.71, 4.59, -1.52, 2.94, 1.24, 2.94);
  for (const x of [-1.72, 0.45, 2.62]) {
    m.box(wood, x - 1, 0.53, 2.19, 0.14, 0.91, 1.93);
    m.part('cone', fill, x, 0.91, 2.19, 2.14, 1.72, 1.96);
  }
  m.box(wood, 3.61, 0.53, 2.19, 0.14, 0.91, 1.93);
  return 5.52;
}

export function waterWorks(m: Miniatures, site: AtlasSite) {
  const aqua = '#30869c';
  walls(m, '#acdbe1', -1.72, 1.68, 3.42, 2.8, 4.12);
  terrace(m, -1.72, 2.86, -0.38, 3.55, 4.29, aqua);
  windowPane(m, -2.46, 1.18, 1.68, 1.28, 1.14, slate);
  m.box(slate, -0.78, 0.98, 1.76, 0.88, 1.93, 0.13);
  m.sign(site.name, -1.72, 2.41, 1.83, 3.18, 0.79, aqua);
  // Elevated tank with a service ladder and two low settling basins.
  for (const s of sides) {
    for (const z of [-2.4, -0.6]) m.part('post', slate, 1.87 + s * 0.9, 2, z, 0.24, 4, 0.24);
    m.box(slate, 1.87, 2, -0.58, 0.14, 3.4, 0.14, s * 0.55);
    m.part('post', aqua, 1.86 + s * 0.86, 0.55, 1.55, 1.63, 1, 1.63);
    m.part('post', '#75cef0', 1.86 + s * 0.86, 1.06, 1.55, 1.41, 0.08, 1.41);
    m.box(cream, 1.86 + s * 0.24, 2.45, 0.17, 0.07, 4.8, 0.07);
  }
  for (let i = 0; i < 12; i++) m.box(cream, 1.86, 0.42 + i * 0.38, 0.17, 0.51, 0.08, 0.08);
  m.part('post', aqua, 1.87, 4.94, -1.5, 3.29, 2.3, 3.29);
  for (const y of [3.92, 5.8, 6.1]) m.part('post', snow, 1.87, y, -1.5, 3.44, 0.19, 3.44);
  m.part('cone', snow, 1.87, 6.39, -1.5, 3.49, 0.53, 3.49);
  m.bulb(1.87, 6.79, -1.5, 0.22, '#ff605c', '#ff2028');
  return 7;
}

// Track-side freight yard with overhead gantry and ribbed containers.
export function freightStation(m: Miniatures, site: AtlasSite) {
  for (const s of sides) {
    m.box(slate, 3 * s, 2, 0, 0.3, 4, 0.35);
    m.box(gold, 3 * s, 2, -1.5, 0.28, 4, 0.29);
    m.box(gold, s * 3, 4, -0.75, 0.46, 0.32, 2.1);
    m.box(slate, 0, 0.15, s * 1.3, 7.3, 0.15, 0.14);
    m.box(wood, 0, 0.14, s * 1.6, 7.3, 0.15, 0.12);
    m.box(s > 0 ? brick : fir, 1.65 * s, 1, -2, 2.95, 1.85, 1.45);
    for (let i = -5; i <= 5; i++)
      m.box(s > 0 ? red : blue, 1.65 * s + i * 0.24, 1, -1.25, 0.07, 1.71, 0.07);
    m.box(snow, 1.65 * s, 2, -2, 3.1, 0.2, 1.55);
  }
  m.box(gold, 0, 4, 0, 7, 0.55, 0.44);
  m.box(snow, 0, 4.34, 0, 7.1, 0.15, 0.48);
  m.sign(site.name, 0, 4.1, 0.26, 2.87, 0.9, slate);
  m.box(slate, -1, 3, 0, 0.07, 1.5, 0.08);
  m.part('ring', gold, -1, 2.13, 0, 0.46, 0.46, 0.53);
  crates(m, 1.9, 2.1);
  truck(m, -1.65, 1.03, red);
  return 4.65;
}

export function passengerStation(m: Miniatures, site: AtlasSite) {
  walls(m, '#ad553b', 0, -0.28, 6.55, 3.64, 2.8);
  roof(m, 0, 3.65, -1.68, 6.55, 2.8, 1.34, fir, true);
  door(m, 0, -0.28, fir, 1.35);
  for (const s of sides) {
    windowPane(m, s * 1.99, 1.39, -0.28, 1.88, 1.51);
    m.box(fir, s * 3.15, 1.35, 1, 0.14, 2.7, 0.15);
  }
  m.box(fir, 0, 2.7, 0.49, 6.94, 0.16, 1.89);
  m.box(snow, 0, 2.84, 0.49, 7, 0.14, 1.98);
  m.sign(site.name, 0, 3.47, -0.17, 3.81, 0.98, fir);
  m.box(cream, 0, 1.09, 2.2, 5.49, 1.61, 1.57);
  m.box(fir, 0, 0.66, 2.2, 5.54, 0.48, 1.61);
  for (let i = -3; i <= 3; i++) m.box(blue, i * 0.74, 1.43, 3, 0.66, 0.67, 0.04);
  for (const s of sides) {
    m.box(blue, s * 2.76, 1.45, 2.2, 0.05, 0.69, 1.41);
    m.bulb(2.8, 0.76, 2.2 + s * 0.52, 0.16);
    m.part('post', '#24314a', s * 1.76, 0.49, 2.98, 0.79, 0.23, 0.79, 0, 0, Math.PI / 2);
  }
  return 5.1;
}
