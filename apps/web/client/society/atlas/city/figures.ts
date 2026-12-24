import {
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedMesh,
  MeshLambertMaterial,
  type BufferGeometry,
} from 'three';
import { dress } from './light';
import { Sculpt } from './sculpt';

const snow = '#eef3fb';
/** People walk in the shader: each limb swings about its joint by the walker's own phase. */
const walking = dress(new MeshLambertMaterial(), {
  painted: true,
  vertexHead: 'attribute vec2 gait;',
  vertex: `
    float limb = floor(part.z * 4.0 + 0.5);
    if (limb > 0.5) {
      float side = (limb < 1.5 || limb > 3.5) ? 1.0 : -1.0;
      float joint = limb < 2.5 ? 0.86 : 1.42;
      float swing = side * gait.y * sin(gait.x) * (limb < 2.5 ? 0.62 : 0.5);
      float dy = transformed.y - joint, dz = transformed.z;
      transformed.y = joint + dy * cos(swing) - dz * sin(swing);
      transformed.z = dy * sin(swing) + dz * cos(swing);
    }
    transformed.y += abs(sin(gait.x)) * 0.05 * gait.y;`,
});
/** The mark over a resident of the record shows through roofs and trees. */
const marking = dress(
  new MeshLambertMaterial({ depthTest: false, transparent: true, fog: false }),
  {
    painted: true,
  },
);
const vehicle = dress(new MeshLambertMaterial(), { painted: true });

export function person(kind: number): BufferGeometry {
  const s = new Sculpt();
  const skin = ['#e8b48c', '#d79a72', '#f0c8a4'][kind % 3]!,
    dark = ['#2b3040', '#3a2f2c', '#28343a'][kind % 3]!,
    warm = ['#c9423a', '#e0b04a', '#3f7d6a'][kind % 3]!;
  for (const side of [-1, 1]) {
    s.box(dark, side * 0.11, 0.08, 0, 0.17, 0.8, 0.2, { limb: side < 0 ? 0.25 : 0.5 });
    s.box('#1c1a1e', side * 0.11, 0, 0.04, 0.18, 0.12, 0.32, { limb: side < 0 ? 0.25 : 0.5 });
    s.box('#fff', side * 0.31, 0.82, 0, 0.13, 0.62, 0.17, {
      tint: true,
      limb: side < 0 ? 0.75 : 1,
    });
  }
  const long = kind === 1 ? 0.62 : 0.78;
  s.lathe('#fff', 0, long, 0, 0.3, 0.2, 1.46 - long, 7, { tint: true });
  s.lathe(warm, 0, 1.41, 0, 0.19, 0.16, 0.13, 7);
  s.box(warm, 0.08, 1.08, 0.2, 0.11, 0.38, 0.05);
  s.lathe(skin, 0, 1.52, 0, 0.13, 0.12, 0.24, 7);
  if (kind === 1) s.lathe('#3a251c', 0, 1.5, -0.04, 0.17, 0.13, 0.32, 7);
  s.lathe(warm, 0, 1.68, 0, 0.165, 0.1, 0.16, 7);
  s.lathe(snow, 0, 1.83, 0, 0.06, 0.03, 0.08, 5);
  if (kind === 2) s.box('#7c5230', 0.38, 0.62, 0.05, 0.12, 0.3, 0.34, { limb: 1 });
  return s.build();
}

