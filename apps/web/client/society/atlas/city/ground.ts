import {
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  MeshLambertMaterial,
  ShapeUtils,
  Vector2,
  Vector3,
} from 'three';
import { dress, lies } from './light';
import { openWater, profile, waterline, type Street, type TownPlan } from './plan';
import { themes, type Theme } from './theme';
import { Sculpt } from './sculpt';

import { mix, smooth, within, type Box, type Line, type P } from './shape';

const wave = (x: number, z: number) =>
  0.5 +
  0.25 * Math.sin(x * 0.0091 + 1.3 * Math.sin(z * 0.0063)) +
  0.17 * Math.sin(z * 0.0132 + 1.7 * Math.sin(x * 0.0087 + 2)) +
  0.08 * Math.sin(x * 0.031 + z * 0.027);

/** Hills rise where nothing was built, streets and fields lie on the level. */
export function relief(plan: TownPlan) {
  const rural = plan.streets.flatMap((s) => s.line.points);
  if (plan.rail) rural.push(...plan.rail.line.points);
  const water = plan.river?.line.points ?? [];
  const cache = new Map<string, number>();
  return (x: number, z: number) => {
    const key = Math.round(x) + '/' + Math.round(z);
    const had = cache.get(key);
    if (had !== undefined) return had;
    let away = Math.hypot(
      Math.max(0, Math.abs(x) - plan.core.w / 2 - 55),
      Math.max(0, Math.abs(z) - plan.core.d / 2 - 45),
    );
    for (const p of rural) away = Math.min(away, Math.max(0, Math.hypot(p.x - x, p.z - z) - 34));
    for (const p of water)
      away = Math.min(away, Math.max(0, Math.hypot(p.x - x, p.z - z) - 38) * 1.4);
    for (const { box } of plan.lands)
      away = Math.min(
        away,
        Math.hypot(
          Math.max(0, Math.abs(x - box.x) - box.w / 2 - 8),
          Math.max(0, Math.abs(z - box.z) - box.d / 2 - 8),
        ),
      );
    const n = wave(x, z);
    const h =
      plan.character.hills *
      (smooth(0, 170, away) * (30 * n + 7 * Math.sin(x * 0.031) * Math.sin(z * 0.027)) +
        smooth(110, 620, away) * 190 * n * n);
    cache.set(key, h);
    return h;
  };
}

function mesh(geometry: BufferGeometry, material: MeshLambertMaterial, order: number) {
  const m = new Mesh(geometry, material);
  m.receiveShadow = true;
  m.renderOrder = order;
  return m;
}
/** Laid flat over what is below it, in order: snow, pavement, carriageway. */
function flat(material: MeshLambertMaterial, layer: number) {
  material.polygonOffset = true;
  material.polygonOffsetFactor = -layer;
  material.polygonOffsetUnits = -layer * 2;
  material.depthWrite = false;
  return material;
}

