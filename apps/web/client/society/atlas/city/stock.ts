import {
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Quaternion,
  Vector3,
  type BufferGeometry,
  type Material,
  type Object3D,
} from 'three';
import { paintwork } from './light';
import type { Stand } from './dressing';

const up = new Vector3(0, 1, 0);
export function pose(out: Matrix4, p: Stand): Matrix4 {
  const k = p.size ?? 1;
  return out.compose(
    new Vector3(p.x, p.y ?? 0, p.z),
    new Quaternion().setFromAxisAngle(up, p.angle),
    new Vector3(k, k, k),
  );
}
/** Many of one kind in one draw. `dye` is their own colour, and how much of their light is on. */
export function many(
  geometry: BufferGeometry,
  stands: readonly Stand[],
  {
    cast = true,
    material = paintwork,
    on = 1,
  }: { cast?: boolean; material?: Material; on?: number } = {},
): InstancedMesh {
  const mesh = new InstancedMesh(geometry, material, Math.max(1, stands.length));
  mesh.count = stands.length;
  const dye = new Float32Array(Math.max(1, stands.length) * 4);
  const m = new Matrix4();
  stands.forEach((stand, i) => {
    mesh.setMatrixAt(i, pose(m, stand));
    dye.set(stand.dye ?? [(i * 0.618) % 1, (i * 0.377) % 1, 0.5], i * 4);
    dye[i * 4 + 3] = on;
  });
  geometry.setAttribute('dye', new InstancedBufferAttribute(dye, 4));
  mesh.castShadow = cast;
  mesh.receiveShadow = true;
  mesh.computeBoundingSphere();
  return mesh;
}
export function clear(group: Object3D) {
  for (const child of [...group.children]) {
    if (child instanceof InstancedMesh) {
      (child.geometry as BufferGeometry).dispose();
      child.dispose();
    }
    group.remove(child);
  }
}
