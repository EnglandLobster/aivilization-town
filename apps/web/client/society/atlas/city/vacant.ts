import type { BufferGeometry } from 'three';
import type { Style } from './buildings';
import { Sculpt } from './sculpt';

const snow = '#eef3fb';
function pine(s: Sculpt, x: number, z: number, h: number) {
  s.lathe('#4b3629', x, 0, z, h * 0.04, h * 0.03, h * 0.2, 5);
  for (let i = 0; i < 4; i++) {
    const r = h * (0.29 - 0.0575 * i),
      y = h * (0.11 + 0.18 * i);
    s.lathe(i % 2 ? '#1d4a37' : '#235440', x, y, z, r, 0, h * 0.3, 8, {}, i);
    s.lathe('#dfe9f5', x, y + h * 0.1, z, r * 0.68, 0, h * 0.21, 8, {}, i + 0.3);
  }
}

/** Land nobody has built on: a garden, open on all sides, with a small board that says it is a lot. */
export function emptyLot(w: number, d: number, style: Style): BufferGeometry {
  const s = new Sculpt();
  const board = () => {
    const [x, z] = [w * 0.34, d / 2 - 0.9];
    s.box('#6b4a36', x, 0, z, 0.1, 1.1, 0.1);
    s.box('#d9c9a4', x, 0.75, z + 0.06, 0.8, 0.45, 0.06);
    if (style === 'jp') s.box(snow, x, 1.2, z + 0.04, 0.9, 0.09, 0.16);
  };
  if (style === 'jp') {
    // Under the snow, with a few young pines and stones.
    const n = Math.min(9, Math.round((w * d) / 34));
    for (let i = 0; i < n; i++) {
      const a = i * 2.4,
        r = 0.42 * Math.sqrt((i + 0.6) / n);
      const [x, z] = [Math.sin(a) * r * w, Math.cos(a) * r * d - 0.6];
      if (i % 3 === 0) pine(s, x, z, 2.2 + (i % 4) * 0.7);
      else {
        const k = 0.4 + (i % 4) * 0.18;
        s.lathe('#4d5257', x, 0, z, k, k * 0.7, k * 0.8, 7);
        s.lathe(snow, x, k * 0.6, z, k * 0.85, k * 0.3, k * 0.4, 9);
      }
    }
    board();
    return s.build();
  }
  // Rows of greens over part of it, as neighbours plant what nobody uses; the rest is grass.
  const [bw, bd] = [w * 0.78, Math.min(d - 3, 12)];
  const rows = Math.max(1, Math.floor(bd / 1.5));
  const greens =
    style === 'cn' ? ['#6f8f3e', '#87a04c', '#5d7f3a'] : ['#4f6b3f', '#8a9150', '#61753c'];
  for (let i = 0; i < rows; i++) {
    const z = -d / 2 + 1.3 + i * 1.5,
      long = bw * (0.72 + 0.28 * Math.abs(Math.sin(i * 2.1 + w)));
    s.box('#7a654c', -w * 0.06, 0, z, long, 0.07, 0.85);
    s.box(greens[i % greens.length]!, -w * 0.06, 0.07, z, long - 0.4, 0.16, 0.42);
  }
  board();
  return s.build();
}
