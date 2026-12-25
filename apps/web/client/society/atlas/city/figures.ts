import {
  DynamicDrawUsage,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  MeshLambertMaterial,
  type BufferGeometry,
  type DataTexture,
  type Material,
} from 'three';
import { actors, frames, thing } from './assets';
import { dress, lies } from './light';
import { grade } from './stock';
import { Sculpt } from './sculpt';

const snow = '#eef3fb';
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
  truck: 7.2,
  bus: 11.8,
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

/** Stand-in people walk by swinging whole limbs; `gait` is the metres walked and whether they walk. */
const walking = dress(new MeshLambertMaterial(), {
  painted: true,
  vertexHead: 'attribute vec2 gait;',
  vertex: `
    float limb = floor(part.z * 4.0 + 0.5);
    float phase = gait.x * 4.6;
    if (limb > 0.5) {
      float side = (limb < 1.5 || limb > 3.5) ? 1.0 : -1.0;
      float joint = limb < 2.5 ? 0.86 : 1.42;
      float swing = side * gait.y * sin(phase) * (limb < 2.5 ? 0.62 : 0.5);
      float dy = transformed.y - joint, dz = transformed.z;
      transformed.y = joint + dy * cos(swing) - dz * sin(swing);
      transformed.z = dy * sin(swing) + dz * cos(swing);
    }
    transformed.y += abs(sin(phase)) * 0.05 * gait.y;`,
});
const vehicle = dress(new MeshLambertMaterial(), { painted: true });
/** The mark over a resident of the record shows through roofs and trees. */
const marking = dress(
  new MeshLambertMaterial({ depthTest: false, transparent: true, fog: false }),
  {
    painted: true,
    // It has a light of its own, by day as well.
    color: 'totalEmissiveRadiance += vPaint.rgb * (0.7 + 0.5 * lamps); diffuseColor.rgb *= 0.25;',
  },
);
/** Delivered people carry their own bones; every pose of every frame lies ready in a texture. */
const acting = (pose: DataTexture, stride: number) =>
  dress(new MeshLambertMaterial(), {
    painted: true,
    uniforms: { poses: { value: pose }, stride: { value: stride } },
    vertexHead: `attribute vec2 gait; attribute vec4 joints; attribute vec4 weights;
      uniform highp sampler2D poses; uniform float stride; uniform float time;
      mat4 bone(float j, int row) { int x = int(j + 0.5) * 4;
        return mat4(texelFetch(poses, ivec2(x, row), 0), texelFetch(poses, ivec2(x + 1, row), 0), texelFetch(poses, ivec2(x + 2, row), 0), texelFetch(poses, ivec2(x + 3, row), 0)); }`,
    normal: `
      float turn = gait.y > 0.5 ? fract(gait.x / stride) : fract(time * 0.3 + dye.r * 7.0 + dye.b * 3.0);
      int row = int(turn * ${frames.toFixed(1)}) + (gait.y > 0.5 ? 0 : ${frames});
      mat4 skin = bone(joints.x, row) * weights.x;
      if (weights.y > 0.01) skin += bone(joints.y, row) * weights.y;
      if (weights.z > 0.01) skin += bone(joints.z, row) * weights.z;
      objectNormal = mat3(skin) * objectNormal;`,
    vertex: 'transformed = (skin * vec4(transformed, 1.0)).xyz;',
  });

/** A pool of one moving shape; whoever fills it writes the places straight into the buffers. */
class Movers {
  readonly mesh: InstancedMesh;
  private readonly dye: InstancedBufferAttribute;
  private readonly gait: InstancedBufferAttribute;
  private n = 0;
  constructor(
    geometry: BufferGeometry,
    material: Material,
    readonly most: number,
    /** Follows the slope it stands on. */
    private readonly leans: boolean,
  ) {
    this.mesh = new InstancedMesh(geometry, material, most);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.dye = new InstancedBufferAttribute(new Float32Array(most * 4), 4).setUsage(
      DynamicDrawUsage,
    );
    this.gait = new InstancedBufferAttribute(new Float32Array(most * 2), 2).setUsage(
      DynamicDrawUsage,
    );
    geometry.setAttribute('dye', this.dye);
    geometry.setAttribute('gait', this.gait);
  }
  begin() {
    this.n = 0;
  }
  add(at: Pose) {
    if (this.n >= this.most) return;
    const i = this.n++,
      size = at.size ?? 1,
      c = Math.cos(at.angle) * size,
      s = Math.sin(at.angle) * size;
    const m = this.mesh.instanceMatrix.array as Float32Array;
    const lean = this.leans ? grade(at.x, at.z, at.angle) * size : 0;
    m.set(
      [c, 0, -s, 0, 0, size, 0, 0, s, lean, c, 0, at.x, (at.y ?? 0.02) + lies(at.x, at.z), at.z, 1],
      i * 16,
    );
    (this.dye.array as Float32Array).set([at.dye[0]!, at.dye[1]!, at.dye[2]!, at.on ?? 1], i * 4);
    (this.gait.array as Float32Array).set([at.walked ?? 0, at.walks ? 1 : 0], i * 2);
  }
  end() {
    const { mesh } = this;
    mesh.count = this.n;
    mesh.visible = this.n > 0;
    for (const [attribute, size] of [
      [mesh.instanceMatrix, 16],
      [this.dye, 4],
      [this.gait, 2],
    ] as const) {
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, this.n * size);
      attribute.needsUpdate = true;
    }
  }
  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.dispose();
    this.mesh.removeFromParent();
  }
}
export type Pose = {
  readonly x: number;
  readonly y?: number;
  readonly z: number;
  readonly angle: number;
  readonly size?: number;
  readonly dye: readonly number[];
  readonly on?: number;
  readonly walked?: number;
  readonly walks?: boolean;
};

