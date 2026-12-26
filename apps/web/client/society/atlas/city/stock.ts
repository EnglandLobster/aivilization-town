import {
  DynamicDrawUsage,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Quaternion,
  Vector3,
  type BufferGeometry,
  type Material,
} from 'three';
import type { Stand } from './dressing';
import { lies, paintwork } from './light';

const up = new Vector3(0, 1, 0);
export function pose(out: Matrix4, p: Stand): Matrix4 {
  const k = p.size ?? 1;
  out.compose(
    new Vector3(p.x, (p.y ?? 0) + lies(p.x, p.z), p.z),
    new Quaternion().setFromAxisAngle(up, p.angle),
    p.stretch ? new Vector3(...p.stretch).multiplyScalar(k) : new Vector3(k, k, k),
  );
  if (p.leans) out.elements[9] = grade(p.x, p.z, p.angle) * k;
  return out;
}
/** How steeply the ground rises that way: metres for a metre. */
export function grade(x: number, z: number, angle: number): number {
  const [dx, dz] = [Math.sin(angle) * 2, Math.cos(angle) * 2];
  return (lies(x + dx, z + dz) - lies(x - dx, z - dz)) / 4;
}
/** What of the ground is on the screen, and how large a metre is there. */
export type View = {
  readonly x: number;
  readonly z: number;
  readonly r: number;
  readonly scale: number;
};
export type Part = { readonly geometry: BufferGeometry; readonly material: Material };
export type Level = {
  readonly parts: readonly Part[];
  /** Used from this many pixels a metre on, and no further than this from the middle of the view. */
  readonly from?: number;
  readonly within?: number;
};
export const plain = (geometry: BufferGeometry): Level => ({
  parts: [{ geometry, material: paintwork }],
});

/**
 * Many of one kind, standing still. What is in view is drawn, each at the level its size on the
 * screen asks for, in one draw for every part of a level.
 */
export class Scatter {
  readonly group = new Group();
  private readonly matrix: Float32Array;
  private readonly dye: Float32Array;
  private levels: {
    level: Level;
    meshes: InstancedMesh[];
    matrix: InstancedBufferAttribute;
    dye: InstancedBufferAttribute;
  }[] = [];
  private readonly cleared = new Set<number>();
  private last: View = { x: 1e9, z: 0, r: 0, scale: 0 };
  constructor(
    readonly stands: readonly Stand[],
    levels: readonly Level[],
    private readonly cast = true,
    on = 1,
  ) {
    this.matrix = new Float32Array(stands.length * 16);
    this.dye = new Float32Array(stands.length * 4);
    const m = new Matrix4();
    stands.forEach((stand, i) => {
      pose(m, stand).toArray(this.matrix, i * 16);
      this.dye.set(stand.dye ?? [(i * 0.618) % 1, (i * 0.377) % 1, 0.5], i * 4);
      this.dye[i * 4 + 3] = on;
    });
    this.dress(levels);
  }
  /**
   * Gives the same places another shape, as when a model is delivered. The finest level goes first;
   * one that was there before keeps what the graphics card has of it.
   */
  dress(levels: readonly Level[]) {
    const had = this.levels;
    this.undress(had.filter((one) => !levels.some((level) => level.parts === one.level.parts)));
    const n = Math.max(1, this.stands.length);
    this.levels = levels.map((level) => {
      const same = had.find((one) => one.level.parts === level.parts);
      if (same) return { ...same, level };
      const matrix = new InstancedBufferAttribute(new Float32Array(n * 16), 16).setUsage(
          DynamicDrawUsage,
        ),
        dye = new InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(DynamicDrawUsage);
      const meshes = level.parts.map(({ geometry, material }) => {
        geometry.setAttribute('dye', dye);
        const mesh = new InstancedMesh(geometry, material, 0);
        mesh.instanceMatrix = matrix;
        mesh.frustumCulled = false;
        mesh.castShadow = this.cast;
        mesh.receiveShadow = true;
        this.group.add(mesh);
        return mesh;
      });
      return { level, meshes, matrix, dye };
    });
    this.last = { x: 1e9, z: 0, r: 0, scale: 0 };
  }
  private undress(levels = this.levels) {
    for (const { meshes } of levels)
      for (const mesh of meshes) {
        mesh.geometry.dispose();
        mesh.dispose();
        this.group.remove(mesh);
      }
  }
  light(i: number, on: number) {
    if (Math.abs(this.dye[i * 4 + 3]! - on) < 0.004) return;
    this.dye[i * 4 + 3] = on;
    this.last = { ...this.last, scale: 0 };
  }
  place(i: number, m: Matrix4) {
    m.toArray(this.matrix, i * 16);
    this.last = { ...this.last, scale: 0 };
  }
  /** One of them by itself in its coarsest shape and in other surfaces. */
  apart(i: number, as: (part: Part) => Part): Scatter {
    const [r, g, b, on] = this.dye.subarray(i * 4, i * 4 + 4) as unknown as [
      number,
      number,
      number,
      number,
    ];
    const parts = this.levels.at(-1)!.level.parts.map(as);
    return new Scatter([{ ...this.stands[i]!, dye: [r, g, b] }], [{ parts }], this.cast, on);
  }
  /** Takes those out of the picture that stand where something else is now, and puts back the others. */
  clear(gone: (stand: Stand) => boolean) {
    this.stands.forEach((stand, i) => {
      const hidden = gone(stand);
      if (hidden === this.cleared.has(i)) return;
      this.hide(i, hidden);
      if (hidden) this.cleared.add(i);
      else this.cleared.delete(i);
    });
  }
  /** Takes one of them out of the picture or puts it back. */
  hide(i: number, hidden: boolean) {
    const m = new Matrix4();
    this.place(i, hidden ? m.makeScale(0, 0, 0) : pose(m, this.stands[i]!));
  }
  /** Returns whether anything changed on the screen's edge, so shadows need another look. */
  show(view: View): boolean {
    const { last } = this;
    const slack = last.r * 0.09;
    if (
      last.scale > 0 &&
      Math.abs(view.scale / last.scale - 1) < 0.08 &&
      Math.hypot(view.x - last.x, view.z - last.z) + Math.max(0, view.r - last.r) < slack
    )
      return false;
    this.last = view;
    const counts = this.levels.map(() => 0);
    const reach = view.r * 1.12 + 14;
    this.stands.forEach((stand, i) => {
      const away = Math.hypot(stand.x - view.x, stand.z - view.z);
      if (away > reach) return;
      const k = this.levels.findIndex(
        ({ level }) => view.scale >= (level.from ?? 0) && away <= (level.within ?? Infinity),
      );
      const to = this.levels[k];
      if (!to) return;
      const at = counts[k]!++;
      (to.matrix.array as Float32Array).set(this.matrix.subarray(i * 16, i * 16 + 16), at * 16);
      (to.dye.array as Float32Array).set(this.dye.subarray(i * 4, i * 4 + 4), at * 4);
    });
    this.levels.forEach(({ meshes, matrix, dye }, k) => {
      const n = counts[k]!;
      for (const mesh of meshes) {
        mesh.count = n;
        mesh.visible = n > 0;
      }
      if (!n) return;
      for (const [attribute, size] of [
        [matrix, 16],
        [dye, 4],
      ] as const) {
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(0, n * size);
        attribute.needsUpdate = true;
      }
    });
    return true;
  }
  dispose() {
    this.undress();
    this.group.removeFromParent();
  }
}