function terrain(plan: TownPlan, height: (x: number, z: number) => number): BufferGeometry {
  const points: number[] = [],
    index: number[] = [];
  const reach = 1350,
    columns = 190,
    rows = 90;
  const spread = (t: number) =>
    Math.sign(t) * (0.45 * Math.abs(t) + 0.55 * Math.abs(t) ** 2.4) * reach;
  const half = plan.river ? plan.river.width / 2 + 1.2 : 0;
  // River points run west to east with the country, so a column finds the bank by its x.
  const bank = (x: number, side: number) => {
    const line = plan.river?.line;
    if (!line) return 0;
    const p = line.points;
    let i = 1;
    while (i < p.length - 1 && p[i]!.x < x) i++;
    const a = p[i - 1]!,
      b = p[i]!;
    return mix(a.z, b.z, Math.max(0, Math.min(1, (x - a.x) / (b.x - a.x)))) + side * half;
  };
  for (const side of [-1, 1]) {
    const start = points.length / 3;
    for (let i = 0; i <= columns; i++) {
      const x = spread((i / columns) * 2 - 1),
        z0 = bank(x, side);
      for (let j = 0; j <= rows; j++) {
        const z = z0 + side * (0.35 * (j / rows) + 0.65 * (j / rows) ** 2) * reach;
        const rise = height(x, z);
        // On a slope streets lie a hand above the snow, or it would show through them.
        const under = plan.character.climb ? 0.3 * (1 - smooth(0, 6, rise)) : 0;
        points.push(x, lies(x, z) + rise - under, z);
        if (i && j) {
          const a = start + i * (rows + 1) + j,
            b = a - rows - 1;
          if (side < 0) index.push(a, b, a - 1, b, b - 1, a - 1);
          else index.push(a, a - 1, b, b, a - 1, b - 1);
        }
      }
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(points), 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/** A strip along a line between two offsets, with metres across and along for the shader. */
class Strips {
  readonly position: number[] = [];
  readonly road: number[] = [];
  readonly kind: number[] = [];
  strip(
    line: Line,
    from: number,
    to: number,
    street: readonly [number, number, number, number],
    half: number,
  ) {
    const at = line.at;
    for (let i = 1; i < line.points.length; i++) {
      const [s0, s1] = [at[i - 1]!, at[i]!];
      // Neighbouring pieces share their mitred edge, so a bend has no gap.
      const edge = (k: number, off: number): P => {
        const p = line.points[k]!,
          a = line.points[Math.max(0, k - 1)]!,
          b = line.points[Math.min(line.points.length - 1, k + 1)]!,
          l = Math.hypot(b.x - a.x, b.z - a.z);
        return { x: p.x - ((b.z - a.z) / l) * off, z: p.z + ((b.x - a.x) / l) * off };
      };
      const [a, b, c, d] = [edge(i - 1, from), edge(i, from), edge(i, to), edge(i - 1, to)];
      const put = (p: P, u: number, s: number) => {
        this.position.push(p.x, lies(p.x, p.z), p.z);
        this.road.push(u, s, line.length, half);
        this.kind.push(...street);
      };
      put(a, from, s0);
      put(b, from, s1);
      put(c, to, s1);
      put(a, from, s0);
      put(c, to, s1);
      put(d, to, s0);
    }
  }
  polygon(points: readonly P[], kind: readonly [number, number, number, number]) {
    const flat2 = points.map((p) => new Vector2(p.x, p.z));
    const up = !ShapeUtils.isClockWise(flat2);
    for (const tri of ShapeUtils.triangulateShape(flat2, []))
      for (const i of up ? [tri[0]!, tri[2]!, tri[1]!] : tri) {
        const p = points[i]!;
        this.position.push(p.x, lies(p.x, p.z), p.z);
        this.road.push(0, 50, 100, 50);
        this.kind.push(...kind);
      }
  }
  build() {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.position), 3));
    const normal = new Float32Array(this.position.length);
    for (let i = 1; i < normal.length; i += 3) normal[i] = 1;
    // Turn whatever winding a strip came out with to face up.
    const p = this.position;
    for (let i = 0; i < p.length; i += 9) {
      const up =
        (p[i + 5]! - p[i + 2]!) * (p[i + 6]! - p[i]!) -
        (p[i + 3]! - p[i]!) * (p[i + 8]! - p[i + 2]!);
      if (up >= 0) continue;
      const swap = (list: number[], size: number) => {
        const at = (i / 9) * 3 * size;
        for (let k = 0; k < size; k++)
          [list[at + size + k], list[at + 2 * size + k]] = [
            list[at + 2 * size + k]!,
            list[at + size + k]!,
          ];
      };
      swap(this.position, 3);
      swap(this.road, 4);
      swap(this.kind, 4);
    }
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.position), 3));
    g.setAttribute('normal', new BufferAttribute(normal, 3));
    g.setAttribute('road', new BufferAttribute(new Float32Array(this.road), 4));
    g.setAttribute('kind', new BufferAttribute(new Float32Array(this.kind), 4));
    return g;
  }
}

