import { Color, type BufferGeometry } from 'three';
import type { Lamp } from './light';
import { isMain, profile, type TownPlan } from './plan';
import { Sculpt } from './sculpt';
import { mix, stream, within, type Box, type P } from './shape';

/** One thing standing somewhere: where, how it is turned, how large, and its colour. */
export type Stand = P & {
  readonly y?: number;
  readonly angle: number;
  readonly size?: number;
  readonly dye?: readonly [number, number, number];
};
const snow = '#eef3fb';
const coats = [
  '#8f2f33',
  '#d8d4cb',
  '#2c4a70',
  '#2b2f36',
  '#848c94',
  '#2a5f49',
  '#a97a2c',
  '#5b7f95',
  '#c9ccd0',
].map((c) => {
  const v = new Color(c);
  return [v.r, v.g, v.b] as const;
});

/** A fir a metre high. `plain` is the one for woods seen from far above. */
export function spruce(kind: number, plain = false): BufferGeometry {
  const s = new Sculpt();
  if (plain) {
    s.lathe('#1f4a38', 0, 0.05, 0, 0.26, 0, 0.62, 5, {}, kind);
    s.lathe('#46685e', 0, 0.36, 0, 0.17, 0, 0.6, 5, {}, kind + 0.6);
    return s.build();
  }
  const tiers = 3 + (kind % 2);
  s.lathe('#4b3629', 0, 0, 0, 0.035, 0.03, 0.2, 5);
  for (let i = 0; i < tiers; i++) {
    const r = 0.25 - (0.17 * i) / tiers + (kind === 2 ? 0.05 : 0),
      y = 0.12 + (0.62 * i) / tiers;
    s.lathe(i % 2 ? '#21503c' : '#1b4334', 0, y, 0, r, 0, 0.4, 7, {}, i + kind);
    s.lathe('#dbe6f4', 0.01, y + 0.085, 0, r * 0.8, 0, 0.325, 7, {}, i + kind + 0.4);
  }
  return s.build();
}
export function bareTree(): BufferGeometry {
  const s = new Sculpt();
  const bark = '#5b483d';
  s.lathe(bark, 0, 0, 0, 0.16, 0.1, 2.6, 6);
  for (let i = 0; i < 7; i++) {
    const a = i * 2.4,
      lean = 0.5 + (i % 3) * 0.2;
    s.at(0, 1.9 + i * 0.16, 0, a, lean);
    s.lathe(bark, 0, 0, 0, 0.07, 0.025, 1.9, 4);
    s.box(snow, 0, 0.5, -0.07, 0.07, 1.2, 0.05);
    s.lathe(i % 3 ? '#ffd58c' : '#ff9a52', 0, 1.2, 0, 0.07, 0.04, 0.14, 4, { glow: 0.9 });
    s.lathe('#ffd58c', 0, 1.85, 0, 0.08, 0.04, 0.16, 4, { glow: 0.9 });
  }
  s.at();
  s.box('#6e6a66', 0, 0, 0, 1.2, 0.18, 1.2);
  return s.build();
}
export function lampPost(): BufferGeometry {
  const s = new Sculpt();
  const iron = '#232b33';
  s.lathe(iron, 0, 0, 0, 0.2, 0.12, 0.7, 8);
  s.lathe(iron, 0, 0.7, 0, 0.07, 0.055, 3.3, 6);
  s.box(iron, 0, 3.55, 0, 0.9, 0.07, 0.07);
  s.lathe('#ffd894', 0, 4, 0, 0.17, 0.25, 0.46, 6, { glow: 1 });
  s.lathe(iron, 0, 4.46, 0, 0.32, 0.05, 0.24, 6);
  s.lathe(snow, 0, 4.58, 0, 0.27, 0.02, 0.2, 6);
  s.lathe('#24603f', 0, 3, 0, 0.27, 0.27, 0.14, 8);
  s.box('#b3262e', 0, 2.8, 0.12, 0.22, 0.24, 0.1);
  return s.build();
}
/** Lights hung over a street from one side to the other. */
export function garland(width: number): BufferGeometry {
  const s = new Sculpt();
  const n = Math.round(width / 0.7);
  for (let i = 0; i <= n; i++) {
    const t = i / n,
      x = (t - 0.5) * width,
      y = 6.6 - 1.15 * 4 * t * (1 - t);
    if (i < n) s.box('#2b2f35', x + width / n / 2, y + 0.12 - 0.02, 0, width / n, 0.035, 0.035);
    s.lathe(
      i % 4 === 1 ? '#ff5a3c' : i % 4 === 3 ? '#66e08d' : '#ffd27a',
      x,
      y - 0.12,
      0,
      0.1,
      0.05,
      0.2,
      4,
      {
        glow: 1,
      },
    );
  }
  const mid = 5.1;
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    s.at(Math.sin(a) * 0.4, mid + Math.cos(a) * 0.4, 0, 0, 0, -a);
    s.lathe('#ffe7a6', 0, 0, 0, 0.17, 0, 0.55, 4, { glow: 1 });
  }
  return s.build();
}
/** A wooden stall of the Christmas market. */
export function chalet(kind: number): BufferGeometry {
  const s = new Sculpt();
  const cloth = ['#b3262e', '#1f6b4a', '#c98a1b'][kind]!;
  s.box('#7c5230', 0, 0, 0, 3.2, 1, 2.2);
  s.box('#8f6238', 0, 1, -0.95, 3.2, 1.5, 0.2);
  for (const x of [-1.5, 1.5]) s.box('#5b3c26', x, 1, 0.95, 0.16, 1.5, 0.16);
  s.box('#ffd28a', 0, 1.05, -0.8, 2.8, 1.3, 0.1, { glow: 0.95 });
  for (let i = 0; i < 6; i++)
    s.lathe(
      ['#d98a2b', '#c9423a', '#e6d9bf'][i % 3]!,
      -1.2 + i * 0.48,
      1,
      0.6,
      0.16,
      0.12,
      0.26,
      6,
    );
  s.gable(cloth, '#7c5230', 0, 2.5, 0, 3.4, 1, 2.4, 0.4);
  s.gable(snow, snow, 0, 2.95, 0, 3.2, 0.7, 1.6, 0);
  for (let i = 0; i <= 8; i++)
    s.lathe(i % 2 ? '#ff5a3c' : '#ffd27a', -1.7 + i * 0.425, 2.2, 1.62, 0.09, 0.04, 0.17, 4, {
      glow: 1,
    });
  return s.build();
}
export function rink(): BufferGeometry {
  const s = new Sculpt();
  s.box('#e9edf2', 0, 0, 0, 17, 0.3, 12.5);
  s.box('#9cc4dd', 0, 0.02, 0, 16.4, 0.3, 11.9);
  return s.build();
}
export function bench(): BufferGeometry {
  const s = new Sculpt();
  for (const x of [-0.7, 0.7]) s.box('#232b33', x, 0, 0, 0.09, 0.45, 0.5);
  s.box('#7c5230', 0, 0.45, 0, 1.8, 0.09, 0.5);
  s.box('#7c5230', 0, 0.6, -0.25, 1.8, 0.4, 0.07);
  s.box(snow, 0, 0.54, 0.02, 1.7, 0.07, 0.42);
  return s.build();
}

