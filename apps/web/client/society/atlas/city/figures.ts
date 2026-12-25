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

export type Vehicle = 'car' | 'wagon' | 'van' | 'truck' | 'bus' | 'bike';
export const lengths: Record<Vehicle, number> = {
  car: 4.3,
  wagon: 4.6,
  van: 5.4,
  truck: 7.2,
  bus: 11.8,
  bike: 1.8,
};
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

/**
 * Everything that moves, by kind; each kind has a shape for near and one for far. Of a kind that is
 * not delivered yet nothing is drawn.
 */
class Pools {
  readonly group = new Group();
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
  begin() {
    this.kinds.forEach(({ near, far }) => {
      near.begin();
      far.begin();
    });
  }
  add(kind: number, close: boolean, at: Pose) {
    const pools = this.kinds[kind];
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
  /** Whoever it is, somebody of this town's people is drawn. */
  override add(who: number, close: boolean, at: Pose) {
    super.add(who % this.kinds.length, close, at);
  }
}
/** Animals by their name in the pack. */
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
/** Boats by their piece in the packs. */
export class Fleet extends Pools {
  constructor(pieces: readonly string[], alive: () => boolean) {
    super(90);
    pieces.forEach((piece, kind) => {
      void thing(piece).then((pair) => {
        if (!pair || !alive()) return;
        this.set(kind, this.pool(pair.near, vehicle), this.pool(pair.far, vehicle));
      });
    });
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
      void thing('train/' + id).then((pair) => {
        if (pair && alive())
          this.set(kind, this.pool(pair.near, vehicle), this.pool(pair.far, vehicle));
      });
    });
  }
}
