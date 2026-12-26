import {
  CanvasTexture,
  MeshLambertMaterial,
  SRGBColorSpace,
  Color,
  DirectionalLight,
  Fog,
  HemisphereLight,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  RingGeometry,
  Scene,
  Vector3,
  WebGLRenderer,
  type BufferGeometry,
} from 'three';
import { smoke, snowfall } from './air';
import type { Building } from './buildings';
import { Beasts, figure } from './beasts';
import { Movers } from './movers';
import {
  bareTree,
  doorsteps,
  furnish,
  garland,
  lanternLine,
  leafy,
  landwork,
  spruce,
  type Stand,
} from './dressing';
import { Afloat } from './afloat';
import { Garage, Herd, Marks, Troupe } from './figures';
import { Ghosts } from './ghosts';
import { modelOf, season, thing, type House } from './assets';
import { groundwork, riverworks, stonework, terraces, waterBoxes } from './ground';
import { snowy, themes } from './theme';
import { dress, GroundLight, lay, lies, shared, winterLight, type Lamp } from './light';
import { crossings, profile, waterline, type Lot, type TownPlan } from './plan';
import { Mirror } from './mirror';
import { Lens } from './post';
import { railworks, Train } from './rail';
import type { Traveller } from './residents';
import { Sculpt } from './sculpt';
import { Ground, local, mix, seed, smooth, type P } from './shape';
import { plain, pose, Scatter, type Part, type View } from './stock';
import { emptyLot } from './vacant';

const pitch = 0.69;
const lens = 24;
/** All buildings of one kind, and what is known of their delivered model. */
type Row = {
  scatter: Scatter;
  lots: Lot[];
  model: House | undefined;
  /** Those of its three levels that have come. */
  low: Part[];
  mid: Part[];
  near: Part[];
  /** What has been asked for: 0 only the lowest, 1 the middle one, 2 all. */
  level: 0 | 1 | 2;
  signs: Mesh[];
};
/** Metres from the middle of the view within which buildings are drawn in detail. */
const detailed = 46;
/** What is on a lot now: a building, or nothing yet. */
export type Standing = {
  readonly building: Building | undefined;
  /** The recorded name that goes on its sign. Scenery has none. */
  readonly name?: string;
};

/** Everything that is drawn of one town. It knows lots and lights, nothing of the record. */
export class Stage {
  readonly camera = new PerspectiveCamera(lens, 1, 4, 5000);
  readonly heights = new Map<string, number>();
  /** Whoever is on the list of the hour. */
  readonly movers: Movers;
  private readonly beasts: Beasts;
  private readonly parked: readonly P[];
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
  private houses: Row[] = [];
  private readonly ghosts = new Ghosts(this.scene);
  private readonly names = new Map<string, string>();
  private readonly still: Scatter[] = [];
  /** Trees and shrubs, which make way for a house. */
  private readonly green: Scatter[] = [];
  /** What belongs to the houses that stand now: walls under them, things by their doors. */
  private about: Scatter[] = [];
  private readonly lamps: readonly Lamp[];
  private readonly vapour: Parameters<typeof smoke>[0];
  private steaming: ReturnType<typeof smoke> | undefined;
  private readonly train: Train | undefined;
  private readonly troupe: Troupe;
  private readonly garage: Garage;
  private readonly herd: Herd;
  private readonly afloat: Afloat;
  private view: View = { x: 0, z: 0, r: 500, scale: 1 };
  private alive = true;
  private readonly mirror: Mirror | undefined;
  private readonly snow: ReturnType<typeof snowfall> | undefined;
  private haze: ReturnType<typeof smoke> | undefined;
  private readonly marks: Marks;
  private readonly frame: Mesh;
  private width = 1;
  private height = 1;
  private quality = 1;
  private watched = 0;
  private frames = 0;
  private quick = 0;
  private shadowAt = { x: 1e9, z: 0, r: 0, sun: new Vector3() };
  private rising: { ids: ReadonlySet<string>; since: number } | undefined;

