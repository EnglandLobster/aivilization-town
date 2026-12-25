import {
  AdditiveBlending,
  DataTexture,
  HalfFloatType,
  InstancedBufferAttribute,
  InstancedMesh,
  LinearFilter,
  Matrix4,
  MeshLambertMaterial,
  MultiplyBlending,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Vector4,
  WebGLRenderTarget,
  type IUniform,
  type Material,
  type Texture,
  type WebGLRenderer,
} from 'three';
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
};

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
               vOn = part.y <= 0.0 ? step(0.001, dye.a) : step(fract(part.y + dye.r * 7.13 + dye.g * 3.7), dye.a) * (0.5 + 0.75 * fract(part.y * 37.0 + dye.g * 5.0));`
            : ''
        }`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vSpot; varying vec3 vFace;
        uniform float lamps; uniform float time; uniform sampler2D spillMap; uniform sampler2D shadeMap; uniform vec4 area;
        ${painted ? 'varying vec4 vPaint; varying float vOn;' : ''}
        float hash21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float noise2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
          return mix(mix(hash21(i), hash21(i+vec2(1,0)), f.x), mix(hash21(i+vec2(0,1)), hash21(i+vec2(1,1)), f.x), f.y); }
        ${head}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        ${
          painted
            ? `vec4 coat = vPaint;
               ${coat}
               float window = smoothstep(0.02, 0.3, coat.a);
               diffuseColor.rgb *= mix(coat.rgb, mix(vec3(0.05, 0.065, 0.09), coat.rgb * 0.5, vOn * 0.6 * lamps), window);`
            : ''
        }
        ${color}
        vec2 lightAt = (vSpot.xz + vFace.xz * 1.4 - area.xy) * area.zw;
        vec2 rim = step(abs((vSpot.xz - area.xy) * area.zw - 0.5), vec2(0.497)); float mapped = rim.x * rim.y;
        float shade = 1.0 - mapped + mapped * texture2D(shadeMap, (vSpot.xz + vFace.xz * 0.5 - area.xy) * area.zw).r;
        diffuseColor.rgb *= mix(1.0, shade, exp(-max(0.0, vSpot.y) * 0.45));`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        vec3 spill = mapped * texture2D(spillMap, lightAt).rgb * exp(-max(0.0, vSpot.y - 2.0) * 0.2) * lamps;
        totalEmissiveRadiance += diffuseColor.rgb * spill;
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
    clear: number,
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
    renderer.setClearColor(clear, 1);
    renderer.clear();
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
        fragmentShader: `varying vec3 c; varying vec2 p; void main(){ float d = dot(p, p); float f = max(0.0, 1.0 - d); gl_FragColor = vec4(c * f * f / (1.0 + 7.0 * d), 1.0); }`,
      }),
      0x000000,
      lamps.map((l) => ({ x: l.x, z: l.z, w: l.r * 2, d: l.r * 2, angle: 0, color: l.color })),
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
