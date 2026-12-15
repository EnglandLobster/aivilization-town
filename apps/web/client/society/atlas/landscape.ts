import type { AtlasMap } from '@aivilization/observability';
import { pine, snow, wood, slate, gold } from './buildings/architecture';
import { Miniatures } from './geometry';
import { seed, type Plot, type Point } from './layout';
import { metres, rectangle, type Roads } from './roads';
import { buildSite } from './models';

type Box = ReturnType<typeof rectangle>;
const sides = [-1, 1];
const inside = (x: number, z: number, b: Box, gap: number) =>
  Math.abs(x - b.x) < b.width / 2 + gap && Math.abs(z - b.z) < b.depth / 2 + gap;
function nearRoad(x: number, z: number, roads: Roads, gap: number) {
  return roads.segments.some(({ a, b }) => {
    const dx = b.x - a.x,
      dz = b.z - a.z;
    const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz)));
    return (x - a.x - dx * t) ** 2 + (z - a.z - dz * t) ** 2 < gap ** 2;
  });
}

function riverside(m: Miniatures, box: Box, roads: Roads) {
  const { width: w, depth: d } = box;
  m.box('#327790', 0, 0, 0, w, 0.06, d);
  for (const sign of sides) {
    m.box('#6cabc2', 0, 0.03, sign * d * 0.415, w, 0.025, d * 0.16);
    for (let x = 1 - w / 2; x < w / 2; x += 2) {
      const n = seed('ice' + x + sign);
      if (nearRoad(box.x + x, box.z + (sign * d) / 2, roads, 3)) continue;
      m.part(
        'ball',
        snow,
        x,
        0.06,
        sign * (d / 2 - 0.3),
        3,
        0.36 + (n % 5) * 0.09,
        1 + (n % 4) * 0.55,
      );
      m.box('#8cbfce', x, 0.04, sign * (1 + (n % 5)), 0.5 + (n % 3), 0.02, 0.16);
      if (n % 3 === 0)
        m.part('post', '#bfdae2', x, 0.08, sign * (d / 2 - 1.7), 2.4, 0.09, 1.3, 0, n % 7);
      if (n % 7 === 0) pine(m, x, sign * (d / 2 + 0.8), 3 + (n % 4));
    }
  }
}

function field(m: Miniatures, w: number, d: number) {
  m.box('#ad9162', 0, 0, 0, w, 0.03, d);
  for (let col = 0; col < 4; col++)
    for (let row = 0; row < 3; row++) {
      const x = (w * (col - 1.5)) / 4,
        z = (d * (row - 1)) / 3;
      m.box(
        ['#cfac68', '#a29853', '#d8bc87'][(col + row) % 3]!,
        x,
        0.021,
        z,
        w / 4 - 0.8,
        0.02,
        d / 3 - 0.8,
      );
      for (let i = -5; i <= 5; i++) {
        m.box(
          (i + col) % 3 ? '#ebdfbe' : '#faf3e7',
          x + (w * i) / 48,
          0.039,
          z,
          w / 95,
          0.028,
          d / 3 - 1.6,
        );
      }
      if (col === 0)
        for (let i = 0; i < 3; i++) {
          m.part('post', '#d69a44', x + i * 1.6, 1, z, 2, 1.5, 2, Math.PI / 2);
          m.part('ball', snow, x + i * 1.6, 1.87, z, 1.54, 0.4, 1.65);
        }
    }
}

function quarry(m: Miniatures, kind: string, w: number, d: number) {
  const fill = kind === 'kiln' ? '#b86546' : kind === 'sand-pit' ? '#d7ae69' : '#96887e';
  m.box(fill, 0, 0.008, 0, w, 0.04, d);
  for (const s of sides) {
    for (let i = -2; i <= 2; i++) {
      const x = w * i * 0.18,
        z = s * d * 0.37;
      const h = 2 + (seed(kind + i + s) % 6);
      m.part('cone', fill, x, h * 0.5, z, w * 0.19, h, d * 0.25);
      m.part('cone', snow, x, h * 0.83, z, w * 0.074, h * 0.39, d * 0.096);
    }
  }
  // Tracked excavator with a hinged boom and bucket.
  const x = w * 0.31;
  for (const s of sides) m.box('#364459', x, 0.51, s * 1.3, 6, 1, 0.82);
  m.box(gold, x, 1.57, 0, 5.3, 1.36, 3.6);
  m.box(slate, x + 0.7, 3.2, 0, 2.8, 2.4, 3);
  m.box('#80c3cd', x + 0.6, 3.42, 0.01, 2.71, 1.47, 3.08);
  m.box(snow, x + 0.7, 4.48, 0, 3, 0.24, 3.27);
  m.box(gold, x - 3.5, 4, 0, 0.78, 7, 1.1, 0.64);
  m.box(gold, x - 7, 4.4, 0, 0.62, 5.7, 0.91, -0.62);
  m.part('bowl', slate, x - 8.4, 1.46, 0, 2.34, 1.9, 2.54, 0.64);
}

