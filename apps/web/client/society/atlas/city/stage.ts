import {
  Color,
  DirectionalLight,
  Fog,
  Group,
  HemisphereLight,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PCFSoftShadowMap,
  PerspectiveCamera,
  RingGeometry,
  Scene,
  Vector3,
  WebGLRenderer,
  type InstancedMesh,
} from 'three';
import { smoke, snowfall } from './air';
import type { Building } from './buildings';
import { Crowd } from './crowd';
import { bareTree, bench, chalet, furnish, garland, lampPost, landwork, spruce } from './dressing';
import { Movers, person, vehicleShape } from './figures';
import { groundwork, riverworks } from './ground';
import { GroundLight, shared, winterLight } from './light';
import type { Lot, TownPlan } from './plan';
import { Lens } from './post';
import type { Traveller } from './residents';
import { Sculpt } from './sculpt';
import { local, seed, smooth, type P } from './shape';
import { emptyLot, festiveTree, standIn } from './standIn';
import { clear, many, pose } from './stock';
import { Traffic } from './traffic';

const pitch = 0.69;
const lens = 24;
/** What is on a lot now: a building, or nothing yet. */
export type Standing = { readonly building: Building | undefined; readonly real: boolean };

/** Everything that is drawn of one town. It knows lots and lights, nothing of the record. */
export class Stage {
  readonly camera = new PerspectiveCamera(lens, 1, 4, 5000);
  readonly heights = new Map<string, number>();
  readonly traffic: Traffic;
  readonly crowd: Crowd;
  /** Pixels a metre takes at the middle of the view. */
  scale = 1;
  centre: P = { x: 0, z: 0 };
  distance = 600;
  yaw = 0.5;
  /** The middle of the view on the screen, from its left and top, as parts of one. */
  aim = { x: 0.5, y: 0.5 };
  private readonly renderer: WebGLRenderer;
  private readonly lens: Lens;
  private readonly scene = new Scene();
  private readonly sun = new DirectionalLight('#fff', 1);
  private readonly sky = new HemisphereLight('#fff', '#fff', 1);
  private readonly fog = new Fog('#000', 1, 2);
  private readonly ground: GroundLight;
  private readonly town = new Group();
  private readonly shapes = new Map<string, { mesh: InstancedMesh; lots: Lot[] }>();
  private readonly snow = snowfall();
  private haze: ReturnType<typeof smoke> | undefined;
  private readonly real = [0, 1, 2].map((kind) => new Movers(person(kind), 160, 'walker'));
  private readonly marks: Movers;
  private readonly frame: Mesh;
  private width = 1;
  private height = 1;
  private quality = 1;
  private slow = 0;
  private quick = 0;
  private hour = 12;
  private shadowAt = { x: 1e9, z: 0, r: 0, sun: new Vector3() };
  private rising: { ids: ReadonlySet<string>; since: number } | undefined;

