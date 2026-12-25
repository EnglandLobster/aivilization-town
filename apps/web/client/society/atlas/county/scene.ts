import {
  Color,
  DirectionalLight,
  HemisphereLight,
  OrthographicCamera,
  PCFShadowMap,
  Scene,
  WebGLRenderer,
} from 'three';
import type { CountyAtlas } from '@aivilization/observability';
import { modelOf, season } from '../city/assets';
import { building } from '../city/buildings';
import { spruce, type Stand } from '../city/dressing';
import { shared } from '../city/light';
import { Sculpt } from '../city/sculpt';
import { stream } from '../city/shape';
import { plain, Scatter } from '../city/stock';
import { towns } from './model';
import { route } from './routes';

type Point = { x: number; y: number };
const tilt = 0.8;
const depth = (y: number) => y / tilt;
const river = (y: number) => 475 + 104 * Math.cos((y - 160) * 0.007) - 0.34 * y;
/** What each town looks like from far away: its trades and its skyline. */
const characters = new Map<string, readonly string[]>([
  [
    'lingkou',
    ['jp-ryokan', 'jp-pagoda', 'jp-shrine', 'jp-gassho', 'jp-row-a', 'jp-home-a', 'jp-row-b'],
  ],
  [
    'hewan',
    ['cn-pagoda', 'cn-temple', 'cn-garden', 'cn-row-a', 'cn-shop-row', 'cn-home-a', 'cn-row-c'],
  ],
  [
    'chengguan',
    ['church', 'town-hall', 'theatre', 'corner-a', 'block-a', 'row-g', 'apartment-a', 'row-c'],
  ],
]);

async function settlements(): Promise<Scatter[]> {
  const stands = new Map<string, Stand[]>();
  for (const [id, t] of towns) {
    const rand = stream('county/' + id);
    const kinds = characters.get(id)!;
    const size = 1.55;
    const placed: { x: number; z: number; r: number }[] = [];
    kinds.forEach((kind, k) => {
      const { w, d } = building(kind);
      const r = (Math.max(w, d) / 2) * size;
      const wanted = k < 3 ? 1 : 13;
      for (let i = 0, n = 0; i < 400 && n < wanted; i++) {
        const a = rand() * Math.PI * 2,
          far = (k < 3 ? 34 : 98) * Math.sqrt(rand());
        const x = Math.sin(a) * far,
          z = Math.cos(a) * far * 0.8;
        if (
          Math.abs(z) < r + 5 ||
          placed.some((p) => Math.hypot(p.x - x, p.z - z) < (p.r + r) * 0.92)
        )
          continue;
        placed.push({ x, z, r });
        const there = stands.get(kind) ?? [];
        there.push({ x: t.x + x, y: 3, z: depth(t.y) + z, angle: (rand() - 0.5) * 0.5, size });
        stands.set(kind, there);
        n++;
      }
    });
  }
  const made = await Promise.all(
    [...stands].map(async ([kind, list]) => {
      season.snow = kind.startsWith('jp-');
      const model = await modelOf(building(kind), 0);
      return model && new Scatter(list, [{ parts: model.low() }]);
    }),
  );
  return made.filter((one) => one !== undefined);
}