type Ground = Theme['ground'];
/** Where the town's own water runs there is no ground. */
const hole = 'if (texture2D(shadeMap, (vSpot.xz - area.xy) * area.zw).g < 0.02) discard;';
const passes = {
  vertexHead: 'attribute vec4 road; attribute vec4 kind; varying vec4 vRoad; varying vec4 vKind;',
  vertex: 'vRoad = road; vKind = kind;',
  head: `varying vec4 vRoad; varying vec4 vKind;
    float line(float x, float w){ float a = fwidth(x) + 1e-4; return (1.0 - smoothstep(w - a, w + a, abs(x))) * min(1.0, w * 2.2 / a); }
    float span(float x, float a, float b){ float f = fwidth(x) + 1e-4; return smoothstep(a - f, a + f, x) * (1.0 - smoothstep(b - f, b + f, x)); }`,
};
// kind.x: 0 street, 1 lane, 2 path, 3 alley, 4 rural, 5 plain junction. yz: junction ends. w: parking.
const asphalt = ({ slab, cover, packed }: Ground) =>
  flat(
    dress(new MeshLambertMaterial(), {
      ...passes,
      uniforms: { slab: { value: slab }, cover: { value: cover }, packed: { value: packed } },
      head: passes.head + ' uniform float slab; uniform float cover; uniform float packed;',
      color: `
        float u = vRoad.x, s = vRoad.y, len = vRoad.z, half_ = vRoad.w;
        float soft = fwidth(u) + 1e-4;
        float grain = noise2(vSpot.xz * 3.1), wide = noise2(vSpot.xz * 0.16);
        vec3 tar = mix(vec3(0.085, 0.093, 0.11), vec3(0.125, 0.133, 0.15), wide) * (0.86 + 0.28 * grain);
        float edge = half_ - abs(u);
        float marks = 0.0; float slush = 0.0;
        if (vKind.x < 3.5) {
          float inner = span(s, vKind.y + 5.6, len - vKind.z - 5.6);
          float open = span(s, vKind.y, len - vKind.z);
          float lane = half_ - vKind.w;
          float wheel = exp(-pow((abs(abs(u) - lane * 0.5) - 0.8) * 2.2, 2.0));
          tar *= 1.0 - 0.18 * wheel * open;
          slush = (1.0 - smoothstep(0.0, 0.9, edge - 0.5 * noise2(vSpot.xz * 0.7))) * 0.8;
          slush = max(slush, (1.0 - wheel) * smoothstep(0.62, 0.9, noise2(vSpot.xz * 0.5)) * 0.22); slush *= open;
          if (vKind.x < 1.5) {
            marks = line(u, 0.075) * step(fract(s / 6.0), 0.5) * inner;
            marks = max(marks, line(abs(u) - lane, 0.05) * inner * step(0.1, vKind.w) * 0.75);
            float bay = abs(fract(s / 5.6) - 0.5) * 5.6;
            marks = max(marks, line(bay, 0.05) * step(lane, abs(u)) * step(0.1, vKind.w) * inner * 0.75);
          }
          for (int i = 0; i < 2; i++) {
            float c = i == 0 ? vKind.y : vKind.z; float t = i == 0 ? s : len - s;
            if (c < 1.0) continue;
            float zebra = span(t, c + 1.0, c + 3.7) * (1.0 - smoothstep(0.27 - soft, 0.27 + soft, abs(fract(u / 1.1) - 0.5) * 1.1)) * step(abs(u), half_ - 0.35);
            float side = i == 0 ? 1.0 : -1.0;
            marks = max(marks, zebra);
            marks = max(marks, span(t, c + 4.5, c + 4.95) * step(0.12, -u * side) * step(abs(u), half_ - 0.3));
          }
        } else if (vKind.x < 4.5) {
          float track = exp(-pow((abs(abs(u) - 1.6) - 0.75) * 1.9, 2.0));
          tar = mix(vec3(0.56, 0.61, 0.7), vec3(0.17, 0.15, 0.15), clamp(track + 0.45, 0.0, 1.0));
          slush = 1.0 - smoothstep(0.1, 1.3, edge - noise2(vSpot.xz * 0.5));
        }
        // Old stone slabs laid across the street, worn and wet in the middle.
        vec2 q = vec2(u * 0.62 + 0.5 * mod(floor(s * 1.3), 2.0), s * 1.3), f = abs(fract(q) - 0.5);
        float fine = fwidth(q.y) + 0.02;
        float joint = smoothstep(0.45 - fine, 0.5, max(f.x, f.y)) * (1.0 - smoothstep(0.2, 0.8, fine));
        vec3 stone = mix(vec3(0.17, 0.19, 0.2), vec3(0.3, 0.32, 0.33), hash21(floor(q)) * (1.0 - smoothstep(0.3, 1.0, fine)) + 0.25 * wide);
        stone *= (1.0 - 0.5 * joint) * (0.88 + 0.2 * grain);
        tar = mix(tar, stone, slab * step(vKind.x, 5.5) * (1.0 - step(3.5, vKind.x) * step(vKind.x, 4.5)));
        marks *= step(slab, 0.01);
        // Trodden snow for a road: grey and smooth in the tracks, white between and beside them.
        float rut = exp(-pow((abs(u) - 1.35) * 1.5, 2.0));
        float whole = packed * (vKind.x > 2.5 && vKind.x < 3.5 ? 1.0 : 0.45 + 0.35 * (1.0 - rut));
        vec3 trod = mix(vec3(0.72, 0.77, 0.86), vec3(0.5, 0.54, 0.62), rut * 0.75 + 0.25 * grain * wide);
        tar = mix(tar, trod, whole);
        vec3 surface = mix(tar, vec3(0.62, 0.68, 0.78), min(0.9, slush * 0.75 * cover));
        surface = mix(surface, vec3(0.78, 0.8, 0.82), marks * (0.62 + 0.38 * grain));
        diffuseColor.rgb = surface;`,
    }),
    4,
  );