/** Everything that moves, by kind; each kind has a shape for near and one for far. */
class Pools {
  readonly group = new Group();
  /** Some are still on their way, so there may be gaps. */
  protected readonly kinds: { near: Movers; far: Movers }[] = [];
  constructor(private readonly most: number) {}
  protected set(i: number, near: Movers, far: Movers) {
    const had = this.kinds[i];
    if (had) for (const pool of new Set([had.near, had.far])) pool.dispose();
    this.kinds[i] = { near, far };
    this.group.add(near.mesh, far.mesh);
  }
  protected pool(geometry: BufferGeometry, material: Material) {
    return new Movers(geometry, material, this.most, material === vehicle);
  }
  get count() {
    return this.kinds.length;
  }
  begin() {
    this.kinds.forEach(({ near, far }) => {
      near.begin();
      far.begin();
    });
  }
  add(kind: number, close: boolean, at: Pose) {
    const pools = this.kinds[kind % this.kinds.length];
    if (pools) (close ? pools.near : pools.far).add(at);
  }
  end() {
    this.kinds.forEach(({ near, far }) => {
      near.end();
      if (far !== near) far.end();
    });
  }
  dispose() {
    this.kinds.forEach(({ near, far }) => new Set([near, far]).forEach((pool) => pool.dispose()));
  }
}
export class Troupe extends Pools {
  constructor(packs: readonly string[], alive: () => boolean) {
    super(620);
    for (let kind = 0; kind < 3; kind++) {
      const pool = this.pool(person(kind), walking);
      this.set(kind, pool, pool);
    }
    void actors(packs).then((cast) => {
      if (!alive()) return;
      cast.forEach((one, i) =>
        this.set(
          i,
          this.pool(one.near, acting(one.nearPose, one.stride)),
          this.pool(one.far, acting(one.farPose, one.stride)),
        ),
      );
    });
  }
}
/** Animals by their name in the pack; nothing is drawn of them before they are delivered. */
export class Herd extends Pools {
  private readonly names = new Map<string, number>();
  constructor(alive: () => boolean) {
    super(90);
    void actors(['animals']).then((cast) => {
      if (!alive()) return;
      cast.forEach((one, i) => {
        this.names.set(one.id, i);
        this.set(
          i,
          this.pool(one.near, acting(one.nearPose, one.stride)),
          this.pool(one.far, acting(one.farPose, one.stride)),
        );
      });
    });
  }
  put(name: string, close: boolean, at: Pose) {
    const kind = this.names.get(name);
    if (kind !== undefined) this.add(kind, close, at);
  }
}
/** Boats by their piece in the packs; the water is empty before they are delivered. */
export class Fleet extends Pools {
  private readonly there = new Set<number>();
  constructor(pieces: readonly string[], alive: () => boolean) {
    super(90);
    pieces.forEach((piece, kind) => {
      void thing(piece).then((pair) => {
        if (!pair || !alive()) return;
        this.set(kind, this.pool(pair.near, vehicle), this.pool(pair.far, vehicle));
        this.there.add(kind);
      });
    });
  }
  override add(kind: number, close: boolean, at: Pose) {
    if (this.there.has(kind)) super.add(kind, close, at);
  }
}
/** Which vehicles a town drives: the usual ones of a family, and those met now and then. */
export type Fleetlist = Record<
  Vehicle,
  { readonly common: readonly string[]; readonly rare: readonly string[] }
