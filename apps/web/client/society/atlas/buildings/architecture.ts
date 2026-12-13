import type { Miniatures } from '../geometry';
export type { Miniatures } from '../geometry';
export const snow = '#fdfeff',
  wood = '#54332b',
  oak = '#b5723d',
  warm = '#ffbe54',
  cream = '#ffebc1',
  fir = '#165755',
  brick = '#b8412d',
  slate = '#32475e',
  blue = '#6095b7',
  gold = '#eba738',
  red = '#cb2828';
export const sides = [-1, 1] as const;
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
        m.bulb(
          x + Math.cos(a) * w * 0.49,
          y - h * 0.215,
          z + Math.sin(a) * w * 0.49,
          0.035 * h,
          ['#ffed8c', '#ff4b29', '#75fbe7'][j % 3],
          ['#ff9929', '#ff3917', '#28eae7'][j % 3],
        );
      }
  }
  if (festive) {
    const scale = h / 8;
    m.part('star', '#ffed83', x, h * 1.07, z, 1.61 * scale, 1.61 * scale, 0.23 * scale);
    m.sparkle(x, h * 1.11, z);
    m.glow(x, h * 1.07, z, h * 0.6, '#ffb039', 0.85);
    m.pool(x, z, h * 1.35, h * 1.35, 0.84);
    for (let i = 0; i < 6; i++) {
      const px = x + Math.sin(i) * 1.9 * scale,
        pz = z + Math.cos(i) * 1.9 * scale;
      m.box(
        i % 2 ? '#f03225' : fir,
        px,
        0.1 + 0.37 * scale,
        pz,
        0.88 * scale,
        0.78 * scale,
        0.84 * scale,
      );
      m.box(warm, px, 0.1 + 0.37 * scale, pz, 0.17 * scale, 0.8 * scale, 0.86 * scale);
    }
  }
}

