import { InstancedMesh, Matrix4 } from 'three';
import type { Traveller } from './travel';
import { Miniatures } from './geometry';
import { riverX, seed, type Plot } from './layout';
import { buildSite } from './models';
import { pine } from './buildings/architecture';

function lantern(m: Miniatures, x: number, z: number) {
  m.part('post', '#344756', x, 1.16, z, 0.11, 2.32, 0.11);
  m.part('pane', '#fff3b0', x, 2.47, z, 0.45, 0.55, 0.45);
  m.sparkle(x, 2.47, z);
  m.glow(x, 2.47, z, 5.25, '#ff8b21', 0.76);
  m.glow(x, 2.47, z, 1.76, '#ffda68', 0.88);
  m.pool(x, z, 7.3, 7.3, 0.83);
  m.pool(x, z, 3.7, 3.7, 0.44);
  m.part('gable', '#433d44', x, 2.92, z, 0.77, 0.35, 0.77);
  m.box('#ce3928', x, 2.08, z, 0.23, 0.2, 0.24);
  for (const side of [-1, 1]) m.box('#35282c', x + side * 0.21, 2.47, z + 0.21, 0.055, 0.56, 0.055);
  m.box('#35282c', x, 2.16, z, 0.58, 0.09, 0.58);
}

function river(m: Miniatures, depth: number, streets: Set<number>) {
  m.at(riverX, 0);
  m.box('#1b487b', 0, -0.18, 0, 10, 0.29, depth);
  for (const side of [-1, 1]) {
    m.box('#578db9', side * 4, 0, 0, 1.68, 0.03, depth);
    for (let z = -depth / 2; z < depth / 2; z += 2) {
      const n = seed(side + '/' + z);
      const w = n % 5;
      const drift = side * (4.69 + w * 0.08);
      m.part('ball', '#cee1f5', drift, 0.03, z, 1.64 + 0.29 * w, 0.43, 2.95);
      if (n % 3 === 0) {
        m.part('ball', '#6884a6', side * 3.86, 0.06, z, 1.68, 0.84, 1.36);
        m.part('ball', '#eff8ff', side * 3.86, 0.23, z, 1.52, 0.62, 1.19);
      }
      if (n % 4 === 0)
        m.part('post', '#94b7d9', side * 2.85, 0, z - 0.33, 1.28, 0.1, 2.23, 0, (n % 13) * 0.18);
      m.box('#e8f6fe', side * 4.68, 0.04, z, 1.23 + w * 0.33, 0.15, 2.03);
      m.box('#519ccc', side * (0.4 + w * 0.61), 0, z + side * 0.62, 0.11, 0.04, 0.8 + w * 0.34);
    }
  }
  for (const z of streets) {
    if ((z + 5) % 20 !== 0) continue;
    m.box('#81554a', 0, 0.16, z, 11.3, 0.38, 3.63);
    m.box('#d8ccbd', 0, 0.36, z, 11.35, 0.05, 3.4);
    for (const side of [-1, 1]) {
      const edge = z + side * 1.77;
      m.box('#703b30', 0, 1, edge, 11.4, 0.17, 0.19);
      for (let i = -5; i <= 5; i++) m.box('#955443', i, 0.65, edge, 0.17, 0.88, 0.16);
      for (const i of [-5, 5]) lantern(m, i, edge);
      for (let i = -10; i <= 10; i++) m.bulb(i * 0.51, 1.18, edge, 0.13);
      for (const x of [-2.6, 0, 2.6])
        m.pool(x, edge + side * 1.52, 1.75, 7.91, 0.48, 0.04, '#ffc863');
    }
  }
}