>;
/** These come in their own colours. */
const liveried =
  /taxi|police|ambulance|double-decker|fire-truck|school-bus|garbage|snowplow|cement|fuel/u;
export class Garage extends Pools {
  private readonly first = new Map<Vehicle, { common: number[]; rare: number[] }>();
  constructor(garage: Fleetlist, alive: () => boolean) {
    super(260);
    let i = 0;
    for (const family of Object.keys(garage) as Vehicle[]) {
      const at = { common: [] as number[], rare: [] as number[] };
      const { common, rare } = garage[family];
      for (const piece of [...common, ...rare]) {
        const kind = i++;
        at[common.includes(piece) ? 'common' : 'rare'].push(kind);
        const pool = this.pool(vehicleShape(family), vehicle);
        this.set(kind, pool, pool);
        void thing(piece, !liveried.test(piece)).then((pair) => {
          if (pair && alive())
            this.set(kind, this.pool(pair.near, vehicle), this.pool(pair.far, vehicle));
        });
      }
      this.first.set(family, at);
    }
  }
  /** One model of a family; `roll` in [0, 1) picks it, the rare ones seldom. */
  pick(family: Vehicle, roll: number): number {
    const { common, rare: seldom } = this.first.get(family)!;
    const list = seldom.length && roll < 0.14 ? seldom : common;
    return list[Math.floor(((roll * 7919) % 1) * list.length)]!;
  }
}
export class Marks extends Pools {
  constructor(shape: BufferGeometry) {
    super(200);
    const pool = this.pool(shape, marking);
    pool.mesh.renderOrder = 15;
    this.set(0, pool, pool);
  }
}

/** A steam engine and its coaches. */
export class Rolling extends Pools {
  constructor(alive: () => boolean) {
    super(6);
    (['loco', 'coach'] as const).forEach((id, kind) => {
      const pool = this.pool(rollingStock(id), vehicle);
      this.set(kind, pool, pool);
      void thing('train/' + id).then((pair) => {
        if (pair && alive())
          this.set(kind, this.pool(pair.near, vehicle), this.pool(pair.far, vehicle));
      });
    });
  }
}
function rollingStock(id: 'loco' | 'coach'): BufferGeometry {
  const s = new Sculpt();
  const body = { tint: true };
  if (id === 'coach') {
    s.box('#1d2127', 0, 0.5, 0, 2.5, 0.5, 13);
    s.box('#fff', 0, 1, 0, 2.8, 1.1, 13.1, body);
    s.box('#efe3c8', 0, 2.1, 0, 2.8, 1.2, 13.1);
    s.box('#3f4b57', 0, 3.3, 0, 2.9, 0.3, 13.2);
    s.box(snow, 0, 3.6, 0, 2.5, 0.12, 13);
    for (const side of [-1, 1])
      for (let i = 0; i < 8; i++)
        s.box('#ffd596', side * 1.38, 2.2, (i - 3.5) * 1.55, 0.08, 0.9, 1.1, { glow: 0.7 });
  } else {
    s.box('#1d2127', 0, 0.5, 0, 2.5, 0.6, 11);
    s.at(0, 2.2, -0.5, 0, Math.PI / 2);
    s.lathe('#24342f', 0, 0, 0, 1.1, 1.1, 5.8, 12);
    s.at();
    s.box('#fff', 0, 1.1, -2.2, 2.7, 2.7, 3, body);
    s.box('#1d2127', 0, 3.8, -2.2, 3, 0.2, 3.5);
    s.box(snow, 0, 4, -2.2, 2.7, 0.1, 3.2);
    s.box('#1d2127', 0, 1.1, -4.6, 2.5, 1.5, 1.7);
    s.lathe('#1d2127', 0, 3.2, 4.2, 0.28, 0.45, 1.2, 8);
    s.lathe('#c98a1b', 0, 3.2, 2, 0.4, 0.2, 0.5, 8);
    s.box('#fff4d2', 0, 2.9, 5.35, 0.45, 0.45, 0.1, { glow: 1 });
    for (const side of [-1, 1])
      s.box('#ffd596', side * 1.33, 2.5, -2.2, 0.08, 0.9, 1.4, { glow: 0.8 });
  }
  for (const z of id === 'coach' ? [-5, -3.8, 3.8, 5] : [-1, 0.9, 2.8, 4.4])
    for (const side of [-1, 1]) {
      s.at(side * 0.95, 0.42, z, 0, 0, (-side * Math.PI) / 2);
      s.lathe('#8c2f2a', 0, 0, 0, 0.45, 0.45, 0.14, 10);
    }
  return s.build();
}