function wheels(s: Sculpt, w: number, at: readonly number[], r = 0.34) {
  for (const z of at)
    for (const side of [-1, 1]) {
      s.at((side * w) / 2 - side * 0.1, r, z, 0, 0, (-side * Math.PI) / 2);
      s.lathe('#15171b', 0, -0.1, 0, r, r, 0.22, 10);
      s.lathe('#8d949c', 0, 0.12, 0, r * 0.55, r * 0.5, 0.02, 8);
    }
  s.at();
}
function lights(s: Sculpt, w: number, front: number, back: number, y: number) {
  for (const side of [-1, 1]) {
    s.box('#fff4d2', side * (w / 2 - 0.3), y, front, 0.36, 0.2, 0.08, { glow: 1 });
    s.box('#ff2f22', side * (w / 2 - 0.26), y + 0.05, back, 0.3, 0.18, 0.08, { glow: 0.9 });
  }
}
const glass = '#16222e';
export type Vehicle = 'car' | 'wagon' | 'van' | 'truck' | 'bus' | 'bike';
export const lengths: Record<Vehicle, number> = {
  car: 4.3,
  wagon: 4.6,
  van: 5.4,
  truck: 7.6,
  bus: 10.8,
  bike: 1.8,
};
export function vehicleShape(kind: Vehicle): BufferGeometry {
  const s = new Sculpt();
  const body = { tint: true };
  if (kind === 'car' || kind === 'wagon') {
    const l = lengths[kind],
      w = 1.78,
      rear = kind === 'wagon' ? -l / 2 + 0.15 : -l / 2 + 0.75;
    s.box('#fff', 0, 0.28, 0, w, 0.52, l, body);
    s.box('#1d2127', 0, 0.2, 0, w - 0.1, 0.14, l + 0.08);
    // The cabin leans in on every side.
    const [y0, y1, zb, zf] = [0.8, 1.42, rear, l / 2 - 1.25];
    const [a, b] = [w / 2 - 0.05, w / 2 - 0.25];
    const [fb, ff] = [zb + (kind === 'wagon' ? 0.2 : 0.5), zf - 0.62];
    s.face(
      [
        [-a, y0, zf],
        [a, y0, zf],
        [b, y1, ff],
        [-b, y1, ff],
      ],
      glass,
    );
    s.face(
      [
        [a, y0, zb],
        [-a, y0, zb],
        [-b, y1, fb],
        [b, y1, fb],
      ],
      glass,
    );
    s.face(
      [
        [a, y0, zf],
        [a, y0, zb],
        [b, y1, fb],
        [b, y1, ff],
      ],
      glass,
    );
    s.face(
      [
        [-a, y0, zb],
        [-a, y0, zf],
        [-b, y1, ff],
        [-b, y1, fb],
      ],
      glass,
    );
    s.box('#fff', 0, y1 - 0.02, (fb + ff) / 2, b * 2 + 0.06, 0.07, ff - fb + 0.1, body);
    s.box(snow, 0, y1 + 0.05, (fb + ff) / 2, b * 2 - 0.25, 0.06, (ff - fb) * 0.8);
    lights(s, w, l / 2, -l / 2, 0.52);
    if (kind === 'wagon')
      for (let i = 0; i < 3; i++)
        s.lathe('#24503c', 0, 1.5, -1.2 + i * 0.45, 0.34 - i * 0.06, 0.2 - i * 0.05, 0.4, 6);
    wheels(s, w, [l / 2 - 0.85, -l / 2 + 0.85]);
  } else if (kind === 'van') {
    s.box('#fff', 0, 0.35, -0.5, 1.95, 1.75, 4.3, body);
    s.box('#fff', 0, 0.35, 2.05, 1.95, 0.8, 1.3, body);
    s.face(
      [
        [-0.95, 1.15, 2.6],
        [0.95, 1.15, 2.6],
        [0.9, 2.05, 1.7],
        [-0.9, 2.05, 1.7],
      ],
      glass,
    );
    for (const side of [-1, 1]) s.box(glass, side * 0.95, 1.2, 1.15, 0.08, 0.65, 0.9);
    s.box(snow, 0, 2.1, -0.5, 1.8, 0.09, 4.1);
    lights(s, 1.95, 2.7, -2.66, 0.65);
    wheels(s, 1.95, [1.75, -1.7], 0.38);
  } else if (kind === 'truck') {
    s.box('#fff', 0, 0.6, 2.7, 2.2, 1.9, 1.9, body);
    s.box(glass, 0, 1.6, 3.62, 2, 0.75, 0.1);
    for (const side of [-1, 1]) s.box(glass, side * 1.08, 1.6, 2.9, 0.08, 0.7, 0.9);
    s.box('#d9d4c8', 0, 0.85, -1.1, 2.4, 2.4, 5.3);
    s.box('#fff', 0, 1.7, -1.1, 2.44, 0.4, 5.34, body);
    s.box(snow, 0, 3.25, -1.1, 2.3, 0.1, 5.2);
    s.box('#1d2127', 0, 0.5, 0, 1.6, 0.35, 7.2);
    lights(s, 2.2, 3.7, -3.8, 0.8);
    wheels(s, 2.3, [2.6, -1.9, -2.9], 0.46);
  } else if (kind === 'bus') {
    const l = lengths.bus;
    s.box('#fff', 0, 0.4, 0, 2.5, 1, l, body);
    s.box('#f3ead6', 0, 1.4, 0, 2.5, 1.45, l);
    s.box('#fff', 0, 2.8, 0, 2.54, 0.2, l + 0.04, body);
    s.box(snow, 0, 3, 0, 2.3, 0.1, l - 0.4);
    for (const side of [-1, 1])
      for (let i = 0; i < 7; i++)
        s.box('#ffd596', side * 1.24, 1.55, (i - 3) * 1.42, 0.08, 0.95, 1.2, { glow: 0.62 });
    s.box(glass, 0, 1.4, l / 2, 2.2, 1.1, 0.09);
    s.box('#ffb347', 0, 2.52, l / 2 + 0.02, 1.5, 0.28, 0.08, { glow: 1 });
    lights(s, 2.5, l / 2 + 0.02, -l / 2 - 0.02, 0.7);
    wheels(s, 2.5, [l / 2 - 2, -l / 2 + 2.4], 0.48);
  } else {
    // Someone on a bicycle.
    for (const z of [-0.52, 0.52]) {
      s.at(0.02, 0.33, z, 0, 0, Math.PI / 2);
      s.lathe('#22262b', 0, 0, 0, 0.33, 0.33, 0.04, 10);
    }
    s.at();
    s.box('#b3262e', 0, 0.5, 0, 0.06, 0.07, 1);
    s.box('#22262b', 0, 0.95, 0.42, 0.5, 0.05, 0.05);
    s.box('#fff4d2', 0, 0.8, 0.6, 0.12, 0.12, 0.06, { glow: 1 });
    s.box('#2b3040', 0, 0.5, -0.1, 0.26, 0.45, 0.24);
    s.at(0, 0.92, -0.18, 0, 0.35);
    s.lathe('#fff', 0, 0, 0, 0.24, 0.2, 0.62, 7, body);
    s.box('#fff', 0, 0.35, 0.32, 0.5, 0.11, 0.5, body);
    s.lathe('#e8b48c', 0, 0.66, 0.02, 0.12, 0.11, 0.22, 7);
    s.lathe('#c9423a', 0, 0.8, 0.02, 0.15, 0.08, 0.16, 7);
  }
  return s.build();
}

