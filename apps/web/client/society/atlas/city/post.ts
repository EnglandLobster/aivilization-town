import {
  HalfFloatType,
  LinearFilter,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  type Camera,
  type Texture,
  type WebGLRenderer,
} from 'three';

const vertexShader =
  'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

/** The lens: light bleeds around lamps, near and far soften, and the hour has its colours. */
export class Lens {
  private readonly base: WebGLRenderTarget;
  private readonly chain: WebGLRenderTarget[] = [];
  private readonly quad: Mesh<PlaneGeometry, ShaderMaterial>;
  private readonly scene = new Scene();
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  /**
   * How much of every picture is drawn on, in each direction. Fewer pixels cost nothing to switch
   * to this way; new sizes would stop the page for most of a second.
   */
  readonly part = { value: 1 };
  private readonly halve = {
    part: this.part,
    map: { value: null as Texture | null },
    texel: { value: new Vector2() },
    first: { value: 0 },
  };
  private readonly down = new ShaderMaterial({
    uniforms: this.halve,
    depthTest: false,
    depthWrite: false,
    vertexShader,
    fragmentShader: `uniform sampler2D map; uniform vec2 texel; uniform float first; uniform float part; varying vec2 vUv;
      vec3 at(vec2 o){ vec3 c = min(texture2D(map, min(vUv * part + o * texel, part - 0.5 * texel)).rgb, vec3(12.0)); return first > 0.5 ? c / (1.0 + max(c.r, max(c.g, c.b))) : c; }
      void main(){ vec3 c = at(vec2(0.0)) * 4.0 + at(vec2(-1.0)) + at(vec2(1.0)) + at(vec2(1.0,-1.0)) + at(vec2(-1.0,1.0)); c /= 8.0;
        if (first > 0.5) { c = c / max(vec3(0.02), 1.0 - c); }
        gl_FragColor = vec4(c, 1.0); }`,
  });
  private readonly join = {
    part: this.part,
    map: { value: null as Texture | null },
    wide: { value: null as Texture | null },
    texel: { value: new Vector2() },
  };
  private readonly up = new ShaderMaterial({
    uniforms: this.join,
    depthTest: false,
    depthWrite: false,
    vertexShader,
    fragmentShader: `uniform sampler2D map; uniform sampler2D wide; uniform vec2 texel; uniform float part; varying vec2 vUv;
      vec3 at(vec2 o){ return texture2D(wide, min(vUv * part + o * texel, part - 0.5 * texel)).rgb; }
      void main(){ vec3 c = vec3(0.0);
        c += at(vec2(-1.0, 0.0)) * 2.0; c += at(vec2(1.0, 0.0)) * 2.0;
        c += at(vec2(0.0, -1.0)) * 2.0; c += at(vec2(0.0, 1.0)) * 2.0;
        c += at(vec2(-1.0)); c += at(vec2(1.0));
        c += at(vec2(1.0, -1.0)); c += at(vec2(-1.0, 1.0));
        gl_FragColor = vec4(mix(texture2D(map, vUv * part).rgb, c / 12.0, 0.62), 1.0); }`,
  });
  readonly look = {
    part: this.part,
    map: { value: null as Texture | null },
    bloom: { value: null as Texture | null },
    soft: { value: null as Texture | null },
    exposure: { value: 1 },
    strength: { value: 0.3 },
    focus: { value: 0.5 },
    blur: { value: 0 },
    /** 1 leaves colours as they are; strong ones give way first. */
    vivid: { value: 1 },
    /** The light of the place, day and night. */
    air: { value: new Vector3(1, 1, 1) },
    cool: { value: new Vector3(1, 1, 1) },
    time: { value: 0 },
  };
  private readonly develop = new ShaderMaterial({
    uniforms: this.look,
    depthTest: false,
    depthWrite: false,
    vertexShader,
    fragmentShader: `uniform sampler2D map; uniform sampler2D bloom; uniform sampler2D soft; uniform float part; uniform float exposure; uniform float strength; uniform float focus; uniform float blur; uniform float vivid; uniform vec3 cool; uniform vec3 air; uniform float time; varying vec2 vUv;
      vec3 film(vec3 x){ x *= 0.72; return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
      void main(){
        vec2 at = min(vUv * part, part - 0.0008);
        float away = smoothstep(0.2, 0.62, abs(vUv.y - focus)) * blur;
        vec3 c = mix(texture2D(map, at).rgb, texture2D(soft, at).rgb, away);
        c += max(vec3(0.0), texture2D(bloom, at).rgb - 0.1) * strength;
        c *= exposure * air;
        float grey = dot(c, vec3(0.25, 0.6, 0.15));
        c = mix(c * cool, c, smoothstep(0.05, 0.85, grey));
        c = film(c);
        float most = max(c.r, max(c.g, c.b)), strong = (most - min(c.r, min(c.g, c.b))) / max(0.001, most);
        c = mix(vec3(dot(c, vec3(0.3, 0.59, 0.11))), c, vivid - max(0.0, 1.05 - vivid) * 2.2 * smoothstep(0.35, 0.95, strong));
        float corner = dot(vUv - 0.5, vUv - 0.5);
        c *= 1.0 - corner * 0.62;
        c = pow(c, vec3(1.0 / 2.2));
        c += (fract(sin(dot(gl_FragCoord.xy + time, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 160.0;
        gl_FragColor = vec4(c, 1.0); }`,
  });
  constructor(private readonly renderer: WebGLRenderer) {
    this.base = new WebGLRenderTarget(4, 4, { type: HalfFloatType, samples: 4 });
    for (let i = 0; i < 6; i++)
      this.chain.push(
        new WebGLRenderTarget(2, 2, {
          type: HalfFloatType,
          depthBuffer: false,
          minFilter: LinearFilter,
        }),
      );
    this.quad = new Mesh(new PlaneGeometry(2, 2), this.develop);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }
  private readonly rises: WebGLRenderTarget[] = [];
  resize(w: number, h: number) {
    this.base.setSize(w, h);
    this.chain.forEach((t, i) => t.setSize(Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1))));
    while (this.rises.length < 5)
      this.rises.push(
        new WebGLRenderTarget(2, 2, {
          type: HalfFloatType,
          depthBuffer: false,
          minFilter: LinearFilter,
        }),
      );
    this.rises.forEach((t, i) => t.setSize(Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1))));
    this.use(this.part.value);
  }
  /** Draws on this part of every picture from now on. */
  use(part: number) {
    this.part.value = part;
    for (const t of [this.base, ...this.chain, ...this.rises]) {
      const [w, h] = [
        Math.max(1, Math.round(t.width * part)),
        Math.max(1, Math.round(t.height * part)),
      ];
      t.viewport.set(0, 0, w, h);
      t.scissor.set(0, 0, w, h);
    }
  }
  private pass(material: ShaderMaterial, target: WebGLRenderTarget | null) {
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.scene, this.camera);
  }
  render(scene: Scene, camera: Camera) {
    this.renderer.setRenderTarget(this.base);
    this.renderer.clear();
    this.renderer.render(scene, camera);
    let from = this.base;
    this.chain.forEach((to, i) => {
      this.halve.map.value = from.texture;
      this.halve.first.value = i === 0 ? 1 : 0;
      this.halve.texel.value.set(1 / from.width, 1 / from.height);
      this.pass(this.down, to);
      from = to;
    });
    let wide = this.chain.at(-1)!;
    for (let i = this.chain.length - 2; i >= 0; i--) {
      const to = this.rises[i]!;
      this.join.map.value = this.chain[i]!.texture;
      this.join.wide.value = wide.texture;
      this.join.texel.value.set(1 / wide.width, 1 / wide.height);
      this.pass(this.up, to);
      wide = to;
    }
    this.look.map.value = this.base.texture;
    this.look.bloom.value = wide.texture;
    this.look.soft.value = this.chain[1]!.texture;
    this.pass(this.develop, null);
  }
  dispose() {
    for (const t of [this.base, ...this.chain, ...this.rises]) t.dispose();
    for (const m of [this.down, this.up, this.develop]) m.dispose();
    this.quad.geometry.dispose();
  }
}
