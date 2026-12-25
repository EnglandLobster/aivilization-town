import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DataTexture,
  FloatType,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  MeshStandardMaterial,
  NearestFilter,
  RepeatWrapping,
  RGBAFormat,
  SkinnedMesh,
  SRGBColorSpace,
  TextureLoader,
  Vector3,
  type AnimationClip,
  AnimationMixer,
  type Bone,
  type Object3D,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { dress, paintwork } from './light';
import { seed } from './shape';
import type { Part } from './stock';

/** The models delivered so far. A page without them draws the stand-ins. */
const root = '/models/';
const loader = new GLTFLoader();
export type Delivered = { readonly id: string; readonly dir: string };

let list: Promise<ReadonlyMap<string, Delivered>> | undefined;
export function catalog(): Promise<ReadonlyMap<string, Delivered>> {
  list ??= fetch(root + 'catalog.json', { cache: 'no-cache' })
    .then(async (r) => (r.ok ? ((await r.json()) as Delivered[]) : []))
    .catch(() => [])
    .then((all) => new Map(all.map((one) => [one.id, one])));
  return list;
}

type Primitive = { mesh: Mesh; material: MeshStandardMaterial };
function primitives(scene: Object3D): Primitive[] {
  scene.updateMatrixWorld(true);
  const out: Primitive[] = [];
  scene.traverse((o) => {
    if (o instanceof Mesh && o.visible)
      out.push({ mesh: o as Mesh, material: (o as Mesh).material as MeshStandardMaterial });
  });
  return out;
}