/** Snow lies in the hills round the town up there; down in the valley it is a dry winter. */
const uphill = (p: Point) => {
  const t = towns.get('lingkou')!;
  return Math.hypot(p.x - t.x, p.y - t.y) < 215;
};
function valley(roads: CountyAtlas['roads']) {
  const s = new Sculpt();
  s.at(500, -26, depth(350)).box('#8b8a60', 0, 0, 0, 1330, 26, 1210);
  const rand = stream('valley');
  const hill = towns.get('lingkou')!;
  s.at(hill.x, 0, depth(hill.y)).lathe('#e2eaf6', 0, 0, 0, 205, 200, 0.4, 44);
  // Its edge is frayed, and fields lie about the valley.
  for (let i = 0; i < 46; i++) {
    const a = rand() * Math.PI * 2,
      far = 170 + rand() * 62,
      r = 14 + rand() * 30;
    const y = hill.y + Math.cos(a) * far * tilt;
    if (hill.x + Math.sin(a) * far + r > river(y)) continue;
    s.at(hill.x + Math.sin(a) * far, 0, depth(hill.y) + Math.cos(a) * far);
    s.lathe('#e2eaf6', 0, 0, 0, r, r * 0.9, 0.5, 14);
  }
  for (let i = 0; i < 90; i++) {
    const p = { x: rand() * 1150 - 80, y: rand() * 820 - 60 };
    if (uphill(p)) continue;
    s.at(p.x, 0, depth(p.y), 0.4 + (rand() - 0.5) * 0.3);
    s.box(
      ['#a29a63', '#7c8a50', '#94804f', '#6f7f4a'][i % 4]!,
      0,
      0,
      0,
      40 + rand() * 50,
      0.3,
      30 + rand() * 40,
    );
  }
  const strip = (p: Point, q: Point, w: number, h: number, color: string) => {
    const dx = q.x - p.x,
      dz = depth(q.y - p.y);
    s.at((q.x + p.x) / 2, 0, depth((q.y + p.y) / 2), Math.atan2(dx, dz));
    s.box(color, 0, 0, 0, w, h, Math.hypot(dx, dz) + 2);
  };
  for (const t of towns.values())
    s.at(t.x, 0, depth(t.y)).lathe(uphill(t) ? '#eef3fb' : '#b5ab8d', 0, 0, 0, 122, 112, 3, 40);
  for (let y = -60; y < 760; y += 8) {
    const p = { x: river(y), y },
      q = { x: river(y + 8), y: y + 8 };
    strip(p, q, 74, 0.7, uphill(p) ? '#f4f8ff' : '#a8a178');
    strip(p, q, 62, 1.1, '#2d6f8f');
    strip(p, q, 44, 1.5, '#1d5676');
  }
  const path: Point[] = [];
  for (const r of roads) {
    const point = route(r.from, r.to);
    for (let i = 0; i < 44; i++) {
      const p = point(i / 44),
        q = point((i + 1) / 44);
      path.push(p);
      const bridge = Math.abs(river(p.y) - p.x) < 44;
      strip(p, q, bridge ? 27 : 23, 2.6, bridge ? '#8f8a82' : uphill(p) ? '#eef3fb' : '#b0a789');
      strip(p, q, 16, 3.2, '#3c475c');
      if (i % 3) continue;
      const lamp = point(i / 44, i % 2 ? 11 : -11);
      s.at(lamp.x, 0, depth(lamp.y)).box('#232b33', 0, 0, 0, 1.2, 11, 1.2);
      s.lathe('#ffd58c', 0, 11, 0, 1.9, 1.2, 3, 6, { glow: 1 });
    }
  }
  const trees: Stand[][] = [[], [], [], [], [], []];
  for (let i = 0; i < 2600; i++) {
    const x = rand() * 1200 - 100,
      y = rand() * 860 - 70;
    if (
      Math.abs(x - river(y)) < 44 ||
      [...towns.values()].some((t) => Math.hypot(x - t.x, depth(y - t.y)) < 122) ||
      path.some((p) => Math.hypot(p.x - x, p.y - y) < 19)
    )
      continue;
    if ((y < 60 || x < 45 || x > 960 || y > 690) && rand() < 0.16) {
      const size = 60 + rand() * 120,
        twist = rand() * 6;
      // Rock below, and the same slope a hand's breadth further out for the snow above it.
      const slope = (color: string, from: number, to: number, out: number) =>
        s.lathe(
          color,
          0,
          size * from,
          0,
          size * (1 - from * 1.2) + out,
          size * (1 - to * 1.2) + out,
          size * (to - from),
          9,
          {},
          twist,
        );
      s.at(x, -4, depth(y));
      slope(uphill({ x, y }) ? '#7f93b3' : '#7d8466', 0, 0.34, 0);
      slope('#e6eefa', 0.34, 0.76, 1.5);
    } else if (Math.sin(x * 0.025) + Math.cos(y * 0.047) + rand() * 1.3 > 0.35)
      trees[(i % 3) + (uphill({ x, y }) ? 0 : 3)]!.push({
        x,
        z: depth(y),
        angle: rand() * 6,
        size: 15 + rand() * 19,
      });
  }
  return [
    new Scatter([{ x: 0, z: 0, angle: 0 }], [plain(s.build())]),
    ...trees.map((list, i) => new Scatter(list, [plain(spruce(i % 3, false, i < 3))])),
  ];
}

// A fixed orthographic projection keeps the overlay aligned at every aspect ratio.
// Rendered when mounted and again when the towns have come. Only the route markings and the falling snow move.
export function countyScene(canvas: HTMLCanvasElement, roads: CountyAtlas['roads']) {
  const renderer = new WebGLRenderer({ canvas, antialias: true });
  renderer.setSize(1800, 1260, false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  const scene = new Scene();
  scene.background = new Color('#b3b7c9');
  const camera = new OrthographicCamera(-500, 500, 350, -350, 1, 3300);
  camera.position.set(500, 1200, depth(350) + 900);
  camera.lookAt(500, 0, depth(350));
  const light = new DirectionalLight('#ffd0a0', 3);
  light.position.set(-250, 620, 820);
  light.target.position.set(500, 0, depth(350));
  light.castShadow = true;
  light.shadow.mapSize.set(4096, 4096);
  Object.assign(light.shadow.camera, { left: -760, right: 760, top: 760, bottom: -760, far: 2300 });
  light.shadow.normalBias = 0.9;
  light.shadow.bias = -0.0004;
  scene.add(light, light.target, new HemisphereLight('#a9bdf0', '#6b6a94', 1.9));
  shared.lamps.value = 0.75;
  const layers: Scatter[] = [];
  let mounted = true;
  const draw = (more: readonly Scatter[]) => {
    for (const layer of more) {
      layer.show({ x: 500, z: 400, r: 2000, scale: 1 });
      scene.add(layer.group);
    }
    layers.push(...more);
    renderer.render(scene, camera);
  };
  draw(valley(roads));
  void settlements().then((more) => {
    if (mounted) draw(more);
    else for (const layer of more) layer.dispose();
  });
  return () => {
    mounted = false;
    light.shadow.dispose();
    for (const layer of layers) layer.dispose();
    renderer.dispose();
  };
}