// The festive square is scenery only. The bulb string follows a shallow catenary.
function square(m: Miniatures) {
  m.part('post', '#a88465', 0, 0.12, 0, 6.97, 0.05, 6.97);
  m.part('post', '#d0b594', 0, 0.15, 0, 6.55, 0.04, 6.55);
  for (const side of [-1, 1]) {
    for (const x of [-3.49, 3.49]) {
      m.part('post', '#5e3230', x, 1.94, side * 3.41, 0.15, 3.82, 0.15);
      m.bulb(x, 3.97, side * 3.41, 0.33);
    }
    for (let i = 0; i < 16; i++) {
      const t = i / 16;
      const y = 3.83 + 3.6 * (Math.cosh(t - 0.5) - Math.cosh(0.5));
      const x = -3.49 + t * 6.98;
      m.box('#723e30', x + 0.22, y, side * 3.41, 0.5, 0.048, 0.052, 0.51 * (t - 0.5));
      m.bulb(
        x,
        y - 0.12,
        side * 3.41,
        0.14,
        i % 3 === 0 ? '#ff6753' : '#ffefac',
        i % 3 === 0 ? '#ff4015' : '#ffaf32',
      );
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
    if (site.id === 'place:county-gate') square(m);
    else lantern(m, -3.58, 3.65);
    // Shovelled banks break up the straight roadside snow line.
    for (let i = 0; i < 3; i++) {
      const w = seed(site.id + i) % 9;
      m.part(
        'ball',
        '#e9f2ff',
        3.36 - i * 0.62,
        0.07,
        3.61,
        0.67 + w * 0.085,
        0.26 + w * 0.042,
        0.54 + w * 0.04,
      );
    }
    if (seed(site.id) % 3 === 0) lantern(m, 3.56, -3.56);
    m.at(x, z, site.id);
    heights.set(site.id, buildSite(m, site));
  }
  m.at(0, 0);
  // A sparse outer belt continues beyond a portrait screen's wide vertical field of view.
  for (let x = left - 172; x < right + 172; x += 10)
    for (let z = back - 174; z < front + 174; z += 10) {
      const n = seed('ridge:' + x + '/' + z);
      const px = x + (n % 8),
        pz = z + ((n >>> 6) % 8);
      if (
        Math.abs(px - riverX) < 12 ||
        (px > left - 71 && px < right + 71 && pz > back - 72 && pz < front + 72)
      )
        continue;
      const h = 11 + (n % 22),
        d = 19 + ((n >>> 8) % 24);
      m.part('cone', '#7185b5', px, 0, pz, d, h, d * 1.23);
      m.part('cone', '#c6d6f4', px, h * 0.28, pz, d * 0.53, h * 0.51, d * 0.63);
    }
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
      if (n % 4 === 0) {
        m.part('ball', '#d1e5f7', px, -0.33, pz, 3.91 + (n % 3), 1.8, 3.22 + ((n >>> 7) % 4));
        if (n % 5 === 2) pine(m, px + 0.41, pz, 2.46 + (n % 3));
        continue;
      }
      if (n % 11 === 0 && (px < left - 22 || px > right + 22 || pz < back - 22 || pz > front + 22))
        m.part('cone', '#d4e4f4', px, -1, pz, 18 + (n % 17), 7 + (n % 14), 20 + (n % 16));
      else {
        const h = 2.2 + ((n >>> 13) % 60) / 10;
        if (n % 3 === 0) {
          // Uneven overhanging tiers on mature firs.
          m.part('post', '#5a423b', px, h * 0.2, pz, 0.31, h * 0.4, 0.31);
          for (let k = 0; k < 4; k++) {
            const w = h * (0.68 - 0.122 * k);
            const y = h * (0.37 + 0.155 * k);
            m.part('cone', '#154a50', px, y, pz, w, h * 0.43, w * 0.85);
            m.part('cone', '#cce5f4', px, y + 0.06 * h, pz, w * 0.86, h * 0.39, w * 0.71);
          }
        } else pine(m, px, pz, h);
        if (
          n % 9 === 2 &&
          h > 4 &&
          px > left - 24 &&
          px < right + 26 &&
          pz > back - 36 &&
          pz < front + 32
        ) {
          for (let i = 0; i < 26; i++) {
            const t = i / 26,
              a = t * Math.PI * 6,
              radius = h * (0.29 - 0.2 * t);
            m.bulb(
              px + Math.sin(a) * radius,
              h * (0.19 + t * 0.59),
              pz + Math.cos(a) * radius,
              0.16,
            );
          }
          m.bulb(px, h * 1.04, pz, 0.26);
        }
      }
    }
  m.build();
  m.lights.mount(m.group);
  return { m, heights, left, right, back, front, size };
}

function coach(m: Miniatures) {
  m.box('#203547', 0, 0.45, 0, 1.63, 0.38, 3.83);
  m.box('#b52731', 0, 0.92, 0, 1.74, 0.9, 3.94);
  m.box('#fff0c9', 0, 1.76, 0, 1.74, 1.11, 3.94);
  m.box('#cc2436', 0, 2.36, 0, 1.82, 0.18, 4.03);
  m.box('#fff0c9', 0, 2.45, -0.13, 1.54, 0.13, 3.41);
  m.box('#596974', 0, 2.53, -0.8, 1.1, 0.12, 1.12);
  for (const z of [-1.1, -0.8, -0.5]) m.box('#203547', 0, 2.6, z, 0.83, 0.04, 0.11);
  m.part('pane', '#ffe577', 0, 2.26, 2.01, 1.18, 0.23, 0.06);
  for (const s of [-1, 1]) {
    m.box('#234e63', 0, 1.74, s * 1.99, 1.52, 0.85, 0.08);
    for (const x of [-0.59, 0.59])
      m.part('pane', s > 0 ? '#ffffda' : '#ed262c', x, 0.83, s * 2, 0.29, 0.22, 0.1);
    for (const z of [-1.41, -0.47, 0.47, 1.41])
      m.box('#3a6981', s * 0.87, 1.76, z, 0.1, 0.83, 0.78);
    for (const z of [-1.22, 1.22]) {
      m.part('post', '#192436', s * 0.81, 0.39, z, 0.79, 0.34, 0.79, Math.PI / 2);
      m.part('post', '#d3dce1', s * 0.81, 0.39, z, 0.41, 0.37, 0.41, Math.PI / 2);
    }
  }
}