export type Dressing = {
  /** Pieces of the street furniture pack, by their name there. */
  readonly things: ReadonlyMap<string, readonly Stand[]>;
  readonly garlands: ReadonlyMap<number, readonly Stand[]>;
  readonly trees: readonly (readonly Stand[])[];
  readonly bare: readonly Stand[];
  /** Bare trees out in the fields, where nobody hangs lights. */
  readonly wild: readonly Stand[];
  /** Pieces of the nature pack, by their name there. */
  readonly wilds: ReadonlyMap<string, readonly Stand[]>;
  /** Cars, wagons and vans at the kerb. */
  readonly parked: readonly (readonly Stand[])[];
  readonly spill: readonly Lamp[];
};

const shrubs = ['shrub_snow_ball', 'shrub_berry', 'shrub_evergreen', 'grass_snow', 'veggie_bed'];
const furniture = [
  'bench',
  'bench',
  'trash_bin',
  'planter',
  'planter',
  'mailbox',
  'bike_rack',
  'phone_booth',
  'fire_hydrant',
  'parking_sign',
];

/** How wooded the country is, 0 to 1; the ground is drawn as fields where it is not. */
const woods = (x: number, z: number) =>
  0.5 +
  0.24 * Math.sin(x * 0.0113 + 1.7 * Math.sin(z * 0.0071 + 0.6)) +
  0.2 * Math.sin(z * 0.0137 + 1.3 * Math.sin(x * 0.0093 + 2.1)) +
  0.06 * Math.sin((x + z) * 0.041);