const paving = ({ cover }: Ground) =>
  flat(
    dress(new MeshLambertMaterial(), {
      ...passes,
      uniforms: { cover: { value: cover } },
      head: passes.head + ' uniform float cover;',
      color: `
        ${hole}
        vec2 g = vSpot.xz * 1.15; g.x += 0.5 * mod(floor(g.y), 2.0);
        vec2 f = abs(fract(g) - 0.5); float soft = fwidth(g.x) + 0.02;
        float joint = smoothstep(0.46 - soft, 0.5, max(f.x, f.y)) * (1.0 - smoothstep(0.15, 0.7, soft));
        vec3 stone = mix(vec3(0.3, 0.31, 0.34), vec3(0.42, 0.42, 0.43), hash21(floor(g)) * (1.0 - smoothstep(0.2, 0.9, soft)) + 0.2);
        stone *= 1.0 - joint * 0.45;
        float drift = smoothstep(0.42, 0.72, noise2(vSpot.xz * 0.33) * 0.7 + noise2(vSpot.xz * 1.9) * 0.3);
        stone = mix(stone, vec3(0.74, 0.8, 0.9), min(0.92, drift * cover * (vKind.x > 5.5 ? 0.35 : 0.72)));
        float curb = vRoad.w - abs(vRoad.x);
        stone = mix(stone, vec3(0.56, 0.57, 0.6), vKind.x < 5.5 ? span(curb, -0.32, 0.0) : 0.0);
        diffuseColor.rgb = stone;`,
    }),
    2,
  );
const snowfield = (plan: TownPlan, { cover, fields, earth, paved }: Ground) =>
  dress(new MeshLambertMaterial(), {
    uniforms: {
      cover: { value: cover },
      fields: { value: fields },
      paved: { value: paved },
      earth: { value: new Vector3(...earth) },
      town: { value: new Vector2(plan.core.w / 2 + 36, plan.core.d / 2 + 30) },
    },
    head: `uniform vec2 town; uniform float cover; uniform float fields; uniform float paved; uniform vec3 earth;
      float woods(vec2 p){ return 0.5 + 0.24 * sin(p.x * 0.0113 + 1.7 * sin(p.y * 0.0071 + 0.6)) + 0.2 * sin(p.y * 0.0137 + 1.3 * sin(p.x * 0.0093 + 2.1)) + 0.06 * sin((p.x + p.y) * 0.041); }`,
    color: `
      vec2 at = vSpot.xz;
      { vec2 m = step(abs((at - area.xy) * area.zw - 0.5), vec2(0.497)); if (m.x * m.y > 0.5) { ${hole} } }
      float big = noise2(at * 0.021), mid = noise2(at * 0.12), fine = noise2(at * 1.7);
      vec3 snowy = mix(vec3(0.7, 0.77, 0.88), vec3(0.89, 0.92, 0.97), 0.55 * big + 0.35 * mid + 0.1 * fine);
      // Trodden and sunlit snow is warmer than what lies untouched.
      snowy *= mix(vec3(0.96, 0.99, 1.03), vec3(1.04, 1.0, 0.94), smoothstep(0.3, 0.7, noise2(at * 0.035 + 7.0)));
      // Close by, wind ripples and hollows show in the snow.
      float near_ = 1.0 - smoothstep(0.05, 0.4, fwidth(at.x));
      float ripple_ = noise2(vec2(at.x * 0.9 + at.y * 0.35, at.y * 0.34 - at.x * 0.1)) * 0.6 + noise2(at * 2.3) * 0.4;
      snowy *= 1.0 - near_ * 0.24 * (1.0 - smoothstep(0.2, 0.62, ripple_));
      snowy += near_ * 0.35 * step(0.9965, hash21(floor(at * 9.0)));
      // Beyond the last gardens the country lies in fields: rows of stubble, ploughland, plain snow.
      float v0 = (-at.x * 0.34 + at.y * 0.94) / 52.0;
      vec2 cell = vec2(((at.x - 9.0 * sin(v0 * 1.9)) * 0.94 + at.y * 0.34) / 74.0, v0);
      vec2 id = floor(cell), in_ = fract(cell);
      float kind = hash21(id + 3.7), wide = fwidth(cell.y * 26.0);
      float rows = 0.5 + 0.5 * sin((kind > 0.5 ? cell.x * 37.0 : cell.y * 26.0) * 6.283);
      rows = mix(rows, 0.5, smoothstep(0.25, 0.9, wide));
      vec3 crop = kind > 0.72 ? vec3(0.5, 0.41, 0.28) : kind > 0.42 ? earth : snowy * vec3(0.93, 0.96, 1.0);
      float bare_ = kind > 0.42 ? 0.2 + 0.5 * rows * smoothstep(0.25, 0.65, noise2(at * 0.06) + 0.25) : 0.6;
      vec2 rim_ = min(in_, 1.0 - in_) * vec2(74.0, 52.0);
      float margin_ = smoothstep(1.0, 4.0, min(rim_.x, rim_.y));
      float open_ = (1.0 - smoothstep(0.46, 0.56, woods(at))) * smoothstep(0.0, 30.0, max(abs(at.x) - town.x, abs(at.y) - town.y)) * (1.0 - smoothstep(14.0, 30.0, above)) * fields;
      // Where little snow fell, grass and earth show through it in patches.
      float thin = smoothstep(cover - 0.25, cover + 0.35, noise2(at * 0.09) * 0.65 + noise2(at * 0.6) * 0.35) * (1.0 - step(1.0, cover));
      snowy = mix(snowy, mix(earth, earth * vec3(1.5, 1.4, 1.2), fine), thin * 0.85);
      // Between the houses lie lanes and yards of old slabs with thin snow in the joints.
      float inner_ = paved * (1.0 - smoothstep(-22.0, -8.0, max(abs(at.x) - town.x, abs(at.y) - town.y)));
      if (inner_ > 0.0) {
        vec2 g = at * vec2(1.5, 0.85); g.x += 0.5 * mod(floor(g.y), 2.0);
        vec2 f = abs(fract(g) - 0.5); float soft = fwidth(g.x) + 0.02;
        float joint = smoothstep(0.45 - soft, 0.5, max(f.x, f.y)) * (1.0 - smoothstep(0.2, 0.8, soft));
        vec3 slab = mix(vec3(0.27, 0.29, 0.3), vec3(0.42, 0.44, 0.44), hash21(floor(g)) * (1.0 - smoothstep(0.3, 1.0, soft)) + 0.2 * mid);
        slab = mix(slab * (1.0 - 0.35 * joint), vec3(0.78, 0.83, 0.9), smoothstep(0.5, 0.75, mid * 0.6 + fine * 0.4) * 0.7);
        snowy = mix(snowy, slab, inner_);
      }
      vec3 land = mix(snowy, crop, bare_ * margin_ * open_);
      land = mix(land, vec3(0.42, 0.48, 0.52), smoothstep(0.5, 0.66, woods(at)) * 0.35 * smoothstep(0.0, 40.0, max(abs(at.x) - town.x, abs(at.y) - town.y)));
      float steep = 1.0 - smoothstep(0.72, 0.93, normalize(vFace).y);
      diffuseColor.rgb = mix(land, vec3(0.23, 0.25, 0.31), steep * 0.75);`,
  });
