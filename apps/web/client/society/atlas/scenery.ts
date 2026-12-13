import { Miniatures } from './geometry';
import { riverX, seed, type Plot, type Point } from './layout';
import { buildSite, pine } from './models';

function lantern(m: Miniatures, x: number, z: number) {
  m.part('post', '#344756', x, 1.16, z, 0.11, 2.32, 0.11);
  m.box('#ffb83b', x, 2.47, z, 0.45, 0.55, 0.45);
  m.part('gable', '#433d44', x, 2.92, z, 0.77, 0.35, 0.77);
  m.box('#ce3928', x, 2.08, z, 0.23, 0.2, 0.24);
}

function river(m: Miniatures, depth: number, streets: Set<number>) {
  m.at(riverX, 0);
  m.box('#5ba1b6', 0, -0.18, 0, 10, 0.29, depth);
  for (const side of [-1, 1]) {
    m.box('#b1dbe2', side * 4, 0, 0, 1.68, 0.03, depth);
    for (let z = -depth / 2; z < depth / 2; z += 2) {
      const w = seed(String(z)) % 5;
      m.box('#e8f6fe', side * 4.68, 0.04, z, 1.23 + w * 0.33, 0.15, 2.03);
      m.box('#84c2ce', side * (0.4 + w * 0.61), 0, z + side * 0.62, 0.11, 0.04, 0.8 + w * 0.34);
    }
  }
  for (const z of streets) {
    if ((z + 5) % 20 !== 0) continue;
    m.box('#81554a', 1, 0.16, z, 11.3, 0.38, 3.63);
    m.box('#d8ccbd', 1, 0.36, z, 11.35, 0.05, 3.4);
    for (const side of [-1, 1]) {
      const edge = z + side * 1.77;
      m.box('#703b30', 1, 1, edge, 11.4, 0.17, 0.19);
      for (let i = -4; i <= 6; i++) m.box('#955443', i, 0.65, edge, 0.17, 0.88, 0.16);
      for (const i of [-4, 6]) lantern(m, i, edge);
    }
  }
}

export function townscape(plots: readonly Plot[]) {
  const m = new Miniatures();
  const heights = new Map<string, number>();
  const xs = plots.map((p) => p.x),
    zs = plots.map((p) => p.z);
  const left = Math.min(0, ...xs) - 5,
    right = Math.max(0, ...xs) + 5;
  const back = Math.min(0, ...zs) - 5,
    front = Math.max(0, ...zs) + 5;
  const size = Math.max(right - left, front - back, 45);
  const depth = size * 5;
  const white = '#e4edf6';
  for (const sign of [-1, 1])
    m.box(white, riverX + sign * (depth / 2 + 4.7), -0.27, 0, depth, 0.54, depth);
  const streets = new Set(zs.flatMap((z) => [z - 5, z + 5]));
  river(m, depth, streets);
  const roads = new Set<string>();
  for (const plot of plots) {
    const { site, x, z } = plot;
    m.at(x, z);
    m.box('#c2c9cf', 0, 0.018, 0, 8.04, 0.1, 8.04);
    m.box('#f0f0ee', 0, 0.078, 0, 7.88, 0.052, 7.88);
    m.box('#c2b7a8', 0, 0.108, 3, 1.45, 0.02, 1.86);
    for (const sign of [-1, 1]) {
      for (const vertical of [true, false]) {
        const a = vertical ? sign * 5 : 0,
          b = vertical ? 0 : sign * 5;
        const key = [x + a, z + b].join('/');
        if (roads.has(key)) continue;
        roads.add(key);
        const w = vertical ? 2.45 : 12.45,
          d = vertical ? 12.45 : 2.45;
        m.box('#9ba4b2', a, vertical ? 0.012 : 0.014, b, w, 0.04, d);
        for (const k of [-0.56, 0.56])
          m.box(
            '#c4cbd5',
            a + (vertical ? k : 0),
            0.036,
            b + (vertical ? 0 : k),
            vertical ? 0.14 : 7.9,
            0.012,
            vertical ? 7.9 : 0.14,
          );
      }
    }
    const n = seed(site.id);
    pine(m, -3.16, -2.82, 2.65 + (n % 4));
    pine(m, 3.2, -2.91, 2.55 + ((n >>> 3) % 3));
    lantern(m, -3.5, 3.48);
    if (n % 3 === 0) pine(m, 3.22, 2.42, 2.4);
    if (site.kind === 'residence') {
      m.box('#955846', 0, 0.51, -3.48, 6.95, 0.13, 0.11);
      for (let i = -8; i <= 8; i++) m.box('#ad7351', i * 0.42, 0.46, -3.5, 0.18, 0.76, 0.14);
    }
    m.at(x, z, site.id);
    heights.set(site.id, buildSite(m, site));
  }
  m.at(0, 0);
  // A seeded belt of spruce and snowdrifts keeps mountains outside the growing street grid.
  for (let x = left - 78; x <= right + 78; x += 4)
    for (let z = back - 80; z <= front + 80; z += 4) {
      const n = seed(x + ':' + z + 'winter');
      const px = x + (n % 43) / 11,
        pz = z + ((n >>> 7) % 43) / 11;
      if (
        Math.abs(px - riverX) < 6 ||
        (px > left - 3 && px < right + 3 && pz > back - 3 && pz < front + 3)
      )
        continue;
      if (n % 4 === 0) continue;
      if (n % 11 === 0 && (px < left - 22 || px > right + 22 || pz < back - 22 || pz > front + 22))
        m.part('cone', '#d4e4f4', px, -1, pz, 18 + (n % 17), 7 + (n % 14), 20 + (n % 16));
      else pine(m, px, pz, 2.2 + ((n >>> 13) % 60) / 10);
    }
  m.build();
  return { m, heights, left, right, back, front, size };
}

export function villagers(markers: ReadonlyMap<string, Point>) {
  const m = new Miniatures();
  for (const [id, { x, z }] of markers) {
    const n = seed(id);
    m.at(x, z, id, ((n % 15) - 7) / 9);
    const parka = ['#d63029', '#255294', '#2e856c', '#dc7515', '#993674', '#50328a'][n % 6]!;
    for (const side of [-1, 1]) {
      m.box('#27374b', side * 0.12, 0.26, 0, 0.18, 0.39, 0.21);
      m.box(parka, side * 0.28, 0.65, 0, 0.14, 0.39, 0.22, side * 0.21);
    }
    m.box(parka, 0, 0.63, 0, 0.48, 0.59, 0.39);
    m.box('#ffcc87', 0, 0.9, 0, 0.52, 0.12, 0.48);
    m.box('#f5b48a', 0, 1.13, 0, 0.51, 0.44, 0.47);
    for (const i of [-1, 1]) m.box('#342f35', i * 0.12, 1.14, 0.24, 0.063, 0.08, 0.03);
    m.box(parka, 0, 1.4, 0, 0.61, 0.27, 0.6);
    m.box('#ffffff', 0, 1.61, 0, 0.18, 0.19, 0.18);
  }
  m.build();
  return m;
}
