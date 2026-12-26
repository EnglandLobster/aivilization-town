import {
  AdditiveBlending,
  DataTexture,
  DataUtils,
  HalfFloatType,
  InstancedBufferAttribute,
  InstancedMesh,
  LinearFilter,
  Matrix4,
  MeshLambertMaterial,
  MultiplyBlending,
  OrthographicCamera,
  PlaneGeometry,
  RedFormat,
  Scene,
  ShaderMaterial,
  Vector4,
  WebGLRenderTarget,
  type IUniform,
  type Material,
  type Texture,
  type WebGLRenderer,
} from 'three';
import type { Level } from './plan';
import type { Box, P } from './shape';

/**
 * Hundreds of lamps and shop windows light the town. Their light on the ground is drawn once, seen
 * from above, into a map of the town; every surface then reads the light at its own foot. So a wall,
 * a coat and a car all warm up under a lamp, at the price of one texture.
 */
export const shared = {
  lamps: { value: 1 },
  time: { value: 0 },
  spillMap: { value: null as Texture | null },
  shadeMap: { value: null as Texture | null },
  area: { value: new Vector4(-1, -1, 1, 1) },
  levelMap: { value: null as Texture | null },
  /** Pink, green and blue fronts drawn towards the cream of their neighbours, 0 to 1. */
  cream: { value: 0 },
  /** Lime-washed walls and dark tiles, 0 or 1. */
  wash: { value: 0 },
  mirrorMap: { value: null as Texture | null },
  mirrorMatrix: { value: new Matrix4() },
  /** How much of the reflection shows, 0 from far away. */
  mirrored: { value: 0 },
  /** Morning mist over the water. */
  mist: { value: 0 },
};
let ground: Level | undefined;
/** How high the ground of the town that is shown lies. */
export const lies = (x: number, z: number) => (ground ? ground.at(x, z) : 0);
/** Everything that stands or moves, and every shader, takes its height from the same terraces. */
export function lay(level: Level | undefined) {
  ground = level;
  shared.levelMap.value?.dispose();
  const texture = level
    ? new DataTexture(
        Uint16Array.from(level.data, (v) => DataUtils.toHalfFloat(v)),
        Math.sqrt(level.data.length),
        Math.sqrt(level.data.length),
        RedFormat,
        HalfFloatType,
      )
    : new DataTexture(new Uint16Array(1), 1, 1, RedFormat, HalfFloatType);
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.needsUpdate = true;
  shared.levelMap.value = texture;
}