  constructor(
    canvas: HTMLCanvasElement,
    readonly plan: TownPlan,
    /** Places where the town's bus lines stop. */
    stops: readonly string[],
    /** The stage before it on the same canvas, whose view and graphics memory it takes over. */
    before?: Stage,
  ) {
    before?.dispose(true);
    this.renderer =
      before?.renderer ??
      new WebGLRenderer({
        canvas,
        antialias: false,
        powerPreference: 'high-performance',
      });
    if (before) {
      this.centre = before.centre;
      this.distance = before.distance;
      this.yaw = before.yaw;
      this.aim = before.aim;
    }
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.info.autoReset = false;
    this.lens = new Lens(this.renderer);
    const { scene, sun } = this;
    sun.castShadow = true;
    sun.shadow.mapSize.set(3072, 3072);
    sun.shadow.radius = 2.2;
    sun.shadow.normalBias = 0.25;
    sun.shadow.bias = -0.0004;
    scene.fog = this.fog;
    scene.add(sun, sun.target, this.sky);

    // Before anything is put anywhere: all of it asks how high the ground lies.
    lay(plan.level);
    const theme = themes[plan.character.style];
    const white = snowy(plan.character.style);
    season.snow = white;
    if (white) this.snow = snowfall();
    shared.wash.value = theme.wash;
    shared.cream.value = theme.cream;
    shared.mist.value = theme.mist;
    const { group, height } = groundwork(plan);
    scene.add(group);
    const works = riverworks(plan);
    const whole: Stand[] = [{ x: 0, y: -lies(0, 0), z: 0, angle: 0 }];
    for (const [geometry, cast] of [
      [works, true],
      [stonework(plan), true],
      [landwork(plan), false],
      [railworks(plan, height), false],
    ] as const)
      if (geometry) this.stand(new Scatter(whole, [plain(geometry)], cast), 'always');
    if (plan.river) {
      const { width } = plan.river,
        { piece, long, wide } = theme.crossing;
      // Each is stretched to its own street and to the river it spans.
      const spans = crossings(plan).map(({ street, at }) => {
        const p = street.line.sample(at),
          across = profile[street.kind].road + 2 * profile[street.kind].walk + 1.4;
        return {
          x: p.x,
          y: 0.03,
          z: p.z,
          angle: Math.atan2(p.tx, p.tz),
          stretch: [across / wide, 1, (width + 12) / long] as const,
        };
      });
      this.deliver(piece, spans, 4);
    }
    const dressing = furnish(plan, height, stops);
    this.stand(new Scatter(dressing.bare, [plain(bareTree(white))]), 'green');
    this.stand(new Scatter(dressing.wild, [plain(bareTree(white))], true, 0), 'green');
    if (theme.lines)
      this.stand(new Scatter(dressing.lines, [plain(lanternLine(theme.lines))], false));
    for (const [w, list] of dressing.garlands)
      this.stand(new Scatter(list, [plain(garland(w, theme.garland, theme.garlandColors))], false));
    // Each third of the trees is a kind of its own and is split again once the real ones are here.
    dressing.trees.forEach((list, i) => {
      const { kinds, leafy: round } = theme.trees[i]!;
      const simple = (far: boolean) => (round ? leafy(i) : spruce(i, far, white));
      kinds.forEach(([piece, tall], k) => {
        const mine = list.filter((_, n) => n % kinds.length === k);
        const layer = this.stand(
          new Scatter(mine, [{ ...plain(simple(false)), from: 1.9 }, plain(simple(true))]),
          'green',
        );
        void thing(piece, false).then((pair) => {
          if (!pair || !this.alive) return;
          // Stands are given by height, delivered trees have their own.
          resize(pair.near, 1 / tall);
          layer.dress([
            { ...plain(pair.near), from: 8 },
            ...(round ? [{ ...plain(resized(pair.far, 1 / tall)), from: 3 }] : []),
            { ...plain(simple(false)), from: 1.9 },
            plain(simple(true)),
          ]);
          this.shadowAt.x = 1e9;
        });
      });
    });
    for (const [piece, list] of dressing.wilds) this.deliver(piece, list, 11, 5, false, 1, 'green');
    if (theme.waterside) this.deliver(theme.waterside, dressing.waterside, 8);
    for (const [piece, list] of dressing.things)
      this.deliver(
        piece,
        list,
        grand.test(piece) ? 4 : 13,
        // From where the whole town is seen a bench would be two pixels.
        grand.test(piece) || piece.includes('lamp') ? 0 : 2.4,
        !small.has(piece.slice(piece.indexOf('/') + 1)),
      );
    (['car', 'wagon', 'van'] as const).forEach((family, k) => {
      const { common } = theme.garage[family];
      common.forEach((piece, i) =>
        this.deliver(
          piece,
          dressing.parked[k]!.filter((_, n) => n % common.length === i),
          10,
          0,
          true,
          0,
        ),
      );
    });
    this.ground = new GroundLight({ x: plan.core.w / 2 + 130, z: plan.core.d / 2 + 160 });
    this.lamps = dressing.spill;

    this.vapour = dressing.steam;
    this.train = plan.rail && new Train(plan.rail, height);
    if (this.train) scene.add(this.train.pools.group);
    this.troupe = new Troupe(theme.people, () => this.alive);
    this.garage = new Garage(theme.garage, () => this.alive);
    this.herd = new Herd(() => this.alive);
    this.afloat = new Afloat(plan, theme.afloat, theme.boats, () => this.alive);
    this.movers = new Movers(plan);
    this.parked = dressing.parked.flat();
    this.beasts = new Beasts(plan);
    this.beasts.settle(theme.animals);
    scene.add(this.herd.group, this.afloat.pools.group);
    scene.add(this.troupe.group, this.garage.group);
    if (this.snow) scene.add(this.snow.points);
    // On a slope there is no one height of water to mirror things at.
    this.water = [
      ...(plan.river?.line.points ?? []),
      ...plan.streets.filter((x) => x.kind === 'canal').flatMap((x) => x.line.points),
    ];
    if (!plan.character.climb && plan.river)
      this.mirror = new Mirror(waterline, [
        group,
        ...(this.snow ? [this.snow.points] : []),
        this.troupe.group,
        this.garage.group,
        this.herd.group,
      ]);
    const mark = new Sculpt();
    mark.lathe('#fff', 0, 2.75, 0, 0, 0.34, 0.5, 6, { tint: true, glow: 1 });
    mark.lathe('#fff', 0, 3.25, 0, 0.34, 0, 0.36, 6, { tint: true, glow: 1 });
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
    this.marks = new Marks(mark.build());
    scene.add(this.marks.group);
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

  /** Puts a piece of a pack wherever it is wanted, once it has come. */
  private deliver(
    piece: string,
    list: readonly Stand[],
    near: number,
    far = 0,
    cast = true,
    on = 1,
    as?: 'green' | Scatter[],
  ) {
    void thing(piece, dyes.test(piece)).then((pair) => {
      if (!pair || !this.alive) return;
      // What lay by the doors of houses that are gone meanwhile is not wanted any more.
      if (Array.isArray(as) && as !== this.about) return;
      this.stand(
        new Scatter(
          list,
          [
            { ...plain(pair.near), from: near },
            { ...plain(pair.far), from: far },
          ],
          cast,
          on,
        ),
        as,
      );
      this.shadowAt.x = 1e9;
    });
  }
  private stand(layer: Scatter, as?: 'always' | 'green' | Scatter[]): Scatter {
    if (as === 'always') layer.show({ x: 0, z: 0, r: 1e6, scale: 1 });
    else if (Array.isArray(as)) as.push(layer);
    else this.still.push(layer);
    if (as === 'green') {
      this.green.push(layer);
      layer.clear(this.built);
    }
    this.scene.add(layer.group);
    return layer;
  }
  /** The houses that stand now, whose ground nothing grows on. */
  private built: (p: Stand) => boolean = () => false;
  /** Makes room for the houses that stand now: trees go, walls, doorsteps and shadows come. */
  private settle() {
    const { plan } = this;
    const houses = new Ground();
    for (const lot of plan.lots) if (lot.id.startsWith('house:')) houses.take(lot);
    this.built = (p) => !houses.free({ x: p.x, z: p.z, w: 2.2, d: 2.2, angle: 0 });
    for (const layer of this.green) layer.clear(this.built);
    for (const layer of this.about) layer.dispose();
    this.about = [];
    const walls = terraces(plan);
    if (walls)
      this.stand(
        new Scatter([{ x: 0, y: -lies(0, 0), z: 0, angle: 0 }], [plain(walls)]),
        this.about,
      ).show({ x: 0, z: 0, r: 1e6, scale: 1 });
    const { things, spill, steam } = doorsteps(plan);
    for (const [piece, list] of things) this.deliver(piece, list, 13, 2.4, false, 1, this.about);
    this.ground.light(this.renderer, [...this.lamps, ...spill]);
    this.ground.shadow(this.renderer, plan.lots);
    this.ground.carve(this.renderer, waterBoxes(plan));
    if (this.steaming) {
      this.scene.remove(this.steaming.mesh);
      this.steaming.mesh.geometry.dispose();
      this.steaming.mesh.material.dispose();
    }
    const vapour = [...this.vapour, ...steam];
    this.steaming = vapour.length ? smoke(vapour, 0.55) : undefined;
    if (this.steaming) this.scene.add(this.steaming.mesh);
  }
  /** Puts up what stands on every lot; `fresh` ones grow out of the ground. */
  build(standing: (lot: Lot) => Standing, fresh: ReadonlySet<string>) {
    this.settle();
    this.ghosts.dispose();
    for (const row of this.houses) {
      row.scatter.dispose();
      row.signs.forEach(unhang);
    }
    this.names.clear();
    this.heights.clear();
    const groups = new Map<string, { one: Building | undefined; variant: number; lots: Lot[] }>();
    for (const lot of this.plan.lots) {
      const { building: one, name } = standing(lot);
      if (name) this.names.set(lot.id, name);
      const variant = one ? lot.variant % Math.max(one.variants, one.role ? 3 : 1) : 0;
      const key = one ? one.id + '/' + variant : `empty/${lot.w}/${lot.d}`;
      const group = groups.get(key) ?? { one, variant, lots: [] };
      group.lots.push(lot);
      groups.set(key, group);
    }
    this.houses = [...groups.values()].map(({ one, lots }) => {
      const { style } = this.plan.character;
      const scatter = new Scatter(
        lots.map((lot) => on(lot, one)),
        one ? [] : [plain(emptyLot(lots[0]!.w, lots[0]!.d, style))],
      );
      this.scene.add(scatter.group);
      const row: Row = {
        scatter,
        lots,
        model: undefined,
        low: [],
        mid: [],
        near: [],
        level: 0,
        signs: [],
      };
      for (const lot of lots) this.heights.set(lot.id, one ? one.floors * 3 : 1.5);
      return row;
    });
    const { houses } = this;
    const coming = [...groups.values()].map(async ({ one, variant, lots }, i) => {
      const model = one && (await modelOf(one, variant)),
        row = houses[i]!;
      if (!model || this.houses !== houses || !this.alive) return [];
      row.model = model;
      for (const lot of lots) this.heights.set(lot.id, model.height);
      row.low = model.low();
      this.dress(row);
      this.shadowAt.x = 1e9;
      return model.height < 26
        ? lots
            .filter((lot) => seed(lot.id) % 4 === 0)
            .map((lot) => ({
              x: lot.x + lot.w * 0.3 * Math.cos(lot.angle),
              y: lot.base + model.height,
              z: lot.z - lot.w * 0.3 * Math.sin(lot.angle),
              size: one.w > 24 ? 1.5 : 0.8,
            }))
        : [];
    });
    // The chimneys smoke once it is known how high they are.
    void Promise.all(coming).then((stacks) => {
      if (this.houses !== houses || !this.alive) return;
      if (this.haze) {
        this.scene.remove(this.haze.mesh);
        this.haze.mesh.geometry.dispose();
        this.haze.mesh.material.dispose();
      }
      this.haze = smoke(stacks.flat());
      this.scene.add(this.haze.mesh);
    });
    this.rising = fresh.size ? { ids: fresh, since: performance.now() } : undefined;
    this.shadowAt.x = 1e9;
  }
  /**
   * What has come and waits to be put up, one thing a frame: a street of models sent to the graphics
   * card at once holds the picture up for a second.
   */
  private readonly arrivals: (() => void)[] = [];
  private receive() {
    const next = this.arrivals.shift();
    next?.();
    if (next && !this.arrivals.length) this.shadowAt.x = 1e9;
  }
  private dress(row: Row) {
    const { low, mid, near } = row;
    row.scatter.dress([
      ...(near.length
        ? [{ parts: near, from: row.lots.length > 2 ? 8.5 : 5, within: detailed }]
        : []),
      ...(mid.length ? [{ parts: mid, from: 2.9, within: 105 }] : []),
      { parts: low },
    ]);
  }
  /** What is finer is fetched when the view first comes close enough to need it. */
  private refine(row: Row) {
    const { view } = this,
      { model } = row;
    if (!model || row.level === 2 || view.scale < 2.6) return;
    const within = (r: number) =>
      row.lots.some((lot) => Math.hypot(lot.x - view.x, lot.z - view.z) < r);
    const put = (what: () => void) =>
      this.arrivals.push(() => {
        if (!this.houses.includes(row)) return;
        what();
        this.dress(row);
      });
    if (row.level === 0) {
      if (!within(view.r + 25)) return;
      row.level = 1;
      void model.mid().then((mid) => put(() => (row.mid = mid)));
    } else if (view.scale > 5 && within(detailed * 1.4)) {
      row.level = 2;
      void model.near().then(({ parts, sign }) =>
        put(() => {
          row.near = parts;
          if (sign) this.hang(row, sign);
        }),
      );
    }
  }
  private hang(row: Row, sign: BufferGeometry) {
    row.signs = row.lots.map((lot, i) => {
      const board = new Mesh(sign, signboard(this.names.get(lot.id)));
      pose(board.matrix, row.scatter.stands[i]!);
      board.matrixAutoUpdate = false;
      board.updateMatrixWorld(true);
      board.matrixWorldAutoUpdate = false;
      this.scene.add(board);
      return board;
    });
  }
  /** How much of each building's light is on, 0 to 1. */
  light(share: (lot: Lot) => number) {
    for (const { scatter, lots } of this.houses)
      lots.forEach((lot, i) => scatter.light(i, share(lot)));
  }
  outline(lot: Lot | undefined) {
    this.frame.visible = !!lot;
    if (!lot) return;
    this.frame.position.set(lot.x, lot.base + 0.12, lot.z);
    this.frame.rotation.y = lot.angle;
    this.frame.scale.set((lot.w / 2 + 0.9) * Math.SQRT2, 1, (lot.d / 2 + 0.9) * Math.SQRT2);
  }
  resize(width: number, height: number) {
    this.width = width;
    this.height = height;
    const ratio = Math.min(window.devicePixelRatio, 1.5);
    const [w, h] = [Math.round(width * ratio), Math.round(height * ratio)];
    this.renderer.setSize(w, h, false);
    this.lens.resize(w, h);
    this.mirror?.resize(w, h);
    if (this.snow) this.snow.uniforms.pixel.value = ratio * this.quality;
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
      lies(this.centre.x, this.centre.z) + Math.sin(pitch) * this.distance,
      this.centre.z + Math.cos(this.yaw) * reach,
    );
    camera.lookAt(this.centre.x, lies(this.centre.x, this.centre.z), this.centre.z);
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
    // The ground on the screen is a trapezium, wider at the far end.
    const corners = [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ].map(([x, y]) => this.floor(x! * this.width, y! * this.height));
    const x = corners.reduce((sum, p) => sum + p.x, 0) / 4,
      z = corners.reduce((sum, p) => sum + p.z, 0) / 4;
    this.view = {
      x,
      z,
      r: Math.max(...corners.map((p) => Math.hypot(p.x - x, p.z - z))),
      scale: this.scale,
    };
  }
  private readonly spot = new Vector3();
  project(p: P, y: number) {
    const v = this.spot.set(p.x, y + lies(p.x, p.z), p.z).project(this.camera);
    return { x: ((1 + v.x) * this.width) / 2, y: ((1 - v.y) * this.height) / 2 };
  }
  /** Where the ground is under a point of the screen. */
  floor(x: number, y: number): P {
    const eye = this.camera.position;
    const v = this.spot
      .set((x / this.width) * 2 - 1, 1 - (y / this.height) * 2, 0.5)
      .unproject(this.camera)
      .sub(eye);
    // The slope is gentle against the view, so a few looks at the height below settle it.
    let t = (lies(this.centre.x, this.centre.z) - eye.y) / v.y;
    for (let i = 0; i < 6; i++) t = (lies(eye.x + v.x * t, eye.z + v.z * t) - eye.y) / v.y;
    return { x: eye.x + v.x * t, z: eye.z + v.z * t };
  }
  /** The lot whose building is under a point of the screen. */
  hit(x: number, y: number): Lot | undefined {
    const eye = this.camera.position,
      floor = this.floor(x, y);
    const below = lies(floor.x, floor.z);
    let found: Lot | undefined,
      near = Infinity;
    for (const lot of this.plan.lots) {
      const a = local(lot, eye),
        b = local(lot, floor),
        h = Math.max(1.5, (this.heights.get(lot.id) ?? 0) * 0.82);
      // Slab test along the ray from the eye (0) to the ground (1).
      const drop = eye.y - below;
      let [t0, t1] = [
        Math.max(0, (eye.y - lot.base - h) / drop),
        Math.max(1, (eye.y - lot.base) / drop),
      ];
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
  /** The houses that hide somebody from the eye. */
  private inTheWay(p: P): Map<string, readonly [Scatter, number]> {
    const eye = this.camera.position,
      feet = lies(p.x, p.z) + 0.9,
      found = new Map<string, readonly [Scatter, number]>();
    for (const { scatter, lots } of this.houses)
      lots.forEach((lot, i) => {
        // Not even a tower reaches further against this view.
        if (Math.hypot(lot.x - p.x, lot.z - p.z) > 90) return;
        const a = local(lot, eye),
          b = local(lot, p),
          top = lot.base + (this.heights.get(lot.id) ?? 0) * 0.95;
        // Where the line from the eye (0) to the resident (1) runs inside the house.
        let [t0, t1] = [Math.max(0, (eye.y - top) / (eye.y - feet)), 0.995];
        for (const [from, to, half] of [
          [a.x, b.x, lot.w / 2],
          [a.z, b.z, lot.d / 2],
        ] as const) {
          const way = to - from || 1e-9;
          const [u, v] = [(-half - from) / way, (half - from) / way];
          t0 = Math.max(t0, Math.min(u, v));
          t1 = Math.min(t1, Math.max(u, v));
        }
        if (t0 < t1) found.set(lot.id, [scatter, i]);
      });
    return found;
  }
  /** The hour of the picture: sun or moon, the colour of the air, and how bright the lamps are. */
  private illuminate(time: number) {
    const { day, dusk, lamps } = winterLight(time);
    shared.lamps.value = lamps;
    const { hours, hush } = themes[this.plan.character.style],
      hushed = 1 - lamps * hush.deep * smooth(hush.from, hush.to, this.scale),
      sunset = dusk * 0.85;
    const color = (of: 'sun' | 'sky' | 'bounce' | 'haze', target: Color) =>
      target
        .set(hours.night[of])
        .lerp(tone.set(hours.day[of]), day)
        .lerp(tone.set(hours.dusk[of]), sunset);
    const amount = (of: 'power' | 'fill') =>
      mix(mix(hours.night[of], hours.day[of], day), hours.dusk[of], sunset);
    color('sun', this.sun.color);
    this.sun.intensity = amount('power') * hushed;
    color('sky', this.sky.color);
    color('bounce', this.sky.groundColor);
    this.sky.intensity = amount('fill') * hushed;
    color('haze', this.fog.color);
    this.fog.near = this.distance * 1.15 + 60;
    this.fog.far = this.distance * 2.4 + 900;
    this.renderer.setClearColor(this.fog.color);
    const { look } = this.lens;
    look.exposure.value = (1.12 - day * 0.17) * (0.55 + 0.45 * hushed);
    look.strength.value = 0.08 + lamps * 0.24;
    look.focus.value = 1 - this.aim.y;
    look.blur.value = 0.4 * smooth(420, 110, this.distance);
    if (this.snow) this.snow.uniforms.dim.value = 0.5 + day * 0.5;
    this.haze?.uniforms.tone.value.set(0.2 + day * 0.55, 0.23 + day * 0.55, 0.36 + day * 0.5);
    this.steaming?.uniforms.tone.value.set(0.5 + day * 0.45, 0.52 + day * 0.43, 0.62 + day * 0.35);
    // Low in the south-west by day, high in the north-west by night.
    const at = this.spot
      .set(-0.75 + dusk * -0.2, 0.98 - dusk * 0.3, 0.55 - 0.9 * (1 - day))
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
      this.sun.target.position.set(
        this.centre.x,
        lies(this.centre.x, this.centre.z),
        this.centre.z,
      );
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
    for (const { scatter, lots } of this.houses)
      lots.forEach((lot, i) => {
        if (this.rising!.ids.has(lot.id))
          scatter.place(i, pose(m, scatter.stands[i]!).multiply(tall));
      });
    if (t === 1) this.rising = undefined;
  }
  draw(
    time: number,
    dt: number,
    people: ReadonlyMap<string, Traveller>,
    chosen: string | undefined,
  ) {
    this.adapt(dt);
    this.renderer.info.reset();
    shared.time.value += dt;
    this.look();
    this.illuminate(time);
    this.grow();
    const step = Math.min(dt, 0.1);
    this.train?.step(step);
    this.movers.step(step);
    const { view, troupe, garage, marks } = this;
    this.receive();
    const followed = chosen === undefined ? undefined : people.get(chosen);
    this.ghosts.step(followed && !this.rising ? this.inTheWay(followed) : new Map(), dt, view);
    for (const layer of this.still) layer.show(view);
    for (const layer of this.about) layer.show(view);
    for (const row of this.houses) {
      this.refine(row);
      row.scatter.show(view);
      row.signs.forEach((board, i) => {
        const lot = row.lots[i]!;
        board.visible =
          !this.ghosts.has(lot.id) &&
          view.scale >= 6 &&
          Math.hypot(lot.x - view.x, lot.z - view.z) < detailed;
      });
    }
    for (const pools of [troupe, garage, marks, this.herd]) pools.begin();
    const buses = new Set<string>();
    // The mark over a resident keeps its size on the screen from far away.
    const size = Math.max(1, 5.5 / this.scale),
      spin = shared.time.value * 1.2;
    for (const [id, p] of people) {
      const own = id === chosen;
      if (p.bus) {
        if (!buses.has(p.bus)) {
          garage.add(garage.pick('bus', 0), this.scale > 10, {
            x: p.x,
            z: p.z,
            angle: p.angle,
            dye: teal,
          });
          marks.add(0, true, { x: p.x, y: 1.6, z: p.z, angle: spin, size: size * 1.2, dye: gold });
        }
        buses.add(p.bus);
        continue;
      }
      const n = seed(id);
      if (p.mode === 'ebike')
        garage.add(garage.pick('bike', (n % 1000) / 1000), this.scale > 10, {
          x: p.x,
          z: p.z,
          angle: p.angle,
          dye: coats[n % coats.length]!,
        });
      else
        troupe.add(n, this.scale > 13, {
          x: p.x,
          z: p.z,
          angle: p.angle,
          size: 1.22 * figure(this.scale),
          dye: coats[n % coats.length]!,
          walked: p.walked,
          walks: p.walked > 0,
        });
      marks.add(0, true, {
        x: p.x,
        y: 0,
        z: p.z,
        angle: spin,
        size: size * (own ? 1.35 : 1),
        dye: own ? gold : mint,
      });
    }
    this.train?.draw(view, shared.lamps.value);
    this.movers.draw(view, shared.lamps.value, troupe, garage, people);
    if (this.scale > 5) this.beasts.draw(this.herd, view, step);
    this.afloat.draw(view, step, shared.time.value);
    for (const pools of [troupe, garage, marks, this.herd]) pools.end();
    if (this.snow) {
      const { centre, size: box } = this.snow.uniforms;
      centre.value.set(this.centre.x, lies(this.centre.x, this.centre.z), this.centre.z);
      box.value = Math.min(260, this.distance * 0.75);
    }
    this.lens.look.time.value = shared.time.value % 10;
    // Reflections show once the view has come down to the streets.
    shared.mirrored.value = this.mirror ? smooth(5, 6.5, this.scale) : 0;
    if (this.mirror && shared.mirrored.value > 0 && this.drawn++ % 3 === 0 && this.waterInView())
      this.mirror.render(this.renderer, this.scene, this.camera);
    this.lens.render(this.scene, this.camera);
  }
  /** What is at a point of the ground that was only put there for the picture. */
  scenery(p: P): string | undefined {
    const near = (all: readonly P[], r: number) =>
      all.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < r);
    if (near(this.train?.body() ?? [], 3)) return '火车';
    if (near(this.afloat.boats(), 3)) return '船';
    if (near(this.parked, 2.4)) return '停着的车';
    return this.beasts.near(p) ? '牲口' : undefined;
  }
  private drawn = 0;
  private readonly water: P[];
  private waterInView() {
    return this.water.some((p) => {
      const { x, y } = this.project(p, waterline);
      return x > -60 && x < this.width + 60 && y > -60 && y < this.height + 60;
    });
  }
  /** On a machine that cannot keep up, fewer pixels before fewer frames. */
  private adapt(dt: number) {
    if (dt > 0.5) return;
    // Judged by the mean of some seconds: a single stall says nothing about the picture's size.
    this.watched += dt;
    this.frames++;
    if (this.watched < 3) return;
    const mean = this.watched / this.frames;
    this.watched = this.frames = 0;
    this.quick = mean < 1 / 57 ? this.quick + 1 : 0;
    const next =
      mean > 1 / 42 && this.quality > 0.7
        ? this.quality - 0.1
        : this.quick >= 3 && this.quality < 1
          ? this.quality + 0.1
          : 0;
    if (!next) return;
    if (this.snow) this.snow.uniforms.pixel.value *= next / this.quality;
    this.quality = next;
    this.lens.use(next);
    this.quick = 0;
  }
  stats() {
    const { render } = this.renderer.info;
    return {
      calls: render.calls,
      triangles: render.triangles,
      quality: this.quality,
      movers: this.movers.seen.length,
      /** Where some of them are on the screen. */
      at: this.movers.seen
        .filter((_, i, all) => i % Math.ceil(all.length / 40) === 0)
        .map((p) => {
          const { x, y } = this.project(p, 0.1);
          return [Math.round(x), Math.round(y)];
        }),
    };
  }
  dispose(goesOn = false) {
    this.scene.traverse((o) => {
      if (o instanceof Mesh) (o.geometry as { dispose(): void }).dispose();
    });
    this.alive = false;
    this.ghosts.dispose();
    lay(undefined);
    shared.wash.value = shared.cream.value = shared.mirrored.value = 0;
    this.mirror?.dispose();
    for (const pools of [this.troupe, this.garage, this.marks, this.herd, this.afloat.pools])
      pools.dispose();
    this.train?.dispose();
    this.ground.dispose();
    this.lens.dispose();
    this.sun.shadow.dispose();
    if (!goesOn) this.renderer.dispose();
  }
}
const widest = 430;
const tone = new Color();
const resized = (geometry: BufferGeometry, k: number) => {
  resize(geometry, k);
  return geometry;
};
/** The same shape at another scale, leaving what others share of it alone. */
function resize(geometry: BufferGeometry, k: number) {
  geometry.setAttribute('position', geometry.getAttribute('position').clone());
  geometry.scale(k, k, k);
}
/** Boats and cars take the colour of who owns them. */
const dyes = /\/boat$|^vehicles|kei_truck/u;
/** Large enough to be seen in detail from high up. */
const grand =
  /tree|carousel|fountain|market|rink|statue|stall|bridge|lantern_|torii|kamakura|bath|dance/u;
const small = new Set([
  'lamp_classic',
  'lamp_double',
  'bench',
  'trash_bin',
  'manhole',
  'snow_pile',
  'mailbox',
  'fire_hydrant',
  'parking_sign',
  'street_sign',
  'bike_rack',
]);
const on = (lot: Lot, one: Building | undefined): Stand => ({
  x: lot.x,
  z: lot.z,
  y: lot.base - lies(lot.x, lot.z),
  angle: lot.angle,
  // A model made for a wider lot is drawn to fit the one it stands on.
  size: one ? Math.min(1, lot.w / one.w, lot.d / one.d) : 1,
});
const teal = [0.05, 0.5, 0.4] as const;
const mint = [0.1, 1, 0.62] as const,
  gold = [1, 0.62, 0.08] as const;
const coats = ['#d63029', '#255294', '#2e856c', '#dc7515', '#993674', '#50328a'].map((c) => {
  const v = new Color(c);
  return [v.r, v.g, v.b] as const;
});

/** The board over a door: the recorded name in gold, or bare wood where there is none. */
function signboard(name: string | undefined) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#2a1712';
  ctx.fillRect(0, 0, 512, 96);
  if (name) {
    ctx.strokeStyle = '#b98a45';
    ctx.lineWidth = 3;
    ctx.strokeRect(7, 7, 498, 82);
    ctx.fillStyle = '#ffd98f';
    ctx.font = "700 60px 'Noto Serif CJK SC', 'Songti SC', serif";
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(name, 256, 51, 470);
  }
  const map = new CanvasTexture(canvas);
  // The board was laid out as in a glTF file, where pictures begin at the top.
  map.flipY = false;
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 4;
  return dress(
    new MeshLambertMaterial({ map, emissiveMap: map, emissive: name ? '#8a7a66' : '#000' }),
  );
}
function unhang(board: Mesh) {
  const material = board.material as MeshLambertMaterial;
  material.map?.dispose();
  material.dispose();
  board.removeFromParent();
}