  constructor(
    canvas: HTMLCanvasElement,
    readonly plan: TownPlan,
  ) {
    this.renderer = new WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance',
    });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.info.autoReset = false;
    this.lens = new Lens(this.renderer);
    const { scene, sun } = this;
    sun.castShadow = true;
    sun.shadow.mapSize.set(3072, 3072);
    sun.shadow.normalBias = 0.25;
    sun.shadow.bias = -0.0004;
    scene.fog = this.fog;
    scene.add(sun, sun.target, this.sky, this.town);

    const { group, height } = groundwork(plan);
    scene.add(group);
    const works = riverworks(plan);
    for (const [geometry, cast] of [
      [works, true],
      [landwork(plan), false],
    ] as const)
      if (geometry) scene.add(many(geometry, [{ x: 0, z: 0, angle: 0 }], { cast }));
    const dressing = furnish(plan, height);
    const still = new Group();
    still.add(
      many(lampPost(), dressing.lamps, { cast: false }),
      many(bareTree(), dressing.bare),
      many(bench(), dressing.benches, { cast: false }),
      many(festiveTree(), [{ x: plan.square.x, z: plan.square.z, angle: 0 }]),
      ...dressing.parked.map((list, i) =>
        many(vehicleShape((['car', 'wagon', 'van'] as const)[i]!), list, { cast: false, on: 0 }),
      ),
      ...dressing.trees.map((list, i) => many(spruce(i), list)),
      ...dressing.chalets.map((list, i) => many(chalet(i), list)),
      ...[...dressing.garlands].map(([w, list]) => many(garland(w), list, { cast: false })),
    );
    scene.add(still);
    this.ground = new GroundLight({ x: plan.core.w / 2 + 130, z: plan.core.d / 2 + 160 });
    this.ground.light(this.renderer, dressing.spill);
    this.ground.shadow(this.renderer, plan.lots);

    this.traffic = new Traffic(plan);
    this.crowd = new Crowd(plan);
    scene.add(this.traffic.group, this.crowd.group, this.snow.points);
    for (const pool of this.real) scene.add(pool.mesh);
    const mark = new Sculpt();
    mark.lathe('#fff', 0, 2.75, 0, 0, 0.34, 0.5, 6, { tint: true, glow: 0.75 });
    mark.lathe('#fff', 0, 3.25, 0, 0.34, 0, 0.36, 6, { tint: true, glow: 0.75 });
    for (let i = 0; i < 20; i++) {
      const [a, b] = [(i / 20) * Math.PI * 2, ((i + 1) / 20) * Math.PI * 2];
      const at = (t: number, r: number): [number, number, number] => [
        Math.sin(t) * r,
        0.07,
        Math.cos(t) * r,
      ];
      mark.face([at(a, 0.95), at(b, 0.95), at(b, 0.68), at(a, 0.68)], '#fff', {
        tint: true,
        glow: 0.7,
      });
    }
    this.marks = new Movers(mark.build(), 200, 'mark');
    scene.add(this.marks.mesh);
    this.frame = new Mesh(
      new RingGeometry(0.96, 1, 4, 1, Math.PI / 4).rotateX(-Math.PI / 2),
      new MeshBasicMaterial({
        color: new Color(0.4, 2.2, 1.6),
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      }),
    );
    this.frame.visible = false;
    this.frame.renderOrder = 10;
    scene.add(this.frame);
  }

  /** Puts up what stands on every lot; `fresh` ones grow out of the ground. */
  build(standing: (lot: Lot) => Standing, fresh: ReadonlySet<string>) {
    clear(this.town);
    this.shapes.clear();
    this.heights.clear();
    const groups = new Map<string, { one: Building | undefined; variant: number; lots: Lot[] }>();
    for (const lot of this.plan.lots) {
      const { building: one } = standing(lot);
      const variant = one ? lot.variant % Math.max(one.variants, one.role ? 3 : 1) : 0;
      const key = one ? one.id + '/' + variant : 'empty/' + lot.w;
      const group = groups.get(key) ?? { one, variant, lots: [] };
      group.lots.push(lot);
      groups.set(key, group);
    }
    const stacks: { x: number; y: number; z: number; size: number }[] = [];
    for (const [key, { one, variant, lots }] of groups) {
      const made = one
        ? standIn(one, variant)
        : { geometry: emptyLot(lots[0]!.w, lots[0]!.d), height: 1.5 };
      const mesh = many(
        made.geometry,
        lots.map((lot) => ({
          ...lot,
          // A model made for a wider lot is drawn to fit the one it stands on.
          size: one ? Math.min(1, lot.w / one.w, lot.d / one.d) : 1,
        })),
      );
      this.town.add(mesh);
      this.shapes.set(key, { mesh, lots });
      for (const lot of lots) {
        this.heights.set(lot.id, made.height);
        if (one && made.height < 26 && seed(lot.id) % 4 === 0)
          stacks.push({
            x: lot.x + lot.w * 0.3 * Math.cos(lot.angle),
            y: made.height,
            z: lot.z - lot.w * 0.3 * Math.sin(lot.angle),
            size: one.w > 24 ? 1.5 : 0.8,
          });
      }
    }
    if (this.haze) {
      this.scene.remove(this.haze.mesh);
      this.haze.mesh.geometry.dispose();
      this.haze.mesh.material.dispose();
    }
    this.haze = smoke(stacks);
    this.scene.add(this.haze.mesh);
    this.rising = fresh.size ? { ids: fresh, since: performance.now() } : undefined;
    this.shadowAt.x = 1e9;
  }
  /** How much of each building's light is on, 0 to 1. */
  light(on: (lot: Lot) => number) {
    for (const { mesh, lots } of this.shapes.values()) {
      const dye = mesh.geometry.getAttribute('dye');
      lots.forEach((lot, i) => dye.setW(i, on(lot)));
      dye.needsUpdate = true;
    }
  }
  outline(lot: Lot | undefined) {
    this.frame.visible = !!lot;
    if (!lot) return;
    this.frame.position.set(lot.x, 0.12, lot.z);
    this.frame.rotation.y = lot.angle;
    this.frame.scale.set((lot.w / 2 + 0.9) * Math.SQRT2, 1, (lot.d / 2 + 0.9) * Math.SQRT2);
  }
  resize(width: number, height: number) {
    this.width = width;
    this.height = height;
    const ratio = Math.min(window.devicePixelRatio, 1.5) * this.quality;
    const [w, h] = [Math.round(width * ratio), Math.round(height * ratio)];
    this.renderer.setSize(w, h, false);
    this.lens.resize(w, h);
    this.snow.uniforms.pixel.value = ratio;
  }
  /** Metres from the eye at which this much ground fills the view. */
  fit(w: number, d: number) {
    const t = Math.tan((lens * Math.PI) / 360) * 2;
    return Math.max(d * Math.sin(pitch), (w * this.height) / this.width) / t;
  }
  private look() {
    const { camera } = this;
    const reach = Math.cos(pitch) * this.distance;
    camera.aspect = this.width / this.height;
    camera.near = Math.max(2, this.distance * 0.2);
    camera.far = this.distance * 3 + 1800;
    camera.position.set(
      this.centre.x + Math.sin(this.yaw) * reach,
      Math.sin(pitch) * this.distance,
      this.centre.z + Math.cos(this.yaw) * reach,
    );
    camera.lookAt(this.centre.x, 0, this.centre.z);
    camera.setViewOffset(
      this.width,
      this.height,
      (0.5 - this.aim.x) * this.width,
      (0.5 - this.aim.y) * this.height,
      this.width,
      this.height,
    );
    camera.updateMatrixWorld();
    this.scale = this.height / (2 * Math.tan((lens * Math.PI) / 360) * this.distance);
  }
  private readonly spot = new Vector3();
  project(p: P, y: number) {
    const v = this.spot.set(p.x, y, p.z).project(this.camera);
    return { x: ((1 + v.x) * this.width) / 2, y: ((1 - v.y) * this.height) / 2 };
  }
  /** Where the ground is under a point of the screen. */
  floor(x: number, y: number): P {
    const eye = this.camera.position;
    const v = this.spot
      .set((x / this.width) * 2 - 1, 1 - (y / this.height) * 2, 0.5)
      .unproject(this.camera)
      .sub(eye);
    const t = -eye.y / v.y;
    return { x: eye.x + v.x * t, z: eye.z + v.z * t };
  }
  /** The lot whose building is under a point of the screen. */
  hit(x: number, y: number): Lot | undefined {
    const eye = this.camera.position,
      floor = this.floor(x, y);
    let found: Lot | undefined,
      near = Infinity;
    for (const lot of this.plan.lots) {
      const a = local(lot, eye),
        b = local(lot, floor),
        h = Math.max(1.5, (this.heights.get(lot.id) ?? 0) * 0.82);
      // Slab test along the ray from the eye (0) to the ground (1).
      let [t0, t1] = [Math.max(0, 1 - h / eye.y), 1];
      for (const [from, to, half] of [
        [a.x, b.x, lot.w / 2],
        [a.z, b.z, lot.d / 2],
      ] as const) {
        const d = to - from || 1e-9;
        const [p, q] = [(-half - from) / d, (half - from) / d];
        t0 = Math.max(t0, Math.min(p, q));
        t1 = Math.min(t1, Math.max(p, q));
      }
      if (t0 <= t1 && t0 < near) {
        near = t0;
        found = lot;
      }
    }
    return found;
  }
  /** The hour of the picture: sun or moon, the colour of the air, and how bright the lamps are. */
  private illuminate(time: number) {
    const { hour, day, dusk, lamps } = winterLight(time);
    this.hour = hour;
    shared.lamps.value = lamps;
    const blend = (night: string, noon: string, sunset: string, target: Color) =>
      target
        .set(night)
        .lerp(tone.set(noon), day)
        .lerp(tone.set(sunset), dusk * 0.85);
    blend('#a9bbe6', '#ffe9cd', '#ffa06a', this.sun.color);
    this.sun.intensity = 0.7 + day * 2.35 + dusk * 0.5;
    blend('#5b6da0', '#bdd2f3', '#8a92bd', this.sky.color);
    blend('#2c3148', '#98a3b8', '#665f70', this.sky.groundColor);
    this.sky.intensity = 0.95 + day * 0.95;
    blend('#151d33', '#b9c9e0', '#6c6d8d', this.fog.color);
    this.fog.near = this.distance * 1.12 + 60;
    this.fog.far = this.distance * 2.1 + 750;
    this.renderer.setClearColor(this.fog.color);
    const { look } = this.lens;
    look.exposure.value = 1.18 - day * 0.32;
    look.strength.value = 0.1 + lamps * 0.3;
    look.cool.value.set(1 - lamps * 0.08, 1 - lamps * 0.01, 1 + lamps * 0.06);
    look.focus.value = 1 - this.aim.y;
    look.blur.value = 0.85 * smooth(420, 110, this.distance);
    this.snow.uniforms.dim.value = 0.5 + day * 0.5;
    this.haze?.uniforms.tone.value.set(0.2 + day * 0.55, 0.23 + day * 0.55, 0.36 + day * 0.5);
    // Low in the south-west by day, high in the north-west by night.
    const at = this.spot
      .set(-0.75 + dusk * -0.2, 0.62 + 0.35 * (1 - day), 0.55 - 0.9 * (1 - day))
      .normalize();
    const r = Math.min(widest, Math.max(46, this.distance * 0.62));
    const { shadowAt } = this;
    if (
      Math.abs(r - shadowAt.r) > r * 0.12 ||
      Math.hypot(this.centre.x - shadowAt.x, this.centre.z - shadowAt.z) > r * 0.16 ||
      at.distanceToSquared(shadowAt.sun) > 0.0006 ||
      this.rising
    ) {
      Object.assign(shadowAt, { x: this.centre.x, z: this.centre.z, r });
      shadowAt.sun.copy(at);
      this.sun.target.position.set(this.centre.x, 0, this.centre.z);
      this.sun.position.copy(this.sun.target.position).addScaledVector(at, 700);
      Object.assign(this.sun.shadow.camera, {
        left: -r,
        right: r,
        top: r,
        bottom: -r,
        near: 100,
        far: 1500,
      });
      this.sun.shadow.camera.updateProjectionMatrix();
      this.sun.target.updateMatrixWorld();
      this.renderer.shadowMap.needsUpdate = true;
    }
  }
  private grow() {
    if (!this.rising) return;
    const t = Math.min(1, (performance.now() - this.rising.since) / 1100),
      k = 1 - 0.98 * (1 - t) ** 3;
    const m = new Matrix4(),
      tall = new Matrix4().makeScale(1, k, 1);
    for (const { mesh, lots } of this.shapes.values())
      lots.forEach((lot, i) => {
        if (!this.rising!.ids.has(lot.id)) return;
        mesh.setMatrixAt(i, pose(m, lot).multiply(tall));
        mesh.instanceMatrix.needsUpdate = true;
      });
    if (t === 1) this.rising = undefined;
  }
  draw(
    time: number,
    dt: number,
    people: ReadonlyMap<string, Traveller>,
    chosen: string | undefined,
  ) {
    this.renderer.info.reset();
    shared.time.value += dt;
    this.look();
    this.illuminate(time);
    this.grow();
    const step = Math.min(dt, 0.1);
    this.traffic.step(step, this.hour);
    this.crowd.step(step, this.hour);
    const buses = new Map<string, Traveller>();
    for (const pool of this.real) pool.begin();
    this.marks.begin();
    // The mark over a resident keeps its size on the screen from far away.
    const size = Math.max(1, 5.5 / this.scale);
    for (const [id, p] of people) {
      const own = id === chosen;
      if (p.bus) {
        if (!buses.has(p.bus)) this.marks.add(p.x, 1.6, p.z, 0, size * 1.2, gold, 1);
        buses.set(p.bus, p);
        continue;
      }
      const n = seed(id);
      this.real[n % 3]!.add(
        p.x,
        0.02,
        p.z,
        p.angle,
        1.12,
        coats[n % coats.length]!,
        1,
        p.walked * 4.6,
        p.walked ? 1 : 0,
      );
      this.marks.add(
        p.x,
        0,
        p.z,
        shared.time.value * 1.2,
        size * (own ? 1.35 : 1),
        own ? gold : mint,
        1,
      );
    }
    for (const pool of this.real) pool.end();
    this.marks.end();
    this.traffic.draw(shared.lamps.value, [...buses.values()]);
    this.crowd.group.visible = this.scale > 1.1;
    if (this.crowd.group.visible) this.crowd.draw();
    this.snow.uniforms.centre.value.set(this.centre.x, 0, this.centre.z);
    this.snow.uniforms.size.value = Math.min(260, this.distance * 0.75);
    this.lens.look.time.value = shared.time.value % 10;
    this.lens.render(this.scene, this.camera);
    this.adapt(dt);
  }
  /** On a machine that cannot keep up, fewer pixels before fewer frames. */
  private adapt(dt: number) {
    if (dt > 0.5) return;
    this.slow = dt > 1 / 45 ? this.slow + dt : Math.max(0, this.slow - dt * 2);
    this.quick = dt < 1 / 56 ? this.quick + dt : 0;
    const next =
      this.slow > 1.2 && this.quality > 0.6
        ? this.quality - 0.1
        : this.quick > 25 && this.quality < 1
          ? this.quality + 0.1
          : 0;
    if (!next) return;
    this.quality = next;
    this.slow = 0;
    this.quick = 0;
    this.resize(this.width, this.height);
  }
  stats() {
    const { render } = this.renderer.info;
    return {
      calls: render.calls,
      triangles: render.triangles,
      quality: this.quality,
      cars: this.traffic.cars.length,
      people: this.crowd.count,
    };
  }
  dispose() {
    this.scene.traverse((o) => {
      if (o instanceof Mesh) (o.geometry as { dispose(): void }).dispose();
    });
    this.traffic.dispose();
    this.crowd.dispose();
    this.ground.dispose();
    this.lens.dispose();
    this.sun.shadow.dispose();
    this.renderer.dispose();
  }
}
const widest = 430;
const tone = new Color();
const mint = [0.1, 1, 0.62] as const,
  gold = [1, 0.62, 0.08] as const;
const coats = ['#d63029', '#255294', '#2e856c', '#dc7515', '#993674', '#50328a'].map((c) => {
  const v = new Color(c);
  return [v.r, v.g, v.b] as const;
});