export function villagers(markers: ReadonlyMap<string, Traveller>) {
  const m = new Miniatures();
  const buses = new Set<string>();
  for (const [id, marker] of markers) {
    const n = seed(id);
    m.at(0, 0, id);
    if (marker.bus) {
      if (!buses.has(marker.bus)) coach(m);
      buses.add(marker.bus);
      continue;
    }
    const parka = ['#d63029', '#255294', '#2e856c', '#dc7515', '#993674', '#50328a'][n % 6]!;
    for (const side of [-1, 1]) {
      m.box('#27374b', side * 0.12, 0.26, 0, 0.18, 0.39, 0.21);
      m.box(parka, side * 0.28, 0.65, 0, 0.14, 0.39, 0.22, side * 0.21);
    }
    m.box(parka, 0, 0.63, 0, 0.48, 0.59, 0.39);
    const scarf = ['#ffcc87', '#ed5452', '#a6ffe7', '#fff9d2'][n % 4]!;
    m.box(scarf, 0, 0.9, 0, 0.52, 0.12, 0.48);
    m.box(scarf, 0.11, 0.73, 0.21, 0.14, 0.29, 0.08, 0.15);
    for (const side of [-1, 1]) m.box('#462e37', side * 0.12, 0.14, 0.04, 0.23, 0.16, 0.3);
    m.box('#f5b48a', 0, 1.13, 0, 0.51, 0.44, 0.47);
    for (const i of [-1, 1]) m.box('#342f35', i * 0.12, 1.14, 0.24, 0.063, 0.08, 0.03);
    m.box(parka, 0, 1.4, 0, 0.61, 0.27, 0.6);
    m.box(scarf, 0, 1.31, 0, 0.62, 0.07, 0.61);
    if (n % 3 === 0) {
      for (const side of [-1, 1]) m.part('ball', scarf, side * 0.26, 1.16, 0, 0.17, 0.22, 0.22);
    } else m.part('ball', scarf, 0, 1.63, 0, 0.24, 0.25, 0.24);
  }
  // Store the bind pose once. A moving body updates only the instance matrices,
  // keeping geometry, material and the static town shadow map alive between ticks.
  const coatScale = new Matrix4().makeScale(1.25, 1.18, 1.25);
  const batches = m.build().children.flatMap((mesh) => {
    if (!(mesh instanceof InstancedMesh)) return [];
    mesh.castShadow = false;
    mesh.frustumCulled = false;
    const poses = Array.from({ length: mesh.count }, (_, i) => {
      const rest = new Matrix4();
      mesh.getMatrixAt(i, rest);
      const id = m.pick(mesh, i)!;
      if (!markers.get(id)?.bus) rest.premultiply(coatScale);
      const [x, y] = [rest.elements[12], rest.elements[13]];
      const swing = y < 0.4 ? 0.22 : y < 0.8 && Math.abs(x) > 0.3 ? -0.21 : 0;
      return { id, rest, swing: swing * Math.sign(x) };
    });
    return [{ mesh, poses }];
  });
  const matrix = new Matrix4();
  function move(next: ReadonlyMap<string, Traveller>) {
    for (const { mesh, poses } of batches) {
      poses.forEach(({ id, rest, swing }, i) => {
        const p = next.get(id)!;
        const bob = p.bus ? 0 : Math.abs(p.step) * 0.067;
        matrix
          .makeRotationY(p.angle)
          .setPosition(p.x, p.y + bob, p.z)
          .multiply(rest);
        if (!p.bus && swing) {
          matrix.elements[12] += Math.sin(p.angle) * swing * p.step;
          matrix.elements[14] += Math.cos(p.angle) * swing * p.step;
        }
        mesh.setMatrixAt(i, matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
    }
  }
  move(markers);
  return { group: m.group, move, dispose: () => m.dispose() };
}
