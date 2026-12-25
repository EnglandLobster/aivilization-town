import {
  BufferAttribute,
  BufferGeometry,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  PlaneGeometry,
  Points,
  ShaderMaterial,
  Vector3,
} from 'three';
import { stream } from './shape';
import { shared } from './light';

/** Snow falls through a box that travels with the view; each flake wraps round inside it. */
export function snowfall() {
  const n = 2600,
    rand = stream('snow');
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    'position',
    new BufferAttribute(
      Float32Array.from({ length: n * 3 }, () => rand()),
      3,
    ),
  );
  const uniforms = {
    time: shared.time,
    centre: { value: new Vector3() },
    size: { value: 100 },
    pixel: { value: 1 },
    dim: { value: 1 },
  };
  const material = new ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: `uniform float time; uniform vec3 centre; uniform float size; uniform float pixel; varying float a;
      void main(){ vec3 box = vec3(size, size * 0.6, size);
        vec3 drift = vec3(time * 0.022 + 0.02 * sin(time * 0.7 + position.y * 40.0), -time * (0.05 + 0.03 * position.x), time * 0.012);
        vec3 p = (fract(position + drift - centre / box) - 0.5) * box + centre; p.y += box.y * 0.35 - centre.y;
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        gl_PointSize = pixel * (1.2 + 2.6 * position.z * position.z); a = 0.35 + 0.5 * position.z; }`,
    fragmentShader: `uniform float dim; varying float a; void main(){ float d = length(gl_PointCoord - 0.5); gl_FragColor = vec4(vec3(0.75, 0.82, 0.95) * dim, a * (1.0 - smoothstep(0.2, 0.5, d))); }`,
  });
  const points = new Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = 20;
  return { points, uniforms };
}

/** Smoke over the chimneys, drawn as soft discs that rise, widen and thin out. */
export function smoke(
  stacks: readonly { x: number; y: number; z: number; size: number }[],
  /** How much hides what is behind it. */
  dense = 0.3,
) {
  const puffs = dense > 0.5 ? 9 : 5,
    plane = new PlaneGeometry(1, 1),
    geometry = new InstancedBufferGeometry();
  geometry.index = plane.index;
  geometry.setAttribute('position', plane.getAttribute('position'));
  geometry.instanceCount = stacks.length * puffs;
  const at = new Float32Array(stacks.length * puffs * 4),
    phase = new Float32Array(stacks.length * puffs);
  stacks.forEach((s, i) => {
    for (let k = 0; k < puffs; k++) {
      at.set([s.x, s.y, s.z, s.size], (i * puffs + k) * 4);
      phase[i * puffs + k] = (k + ((i * 0.618) % 1)) / puffs;
    }
  });
  geometry.setAttribute('at', new InstancedBufferAttribute(at, 4));
  geometry.setAttribute('phase', new InstancedBufferAttribute(phase, 1));
  const uniforms = { time: shared.time, tone: { value: new Vector3(0.5, 0.55, 0.65) } };
  const material = new ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: `attribute vec4 at; attribute float phase; uniform float time; varying vec2 q; varying float a;
      void main(){ float t = fract(time * 0.055 + phase); q = position.xy * 2.0;
        vec3 p = at.xyz + vec3(3.2 * t * t + 0.5 * sin(time * 0.6 + phase * 17.0) * t, 7.0 * t, 0.9 * t) * at.w;
        vec4 v = viewMatrix * vec4(p, 1.0); v.xy += position.xy * (${dense > 0.5 ? '1.5 + 3.4' : '0.7 + 3.0'} * t) * at.w; gl_Position = projectionMatrix * v;
        a = ${dense.toFixed(2)} * smoothstep(0.0, 0.12, t) * pow(1.0 - t, 1.5); }`,
    fragmentShader: `uniform vec3 tone; varying vec2 q; varying float a; void main(){ float d = 1.0 - min(1.0, dot(q, q)); d *= d; gl_FragColor = vec4(tone, a * d); }`,
  });
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 18;
  return { mesh, uniforms };
}