/** Corners of the fields: the inverse of what the snow's shader does. */
const fieldPoint = (u: number, v: number): P => {
  const x = u * 74,
    z = v * 52;
  return { x: x * 0.94 - z * 0.34 + 9 * Math.sin(v * 1.9), z: x * 0.34 + z * 0.94 };
};

/** What furnishes the streets. All of it is scenery. */
export function furnish(
  plan: TownPlan,
  height: (x: number, z: number) => number,
  stops: readonly string[],
): Dressing {
  const rand = stream('dressing/' + plan.lots.length);
  const things = new Map<string, Stand[]>();
  const put = (id: string, stand: Stand) => things.set(id, [...(things.get(id) ?? []), stand]);
  const bare: Stand[] = [],
    wild: Stand[] = [],
    trees: Stand[][] = [[], [], []];
  const wilds = new Map<string, Stand[]>();
  const garlands = new Map<number, Stand[]>();
  const spill: Lamp[] = [];
  const glow: [number, number, number] = [1.5, 0.78, 0.3];
  for (const street of plan.streets) {
    const { road, walk } = profile[street.kind];
    const every = isMain(street.kind) ? 19 : street.kind === 'rural' ? 46 : 25;
    let side = 1;
    const [c0, c1] = street.clear;
    for (let s = c0 + 5; s < street.line.length - c1 - 3; s += every / 2) {
      side = -side;
      const off = side * (road / 2 + (walk ? 0.55 : 1.2));
      const p = street.line.sample(s, off);
      if (plan.river && plan.river.line.nearest(p).distance < plan.river.width / 2 + 4) continue;
      const along = Math.atan2(p.tx, p.tz);
      put(isMain(street.kind) ? 'lamp_double' : 'lamp_classic', {
        x: p.x,
        z: p.z,
        angle: along + Math.PI / 2,
      });
      spill.push({ x: p.x, z: p.z, r: isMain(street.kind) ? 13.5 : 11.5, color: glow });
      if (walk > 3 && rand() < 0.6) {
        const q = street.line.sample(s + every / 4, off * 1.01);
        bare.push({ x: q.x, z: q.z, angle: rand() * 6, size: 1.35 + rand() * 0.5 });
      } else if (walk && rand() < 0.75) {
        // Between two lamps something useful stands at the kerb, facing the houses.
        const q = street.line.sample(s + every / 4, side * (road / 2 + 0.8));
        const inward = Math.atan2(-q.tz * side, q.tx * side);
        const roll = Math.floor(rand() * furniture.length);
        const id = furniture[roll]!;
        put(id, { x: q.x, z: q.z, angle: inward, dye: coats[(roll * 3) % coats.length]! });
      }
      if (walk && rand() < 0.3) {
        const q = street.line.sample(s + 2, side * (road / 2 + 0.2));
        put('snow_pile', { x: q.x, z: q.z, angle: along, size: 0.45 + rand() * 0.35 });
      }
      if (walk && rand() < 0.2) {
        const q = street.line.sample(s + 6, 0.9);
        put('manhole', { x: q.x, y: 0.015, z: q.z, angle: along });
      }
    }
    if (isMain(street.kind))
      for (let s = c0 + 14; s < street.line.length - c1 - 10; s += 27) {
        const p = street.line.sample(s);
        const w = Math.round(road + walk * 2);
        garlands.set(w, [
          ...(garlands.get(w) ?? []),
          { x: p.x, z: p.z, angle: Math.atan2(-p.tz, p.tx) },
        ]);
        spill.push({ x: p.x, z: p.z, r: 11, color: [0.9, 0.42, 0.16] });
      }
  }
  for (const street of plan.streets) {
    if (!profile[street.kind].median) continue;
    for (let t = street.clear[0] + 11; t < street.line.length - street.clear[1] - 9; t += 8) {
      const p = street.line.sample(t);
      const turned = Math.atan2(p.tx, p.tz);
      const k = Math.round(t / 8) % 3;
      if (k === 0) {
        put('lamp_double', { x: p.x, y: 0.3, z: p.z, angle: turned });
        spill.push({ x: p.x, z: p.z, r: 13, color: glow });
      } else if (k === 1) bare.push({ x: p.x, y: 0.3, z: p.z, angle: turned, size: 1.7 });
      else trees[0]!.push({ x: p.x, y: 0.3, z: p.z, angle: turned, size: 6.5 });
    }
  }
  const parked: Stand[][] = [[], [], []];
  for (const street of plan.streets) {
    const { road, parking } = profile[street.kind];
    if (!parking) continue;
    const [c0, c1] = street.clear;
    for (const side of [1, -1])
      // One bay is 5.6 metres; the shader paints the same bays.
      for (
        let s = Math.ceil((c0 + 6.5) / 5.6) * 5.6;
        s + 5.6 < street.line.length - c1 - 6;
        s += 5.6
      ) {
        if (rand() > (isMain(street.kind) ? 0.72 : 0.5)) continue;
        const p = street.line.sample(
          s + 2.8 + (rand() - 0.5) * 0.5,
          side * (road / 2 - parking / 2),
        );
        const kind = rand();
        parked[kind < 0.62 ? 0 : kind < 0.9 ? 1 : 2]!.push({
          x: p.x,
          z: p.z,
          y: 0.01,
          angle: Math.atan2(p.tx * side, p.tz * side),
          dye: coats[Math.floor(rand() * coats.length)]!,
        });
      }
  }
  // The square: stalls round the tree.
  const { square, park } = plan;
  const stalls = ['market_wine', 'market_bakery', 'market_toys', 'market_grill'];
  const places: [number, number, number][] = [];
  for (let i = 0; i < 8; i++) places.push([(i - 3.5) * 6.7, -square.d / 2 + 4, 0]);
  for (const x of [-24, -17, 17, 24]) places.push([x, square.d / 2 - 4, Math.PI]);
  places.forEach(([x, z, a], i) => {
    put(stalls[i % stalls.length]!, {
      ...within(square, x, z),
      angle: square.angle + a,
      dye: coats[(i * 5) % coats.length]!,
    });
    const q = within(square, x + Math.sin(a) * 2.4, z + Math.cos(a) * 2.4);
    spill.push({ ...q, r: 7.5, color: [1.9, 0.95, 0.36] });
  });
  put('christmas_tree', { ...within(square, 0, 0), angle: 0, size: 1.3 });
  put('carousel', { ...within(square, -16, 1), angle: 0 });
  put('fountain', { ...within(square, 16, 1), angle: 0 });
  spill.push({ ...within(square, 0, 0), r: 19, color: [1.4, 0.8, 0.4] });
  spill.push({ ...within(square, -16, 1), r: 13, color: [2, 0.95, 0.4] });
  for (const x of [-8, 8])
    for (const z of [-6, 7])
      put('bench', { ...within(square, x, z), angle: square.angle + (z > 0 ? Math.PI : 0) });
  // At a crossing with signals each arm has its own, on the right of who drives in.
  for (const j of plan.junctions.values()) {
    if (j.arms.some((a) => profile[a.street.kind].walk))
      spill.push({ x: j.x, z: j.z, r: 13, color: [0.85, 0.46, 0.2] });
    const signals = j.arms.length >= 4 && j.arms.some((a) => isMain(a.street.kind));
    j.arms.forEach((arm, i) => {
      const { road, walk } = profile[arm.street.kind];
      if (!walk || arm.street.clear[arm.end] < 1) return;
      const s = arm.street.clear[arm.end] + 4.4,
        length = arm.street.line.length;
      if (s > length / 2) return;
      const p = arm.street.line.sample(
        arm.end ? length - s : s,
        (arm.end ? 1 : -1) * (road / 2 + 0.4),
      );
      if (signals) put('traffic_light', { x: p.x, z: p.z, angle: arm.angle });
      else if (i === 0 && rand() < 0.5) put('street_sign', { x: p.x, z: p.z, angle: arm.angle });
    });
  }
  // The stops of the town's own bus lines.
  for (const stop of new Set(stops)) {
    const lot = plan.places.get(stop);
    if (!lot) continue;
    const near = plan.streets
      .map((street) => ({ street, ...street.line.nearest(lot.door) }))
      .sort((a, b) => a.distance - b.distance)[0]!;
    const { road } = profile[near.street.kind];
    const q = near.street.line.sample(near.s);
    const side = (lot.door.x - q.x) * -q.tz + (lot.door.z - q.z) * q.tx > 0 ? 1 : -1;
    const p = near.street.line.sample(Math.max(4, near.s - 9), side * (road / 2 + 1.5));
    put('bus_stop', { x: p.x, z: p.z, angle: Math.atan2(p.tz * side, -p.tx * side) });
  }
  if (plan.river) {
    const { line, width } = plan.river;
    for (let s = 0; s < line.length; s += 21) {
      const side = rand() < 0.6 ? -1 : 1,
        p = line.sample(s, side * (width / 2 - 2.2));
      if (Math.abs(p.x) > plan.core.w / 2 || rand() < 0.45) continue;
      if (plan.streets.some((street) => street.line.nearest(p).distance < 11)) continue;
      put('boat', {
        x: p.x,
        y: -2.35,
        z: p.z,
        angle: Math.atan2(p.tx, p.tz) + (rand() - 0.5) * 0.3,
        dye: coats[Math.floor(rand() * coats.length)]!,
      });
    }
  }
  if (park) {
    put('ice_rink', { x: park.x, z: park.z, angle: park.angle });
    put('statue', { ...within(park, park.w * 0.36, park.d * 0.3), angle: 0 });
    for (const x of [-0.3, 0.27, 0.4])
      put('snowman', { ...within(park, park.w * x, park.d * 0.38), angle: x * 4 });
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const p = within(park, Math.sin(a) * park.w * 0.31, Math.cos(a) * park.d * 0.31);
      put(i % 2 ? 'lamp_classic' : 'bench', { ...p, angle: a + Math.PI });
      if (i % 2) spill.push({ ...p, r: 11, color: glow });
    }
    for (let i = 0; i < 70; i++) {
      const x = (rand() - 0.5) * park.w,
        z = (rand() - 0.5) * park.d;
      if ((x / park.w) ** 2 + (z / park.d) ** 2 < 0.135) continue;
      if (rand() < 0.35)
        bare.push({ ...within(park, x, z), angle: rand() * 6, size: 1.4 + rand() * 0.6 });
      else trees[i % 3]!.push({ ...within(park, x, z), angle: rand() * 6, size: 5 + rand() * 5 });
    }
  }
  // Yards inside the blocks, then the woods around the town.
  const inTown = (p: P) =>
    Math.abs(p.x) < plan.core.w / 2 + 40 && Math.abs(p.z) < plan.core.d / 2 + 30;
  const clear = (p: P, r: number) => plan.ground.free({ ...p, w: r * 2, d: r * 2, angle: 0 });
  const lands = plan.lands.map((l) => l.box);
  const on = (box: Box, p: P) =>
    Math.abs(p.x - box.x) < box.w / 2 + 3 && Math.abs(p.z - box.z) < box.d / 2 + 3;
  for (let i = 0; i < 2600; i++) {
    const p = { x: (rand() - 0.5) * (plan.core.w + 60), z: (rand() - 0.5) * (plan.core.d + 40) };
    if (!clear(p, 1.9)) continue;
    if (rand() < 0.25) bare.push({ ...p, angle: rand() * 6, size: 1.3 + rand() * 0.7 });
    else trees[i % 3]!.push({ ...p, angle: rand() * 6, size: 3.4 + rand() * 4.6 });
  }
  // Woods in groves with open fields between them, thicker towards the hills.
  const wanted = 11500 * plan.character.forest;
  for (let i = 0; i < 60000 && trees[0]!.length * 3 < wanted; i++) {
    const r = 1250 * Math.pow(rand(), 0.6),
      a = rand() * Math.PI * 2;
    const p = { x: Math.sin(a) * r, z: Math.cos(a) * r * 0.92 };
    if (inTown(p) || lands.some((box) => on(box, p))) continue;
    if (woods(p.x, p.z) < 0.5 + (rand() - 0.5) * 0.16 - 0.24 * Math.min(1, r / 1100)) continue;
    if (!clear(p, 2.6)) continue;
    trees[i % 3]!.push({
      ...p,
      y: height(p.x, p.z) - 0.3,
      angle: rand() * 6,
      size: 7 + rand() * 9,
    });
  }
  // Hedges and lone trees along the edges of the fields, where the ground is drawn as fields.
  for (let i = 0; i < 5200; i++) {
    const u = (rand() - 0.5) * 24,
      v = (rand() - 0.5) * 24;
    const [fu, fv] = rand() < 0.5 ? [Math.round(u), v] : [u, Math.round(v)];
    const p = fieldPoint(fu, fv);
    if (inTown(p) || woods(p.x, p.z) > 0.5 || height(p.x, p.z) > 26 || !clear(p, 2.2)) continue;
    if (Math.sin(Math.round(fu) * 12.9 + Math.round(fv) * 78.2) > 0.35) continue;
    if (rand() < 0.3)
      wild.push({ ...p, y: height(p.x, p.z), angle: rand() * 6, size: 1.7 + rand() });
    else
      trees[i % 3]!.push({
        ...p,
        y: height(p.x, p.z) - 0.2,
        angle: rand() * 6,
        size: 2.2 + rand() * 3,
      });
  }
  for (const land of plan.lands)
    if (land.kind === 'woodland')
      for (let i = 0; i < 700; i++) {
        const p = {
          x: land.box.x + (rand() - 0.5) * land.box.w,
          z: land.box.z + (rand() - 0.5) * land.box.d,
        };
        if (clear(p, 1.6)) trees[i % 3]!.push({ ...p, angle: rand() * 6, size: 8 + rand() * 7 });
      }
  // What grows and lies about: shrubs in the yards, reeds on the banks, hay and rocks in the country.
  const grow = (id: string, p: P, size = 1) =>
    wilds.set(id, [
      ...(wilds.get(id) ?? []),
      { ...p, y: height(p.x, p.z), angle: rand() * 6, size },
    ]);
  for (let i = 0; i < 1500; i++) {
    const p = { x: (rand() - 0.5) * plan.core.w, z: (rand() - 0.5) * plan.core.d };
    if (clear(p, 1.2)) grow(shrubs[Math.floor(rand() * shrubs.length)]!, p, 0.8 + rand() * 0.6);
  }
  if (plan.river)
    for (let i = 0; i < 420; i++) {
      const { line, width } = plan.river,
        p = line.sample(
          rand() * line.length,
          (rand() < 0.5 ? 1 : -1) * (width / 2 + 1.8 + rand() * 2.5),
        );
      if (Math.abs(p.x) < 900) grow(rand() < 0.7 ? 'reeds' : 'rock_cluster', p, 0.8 + rand() * 0.7);
    }
  for (let i = 0; i < 520; i++) {
    const a = rand() * Math.PI * 2,
      r = 330 + rand() * 520,
      p = { x: Math.sin(a) * r, z: Math.cos(a) * r * 0.9 };
    if (inTown(p) || !clear(p, 2)) continue;
    if (woods(p.x, p.z) < 0.5) grow('haystack', p, 1 + rand() * 0.5);
    else grow(rand() < 0.5 ? 'rock_crag' : 'rock_boulder', p, 1 + rand() * 1.6);
  }
  // Light falls out of the shops onto the pavement.
  for (const lot of plan.lots) {
    const shop = !['house', 'works'].includes(lot.building.role ?? '') && lot.building.floors < 9;
    spill.push({
      x: lot.door.x,
      z: lot.door.z,
      r: shop ? Math.min(9, 3.5 + lot.w * 0.3) : 4.5,
      color: shop ? [0.95, 0.5, 0.2] : [0.45, 0.24, 0.1],
    });
  }
  return { things, garlands, trees, bare, wild, wilds, parked, spill };
}

