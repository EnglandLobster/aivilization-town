import type { BufferGeometry } from 'three';
import type { Style } from './buildings';
import { Sculpt } from './sculpt';

const snow = '#eef3fb';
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
function pine(s: Sculpt, x: number, z: number, h: number) {
  s.lathe('#4b3629', x, 0, z, h * 0.04, h * 0.03, h * 0.2, 5);
  for (let i = 0; i < 4; i++) {
    const r = h * (0.29 - 0.0575 * i),
      y = h * (0.11 + 0.18 * i);
    s.lathe(i % 2 ? '#1d4a37' : '#235440', x, y, z, r, 0, h * 0.3, 8, {}, i);
    s.lathe('#dfe9f5', x, y + h * 0.1, z, r * 0.68, 0, h * 0.21, 8, {}, i + 0.3);
  }
}

/** Land with nothing on it yet: a fence, snow and a board. */
export function emptyLot(w: number, d: number, style: Style): BufferGeometry {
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