type Extra = {
  head?: string;
  vertexHead?: string;
  /** Runs before the normal is used. */
  normal?: string;
  vertex?: string;
  /** Changes `coat`, the colour and glow of the surface, before it is used. */
  coat?: string;
  color?: string;
  uniforms?: Record<string, IUniform>;
};
/** Adds painted colours, lit windows and the light of the street to one of three's own materials. */
export function dress<T extends Material>(
  material: T,
  {
    painted = false,
    head = '',
    vertexHead = '',
    normal = '',
    vertex = '',
    coat = '',
    color = '',
    uniforms = {},
  }: Extra & {
    painted?: boolean;
  } = {},
): T {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vSpot; varying vec3 vFace;
        ${painted ? 'attribute vec4 paint; attribute vec3 part; attribute vec4 dye; varying vec4 vPaint; varying float vOn;' : ''}
        ${vertexHead}`,
      )
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n${normal}`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        ${vertex}
        vec4 spot = vec4(transformed, 1.0); vec3 face = objectNormal;
        #ifdef USE_INSTANCING
          spot = instanceMatrix * spot; face = mat3(instanceMatrix) * face;
        #endif
        vSpot = (modelMatrix * spot).xyz; vFace = normalize(face);
        ${
          painted
            ? `vPaint = vec4(mix(paint.rgb, dye.rgb, part.x), paint.a);
               // What is run down is told by the sign: its walls are grey, its lights the same.
               float on_ = dye.a < 0.0 ? -dye.a - 0.01 : dye.a;
               if (dye.a < 0.0) vPaint.rgb = mix(vec3(dot(vPaint.rgb, vec3(0.33))), vPaint.rgb, 0.3) * 0.58;
               vOn = part.y <= 0.0 ? step(0.001, on_) : step(fract(part.y + dye.r * 7.13 + dye.g * 3.7), on_) * (0.5 + 0.75 * fract(part.y * 37.0 + dye.g * 5.0));`
            : ''
        }`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vSpot; varying vec3 vFace;
        uniform float lamps; uniform float time; uniform sampler2D spillMap; uniform sampler2D shadeMap; uniform sampler2D levelMap; uniform float wash; uniform float cream; uniform vec4 area;
        ${painted ? 'varying vec4 vPaint; varying float vOn;' : ''}
        float hash21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float noise2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
          return mix(mix(hash21(i), hash21(i+vec2(1,0)), f.x), mix(hash21(i+vec2(0,1)), hash21(i+vec2(1,1)), f.x), f.y); }
        ${head}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // Some models have a part or two turned inside out; what is seen is taken for the outside.
        vec3 face_ = gl_FrontFacing ? vFace : -vFace;
        ${
          painted
            ? `vec4 coat = vPaint;
               ${coat}
               float window = smoothstep(0.02, 0.3, coat.a);
               diffuseColor.rgb *= mix(coat.rgb, mix(mix(vec3(0.2, 0.26, 0.34), vec3(0.075, 0.085, 0.125), lamps), coat.rgb * 0.5, vOn * 0.6 * lamps), window);`
            : ''
        }
        float above = vSpot.y - texture2D(levelMap, (vSpot.xz - area.xy) * area.zw).r;
        ${
          painted
            ? `float limed = 0.0;
               if (cream > 0.0 && coat.a < 0.02) {
                 vec3 c_ = diffuseColor.rgb; float most_ = max(c_.r, max(c_.g, c_.b)) + 0.001;
                 float cool_ = smoothstep(0.0, 0.25, (max(c_.g, c_.b) - c_.r * 0.92) / most_);
                 float rosy_ = smoothstep(0.0, 0.12, (c_.b - c_.g * 0.86) / most_) * step(c_.g, c_.r) * smoothstep(0.2, 0.4, c_.g);
                 float front_ = 1.0 - smoothstep(0.35, 0.7, abs(normalize(face_).y));
                 float green_ = cool_ * smoothstep(0.1, 0.3, (c_.g - c_.b) / most_ + 0.2) * smoothstep(0.05, 0.2, (c_.g - c_.r) / most_);
                 // Above the shops only: awnings, stalls, cars and coats keep their colours.
                 float calm_ = cream * smoothstep(3.2, 4.6, above) * max(front_ * max(cool_, rosy_), green_ * 0.6);
                 diffuseColor.rgb = mix(c_, dot(c_, vec3(0.3, 0.59, 0.11)) * vec3(1.16, 1.0, 0.76), calm_);
                 // Red tiles are burnt clay, from afar as from close by.
                 float clay_ = step(0.0, normalize(face_).y) * (1.0 - front_) * smoothstep(3.0, 5.0, c_.r / (c_.g + 0.002)) * smoothstep(2.4, 3.2, above);
                 diffuseColor.rgb = mix(diffuseColor.rgb, dot(c_, vec3(0.3, 0.59, 0.11)) * vec3(1.85, 0.78, 0.46), clay_ * 0.85);
               }
               if (wash > 0.0 && coat.a < 0.02) {
                 float low_ = min(diffuseColor.r, min(diffuseColor.g, diffuseColor.b)), high_ = max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b));
                 float wall_ = smoothstep(0.32, 0.55, low_) * (1.0 - smoothstep(0.3, 0.6, abs(normalize(face_).y)));
                 float tile_ = (1.0 - smoothstep(0.16, 0.3, high_)) * smoothstep(0.4, 0.7, normalize(face_).y);
                 limed = wall_ * wash;
                 // Whatever the plaster's tint, lime makes it nearly white.
                 diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11))) * vec3(1.02, 1.0, 0.95), limed * 0.75);
                 diffuseColor.rgb *= mix(vec3(1.0), vec3(1.27, 1.25, 1.19), wall_ * wash) * mix(1.0, mix(0.62, 1.35, lamps), tile_ * wash);
               }`
            : ''
        }
        ${color}
        vec2 lightAt = (vSpot.xz + face_.xz * 1.4 - area.xy) * area.zw;
        vec2 rim = step(abs((vSpot.xz - area.xy) * area.zw - 0.5), vec2(0.497)); float mapped = rim.x * rim.y;
        float shade = 1.0 - mapped + mapped * texture2D(shadeMap, (vSpot.xz + face_.xz * 0.5 - area.xy) * area.zw).r;
        diffuseColor.rgb *= mix(1.0, shade, exp(-max(0.0, above) * 0.45));`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        vec3 spill = mapped * texture2D(spillMap, lightAt).rgb * lamps / (1.0 + 0.2 * max(0.0, above - 1.5));
        totalEmissiveRadiance += diffuseColor.rgb * spill;
        ${painted ? '// White walls throw the light of the lanes back and forth between them.\ntotalEmissiveRadiance += diffuseColor.rgb * limed * vec3(0.16, 0.13, 0.1) * lamps * exp(-max(0.0, above) * 0.07);' : ''}
        ${painted ? `totalEmissiveRadiance += coat.rgb * mix(vec3(0.62), coat.rgb, 0.6) * coat.a * vOn * (0.12 + 1.5 * lamps);` : ''}`,
      );
  };
  material.customProgramCacheKey = () =>
    [painted, head, vertexHead, normal, vertex, coat, color].join('|');
  return material;
}

/** One material for everything sculpted. */
export const paintwork = dress(new MeshLambertMaterial(), { painted: true });

export type Lamp = P & { readonly r: number; readonly color: readonly [number, number, number] };

const white = new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
white.needsUpdate = true;
const black = new DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
black.needsUpdate = true;
shared.spillMap.value = black;
shared.shadeMap.value = white;
lay(undefined);

export class GroundLight {
  private readonly spill: WebGLRenderTarget;
  private readonly shade: WebGLRenderTarget;
  private readonly camera: OrthographicCamera;
  constructor(half: { x: number; z: number }) {
    this.spill = new WebGLRenderTarget(1536, 1536, {
      type: HalfFloatType,
      depthBuffer: false,
      minFilter: LinearFilter,
    });
    this.shade = new WebGLRenderTarget(3072, 3072, { depthBuffer: false, minFilter: LinearFilter });
    // Seen from above with +z towards the top of the texture, so v grows with z.
    this.camera = new OrthographicCamera(-half.x, half.x, half.z, -half.z, 0, 10);
    shared.area.value.set(-half.x, -half.z, 0.5 / half.x, 0.5 / half.z);
    shared.spillMap.value = this.spill.texture;
    shared.shadeMap.value = this.shade.texture;
  }
  private draw(
    renderer: WebGLRenderer,
    target: WebGLRenderTarget,
    material: ShaderMaterial,
    clear: number | undefined,
    boxes: readonly {
      x: number;
      z: number;
      w: number;
      d: number;
      angle: number;
      color: readonly [number, number, number];
    }[],
  ) {
    const plane = new PlaneGeometry(2, 2);
    const mesh = new InstancedMesh(plane, material, Math.max(1, boxes.length));
    mesh.count = boxes.length;
    mesh.frustumCulled = false;
    const color = new Float32Array(boxes.length * 3 || 3),
      size = new Float32Array(boxes.length * 2 || 2);
    const m = new Matrix4();
    boxes.forEach((b, i) => {
      m.makeRotationZ(-b.angle).setPosition(b.x, b.z, -1);
      m.scale({ x: b.w / 2, y: b.d / 2, z: 1 } as never);
      mesh.setMatrixAt(i, m);
      color.set(b.color, i * 3);
      size.set([b.w / 2, b.d / 2], i * 2);
    });
    plane.setAttribute('tone', new InstancedBufferAttribute(color, 3));
    plane.setAttribute('extent', new InstancedBufferAttribute(size, 2));
    const scene = new Scene();
    scene.add(mesh);
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    if (clear !== undefined) {
      renderer.setClearColor(clear, 1);
      renderer.clear();
    }
    renderer.render(scene, this.camera);
    renderer.setRenderTarget(before);
    mesh.dispose();
    plane.dispose();
    material.dispose();
  }
  light(renderer: WebGLRenderer, lamps: readonly Lamp[]) {
    this.draw(
      renderer,
      this.spill,
      new ShaderMaterial({
        blending: AdditiveBlending,
        depthTest: false,
        depthWrite: false,
        transparent: true,
        vertexShader: `attribute vec3 tone; varying vec3 c; varying vec2 p; void main(){ c = tone; p = position.xy; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }`,
        fragmentShader: `varying vec3 c; varying vec2 p; void main(){ float d = dot(p, p); float f = max(0.0, 1.0 - d); gl_FragColor = vec4(c * f * f / (1.0 + 4.0 * d), 1.0); }`,
      }),
      0x000000,
      lamps.map((l) => ({ x: l.x, z: l.z, w: l.r * 2.5, d: l.r * 2.5, angle: 0, color: l.color })),
    );
  }
  shadow(renderer: WebGLRenderer, boxes: readonly Box[]) {
    const margin = 5;
    this.draw(
      renderer,
      this.shade,
      new ShaderMaterial({
        blending: MultiplyBlending,
        premultipliedAlpha: true,
        depthTest: false,
        depthWrite: false,
        transparent: true,
        vertexShader: `attribute vec2 extent; varying vec2 p; varying vec2 e; void main(){ e = extent; p = position.xy * extent; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }`,
        fragmentShader: `varying vec2 p; varying vec2 e; void main(){ vec2 q = abs(p) - (e - ${margin.toFixed(1)}); float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0); float k = 1.0 - 0.5 * exp(-max(d, 0.0) * 0.75) * step(d, ${margin.toFixed(1)}); gl_FragColor = vec4(vec3(k), 1.0); }`,
      }),
      0xffffff,
      boxes.map((b) => ({ ...b, w: b.w + margin * 2, d: b.d + margin * 2, color: [1, 1, 1] })),
    );
  }
  /** Open water in the town: whatever is laid on the ground there leaves a hole. */
  carve(renderer: WebGLRenderer, boxes: readonly Box[]) {
    if (!boxes.length) return;
    this.draw(
      renderer,
      this.shade,
      new ShaderMaterial({
        blending: MultiplyBlending,
        premultipliedAlpha: true,
        depthTest: false,
        depthWrite: false,
        transparent: true,
        vertexShader: `void main(){ gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }`,
        fragmentShader: `void main(){ gl_FragColor = vec4(1.0, 0.0, 1.0, 1.0); }`,
      }),
      undefined,
      boxes.map((b) => ({ ...b, color: [1, 1, 1] })),
    );
  }
  dispose() {
    this.spill.dispose();
    this.shade.dispose();
    shared.spillMap.value = black;
    shared.shadeMap.value = white;
  }
}

const ease = (x: number) => {
  const t = Math.max(0, Math.min(x, 1));
  return t * t * (3 - 2 * t);
};
/** The winter day on the town's own clock. */
export function winterLight(at: number) {
  const hour = (at % 86_400_000) / 3_600_000;
  const day = ease((hour - 5.8) / 2.6) * (1 - ease((hour - 15.6) / 2.6));
  const dusk = 4 * day * (1 - day);
  const lamps = 1 - ease((day - 0.25) / 0.7);
  const label = day === 0 ? '夜晚' : day === 1 ? '白昼' : hour < 12 ? '清晨' : '黄昏';
  return { hour, day, dusk, lamps, label };
}