const water = ({ ice, water: tone }: Ground) =>
  dress(new MeshLambertMaterial(), {
    ...passes,
    uniforms: { frost: { value: ice }, tone: { value: new Vector3(...tone) } },
    head:
      passes.head +
      ' uniform float frost; uniform vec3 tone; uniform sampler2D mirrorMap; uniform mat4 mirrorMatrix; uniform float mirrored; uniform float mist;',
    color: `
      float shore = vRoad.w - abs(vRoad.x);
      vec2 q = vSpot.xz * vec2(0.13, 0.3) + vec2(time * 0.12, 0.0);
      float ripple = noise2(q) * 0.6 + noise2(q * 3.1 + 4.0) * 0.4;
      vec3 deep = mix(tone * 0.36, tone, ripple);
      float ice = smoothstep(0.5, 0.56, noise2(vSpot.xz * 0.12) * 0.62 + 0.42 * (1.0 - smoothstep(0.0, 9.0, shore))) * frost;
      vec3 frozen = mix(vec3(0.42, 0.56, 0.68), vec3(0.78, 0.85, 0.93), noise2(vSpot.xz * 0.5));
      diffuseColor.rgb = mix(deep, frozen, ice);
      vec4 seen = mirrorMatrix * vec4(vSpot, 1.0);
      vec2 wobble = vec2(noise2(q * 5.0) - 0.5, noise2(q * 4.0 + 9.0) - 0.5) * vec2(0.012, 0.022);
      vec3 image = min(texture2D(mirrorMap, seen.xy / seen.w + wobble).rgb, vec3(3.0));
      float glass_ = mirrored * (1.0 - ice);
      diffuseColor.rgb *= 1.0 - 0.6 * glass_;
      totalEmissiveRadiance += image * (0.5 + 0.12 * ripple) * glass_;
      float veil = mist * (1.0 - lamps) * smoothstep(0.25, 0.8, noise2(vSpot.xz * 0.045 + time * 0.012) * 0.7 + noise2(vSpot.xz * 0.16 - time * 0.02) * 0.4);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.8, 0.84, 0.88), veil);
      vec3 shine = vec3(0.0);
      for (int i = 1; i < 6; i++) shine += texture2D(spillMap, (vSpot.xz + vec2(ripple * 2.0 - 1.0, 0.0) - vec2(0.0, float(i) * 5.0) - area.xy) * area.zw).rgb;
      totalEmissiveRadiance += shine * lamps * (0.03 + 0.09 * smoothstep(0.55, 0.8, ripple)) * (1.0 - ice);`,
  });