/** A pool of one moving shape; whoever fills it writes the places straight into the buffers. */
export class Movers {
  readonly mesh: InstancedMesh;
  readonly dye: InstancedBufferAttribute;
  readonly gait: InstancedBufferAttribute | undefined;
  private n = 0;
  constructor(
    geometry: BufferGeometry,
    readonly most: number,
    as: 'walker' | 'vehicle' | 'mark',
  ) {
    this.mesh = new InstancedMesh(geometry, { walker: walking, vehicle, mark: marking }[as], most);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.dye = new InstancedBufferAttribute(new Float32Array(most * 4), 4).setUsage(
      DynamicDrawUsage,
    );
    geometry.setAttribute('dye', this.dye);
    if (as === 'mark') this.mesh.renderOrder = 15;
    if (as === 'walker') {
      this.gait = new InstancedBufferAttribute(new Float32Array(most * 2), 2).setUsage(
        DynamicDrawUsage,
      );
      geometry.setAttribute('gait', this.gait);
    }
  }
  begin() {
    this.n = 0;
  }
  add(
    x: number,
    y: number,
    z: number,
    angle: number,
    size: number,
    dye: readonly number[],
    on: number,
    phase = 0,
    stride = 0,
  ) {
    if (this.n >= this.most) return;
    const i = this.n++,
      c = Math.cos(angle) * size,
      s = Math.sin(angle) * size;
    const m = this.mesh.instanceMatrix.array as Float32Array;
    m.set([c, 0, -s, 0, 0, size, 0, 0, s, 0, c, 0, x, y, z, 1], i * 16);
    (this.dye.array as Float32Array).set([dye[0]!, dye[1]!, dye[2]!, on], i * 4);
    if (this.gait) (this.gait.array as Float32Array).set([phase, stride], i * 2);
  }
  end() {
    const { mesh } = this;
    mesh.count = this.n;
    for (const [attribute, size] of [
      [mesh.instanceMatrix, 16],
      [this.dye, 4],
      [this.gait, 2],
    ] as const) {
      if (!attribute) continue;
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, this.n * size);
      attribute.needsUpdate = true;
    }
  }
  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.dispose();
  }
}