/** Fields under snow, quarries and pits: how the land around the town is used. */
export function landwork(plan: TownPlan): BufferGeometry {
  const s = new Sculpt();
  for (const { kind, box } of plan.lands) {
    s.at(box.x, 0, box.z, box.angle);
    const { w, d } = box;
    const free = (x: number, z: number, r: number) =>
      plan.ground.free({ x: box.x + x, z: box.z + z, w: r, d: r, angle: 0 });
    if (kind === 'farmland') {
      const [cols, rows] = [4, 2];
      for (let i = 0; i < cols; i++)
        for (let j = 0; j < rows; j++) {
          const fw = w / cols - 3,
            fd = d / rows - 3,
            x = ((i + 0.5) / cols - 0.5) * w,
            z = ((j + 0.5) / rows - 0.5) * d,
            lines = 15;
          for (let k = 0; k < lines; k++) {
            const lx = x + (k / (lines - 1) - 0.5) * fw;
            for (let m = 0; m < 6; m++) {
              const lz = z + ((m + 0.5) / 6 - 0.5) * fd;
              if (free(lx, lz, 9))
                s.box(
                  ['#b89b62', '#9a8a5a', '#a98457'][(i + j) % 3]!,
                  lx,
                  0.02,
                  lz,
                  fw / lines / 2,
                  0.16,
                  fd / 6,
                );
            }
          }
        }
    } else if (kind !== 'woodland') {
      const earth = kind === 'kiln' ? '#9a5a40' : kind === 'sand-pit' ? '#c2a067' : '#857d78';
      s.face(
        [
          [-w / 2, 0.06, d / 2],
          [w / 2, 0.06, d / 2],
          [w / 2, 0.06, -d / 2],
          [-w / 2, 0.06, -d / 2],
        ],
        earth,
      );
      const rand = stream(kind);
      for (let i = 0; i < 16; i++) {
        const x = (rand() - 0.5) * (w - 12),
          z = (rand() - 0.5) * (d - 10),
          r = 3 + rand() * 4;
        if (!free(x, z, r * 2 + 1)) continue;
        s.lathe(earth, x, 0, z, r, r * 0.12, r * 0.85, 9);
        s.lathe(snow, x, r * 0.42, z, r * 0.6, r * 0.14, r * 0.47, 9, {}, 0.2);
      }
    }
  }
  // The planted strip of an avenue, open where another street crosses.
  for (const street of plan.streets) {
    const { median } = profile[street.kind];
    if (!median) continue;
    const from = street.clear[0] + 7,
      to = street.line.length - street.clear[1] - 7;
    for (let t = from; t < to; t += 2) {
      const p = street.line.sample(t + 1);
      s.at(p.x, 0, p.z, Math.atan2(p.tx, p.tz));
      s.box('#8f8f92', 0, 0, 0, median, 0.22, 2.04);
      s.box('#e9eff8', 0, 0.22, 0, median - 0.6, 0.12, 2.04);
    }
  }
  if (plan.park) {
    const { park } = plan;
    s.at(park.x, 0, park.z, park.angle);
    // A frozen pond to skate on, with a ring of cleared path.
    const ring = (rx: number, rz: number, y: number, color: string) =>
      s.face(
        Array.from({ length: 28 }, (_, i): [number, number, number] => {
          const a = (i / 28) * Math.PI * 2;
          return [Math.sin(a) * rx, y, Math.cos(a) * rz];
        }),
        color,
      );
    ring(park.w * 0.36, park.d * 0.36, 0.04, '#8b8a8c');
    ring(park.w * 0.29, park.d * 0.29, 0.07, '#eef3fb');
  }
  return s.build();
}
