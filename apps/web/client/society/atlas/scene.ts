import {
  DirectionalLight,
  HemisphereLight,
  OrthographicCamera,
  PCFShadowMap,
  Raycaster,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import type { TownAtlas } from '@aivilization/observability';
import { layout, residentsAround, type Point, type Selection } from './layout';
import { townscape, villagers } from './scenery';
import { winterAir } from './atmosphere';
import { stageLabel } from '../logic/stage';

export type CameraAction = 'in' | 'out' | 'rotate' | 'reset' | 'labels';

export function winterScene(
  canvas: HTMLCanvasElement,
  overlay: HTMLCanvasElement,
  airCanvas: HTMLCanvasElement,
  onSelect: (s: Selection | null) => void,
  detach: () => void,
) {
  const renderer = new WebGLRenderer({ canvas, antialias: true });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  const air = winterAir(airCanvas);
  const ctx = overlay.getContext('2d')!;
  const scene = new Scene(),
    camera = new OrthographicCamera(-50, 50, 40, -40, 0.1, 1200);
  const moon = new DirectionalLight('#8ebfff', 1.18);
  moon.castShadow = true;
  moon.shadow.mapSize.set(2048, 2048);
  moon.shadow.normalBias = 0.045;
  moon.shadow.bias = -0.00025;
  const fill = new DirectionalLight('#ffd0a9', 1.05);
  fill.position.set(0.5, 0.19, 1.25);
  scene.add(moon, moon.target, fill, new HemisphereLight('#728edf', '#7970ba', 0.95));
  renderer.setClearColor('#121a41');
  let frame: TownAtlas | undefined;
  let town: ReturnType<typeof townscape> | undefined,
    crowd: ReturnType<typeof villagers> | undefined;
  let plots: ReturnType<typeof layout> = [];
  let markers = new Map<string, Point>();
  let selected: Selection | null = null;
  let width = 1,
    height = 1,
    zoom = 1,
    rotation = 0,
    scale = 1,
    labels = false;
  let center = { x: 0, z: 0 },
    animation = 0;
  let hover: Selection | null = null;
  // Look down the gap between the two lots in front of a selected facade.
  const azimuth = () => rotation + (selected?.kind === 'site' ? 0.54 : 0.41);
  const elevation = () => (selected?.kind === 'site' ? 0.73 : selected ? 0.86 : 0.71);
  // Leave the bottom sheet clear on a phone, even when following across frames.
  const focusY = () =>
    height * (selected && width <= 840 ? 0.28 : 0.5) +
    (selected?.kind === 'site'
      ? Math.min(height * 0.21, (town?.heights.get(selected.id) ?? 0) * 0.35 * scale)
      : 0);
  const focusX = () => width / 2 - (selected && width > 840 ? 155 : 0);
  const ray = new Raycaster();
  let pins: { x: number; y: number; w: number; s: Selection }[] = [];
  function reset() {
    if (!town) return;
    center = { x: (town.left + town.right) / 2, z: (town.front + town.back) / 2 };
    zoom = 1;
    rotation = 0;
  }
  function anchor(item: Selection) {
    return item.kind === 'site' ? plots.find((p) => p.site.id === item.id) : markers.get(item.id);
  }
  function project(p: Point, y: number) {
    const v = new Vector3(p.x, y, p.z).project(camera);
    return { x: ((1 + v.x) * width) / 2, y: ((1 - v.y) * height) / 2 };
  }
  function annotate() {
    pins = [];
    ctx.clearRect(0, 0, width, height);
    if (!frame || !town) return;
    const occupied = new Map<string, number>();
    for (const p of frame.people) occupied.set(p.locationId, (occupied.get(p.locationId) ?? 0) + 1);
    function pin(s: Selection, highlight = false) {
      if (!frame || !town) return;
      const point = anchor(s);
      if (!point) return;
      const site = s.kind === 'site' ? plots.find((p) => p.site.id === s.id)?.site : undefined;
      const person =
        s.kind === 'person' ? frame.people.find((p) => p.residentId === s.id) : undefined;
      const count = site?.locationId ? occupied.get(site.locationId) : undefined;
      const label = person
        ? (person.displayName ?? person.residentId) + '  ·  ' + stageLabel(person.activity.stage)
        : (site?.name ?? '') + (count ? '  ' + count : '');
      if (highlight && person) {
        const foot = project(point, 0.2);
        ctx.beginPath();
        ctx.ellipse(foot.x, foot.y, scale * 0.72, scale * 0.48, 0, 0, Math.PI * 2);
        ctx.lineWidth = 4;
        ctx.strokeStyle = 'white';
        ctx.stroke();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#00a476';
        ctx.stroke();
      }
      const { x, y: base } = project(point, site ? (town.heights.get(s.id) ?? 5) : 1.8);
      const y = base - 21;
      if (
        x < 0 ||
        x > width ||
        y < 0 ||
        y > height ||
        (!highlight && (y < 100 || y > height - 114))
      )
        return;
      ctx.font = '600 12px system-ui,sans-serif';
      const w = ctx.measureText(label).width + 22;
      if (pins.some((p) => Math.abs(p.y - y) < 34 && Math.abs(p.x - x) < (w + p.w) / 2 + 6)) return;
      pins.push({ x, y, w, s });
      ctx.fillStyle = highlight ? '#006a60' : 'rgba(23,49,67,.88)';
      ctx.shadowBlur = 9;
      ctx.shadowColor = '#12354555';
      ctx.shadowOffsetY = 3;
      ctx.beginPath();
      ctx.roundRect(x - w / 2, y - 13, w, 26, 9);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
      ctx.beginPath();
      ctx.moveTo(x - 5, y + 12);
      ctx.lineTo(x + 5, y + 12);
      ctx.lineTo(x, y + 18);
      ctx.fill();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#fff';
      ctx.fillText(label, x, y);
    }
    if (selected && (labels || selected.kind === 'person')) pin(selected, true);
    if (hover) pin(hover, true);
    if (!labels || selected?.kind === 'site') return;
    for (const { site } of plots) {
      if (
        scale < 17 &&
        !/卫生院|人民政府|面馆|市场|小学|酒馆|旅馆|超市|磨坊|茶馆/.test(site.name) &&
        !(site.locationId && (occupied.get(site.locationId) ?? 0) >= 8)
      )
        continue;
      pin({ kind: 'site', id: site.id });
    }
  }
  function draw() {
    animation = 0;
    if (!town) return;
    const dx = town.right - town.left,
      dz = town.front - town.back;
    const angle = azimuth();
    const cos = Math.cos(angle),
      sin = Math.sin(angle);
    const tilt = elevation();
    scale =
      zoom *
      Math.min(
        (width * 0.94) / (dx * Math.abs(cos) + dz * Math.abs(sin)),
        (height * 0.8) / ((dz * Math.abs(cos) + dx * Math.abs(sin)) * Math.sin(tilt) + 7),
      );
    camera.position.set(center.x + sin * 300, Math.tan(tilt) * 300, center.z + cos * 300);
    camera.lookAt(center.x, 0, center.z);
    const w = width / scale / 2,
      h = height / scale / 2;
    camera.left = -focusX() / scale;
    camera.right = camera.left + 2 * w;
    camera.top = focusY() / scale;
    camera.bottom = camera.top - 2 * h;
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
    air.project(town.m.flues, town.m.glints, project, scale);
    annotate();
  }
  function redraw() {
    if (!animation) animation = requestAnimationFrame(draw);
  }
  function resize() {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    const ratio = Math.min(window.devicePixelRatio, 2);
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height, false);
    air.resize(width, height, ratio);
    overlay.width = width * ratio;
    overlay.height = height * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    redraw();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();
  function pick(x: number, y: number): Selection | null {
    const pin = pins.find((p) => Math.abs(x - p.x) < p.w / 2 && Math.abs(y - p.y) < 14);
    if (pin) return pin.s;
    let best = Math.max(9, scale * 0.47),
      person = '';
    for (const [id, pos] of markers) {
      const p = project(pos, 1);
      const distance = Math.hypot(x - p.x, y - p.y);
      if (distance < best) {
        person = id;
        best = distance;
      }
    }
    if (person) return { kind: 'person', id: person };
    if (!town) return null;
    ray.setFromCamera(new Vector2((x / width) * 2 - 1, 1 - (y / height) * 2), camera);
    const hit = ray.intersectObject(town.m.group)[0];
    if (!hit) return null;
    const id = town.m.pick(hit.object, hit.instanceId);
    return id ? { kind: 'site', id } : null;
  }
  function pan(dx: number, dy: number) {
    const angle = azimuth();
    const a = dx / scale,
      b = dy / scale / Math.sin(elevation());
    center.x -= a * Math.cos(angle) + b * Math.sin(angle);
    center.z -= b * Math.cos(angle) - a * Math.sin(angle);
  }
  let drag: { x: number; y: number; moved: boolean } | undefined;
  const events = new AbortController(),
    options = { signal: events.signal };
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      canvas.setPointerCapture(e.pointerId);
      drag = { x: e.offsetX, y: e.offsetY, moved: false };
    },
    options,
  );
  canvas.addEventListener(
    'pointermove',
    (e) => {
      if (!drag) {
        hover = pick(e.offsetX, e.offsetY);
        canvas.style.cursor = hover ? 'pointer' : 'grab';
        annotate();
        return;
      }
      const dx = e.offsetX - drag.x,
        dy = e.offsetY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 4) return;
      if (!drag.moved) detach();
      drag = { x: e.offsetX, y: e.offsetY, moved: true };
      hover = null;
      pan(dx, dy);
      redraw();
    },
    options,
  );
  canvas.addEventListener(
    'pointerup',
    (e) => {
      if (drag && !drag.moved) onSelect(pick(e.offsetX, e.offsetY));
      drag = undefined;
    },
    options,
  );
  canvas.addEventListener(
    'pointercancel',
    () => {
      drag = undefined;
    },
    options,
  );
  canvas.addEventListener(
    'pointerleave',
    () => {
      hover = null;
      annotate();
    },
    options,
  );
  function magnify(factor: number) {
    zoom = Math.min(7, Math.max(0.66, zoom * factor));
    redraw();
  }
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const old = zoom;
      magnify(Math.exp(-e.deltaY * 0.0015));
      const ratio = old / zoom - 1;
      pan((e.offsetX - focusX()) * ratio, (e.offsetY - focusY()) * ratio);
    },
    { ...options, passive: false },
  );
  let signature = '';
  return {
    update(data: TownAtlas, s: Selection | null, follow: boolean) {
      const changed = selected?.id !== s?.id || selected?.kind !== s?.kind;
      if (frame !== data) {
        frame = data;
        const key = JSON.stringify(
          data.sites.map((site) => [
            site.id,
            site.slot,
            site.name,
            site.kind,
            site.firms.map((f) => [f.name, f.occupation, f.industryTag, f.productionRecipeId]),
          ]),
        );
        if (key !== signature) {
          signature = key;
          plots = layout(data.sites, data.foundingLocations);
          const initial = !town;
          town?.m.dispose();
          town = townscape(plots);
          scene.add(town.m.group);
          if (initial || zoom === 1) reset();
          const r = town.size * 0.82;
          moon.target.position.set((town.left + town.right) / 2, 0, (town.front + town.back) / 2);
          moon.position.copy(moon.target.position).add(new Vector3(-r, r * 1.3, -r * 0.66));
          Object.assign(moon.shadow.camera, { top: r, bottom: -r, left: -r, right: r, far: r * 5 });
          moon.shadow.camera.updateProjectionMatrix();
        }
        markers = residentsAround(plots, data.people);
        crowd?.dispose();
        crowd = villagers(markers);
        scene.add(crowd.group);
        renderer.shadowMap.needsUpdate = true;
      }
      if (changed) hover = null;
      selected = s;
      if (s && (changed || follow)) {
        const point = anchor(s);
        if (point) {
          center = { x: point.x, z: point.z };
          if (changed)
            zoom = s.kind === 'site' ? Math.min(6.2, 58 / (town?.heights.get(s.id) ?? 9)) : 2.8;
        }
      }
      redraw();
    },
    command(action: CameraAction) {
      if (action === 'reset') {
        reset();
        detach();
      }
      if (action === 'rotate') rotation += Math.PI / 2;
      if (action === 'in') magnify(1.33);
      if (action === 'out') magnify(1 / 1.33);
      if (action === 'labels') labels = !labels;
      redraw();
    },
    dispose() {
      events.abort();
      observer.disconnect();
      cancelAnimationFrame(animation);
      crowd?.dispose();
      town?.m.dispose();
      moon.shadow.dispose();
      air.dispose();
      renderer.dispose();
    },
  };
}
