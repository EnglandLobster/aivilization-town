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
import { Miniatures } from '../geometry';
import { pine } from '../buildings/architecture';
import { buildSite } from '../models';
import { towns } from './model';
import { route } from './routes';

type Point = { x: number; y: number };
const tilt = 0.8;
const depth = (y: number) => y / tilt;
const river = (y: number) => 475 + 104 * Math.cos((y - 160) * 0.007) - 0.34 * y;
const clusters = new Map([
  ['lingkou', ['woodlot', 'brickworks', 'carpentry', 'home-1', 'home-2', 'home-5']],
  ['hewan', ['cement', 'textile', 'warehouse', 'home-7', 'mill', 'home-3']],
  ['chengguan', ['school', 'office', 'clinic', 'market', 'inn', 'home-4']],
]);
function hamlets(m: Miniatures) {
  for (const [id, t] of towns) {
    m.at(t.x, depth(t.y));
    m.part('post', '#91accf', 0, 1, 0, 233, 2, 192);
    m.part('post', '#f2f5ff', 0, 2, 0, 223, 2, 182);
    m.box('#677ca0', 0, 3.2, 0, 211, 1, 15);
    for (const x of [-34, 34]) m.box('#677ca0', x, 3.2, 0, 12, 1, 156);
    clusters.get(id)!.forEach((site, i) => {
      const x = ((i % 3) - 1) * 65;
      m.at(t.x + x, depth(t.y) + (i < 3 ? -38 : 35), '', x * 0.004, i === 1 ? 8.7 : 7, 4);
      buildSite(m, { name: t.name, id: 'place:county-' + site, kind: '', firms: [], slot: i });
    });
    for (let j = -2; j <= 2; j++) {
      m.at(t.x + j * 30, depth(t.y) + 73);
      pine(m, 0, 0, j === 0 ? 35 : 20);
    }
  }
}

function valley(m: Miniatures, roads: CountyAtlas['roads']) {
  m.at(500, depth(350));
  m.box('#c5d5ed', 0, -13, 0, 1230, 25, 1110);
  // A seeded tree line, with clearings for the settlements and the three rights of way.
  let s = 732;
  const roll = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const path: Point[] = [];
  function strip(p: Point, q: Point, w: number, h: number, color: string, thickness = 1) {
    const dx = q.x - p.x,
      dz = depth(q.y - p.y);
    const l = Math.hypot(dx, dz);
    m.at((q.x + p.x) / 2, depth((q.y + p.y) / 2), '', Math.atan2(dx, dz));
    m.box(color, 0, h, 0, w, thickness, l + 2);
  }
  for (let y = -50; y < 750; y += 8) {
    const p = { x: river(y), y },
      q = { x: river(y + 8), y: y + 8 };
    strip(p, q, 83, 0, '#a3bee0');
    strip(p, q, 75, 0.65, '#f6fbff');
    strip(p, q, 63, 1.2, '#338dac');
    strip(p, q, 46, 1.8, '#237a9b');
    m.at(p.x + roll() * 36 - 18, depth(y));
    m.box('#94d7ec', 0, 2.6, 0, 3 + roll() * 14, 0.8, 2);
  }
  for (const r of roads) {
    const point = route(r.from, r.to);
    for (let i = 0; i < 44; i++) {
      const p = point(i / 44),
        q = point((i + 1) / 44);
      path.push(p);
      const bridge = Math.abs(river(p.y) - p.x) < 60;
      strip(p, q, bridge ? 32 : 25, 2.7, bridge ? '#993f39' : '#f6fbff', 2);
      strip(p, q, 19, 4, '#506180');
      if (bridge || i % 3 === 0) {
        const side = i % 2 ? 1 : -1;
        const lamp = point(i / 44, side * (bridge ? 13 : 11));
        m.at(lamp.x, depth(lamp.y));
        m.box('#49383c', 0, 8, 0, 2, 9, 2);
        m.bulb(0, 14, 0, 3.7);
        m.pool(0, 0, 34, 34, 0.8, 5);
      }
    }
  }
  for (let i = 0; i < 1200; i++) {
    const x = roll() * 1080 - 40,
      y = roll() * 790 - 30;
    if (
      Math.abs(x - river(y)) < 46 ||
      [...towns.values()].some((t) => Math.hypot(x - t.x, y - t.y) < 112) ||
      path.some((p) => Math.hypot(p.x - x, p.y - y) < 30)
    )
      continue;
    m.at(x, depth(y));
    if ((y < 93 || x < 70 || x > 943 || y > 670) && roll() < 0.22) {
      const size = 64 + roll() * 155;
      m.part('cone', '#8198b9', 0, size * 0.21, 0, size, size * 0.52, size);
      m.part('cone', '#e5efff', 0, size * 0.33, 0, size * 0.61, size * 0.34, size * 0.61);
    } else if (Math.sin(x * 0.025) + Math.cos(y * 0.047) + roll() > 0.5)
      pine(m, 0, 0, 13 + roll() * 36);
    else m.part('ball', '#edf5ff', 0, -1, 0, 5 + roll() * 14, 4, 9);
  }
}

// A fixed orthographic projection keeps the overlay aligned at every aspect ratio.
// Render once per mount. Only the route markings and the falling snow move.
export function countyScene(canvas: HTMLCanvasElement, roads: CountyAtlas['roads']) {
  const renderer = new WebGLRenderer({ canvas, antialias: true });
  renderer.setSize(1800, 1260, false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  const scene = new Scene();
  scene.background = new Color('#92a6c5');
  const camera = new OrthographicCamera(-500, 500, 350, -350, 1, 3300);
  camera.position.set(500, 1200, depth(350) + 900);
  camera.lookAt(500, 0, depth(350));
  const light = new DirectionalLight('#ffe2be', 2.05);
  light.position.set(0, 750, 820);
  light.target.position.set(500, 0, depth(350));
  light.castShadow = true;
  light.shadow.mapSize.set(2048, 2048);
  Object.assign(light.shadow.camera, { left: -760, right: 760, top: 760, bottom: -760, far: 2100 });
  light.shadow.normalBias = 0.55;
  light.shadow.bias = -0.0002;
  scene.add(light, light.target, new HemisphereLight('#c7daff', '#7883c1', 1.42));
  const m = new Miniatures();
  valley(m, roads);
  hamlets(m);
  scene.add(m.build());
  m.lights.mount(m.group);
  renderer.render(scene, camera);
  return () => {
    light.shadow.dispose();
    m.dispose();
    renderer.dispose();
  };
}