/** Between two arms of a junction the kerb runs round. */
function corners(plan: TownPlan, strips: Strips) {
  for (const j of plan.junctions.values()) {
    if (j.arms.length < 2) continue;
    j.arms.forEach((a, i) => {
      const b = j.arms[(i + 1) % j.arms.length]!;
      let open = b.angle - a.angle;
      if (open <= 0) open += Math.PI * 2;
      if (open > 2.7 || a.street.kind === 'canal' || b.street.kind === 'canal') return;
      const [ha, hb] = [profile[a.street.kind].road / 2, profile[b.street.kind].road / 2];
      const da = { x: Math.sin(a.angle), z: Math.cos(a.angle) },
        db = { x: Math.sin(b.angle), z: Math.cos(b.angle) };
      // Where both kerbs would meet, measured along each arm.
      const sin = Math.sin(open),
        cos = Math.cos(open);
      const la = (hb + ha * cos) / sin;
      const corner = { x: j.x + da.x * la + da.z * ha, z: j.z + da.z * la - da.x * ha };
      const r = Math.min(
        3.4,
        Math.max(2, Math.min(profile[a.street.kind].walk, profile[b.street.kind].walk) + 0.7),
      );
      const pa = { x: corner.x + da.x * r, z: corner.z + da.z * r },
        pb = { x: corner.x + db.x * r, z: corner.z + db.z * r };
      const arc: P[] = [corner];
      for (let k = 0; k <= 6; k++) {
        const t = k / 6;
        arc.push({
          x: (1 - t) ** 2 * pa.x + 2 * t * (1 - t) * corner.x + t * t * pb.x,
          z: (1 - t) ** 2 * pa.z + 2 * t * (1 - t) * corner.z + t * t * pb.z,
        });
      }
      strips.polygon(arc, [5, 0, 0, 0]);
    });
  }
}

const rect = (box: Box, m = 0): P[] =>
  [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([i, k]) => within(box, i! * (box.w / 2 + m), k! * (box.d / 2 + m)));

const kinds = ['street', 'lane', 'path', 'alley', 'rural'];
/** The same as boxes, for the hole in the ground. */
export const waterBoxes = (plan: TownPlan): Box[] =>
  openWater(plan).flatMap(({ street, from, to }) => {
    const n = Math.max(1, Math.round((to - from) / 3)),
      d = (to - from) / n;
    return Array.from({ length: n }, (_, i) => {
      const p = street.line.sample(from + (i + 0.5) * d);
      return { x: p.x, z: p.z, w: profile.canal.road, d: d + 0.3, angle: Math.atan2(p.tx, p.tz) };
    });
  });