function street(m: Miniatures, a: Point, b: Point, kind: string) {
  const dx = b.x - a.x,
    dz = b.z - a.z,
    d = Math.hypot(dx, dz);
  const w = kind === 'street' ? 3.4 : kind === 'rural' ? 2.45 : kind === 'path' ? 1.65 : 2.15;
  m.at(a.x, a.z, '', Math.atan2(dx, dz));
  m.box('#b0bcc9', 0, 0.05, d / 2, w + 0.7, 0.026, d + w);
  m.box(kind === 'rural' ? '#98765c' : '#737e91', 0, 0.077, d / 2, w, 0.026, d + w - 0.15);
  for (const s of sides) m.box('#cbd5df', s * w * 0.39, 0.091, d / 2, 0.08, 0.012, d);
  if (kind === 'street') {
    for (let z = 9; z < d - 6; z += 13) {
      const sign = Math.round(z / 13) % 2 ? 1 : -1;
      const u = sign * (w / 2 + 0.42);
      m.part('post', slate, u, 1.35, z, 0.1, 2.68, 0.1);
      m.part('pane', '#ffe09b', u, 2.8, z, 0.5, 0.55, 0.5);
      m.part('gable', wood, u, 3.21, z, 0.7, 0.36, 0.7);
      m.pool(u, z, 8, 8, 0.86);
      m.glow(u, 2.79, z, 4, '#ff9526', 0.8);
      pine(m, u + sign * 1.3, z + 3.5, 3.3);
    }
    for (let z = 2; z < d - 1; z += 2.8) m.box('#ffda90', 0, 0.1, z, 0.083, 0.01, 1.34);
  }
}

function woods(m: Miniatures, map: AtlasMap, roads: Roads, plots: readonly Plot[]) {
  m.at(0, 0);
  const w = map.bounds.widthM / metres,
    d = map.bounds.heightM / metres;
  const reserved = [
    ...map.parcels.map(rectangle),
    ...map.landUses.map(rectangle),
    ...plots.map((p) => ({ ...p, width: p.width!, depth: p.depth! })),
  ];
  // Keep decorative clusters off the street network, all plots and future sites.
  for (let x = -w / 2; x < w * 1.5; x += 10)
    for (let z = -d / 3; z < d * 1.34; z += 10) {
      const n = seed('grove/' + x + '/' + z);
      const px = x + (n % 95) / 10,
        pz = z + ((n >>> 8) % 95) / 10;
      const outer = px < 0 || pz < 0 || px > w || pz > d;
      if (outer) {
        if (n % 7 !== 0) continue;
        const h = 17 + (n % 43),
          r = 24 + ((n >>> 9) % 53);
        m.part('cone', '#7593b4', px, -2, pz, r, h, r * 1.23);
        m.part('cone', '#e0eaf7', px, h * 0.22 - 1, pz, r * 0.57, h * 0.57, r * 0.7);
        continue;
      }
      if (reserved.some((box) => inside(px, pz, box, 4)) || nearRoad(px, pz, roads, 5)) continue;
      if (n % 8 === 0) {
        m.part('ball', '#c7def0', px, -0.45, pz, 7, 2.7, 5);
        m.part('ball', snow, px, -0.35, pz, 6.8, 2.8, 4.9);
      }
      if (Math.cos(px * 0.049) + Math.sin(pz * 0.068) + Math.cos((px + pz) * 0.079) < -0.4 && n % 4)
        continue;
      const h = 2.8 + ((n >>> 5) % 47) / 10;
      pine(m, px, pz, h);
      if (n % 3 === 0) pine(m, px - 1.55, pz + 1.25, h * 0.65);
    }
}

// Keep the yard tied to the parcel even when the project becomes a new address.
function courtyard(m: Miniatures, depth: number, building: boolean) {
  if (depth < 11) return;
  const end = depth / 2 - 0.3;
  for (const s of sides) {
    for (let i = 0; i <= 10; i++) {
      const z = end * (i / 5 - 1);
      m.box(wood, 3.8 * s, 0.46, z, 0.13, 0.93, 0.14);
      m.box(snow, 3.8 * s, 0.96, z, 0.18, 0.12, 0.18);
    }
    for (const y of [0.26, 0.68]) {
      m.box(wood, 3.8 * s, y, 0, 0.088, 0.14, end * 2);
      m.box(wood, 2.55 * s, y, end, 2.52, 0.14, 0.1);
    }
    m.box(snow, 3.8 * s, 0.78, 0, 0.12, 0.085, end * 2);
    m.box(wood, 1.24 * s, 0.63, end, 0.22, 1.26, 0.22);
    m.bulb(1.24 * s, 1.32, end, 0.27);
    pine(m, s * 2.63, -end + 1.52, 3.92 + s * 0.91);
    for (let i = 0; i < 5; i++) {
      const x = s * (2 + (i % 3) * 0.53);
      m.part('ball', snow, x, 0.05, end - 0.59 - i * 0.4, 1.35, 0.52, 1.21);
    }
  }
  for (let z = 4; z < end; z += 0.54)
    m.box(building ? '#a78564' : '#a3a5aa', 0, 0.04, z, 1.66, 0.07, 0.44);
  for (let i = 0; i < 5; i++)
    m.box(building ? '#a87247' : '#8f6442', -2.67, 0.12 + i * 0.16, 4.85, 1.45, 0.15, 1.45);
  m.box(snow, -2.67, 0.86, 4.85, 1.49, 0.13, 1.49);
}

