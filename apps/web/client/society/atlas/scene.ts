import { buildingUse, type Chronicle } from './chronicle';
import {
  Color,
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
import { trafficPlan } from './travel';
import { winterLight } from './daylight';
import { layout, type Point, type Selection } from './layout';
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
  const sky = new HemisphereLight('#728edf', '#7970ba', 0.95);
  scene.add(moon, moon.target, fill, sky);
  const noon = new Color('#fff0cd'),
    sunset = new Color('#ff9751'),
    ice = new Color('#eef6ff');
  function illuminate(time: number) {
    const { day, dusk, lamps } = winterLight(time);
    moon.color
      .set('#8ebfff')
      .lerp(noon, day)
      .lerp(sunset, dusk * 0.87);
    moon.intensity = 1.18 + day * 0.94;
    fill.color.set('#ffd0a9').lerp(ice, day);
    fill.intensity = 1.05 - day * 0.47;
    sky.color.set('#728edf').lerp(ice, day);
    sky.groundColor.set('#7970ba').lerp(ice, day);
    sky.intensity = 0.95 + day * 0.72;
    town?.m.setLamps(lamps);
    overlay.dataset.light = day > 0.85 ? 'day' : day > 0.18 ? 'dusk' : 'night';
    return lamps;
  }
  renderer.setClearColor('#121a41');
  let frame: TownAtlas | undefined;
  let town: ReturnType<typeof townscape> | undefined,
    crowd: ReturnType<typeof villagers> | undefined;
  let plots: ReturnType<typeof layout> = [];
  let traffic = trafficPlan([], []);
  let markers = traffic.at(0);
  let simulated = 0,
    followPerson = false;
  let growth:
    | {
        started: number;
        grown: boolean;
        pose: (t: number) => void;
        notices: NonNullable<TownAtlas['keyframes'][number]['changes']>;
      }
    | undefined;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  let selected: Selection | null = null;
  let paperOpen = false;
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
  const azimuth = () => rotation + (selected?.kind === 'site' ? 0.54 : selected ? 0.3 : 0.41);
  const elevation = () => (selected?.kind === 'site' ? 0.73 : selected ? 1.06 : 0.71);
  // Leave the bottom sheet clear on a phone, even when following across frames.
  const focusY = () =>
    height * (width <= 840 && (selected || paperOpen) ? 0.28 : 0.5) +
    (selected?.kind === 'site'
      ? Math.min(height * 0.21, (town?.heights.get(selected.id) ?? 0) * 0.35 * scale)
      : 0);
  const focusX = () => width / 2 - ((selected || paperOpen) && width > 840 ? 155 : 0);
  const ray = new Raycaster();
  let pins: { x: number; y: number; w: number; s: Selection }[] = [];
  function reset() {
    if (!town) return;
    center = { x: (town.left + town.right) / 2, z: (town.front + town.back) / 2 };
    zoom = 1;
    rotation = 0;
  }
  function anchor(item: Selection) {
    return item.kind === 'site'
      ? plots.find((p) => p.site.id === item.id)
      : (markers.get(item.id) ?? traffic.indoors.get(item.id));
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
    for (const p of frame.people)
      if (!p.journey) occupied.set(p.locationId, (occupied.get(p.locationId) ?? 0) + 1);
    function pin(s: Selection, highlight = false, opening = false) {
      if (!frame || !town) return;
      const point = anchor(s);
      if (!point) return;
      const site = s.kind === 'site' ? plots.find((p) => p.site.id === s.id)?.site : undefined;
      const person =
        s.kind === 'person' ? frame.people.find((p) => p.residentId === s.id) : undefined;
      const count = site?.locationId && !opening ? occupied.get(site.locationId) : undefined;
      const label = person
        ? news.name(person.residentId) + '  ·  ' + stageLabel(person.activity.stage)
        : (site && opening
            ? site.firms.length
              ? '新店 · '
              : site.building?.uses?.length
                ? '新房 · '
                : site.kind === 'residence'
                  ? '新房 · '
                  : '新址 · '
            : '') +
          (buildingUse(site?.building?.uses) || site?.name || '') +
          (count ? '  ' + count : '');
      const inside = person && traffic.indoors.get(person.residentId);
      if (highlight && person && !inside && person.journey?.mode !== 'ride') {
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
      const building = site ?? inside?.site;
      const { x, y: base } = project(
        point,
        building
          ? (town.heights.get(building.id) ?? 5)
          : person?.journey?.mode === 'ride'
            ? 4.5
            : 2.6,
      );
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
      ctx.fillStyle = opening ? '#975011' : highlight ? '#006a60' : 'rgba(23,49,67,.88)';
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
    if (selected?.kind === 'person') {
      const path = traffic.trips.get(selected.id)?.path;
      if (path) {
        ctx.save();
        ctx.beginPath();
        for (const p of path.points) {
          const v = project(p, 0.18);
          ctx.lineTo(v.x, v.y);
        }
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.lineWidth = 5;
        ctx.strokeStyle = '#0c364874';
        ctx.stroke();
        ctx.setLineDash([5, 7]);
        ctx.strokeStyle = '#89ffe3';
        ctx.lineWidth = 3;
        ctx.stroke();
        // Keep the path under the selected figure or coach.
        const marker = markers.get(selected.id);
        if (marker) {
          const p = project(marker, marker.y + 1);
          ctx.globalCompositeOperation = 'destination-out';
          ctx.beginPath();
          ctx.arc(p.x, p.y, scale * (marker.bus ? 2.3 : 0.86), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    }
    if (growth) {
      const t = Math.min(1, (performance.now() - growth.started) / 1800);
      for (const note of growth.notices) {
        const p =
          note.kind === 'resident'
            ? (traffic.indoors.get(note.id) ?? markers.get(note.id))
            : plots.find((p) => p.site.id === note.id);
        if (!p) continue;
        const v = project(p, 0.16);
        ctx.save();
        ctx.strokeStyle = '#ffc453';
        ctx.lineWidth = 4;
        ctx.globalAlpha = 1 - t;
        ctx.beginPath();
        ctx.ellipse(v.x, v.y, (3 + 4 * t) * scale, (2 + 3 * t) * scale, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }
    if (selected && (labels || selected.kind === 'person')) pin(selected, true);
    for (const change of frame.keyframes.at(-1)?.changes ?? []) {
      pin({ kind: change.kind === 'resident' ? 'person' : 'site', id: change.id }, true, true);
    }
    if (hover) pin(hover, true);
    if (!selected && news.additions.size)
      for (const id of news.additions) pin({ kind: 'site', id }, false, true);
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
    const lamps = illuminate(simulated);
    if (growth) {
      const t = Math.min(1, (performance.now() - growth.started) / 1000);
      if (!growth.grown) {
        growth.pose(1 - 0.97 * (1 - t) ** 3);
        growth.grown = t === 1;
        if (growth.grown) renderer.shadowMap.needsUpdate = true;
      }
      if (performance.now() - growth.started > 1800) growth = undefined;
      else redraw();
    }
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
    air.project(town.m.flues, lamps > 0.4 ? town.m.glints : [], project, scale);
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
      const p = project(pos, 1 + pos.y);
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
  let news: Chronicle;
  return {
    update(
      data: TownAtlas,
      s: Selection | null,
      follow: boolean,
      chronicle: Chronicle,
      reading: boolean,
    ) {
      news = chronicle;
      paperOpen = reading;
      const changed = selected?.id !== s?.id || selected?.kind !== s?.kind;
      if (frame !== data) {
        const notices = data.keyframes.at(-1)?.changes;
        const arriving = frame && data.commit > frame.commit && notices?.length && !reduce.matches;
        frame = data;
        simulated = data.at;
        const key = JSON.stringify(
          data.sites.map((site) => [
            site.id,
            site.slot,
            site.name,
            site.kind,
            site.building?.uses,
            site.building?.status,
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
        if (arriving && town && notices) {
          const ids = new Set(notices.map((n) => n.id));
          growth?.pose(1);
          growth = { grown: false, started: performance.now(), pose: town.m.reveal(ids), notices };
        } else if (growth && !notices?.length) {
          growth.pose(1);
          growth = undefined;
        }
        traffic = trafficPlan(plots, data.people);
        markers = traffic.at(simulated);
        crowd?.dispose();
        crowd = villagers(markers);
        scene.add(crowd.group);
        renderer.shadowMap.needsUpdate = true;
      }
      if (changed) hover = null;
      selected = s;
      followPerson = follow;
      if (s && (changed || follow)) {
        const point = anchor(s);
        if (point) {
          center = { x: point.x, z: point.z };
          if (changed)
            zoom = s.kind === 'site' ? Math.min(6.2, 58 / (town?.heights.get(s.id) ?? 9)) : 5.5;
        }
      }
      redraw();
    },
    sample(at: number) {
      if (!frame) return;
      simulated = at;
      if (traffic.trips.size) {
        markers = traffic.at(at);
        crowd?.move(markers);
        if (followPerson && selected?.kind === 'person') {
          const pos = markers.get(selected.id);
          if (pos) center = { x: pos.x, z: pos.z };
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