/** Everything of one plain colour becomes one geometry in the painted format of `Sculpt`. */
function paint(
  parts: readonly Primitive[],
  tinted: ReadonlySet<string>,
  windows: boolean,
  /** Keeps where each corner lies on the picture baked for it. */
  pictured = false,
): BufferGeometry {
  const position: number[] = [],
    normal: number[] = [],
    color: number[] = [],
    part: number[] = [],
    skinIndex: number[] = [],
    skinWeight: number[] = [],
    uv: number[] = [];
  const v = new Vector3(),
    edge = new Vector3(),
    turn = new Matrix4(),
    tone = new Color();
  for (const { mesh, material } of parts) {
    const g = mesh.geometry,
      p = g.getAttribute('position'),
      n = g.getAttribute('normal'),
      si = g.getAttribute('skinIndex'),
      sw = g.getAttribute('skinWeight'),
      shade = g.getAttribute('color'),
      at = g.getAttribute('uv'),
      skinned = mesh instanceof SkinnedMesh;
    const index = g.getIndex(),
      count = index ? index.count : p.count;
    const lit = material.name.startsWith('glow') || Math.max(...material.emissive.toArray()) > 0.3;
    if (lit) {
      tone.copy(material.emissive);
      const most = Math.max(tone.r, tone.g, tone.b);
      if (most > 0) tone.multiplyScalar(1 / most);
      else tone.copy(material.color);
    } else tone.copy(material.color);
    const tint = tinted.has(material.name) ? 255 : 0;
    turn.extractRotation(mesh.matrixWorld);
    const flip = mesh.matrixWorld.determinant() < 0;
    for (let i = 0; i < count; i += 3) {
      const corners = [0, flip ? 2 : 1, flip ? 1 : 2].map((k) =>
        index ? index.getX(i + k) : i + k,
      );
      let cell = 0;
      const start = position.length;
      for (const k of corners) {
        v.fromBufferAttribute(p, k);
        if (!skinned) v.applyMatrix4(mesh.matrixWorld);
        if (pictured && lit && n) {
          // Panes stand clear of the shell, or both would show through each other from far.
          edge.fromBufferAttribute(n, k).applyMatrix4(turn).normalize();
          v.addScaledVector(edge, 0.07);
        }
        position.push(v.x, v.y, v.z);
        if (n) {
          v.fromBufferAttribute(n, k);
          if (!skinned) v.applyMatrix4(turn).normalize();
          normal.push(v.x * 127, v.y * 127, v.z * 127);
        }
        const [r, g2, b] = shade ? [shade.getX(k), shade.getY(k), shade.getZ(k)] : [1, 1, 1];
        color.push(tone.r * r * 65535, tone.g * g2 * 65535, tone.b * b * 65535, lit ? 65535 : 0);
        uv.push(at ? at.getX(k) : 0, at ? at.getY(k) : 0);
        if (si && sw) {
          skinIndex.push(si.getX(k), si.getY(k), si.getZ(k), si.getW(k));
          skinWeight.push(sw.getX(k), sw.getY(k), sw.getZ(k), sw.getW(k));
        }
      }
      if (!n) {
        // A simplified shape comes without normals: each face gets its own.
        const [ax, ay, az, bx, by, bz, cx, cy, cz] = position.slice(start) as [
          number,
          number,
          number,
          number,
          number,
          number,
          number,
          number,
          number,
        ];
        v.set(bx - ax, by - ay, bz - az)
          .cross(edge.set(cx - ax, cy - ay, cz - az))
          .normalize();
        for (let k = 0; k < 3; k++) normal.push(v.x * 127, v.y * 127, v.z * 127);
      }
      if (windows && lit && /window|room|curtain/u.test(material.name)) {
        // Panes close together belong to one room and are lit together.
        const at = [0, 1, 2].map(
          (axis) =>
            (position[start + axis]! + position[start + 3 + axis]! + position[start + 6 + axis]!) /
            3,
        );
        cell =
          10 +
          (seed(
            `${Math.round(at[0]! / 1.9)}/${Math.floor(at[1]! / 3)}/${Math.round(at[2]! / 1.9)}`,
          ) %
            240);
      }
      for (let k = 0; k < 3; k++) part.push(tint, cell, 0);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
  geometry.setAttribute('normal', new BufferAttribute(new Int8Array(normal), 3, true));
  geometry.setAttribute('paint', new BufferAttribute(new Uint16Array(color), 4, true));
  geometry.setAttribute('part', new BufferAttribute(new Uint8Array(part), 3, true));
  if (pictured) geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  if (skinIndex.length) {
    geometry.setAttribute('joints', new BufferAttribute(new Uint8Array(skinIndex), 4));
    geometry.setAttribute('weights', new BufferAttribute(new Float32Array(skinWeight), 4));
  }
  geometry.computeBoundingSphere();
  return geometry;
}

/** The same shape for somebody else, who adds places of their own to it and disposes of it. */
function share(geometry: BufferGeometry): BufferGeometry {
  const own = new BufferGeometry();
  for (const [name, attribute] of Object.entries(geometry.attributes))
    own.setAttribute(name, attribute);
  own.boundingSphere = geometry.boundingSphere;
  return own;
}
const dyed = new Set(['paint', 'cloth_a']);
const none = new Set<string>();
export type Pair = { readonly near: BufferGeometry; readonly far: BufferGeometry };
const shapes = new Map<string, Promise<Pair | undefined>>();
/** A single thing of a pack, `street-props/bench`, from near and from far. */
export function thing(pack: string, id: string, tint = true): Promise<Pair | undefined> {
  const key = pack + '/' + id;
  let made = shapes.get(key);
  if (!made) {
    made = catalog().then(async (all) => {
      const found = all.get(pack);
      if (!found) return undefined;
      try {
        const [near, far] = await Promise.all(
          ['near', 'far'].map((way) => loader.loadAsync(`${root}${found.dir}/${id}.${way}.glb`)),
        );
        return {
          near: paint(primitives(near!.scene), tint ? dyed : none, false),
          far: paint(primitives(far!.scene), tint ? dyed : none, false),
        };
      } catch {
        return undefined;
      }
    });
    shapes.set(key, made);
  }
  return made.then((pair) => pair && { near: share(pair.near), far: share(pair.far) });
}

export const frames = 24;
export type Actor = Pair & {
  /** Every bone in every frame: `frames` rows of walking, then `frames` of standing about. */
  readonly nearPose: DataTexture;
  readonly farPose: DataTexture;
  /** Metres one turn of the walk covers. */
  readonly stride: number;
};
function poses(scene: Object3D, clips: readonly AnimationClip[]): DataTexture {
  let skin: SkinnedMesh | undefined;
  scene.traverse((o) => {
    if (o instanceof SkinnedMesh) skin ??= o as SkinnedMesh;
  });
  const { skeleton, bindMatrix } = skin!;
  const bones = skeleton.bones as Bone[],
    data = new Float32Array(bones.length * 4 * frames * 2 * 4),
    m = new Matrix4();
  const mixer = new AnimationMixer(scene);
  ['walk', 'idle'].forEach((name, c) => {
    const clip = clips.find((one) => one.name === name);
    if (!clip) return;
    mixer.stopAllAction();
    mixer.clipAction(clip).play();
    for (let f = 0; f < frames; f++) {
      mixer.setTime((clip.duration * f) / frames);
      scene.updateMatrixWorld(true);
      bones.forEach((bone, i) => {
        m.multiplyMatrices(bone.matrixWorld, skeleton.boneInverses[i]!).multiply(bindMatrix);
        m.toArray(data, ((c * frames + f) * bones.length + i) * 16);
      });
    }
  });
  const texture = new DataTexture(data, bones.length * 4, frames * 2, RGBAFormat, FloatType);
  texture.minFilter = texture.magFilter = NearestFilter;
  texture.needsUpdate = true;
  return texture;
}
let troupe: Promise<readonly Actor[]> | undefined;
export function actors(): Promise<readonly Actor[]> {
  troupe ??= catalog().then(async (all) => {
    const found = all.get('people');
    if (!found) return [];
    try {
      const meta = (await (await fetch(`${root}${found.dir}/meta.json`)).json()) as {
        items: { id: string; walk_speed: number; walk_cycle: number }[];
      };
      return await Promise.all(
        meta.items.map(async ({ id, walk_speed, walk_cycle }): Promise<Actor> => {
          const [near, far] = await Promise.all(
            ['near', 'far'].map((way) => loader.loadAsync(`${root}${found.dir}/${id}.${way}.glb`)),
          );
          return {
            near: paint(primitives(near!.scene), dyed, false),
            far: paint(primitives(far!.scene), dyed, false),
            nearPose: poses(near!.scene, near!.animations),
            farPose: poses(far!.scene, far!.animations),
            stride: walk_speed * walk_cycle,
          };
        }),
      );
    } catch {
      return [];
    }
  });
  return troupe.then((all) =>
    all.map((one) => ({ ...one, near: share(one.near), far: share(one.far) })),
  );
}

type Finish = {
  map?: string;
  normalMap?: string;
  tile: number;
  roughness: number;
  metalness: number;
};
let finishes: Promise<Record<string, Finish>> | undefined;
const materials = new Map<string, MeshStandardMaterial>();
const pictures = new TextureLoader();
/** Every model names its surfaces; the pictures of brick, slate and snow are loaded once for all. */
function surface(name: string, finish: Finish): MeshStandardMaterial {
  let made = materials.get(name);
  if (!made) {
    const picture = (file: string, color: boolean) => {
      const texture = pictures.load(`${root}textures/${file}`);
      texture.wrapS = texture.wrapT = RepeatWrapping;
      texture.repeat.setScalar(finish.tile);
      texture.anisotropy = 4;
      if (color) texture.colorSpace = SRGBColorSpace;
      return texture;
    };
    made = dress(
      new MeshStandardMaterial({
        map: picture(finish.map!, true),
        color: lift,
        ...(finish.normalMap ? { normalMap: picture(finish.normalMap, false) } : {}),
        roughness: finish.roughness,
        metalness: Math.min(0.4, finish.metalness),
      }),
    );
    materials.set(name, made);
  }
  return made;
}
/** The workshop's colours are mixed for its own strong lights; the town's evening is softer. */
const lift = new Color(1.4, 1.4, 1.4);
const pane = new MeshStandardMaterial({
  color: '#9fb4c8',
  transparent: true,
  opacity: 0.16,
  roughness: 0.12,
  metalness: 0.2,
  depthWrite: false,
});
function joined(parts: readonly Primitive[]): BufferGeometry {
  const merged = mergeGeometries(
    parts.map(({ mesh }) => {
      const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
      for (const name of Object.keys(g.attributes))
        if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
      return g.applyMatrix4(mesh.matrixWorld);
    }),
  );
  for (const { mesh } of parts) mesh.geometry.dispose();
  return merged;
}

export type House = {
  readonly height: number;
  far(): Part[];
  /** The detailed one, loaded when somebody first comes close, and the blank board of its sign. */
  near(): Promise<{ parts: Part[]; sign: BufferGeometry | undefined }>;
};
const houses = new Map<string, Promise<House | undefined>>();
export function house(name: string): Promise<House | undefined> {
  let made = houses.get(name);
  if (!made) {
    made = catalog().then(async (all): Promise<House | undefined> => {
      const found = all.get(name);
      if (!found) return undefined;
      try {
        // From far a house is a bare shell with the detailed one baked onto it as a picture.
        const [simple, map] = await Promise.all([
          loader.loadAsync(`${root}${found.dir}/far.glb`),
          pictures.loadAsync(`${root}${found.dir}/far_col.jpg`),
        ]);
        map.flipY = false;
        map.colorSpace = SRGBColorSpace;
        map.anisotropy = 4;
        const far = paint(primitives(simple.scene), none, true, true);
        const skin = dress(new MeshLambertMaterial({ map, color: lift }), { painted: true });
        far.computeBoundingBox();
        let near: Promise<{ parts: Part[]; sign: BufferGeometry | undefined }> | undefined;
        return {
          height: far.boundingBox!.max.y,
          far: () => [{ geometry: share(far), material: skin }],
          near: () =>
            (near ??= detail(found.dir)).then(({ parts, sign }) => ({
              parts: parts.map((part) => ({ ...part, geometry: share(part.geometry) })),
              sign,
            })),
        };
      } catch {
        return undefined;
      }
    });
    houses.set(name, made);
  }
  return made;
}
async function detail(dir: string) {
  finishes ??= fetch(root + 'textures/materials.json').then(async (r) =>
    r.ok ? ((await r.json()) as Record<string, Finish>) : {},
  );
  const [known, model] = await Promise.all([finishes, loader.loadAsync(`${root}${dir}/near.glb`)]);
  const all = primitives(model.scene);
  const sign = all.find(({ mesh }) => mesh.name === 'sign' || mesh.parent?.name === 'sign');
  const groups = new Map<string, Primitive[]>();
  const flat: Primitive[] = [];
  for (const one of all) {
    const { name } = one.material;
    if (one === sign) continue;
    if (name !== 'glass' && !(known[name]?.map && !name.startsWith('glow'))) flat.push(one);
    else groups.set(name, [...(groups.get(name) ?? []), one]);
  }
  const parts: Part[] = [{ geometry: paint(flat, none, true), material: paintwork }];
  for (const [name, list] of groups)
    parts.push({
      geometry: joined(list),
      material: name === 'glass' ? pane : surface(name, known[name]!),
    });
  return { parts, sign: sign && joined([sign]) };
}