export function landscape(map: AtlasMap, plots: readonly Plot[], roads: Roads) {
  const m = new Miniatures(),
    heights = new Map<string, number>();
  const right = map.bounds.widthM / metres,
    front = map.bounds.heightM / metres,
    size = Math.max(right, front);
  m.box('#e5edf8', right / 2, -0.5, front / 2, size * 6, 0.94, size * 6);
  woods(m, map, roads, plots);
  for (const land of map.landUses) {
    const box = rectangle(land);
    const { x, z, width: w, depth: d } = box;
    m.at(x, z);
    switch (land.kind) {
      case 'water':
        riverside(m, box, roads);
        break;
      case 'farmland':
        field(m, w, d);
        break;
      case 'woodland':
        m.box('#9ebfc0', 0, 0, 0, w, 0.03, d);
        for (let i = 2; i < w; i += 3.6)
          for (let j = 2; j < d; j += 3.6) {
            const n = seed('forest' + i + '/' + j);
            const u = i - w / 2 + (n % 17) / 10,
              v = j - d / 2;
            if (
              !nearRoad(x + u, z + v, roads, 3) &&
              !plots.some((p) =>
                inside(x + u, z + v, { ...p, width: p.width!, depth: p.depth! }, 1),
              )
            )
              pine(m, u, v, 4 + (n % 6));
          }
        break;
      default:
        quarry(m, land.kind, w, d);
    }
  }
  for (const parcel of map.parcels) {
    const { x, z, width: w, depth: d } = rectangle(parcel);
    m.at(x, z);
    const color =
      parcel.use === 'residential' || parcel.use === 'residence'
        ? '#cfaa7c'
        : parcel.use === 'commercial'
          ? '#cd7250'
          : parcel.use === 'commons'
            ? '#5f9890'
            : '#8e889a';
    if (parcel.use !== 'commons') m.box('#ced8de', 0, 0, 0, w, 0.026, d);
    for (const s of sides) {
      m.box(color, 0, 0.02, (s * d) / 2, w, 0.039, 0.092);
      m.box(color, (s * w) / 2, 0.02, 0, 0.092, 0.039, d);
    }
  }
  for (const { a, b, kind } of roads.segments) street(m, a, b, kind);
  for (const { site, x, z, width: w = 8, depth: d = 8 } of plots) {
    // A place can include another surveyed plot, e.g. a grant in the market square.
    // Keep the original centre and fit its miniature clear of that parcel.
    let span = Math.min(w, d);
    if (!site.building?.parcel)
      for (const p of map.parcels) {
        if (p.use !== 'commercial' && p.use !== 'industrial' && p.use !== 'residential') continue;
        const lot = rectangle(p);
        const clearance = Math.max(
          Math.abs(x - lot.x) - lot.width / 2,
          Math.abs(z - lot.z) - lot.depth / 2,
        );
        if (clearance > 0) span = Math.min(span, clearance * 2);
      }
    const unit = span / 8;
    m.at(x, z, site.id);
    const trim = site.building?.parcel ? '#be7332' : '#a4b2be';
    const deck = site.building?.parcel ? 0.15 : 0.122;
    m.box(trim, 0, deck / 2, 0, w, deck, d);
    m.box('#f8f4e9', 0, deck, 0, w * 0.96, 0.012, d * 0.96);
    m.at(x, z, site.id, 0, unit, deck);
    if (site.building?.parcel) courtyard(m, d / unit, site.kind === 'construction');
    heights.set(site.id, deck + buildSite(m, site) * unit);
    for (const sign of sides) {
      const u = sign * 3.55;
      m.part('post', wood, u, 1.2, 3.55, 0.11, 2.36, 0.11);
      m.part('pane', '#ffe6ad', u, 2.47, 3.55, 0.46, 0.56, 0.46);
      m.part('gable', slate, u, 2.9, 3.55, 0.76, 0.34, 0.76);
      m.glow(u, 2.45, 3.55, 5.15, '#ff962f', 0.8);
      m.pool(u, 3.55, 8, 8, 0.88);
    }
  }
  m.build();
  m.lights.mount(m.group);
  return { m, heights, left: 0, right, back: 0, front, size };
}