// All builders work in local metres. Ground is at 0.1, facade towards +Z.
// Walls are specified by front edge so storefronts stay flush when depth changes.
export function walls(
  m: Miniatures,
  color: string,
  x: number,
  front: number,
  w: number,
  h: number,
  d: number,
) {
  m.box(color, x, h / 2, front - d / 2, w, h, d);
  m.box('#766d67', x, 0.24, front - d / 2, w + 0.1, 0.33, d + 0.1);
  m.box(cream, x, h - 0.1, front - d / 2, w + 0.14, 0.16, d + 0.14);
}
export function roof(
  m: Miniatures,
  x: number,
  y: number,
  z: number,
  w: number,
  d: number,
  rise: number,
  color: string,
  cross = false,
) {
  const yaw = cross ? Math.PI / 2 : 0;
  const span = (cross ? d : w) + 0.56,
    length = (cross ? w : d) + 0.56;
  const angle = Math.atan2(rise, span / 2),
    panel = Math.hypot(rise, span / 2);
  m.part('ridge', cream, x, y + rise / 2, z, span - 0.3, rise, length - 0.45, 0, yaw);
  for (const s of sides) {
    const px = cross ? x : x + (s * span) / 4,
      pz = cross ? z + (s * span) / 4 : z;
    const tile = (c: string, offset: number, width: number, thickness: number, depth: number) =>
      m.box(
        c,
        px,
        y + rise / 2 + offset,
        pz,
        cross ? depth : width,
        thickness,
        cross ? width : depth,
        cross ? 0 : -s * angle,
        0,
        cross ? s * angle : 0,
      );
    tile(color, 0, panel + 0.14, 0.32, length);
    tile(snow, 0.2, panel * 0.86, 0.15, length - 0.18);
  }
  // Fairy lights follow the actual edge of the roof including transverse gables.
  const count = Math.ceil((cross ? length : span) / 0.48);
  for (let i = 0; i <= count; i++) {
    const t = i / count - 0.5;
    m.bulb(
      x + t * (cross ? length : span),
      y + (cross ? 0 : rise * (1 - 2 * Math.abs(t))) - 0.06,
      z + (cross ? span : length) / 2 + 0.065,
      0.12,
    );
  }
  m.box(color, x, y + rise + 0.1, z, cross ? length : 0.22, 0.23, cross ? 0.22 : length);
}
export function mansard(
  m: Miniatures,
  x: number,
  y: number,
  z: number,
  w: number,
  d: number,
  h: number,
  color: string,
) {
  m.part('hip', color, x, y + h / 2, z, w + 0.5, h, d + 0.5);
  m.part('hip', snow, x, y + h * 0.73, z, w * 0.85, h * 0.65, d * 0.85);
}
export function terrace(
  m: Miniatures,
  x: number,
  y: number,
  z: number,
  w: number,
  d: number,
  color: string,
) {
  m.box(color, x, y, z, w + 0.36, 0.29, d + 0.36);
  m.box(snow, x, y + 0.19, z, w + 0.18, 0.14, d + 0.18);
}
export function windowPane(
  m: Miniatures,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  trim = wood,
  glass = warm,
) {
  m.box(trim, x, y, z, w + 0.16, h + 0.16, 0.12);
  const cool = glass === blue;
  m.part('pane', cool ? '#ffe1a2' : '#ffc456', x, y, z + 0.07, w, h, 0.06);
  m.glow(x, y, z + 0.19, Math.min(5, w + 2.55), cool ? '#ffb657' : '#ff8325', 0.34);
  if (y < 2.4) m.pool(x, z + 0.88, w + 3, 4.8, 0.39);
  const bars = Math.max(2, Math.ceil(w / 0.76));
  for (let i = 1; i < bars; i++)
    m.box(trim, x - w / 2 + (w * i) / bars, y, z + 0.12, 0.055, h, 0.06);
  m.box(trim, x, y + h * 0.19, z + 0.12, w, 0.065, 0.06);
  m.box(cream, x, y - h / 2 - 0.09, z + 0.1, w + 0.32, 0.14, 0.33);
}
export function sidePanes(m: Miniatures, x: number, z: number, y: number, n: number, glass = warm) {
  for (let i = 0; i < n; i++) {
    const p = z + (i - (n - 1) / 2) * 1.31;
    m.box(slate, x, y, p, 0.13, 1.14, 0.91);
    m.part('pane', glass === blue ? '#ffe4a1' : '#ffc156', x + 0.07, y, p, 0.1, 0.96, 0.74);
    m.glow(x + 0.21, y, p, 3.15, '#ff962a', 0.33);
    if (y < 2.4) m.pool(x + 0.62, p, 3.95, 3, 0.32);
    m.box(cream, x + 0.1, y - 0.57, p, 0.32, 0.12, 1.04);
    m.box(wood, x + 0.13, y, p, 0.05, 1, 0.06);
  }
}
export function door(m: Miniatures, x: number, z: number, trim = wood, w = 1.03) {
  m.box(cream, x, 1.19, z, w + 0.28, 2.22, 0.18);
  m.box(trim, x, 1.14, z + 0.11, w, 2.09, 0.16);
  m.part('pane', '#ffe382', x, 1.53, z + 0.21, w * 0.72, 0.85, 0.06);
  m.glow(x, 1.53, z + 0.29, 3.45);
  m.pool(x, z + 1.43, 3.56, 5.48, 0.53);
  m.box(gold, x + w * 0.34, 1, z + 0.25, 0.12, 0.14, 0.1);
  m.box('#a69c8e', x, 0.16, z + 0.26, w + 0.45, 0.21, 0.56);
}
export function awning(
  m: Miniatures,
  x: number,
  y: number,
  z: number,
  w: number,
  color: string,
  n = 9,
) {
  for (let i = 0; i < n; i++) {
    const dx = x + w * ((i + 0.5) / n - 0.5),
      stripe = i % 2 ? cream : color;
    m.box(stripe, dx, y, z + 0.47, w / n + 0.002, 0.13, 1.12, 0, 0, 0.35);
    m.box(stripe, dx, y - 0.29, z + 0.98, w / n, 0.26, 0.09);
    m.bulb(dx, y - 0.44, z + 1, 0.135);
  }
}
export function chimney(m: Miniatures, x: number, z: number, h: number, color = brick, w = 0.61) {
  m.box(color, x, h / 2, z, w, h, w);
  m.box(wood, x, h, z, w + 0.17, 0.28, w + 0.17);
  m.box(snow, x, h + 0.18, z, w + 0.17, 0.12, w + 0.17);
  m.chimney(x, h + 0.3, z);
  m.box('#453633', x, h + 0.25, z, w * 0.68, 0.1, w * 0.68);
}
export function garland(m: Miniatures, x: number, y: number, z: number, w: number) {
  for (let i = 0; i <= 16; i++) {
    const t = i / 16,
      dx = x + (t - 0.5) * w,
      dy = y - 0.33 * Math.sin(t * 2 * Math.PI) ** 2;
    m.part('ball', fir, dx, dy, z, w / 10, 0.31, 0.27);
    if (i % 2 === 0)
      m.bulb(
        dx,
        dy - 0.08,
        z + 0.15,
        0.18,
        i % 4 ? '#ffec81' : '#ff553a',
        i % 4 ? '#ffbd30' : '#ff4023',
      );
  }
}
export function barrel(m: Miniatures, x: number, z: number, h = 1.12, color = oak) {
  m.part('post', color, x, 0.11 + h / 2, z, 0.83, h, 0.83);
  for (const t of [0.18, 0.82]) m.part('post', slate, x, 0.11 + h * t, z, 0.87, 0.11, 0.87);
  m.part('post', snow, x, 0.13 + h, z, 0.82, 0.09, 0.82);
}
export function bench(m: Miniatures, x: number, z: number, w = 1.8) {
  for (const s of sides) m.box(slate, x + s * w * 0.36, 0.4, z, 0.14, 0.55, 0.46);
  m.box(oak, x, 0.61, z, w, 0.14, 0.58);
  m.box(oak, x, 0.9, z - 0.26, w, 0.56, 0.11);
  m.box(snow, x, 1.2, z - 0.26, w, 0.1, 0.13);
}
export function disc(
  m: Miniatures,
  color: string,
  x: number,
  y: number,
  z: number,
  d: number,
  depth = 0.16,
) {
  m.part('post', color, x, y, z, d, depth, d, 0, 0, Math.PI / 2);
}
export function clock(m: Miniatures, x: number, y: number, z: number, d: number) {
  disc(m, wood, x, y, z, d);
  m.part('litPost', '#ffe097', x, y, z + 0.09, d * 0.86, 0.16, d * 0.86, 0, 0, Math.PI / 2);
  m.glow(x, y, z + 0.2, d * 2.4, '#ffba42', 0.31);
  m.box(wood, x - d * 0.09, y + d * 0.1, z + 0.18, 0.1, d * 0.33, 0.07, 0.7);
  m.box(wood, x + d * 0.12, y + d * 0.08, z + 0.18, d * 0.34, 0.1, 0.07, 0.54);
}
export function flag(m: Miniatures, x: number, z: number, h: number, color = red) {
  m.part('post', slate, x, h / 2, z, 0.09, h, 0.09);
  m.part('ball', gold, x, h, z, 0.21, 0.21, 0.21);
  m.box(color, x + 0.58, h - 0.48, z, 1.16, 0.68, 0.09);
}