export function groundwork(plan: TownPlan) {
  const look = themes[plan.character.style].ground;
  const group = new Group();
  const height = relief(plan);
  const snow = mesh(terrain(plan, height), snowfield(plan, look), -10);
  group.add(snow);

  const walks = new Strips(),
    roads = new Strips();
  const code = (s: Street) =>
    [
      s.kind === 'avenue' ? 0 : s.kind === 'old' ? 2 : Math.max(0, kinds.indexOf(s.kind)),
      // An alley or a country road meets the street without a crossing of its own.
      plan.junctions.get(s.from)!.arms.length > 2 ? s.clear[0] : 0,
      plan.junctions.get(s.to)!.arms.length > 2 ? s.clear[1] : 0,
      profile[s.kind].parking,
    ] as const;
  for (const s of plan.streets) {
    const { road, walk } = profile[s.kind];
    if (walk) {
      // A canal has its quay on one side only.
      const left = s.kind === 'canal' ? -road / 2 - 0.4 : -road / 2 - walk;
      walks.strip(s.line, left, road / 2 + walk, code(s), road / 2);
      for (const [p, end] of [
        [s.line.points[0]!, 0],
        [s.line.points.at(-1)!, 1],
      ] as const) {
        const q = s.line.sample(end ? s.line.length : 0),
          reach = plan.junctions.get(end ? s.to : s.from)!.arms.length > 1 ? 4.5 : walk;
        const box = {
          x: p.x,
          z: p.z,
          w: road + walk * 2,
          d: reach * 2,
          angle: Math.atan2(q.tx, q.tz),
        };
        walks.polygon(rect(box), [5, 0, 0, 0]);
      }
    }
  }
  walks.polygon(rect(plan.square, 0.5), [6, 0, 0, 0]);
  for (const s of plan.streets) {
    if (s.kind === 'canal') continue;
    const half = profile[s.kind].road / 2;
    roads.strip(s.line, -half, half, code(s), half);
  }
  corners(plan, roads);
  group.add(mesh(walks.build(), paving(look), -8), mesh(roads.build(), asphalt(look), -7));

  if (plan.river) {
    const { line, width } = plan.river;
    const s = new Strips();
    s.strip(line, -width / 2 - 0.5, width / 2 + 0.5, [0, 0, 0, 0], width / 2);
    const surface = mesh(s.build(), water(look), -9);
    surface.position.y = waterline;
    group.add(surface);
  }
  const inner = new Strips();
  for (const s of plan.streets)
    if (s.kind === 'canal')
      inner.strip(
        s.line,
        -profile.canal.road / 2,
        profile.canal.road / 2,
        [0, 0, 0, 0],
        profile.canal.road / 2,
      );
  if (inner.position.length) {
    const surface = mesh(inner.build(), water(look), -9);
    surface.position.y = waterline + 0.01;
    group.add(surface);
  }
  return { group, height };
}

/** Quays, the bridge and its parapets: the masonry of the river. */
export function riverworks(plan: TownPlan): BufferGeometry | undefined {
  if (!plan.river) return undefined;
  const { line, width } = plan.river;
  const s = new Sculpt();
  const crossing = plan.streets.flatMap((street) => {
    const hit = street.line.points.findIndex((p) => line.nearest(p).distance < 6);
    return hit < 0 ? [] : [{ street, at: street.line.at[hit]! }];
  });
  const canals = plan.streets.filter((street) => street.kind === 'canal');
  const town = plan.core.w / 2 + 70;
  for (let i = 1; i < line.points.length; i++) {
    const a = line.points[i - 1]!,
      b = line.points[i]!,
      l = Math.hypot(b.x - a.x, b.z - a.z),
      yaw = Math.atan2(b.x - a.x, b.z - a.z) - Math.PI / 2;
    const middle = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
    for (const side of [1, -1]) {
      const off = side * (width / 2 + 0.9);
      const p = { x: middle.x - ((b.z - a.z) / l) * off, z: middle.z + ((b.x - a.x) / l) * off };
      if (canals.some((c) => c.line.nearest(p).distance < profile.canal.road / 2 + 1)) continue;
      s.at(p.x, 0, p.z, yaw);
      const built = Math.abs(p.x) < town;
      const open = crossing.some((c) => c.street.line.nearest(p).distance < 7);
      s.box(built ? '#7f8087' : '#8d98a8', 0, -2.6, 0, l + 0.4, built ? 2.95 : 2.7, 0.9);
      s.box('#e9f0fa', 0, built ? 0.35 : 0.1, 0, l + 0.4, 0.14, 1);
      if (!built || open || plan.character.quays) continue;
      for (const x of [-l / 3, 0, l / 3]) s.box('#2b3138', x, 0.4, -side * 0.1, 0.1, 1, 0.1);
      s.box('#2b3138', 0, 1.35, -side * 0.1, l + 0.1, 0.09, 0.09);
      s.box('#2b3138', 0, 0.9, -side * 0.1, l + 0.1, 0.05, 0.05);
    }
  }
  for (const { street, at } of crossing) {
    const half = profile[street.kind].road / 2 + 0.5,
      reach = width / 2 + 4;
    for (let t = -reach; t < reach; t += 2) {
      const p = street.line.sample(at + t + 1);
      s.at(p.x, 0, p.z, Math.atan2(p.tx, p.tz));
      // Three arches: the masonry is deep over the piers and thin over the middle of each span.
      const phase = (((t + 1 + reach) / (reach * 2)) * 3) % 1,
        deep = 0.7 + 2.1 * Math.pow(Math.abs(phase * 2 - 1), 2.4);
      s.box('#8f8a82', 0, -deep, 0, half * 2 + 0.7, deep - 0.06, 2.02);
      for (const side of [1, -1]) {
        s.box('#a39c90', side * (half + 0.12), 0, 0, 0.42, 0.95, 2.02);
        s.box('#eef3fb', side * (half + 0.12), 0.95, 0, 0.54, 0.13, 2.02);
      }
    }
    for (let k = 0; k <= 4; k++) {
      const p = street.line.sample(at - reach + (k * reach) / 2);
      s.at(p.x, 0, p.z, Math.atan2(p.tx, p.tz));
      for (const side of [1, -1]) {
        s.box('#8f8a82', side * (half + 0.12), 0, 0, 0.75, 1.35, 0.75);
        s.box('#2b3138', side * (half + 0.12), 1.35, 0, 0.13, 2, 0.13);
        s.lathe('#ffd58c', side * (half + 0.12), 3.3, 0, 0.28, 0.2, 0.5, 6, { glow: 1 });
      }
    }
  }
  return s.build();
}

