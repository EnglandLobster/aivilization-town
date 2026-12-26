import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DataArrayTexture,
  DataTexture,
  DoubleSide,
  FloatType,
  Matrix4,
  Mesh,
  ImageLoader,
  LinearFilter,
  LinearMipmapLinearFilter,
  MeshLambertMaterial,
  type Material,
  type MeshStandardMaterial,
  NearestFilter,
  RepeatWrapping,
  RGBAFormat,
  SkinnedMesh,
  SRGBColorSpace,
  Vector3,
  type AnimationClip,
  AnimationMixer,
  type Bone,
  type Object3D,
  type Texture,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Building } from './buildings';
import { dress, paintwork } from './light';
import { seed } from './shape';
import type { Part } from './stock';

/** Every model was made for the snow. Where none lies, what is snow or ice on it is left out. */
export const season = { snow: true };
const wintry = /^(?:snow(?:$|_)|icicle|ice(?:$|_))/iu;
const kept = (parts: readonly Primitive[], snow: boolean) =>
  snow
    ? parts
    : parts.filter(({ material }) => !wintry.test(material.name) || material.name === 'Ice_Rink');

/** The models delivered so far. What has none is not drawn. */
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

/** Stained glass comes with a small picture of its own; its corners take their colour from there. */
function pixels(texture: Texture): (u: number, v: number) => [number, number, number] {
  const image = texture.image as ImageBitmap;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 48;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(image, 0, 0, 48, 48);
  const { data } = ctx.getImageData(0, 0, 48, 48);
  const wrap = (x: number) => Math.min(47, Math.floor((((x % 1) + 1) % 1) * 48));
  return (u, v) => {
    const i = (wrap(v) * 48 + wrap(u)) * 4;
    return [0, 1, 2].map((k) => (data[i + k]! / 255) ** 2.2) as [number, number, number];
  };
}