/** Walls and parapets of the town's own water, and the stone that levels each lot on a slope. */
export function stonework(plan: TownPlan): BufferGeometry | undefined {
  const s = new Sculpt();
  const half = profile.canal.road / 2;
  const stones = ['#7d8083', '#8b8d8e', '#717579', '#94948f'];
  for (const { street, from, to } of openWater(plan)) {
    const n = Math.max(1, Math.round((to - from) / 3)),
      d = (to - from) / n;
    for (let i = 0; i < n; i++) {
      const p = street.line.sample(from + (i + 0.5) * d);
      s.at(p.x, lies(p.x, p.z), p.z, Math.atan2(p.tx, p.tz));
      for (const side of [-1, 1]) {
        s.box(stones[(i + side + 4) % 4]!, side * half, -2.4, 0, 0.5, 2.5, d + 0.25);
        s.box('#b4b7b8', side * (half + 0.1), 0.1, 0, 0.75, 0.14, d + 0.25);
        // Steps down to the water, now and then.
        if (i % 9 === (side > 0 ? 3 : 7))
          for (let k = 0; k < 5; k++)
            s.box('#9a9d9e', side * (half - 0.35), -0.3 * (k + 1), (k - 2) * 0.42, 0.9, 0.3, 0.42);
      }
    }
    // The street that bridges it ends in a parapet on either side.
    for (const at of [from, to]) {
      if (at <= 0.01 || at >= street.line.length - 0.01) continue;
      const p = street.line.sample(at);
      s.at(p.x, lies(p.x, p.z), p.z, Math.atan2(p.tx, p.tz));
      s.box('#84878a', 0, -2.2, 0, half * 2, 2.15, 0.5);
      s.box('#a9acab', 0, 0, 0, half * 2 + 1, 0.75, 0.34);
      s.box('#eef3fb', 0, 0.75, 0, half * 2 + 1, 0.1, 0.42);
      for (const x of [-half - 0.4, 0, half + 0.4]) s.box('#8d9091', x, 0, 0, 0.42, 1.05, 0.46);
    }
  }
  if (plan.character.climb)
    for (const lot of plan.lots) {
      const low = Math.min(
        ...[-1, 1].flatMap((i) =>
          [-1, 1].map((k) => {
            const p = within(lot, (i * lot.w) / 2, (k * lot.d) / 2);
            return lies(p.x, p.z);
          }),
        ),
      );
      const high = lot.base - low;
      if (high < 0.2) continue;
      s.at(lot.x, low - 0.4, lot.z, lot.angle);
      const courses = Math.max(1, Math.round((high + 0.4) / 0.62));
      for (let k = 0; k < courses; k++)
        s.box(
          stones[(k + Math.round(lot.x)) & 3]!,
          0,
          (k * (high + 0.4)) / courses,
          0,
          lot.w - 0.06 * k,
          (high + 0.4) / courses,
          lot.d - 0.06 * k,
        );
      // Snow lies thick on the terrace and rounds its edge.
      s.at(lot.x, lot.base, lot.z, lot.angle);
      s.box('#e9f0fa', 0, 0, 0, lot.w - 0.1, 0.12, lot.d - 0.1);
      s.box('#dfe8f5', 0, -0.22, 0, lot.w + 0.16, 0.26, lot.d + 0.16);
      const door = within(lot, 0, lot.d / 2),
        climb = lot.base - lies(door.x, door.z);
      if (climb < 0.35) continue;
      const steps = Math.ceil(climb / 0.28);
      s.at(door.x, lot.base, door.z, lot.angle);
      for (let k = 0; k < steps; k++)
        s.box('#a5a6a3', 0, -0.28 * (k + 1) - 1, 0.13 + k * 0.24, 1.9, 1.02, 0.26);
    }
  return s.top || plan.character.climb || plan.streets.some((x) => x.kind === 'canal')
    ? s.build()
    : undefined;
}