/** Everything of one plain colour becomes one geometry in the painted format of `Sculpt`. */
function paint(
  parts: readonly Primitive[],
  tinted: ReadonlySet<string>,
  windows: boolean,
  /** Surfaces with a picture, by the name of their material. */
  known?: Surfaces['known'],
): BufferGeometry {
  const position: number[] = [],
    normal: number[] = [],
    color: number[] = [],
    part: number[] = [],
    skinIndex: number[] = [],
    skinWeight: number[] = [],
    skin: number[] = [];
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
      skinned = mesh instanceof SkinnedMesh;
    const index = g.getIndex(),
      count = index ? index.count : p.count;
    const picturesque = known?.get(material.name),
      at = g.getAttribute('uv');
    const lit = material.name.startsWith('glow') || Math.max(...material.emissive.toArray()) > 0.3;
    if (lit) {
      tone.copy(material.emissive);
      const most = Math.max(tone.r, tone.g, tone.b);
      if (most > 0) tone.multiplyScalar(1 / most);
      else tone.copy(material.color);
    } else tone.copy(decks[material.name] ?? material.color);
    if (/^(?:foliage_|bamboo)/u.test(material.name)) dull(tone);
    const picture = lit ? (material.emissiveMap ?? material.map) : null;
    const stained = picture ? pixels(picture) : undefined,
      on = g.getAttribute('uv');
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
        position.push(v.x, v.y, v.z);
        if (n) {
          v.fromBufferAttribute(n, k);
          if (!skinned) v.applyMatrix4(turn).normalize();
          normal.push(v.x * 127, v.y * 127, v.z * 127);
        }
        const [r, g2, b] =
          stained && on
            ? stained(on.getX(k), on.getY(k))
            : shade
              ? [shade.getX(k), shade.getY(k), shade.getZ(k)]
              : [1, 1, 1];
        color.push(tone.r * r * 65535, tone.g * g2 * 65535, tone.b * b * 65535, lit ? 65535 : 0);
        if (known)
          skin.push(
            picturesque && at ? at.getX(k) * picturesque.tile : 0,
            picturesque && at ? at.getY(k) * picturesque.tile : 0,
            picturesque && at ? picturesque.layer + 1 : 0,
          );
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
        // Panes close together belong to one room and are lit together. A pane is a fan of
        // triangles round its first corner, so that corner speaks for all of it.
        const corner = position.slice(start, start + 3);
        cell =
          10 +
          (seed(
            `${Math.round(corner[0]! / 1.9)}/${Math.floor(corner[1]! / 3)}/${Math.round(corner[2]! / 1.9)}`,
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
  if (known) geometry.setAttribute('skin', new BufferAttribute(new Float32Array(skin), 3));
  if (skinIndex.length) {
    geometry.setAttribute('joints', new BufferAttribute(new Uint8Array(skinIndex), 4));
    geometry.setAttribute('weights', new BufferAttribute(new Float32Array(skinWeight), 4));
  }
  geometry.computeBoundingSphere();
  return geometry;
}

/** The same shape for somebody else, who adds places of their own to it and disposes of it. */
export function share(geometry: BufferGeometry): BufferGeometry {
  const own = new BufferGeometry();
  for (const [name, attribute] of Object.entries(geometry.attributes))
    own.setAttribute(name, attribute);
  own.boundingSphere = geometry.boundingSphere;
  return own;
}
/** Bridges are paved like the street that comes to them. */
const decks: Record<string, Color> = { cn_deck: new Color(0.27, 0.285, 0.29) };
/** Evergreens in the twelfth month are greyer than their models. */
function dull(leaf: Color) {
  const grey = 0.3 * leaf.r + 0.59 * leaf.g + 0.11 * leaf.b;
  leaf.lerp(new Color(grey * 1.1, grey, grey * 0.72), 0.5).multiplyScalar(0.82);
}
const dyed = new Set(['paint', 'cloth_a']);
const none = new Set<string>();
export type Pair = { readonly near: BufferGeometry; readonly far: BufferGeometry };
const shapes = new Map<string, Promise<Pair | undefined>>();
/** A single thing of a pack, `street-props/bench`, from near and from far. */
export function thing(piece: string, tint = true): Promise<Pair | undefined> {
  const [pack, id] = piece.split('/') as [string, string];
  const { snow } = season;
  const key = piece + (snow ? '' : '/dry');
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
          near: paint(kept(primitives(near!.scene), snow), tint ? dyed : none, false),
          far: paint(kept(primitives(far!.scene), snow), tint ? dyed : none, false),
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
  readonly id: string;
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
const troupes = new Map<string, Promise<readonly Actor[]>>();
/** Everyone of these packs that is there. */
export const actors = (packs: readonly string[]): Promise<readonly Actor[]> =>
  Promise.all(packs.map(company)).then((all) => all.flat());
function company(pack: string): Promise<readonly Actor[]> {
  const troupe =
    troupes.get(pack) ??
    catalog().then(async (all) => {
      const found = all.get(pack);
      if (!found) return [];
      try {
        const meta = (await (await fetch(`${root}${found.dir}/meta.json`)).json()) as {
          items: {
            id: string;
            walk_speed: number;
            walk_cycle?: number;
            animation_durations?: { walk?: number };
          }[];
        };
        return await Promise.all(
          meta.items.map(async (one): Promise<Actor> => {
            const { id, walk_speed } = one;
            const cycle = one.walk_cycle ?? one.animation_durations?.walk ?? 1;
            const [near, far] = await Promise.all(
              ['near', 'far'].map((way) =>
                loader.loadAsync(`${root}${found.dir}/${id}.${way}.glb`),
              ),
            );
            return {
              id,
              near: paint(primitives(near!.scene), dyed, false),
              far: paint(primitives(far!.scene), dyed, false),
              nearPose: poses(near!.scene, near!.animations),
              farPose: poses(far!.scene, far!.animations),
              stride: walk_speed * cycle,
            };
          }),
        );
      } catch {
        return [];
      }
    });
  troupes.set(pack, troupe);
  return troupe.then((all) =>
    all.map((one) => ({ ...one, near: share(one.near), far: share(one.far) })),
  );
}

type Finish = { map?: string; tile: number };
/** Brick, slate, plaster and snow lie in one stack of pictures, so a whole house is drawn at once. */
type Surfaces = {
  readonly known: ReadonlyMap<string, { layer: number; tile: number }>;
  readonly material: Material;
};
const side = 512;
let surfaces: Promise<Surfaces> | undefined;
async function stack(): Promise<Surfaces> {
  const response = await fetch(root + 'textures/materials.json');
  const all = Object.entries(response.ok ? ((await response.json()) as Record<string, Finish>) : {})
    .filter(([name, one]) => one.map && name !== 'glass')
    .map(([name, one]) => ({ name, tile: one.tile, map: one.map! }));
  const data = new Uint8Array(side * side * 4 * Math.max(1, all.length));
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = side;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const pictures = await Promise.all(
    all.map(({ map }) => new ImageLoader().loadAsync(`${root}textures/${map}`)),
  );
  pictures.forEach((picture, layer) => {
    ctx.drawImage(picture, 0, 0, side, side);
    data.set(ctx.getImageData(0, 0, side, side).data, layer * side * side * 4);
  });
  const texture = new DataArrayTexture(data, side, side, Math.max(1, all.length));
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  const material = dress(new MeshLambertMaterial({ side: DoubleSide }), {
    painted: true,
    uniforms: { stack: { value: texture } },
    vertexHead: 'attribute vec3 skin; varying vec3 vSkin;',
    vertex: 'vSkin = skin;',
    head: 'uniform sampler2DArray stack; varying vec3 vSkin;',
    // The workshop's colours are mixed for its own strong lights; the town's evening is softer.
    coat: `vec3 picture = texture(stack, vec3(vSkin.xy, floor(vSkin.z + 0.5) - 1.0)).rgb;
      if (vSkin.z > 0.5) coat.rgb = picture * (coat.a > 0.5 ? 1.6 : 1.4);`,
  });
  return { known: new Map(all.map(({ name, tile }, layer) => [name, { layer, tile }])), material };
}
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
  low(): Part[];
  /** The same house in fewer pieces for a street's distance, and in all of them for close by. */
  mid(): Promise<Part[]>;
  near(): Promise<{ parts: Part[]; sign: BufferGeometry | undefined }>;
};
const houses = new Map<string, Promise<House | undefined>>();
function house(name: string): Promise<House | undefined> {
  const { snow } = season,
    key = name + (snow ? '' : '/dry');
  let made = houses.get(key);
  if (!made) {
    made = catalog().then(async (all): Promise<House | undefined> => {
      const found = all.get(name);
      if (!found) return undefined;
      // Seen from further off, tiles under snow were left away. Where none lies there is a set with them.
      const dry = snow ? '' : '-dry';
      const plainly = async (file: string) =>
        paint(
          kept(primitives((await loader.loadAsync(`${root}${found.dir}/${file}.glb`)).scene), snow),
          none,
          true,
        );
      try {
        const low = await plainly('low' + dry);
        low.computeBoundingBox();
        let mid: Promise<BufferGeometry> | undefined, near: ReturnType<typeof detail> | undefined;
        return {
          height: low.boundingBox!.max.y,
          low: () => [{ geometry: share(low), material: paintwork }],
          mid: () =>
            (mid ??= plainly('mid' + dry)).then((g) => [
              { geometry: share(g), material: paintwork },
            ]),
          near: () =>
            (near ??= detail(found.dir, snow)).then(({ parts, sign }) => ({
              parts: parts.map((part) => ({ ...part, geometry: share(part.geometry) })),
              sign,
            })),
        };
      } catch {
        return undefined;
      }
    });
    houses.set(key, made);
  }
  return made;
}
export const modelOf = (one: Building, variant: number): Promise<House | undefined> =>
  house(one.id + (one.variants > 1 ? `-v${(variant % one.variants) + 1}` : ''));
async function detail(dir: string, snowy: boolean) {
  surfaces ??= stack();
  const [{ known, material }, model, snow] = await Promise.all([
    surfaces,
    loader.loadAsync(`${root}${dir}/near.glb`),
    // The model's own snow lies in steps; this is the same snow with soft edges.
    snowy ? loader.loadAsync(`${root}${dir}/snow.glb`).catch(() => undefined) : undefined,
  ]);
  const all = kept(primitives(model.scene), snowy);
  const sign = all.find(({ mesh }) => mesh.name === 'sign' || mesh.parent?.name === 'sign');
  const stepped = ({ mesh, material: { name } }: Primitive) =>
    snow &&
    name === 'snow' &&
    !/^Proto_/u.test(mesh.name) &&
    !/^Proto_/u.test(mesh.parent?.name ?? '');
  const body = all.filter((one) => one !== sign && one.material.name !== 'glass' && !stepped(one));
  const parts: Part[] = [{ geometry: paint(body, none, true, known), material }];
  if (snow)
    parts.push({ geometry: paint(primitives(snow.scene), none, false), material: paintwork });
  return { parts, sign: sign && joined([sign]) };
}
