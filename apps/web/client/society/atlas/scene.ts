import type { AtlasHouse, AtlasSaying, AtlasTrip, TownAtlas } from '@aivilization/observability';
import { buildingOfPlace, buildingOfSite, styled, type Style } from './city/buildings';
import { winterLight } from './city/light';
import { Labels, mapInk, parcelInk, pathInk, type Layer } from './city/overlay';
import { townPlan, type Lot, type TownPlan } from './city/plan';
import {
  plotsOf,
  waysOf,
  whereabouts,
  type Plot,
  type Traveller,
  type Ways,
} from './city/residents';
import { seed, smooth, type P } from './city/shape';
import { themes } from './city/theme';
import { Stage, type Standing } from './city/stage';
import { Purse, speak, type Bubble } from './city/voices';
import { buildingUse, type Chronicle } from './chronicle';
import { parcelName, signOf } from './labels';
import { busLines, slowStreets } from './roads';
import type { Selection } from './selection';
import { isStreet } from './street';
import { streetInk } from './streetInk';
import { stageLabel } from '../logic/stage';

export type CameraAction = 'in' | 'out' | 'rotate' | 'reset' | 'labels' | 'core';
/** What was clicked and has no page of its own: something put there for the picture, a house of
 * ordinary people, somebody on the list of the hour, or somebody's words. */
export type Scenery = {
  readonly what:
    | string
    | AtlasSaying
    | { readonly house: AtlasHouse }
    | { readonly trip: AtlasTrip };
  readonly x: number;
  readonly y: number;
};
const nearest = 42,
  furthest = 1500;

const USES = { home: '住家', shop: '店铺', work: '作坊', civic: '公共建筑' } as const;
/** An ordinary house in a few words; nobody in it is a resident of the record. */
export const houseText = ({ use, state, homes, households, trade }: AtlasHouse): string =>
  (use === 'home' ? '普通住户' : `普通${trade ?? USES[use]}`) +
  (state === 'site' || homes === 0 ? '' : state === 'empty' ? '，空了' : `，住 ${households} 户`);
/** What there is to know of an ordinary house. */
export function houseStory({
  use,
  state,
  street,
  floors,
  homes,
  households,
  since,
  openedOn,
  trade,
  movedIn,
  movedOut,
  flats = [],
}: AtlasHouse): string {
  const what = `${street}上一栋 ${floors} 层的${trade ?? USES[use]}`;
  const rented = flats.length === 0 ? '' : `，居民租了 ${flats.length} 套`;
  const people =
    homes === 0
      ? ''
      : `，${homes} 套房，住了 ${households} 户普通住户${rented}，空 ${homes - households - flats.length} 套`;
  const moves = [
    movedIn === undefined ? '' : `，第 ${movedIn.day + 1} 天搬来 ${movedIn.households} 户`,
    movedOut === undefined ? '' : `，第 ${movedOut.day + 1} 天搬走 ${movedOut.households} 户`,
  ].join('');
  const story =
    state === 'site'
      ? openedOn === undefined
        ? `，第 ${since + 1} 天开工，还在盖`
        : `，第 ${since + 1} 天起翻新`
      : state === 'empty'
        ? `，第 ${since + 1} 天起空着，快拆了`
        : openedOn === 0 || openedOn === undefined
          ? '，开镇时就有'
          : `，第 ${openedOn + 1} 天盖好`;
  return `${what}${story}${people}${moves}。普通住户没有名字，不是居民。`;
}
const granted = (lot: Lot) => lot.id.includes('-grant-');

export function winterScene(
  canvas: HTMLCanvasElement,
  overlay: HTMLCanvasElement,
  town: string,
  onSelect: (s: Selection | null) => void,
  onScenery: (s: Scenery | null) => void,
  detach: () => void,
) {
  const ctx = overlay.getContext('2d')!;
  let plan: TownPlan | undefined, stage: Stage | undefined, ways: Ways | undefined;
  let data: TownAtlas | undefined,
    news: Chronicle,
    layer: Layer = 'streets';
  let plots: Plot[] = [];
  let where: ReturnType<typeof whereabouts> | undefined;
  let people: ReadonlyMap<string, Traveller> = new Map();
  let selected: Selection | null = null,
    hover: { kind: 'person' | 'site'; id: string } | null = null;
  let simulated = 0,
    follow = false,
    paper = false,
    labelled = false;
  let width = 1,
    height = 1;
  let turn = 0;
  // The view eases towards where it was sent.
  const goal = { x: 0, z: 0, distance: 500 };
  const purse = new Purse();
  let bubbles: Bubble[] = [];
  let pins: { x: number; y: number; w: number; h: number; s: Selection }[] = [];
  let notices:
    | { since: number; list: NonNullable<TownAtlas['keyframes'][number]['changes']> }
    | undefined;

  /** The houses of ordinary people by the ID of their lot, and those that are news. */
  let houses = new Map<string, AtlasHouse>();
  let raised: { readonly since: number; readonly ids: readonly string[] } | undefined;
  let roads = 0;

  const plotAt = (id: string) => plots.find((p) => p.site.id === id);
  function lotOf(id: string): Lot | undefined {
    if (id.startsWith('parcel:')) return plan?.parcels.get(id.slice(7));
    const site = data?.sites.find((s) => s.id === id);
    return plotAt(id)?.lot ?? (site?.locationId ? plan?.places.get(site.locationId) : undefined);
  }
  function anchor(s: { kind: string; id: string }): P | undefined {
    if (s.kind === 'person') return people.get(s.id) ?? where?.indoors.get(s.id);
    return lotOf(s.id);
  }
  /** A parcel is looked at through what is built on it, or as the bare lot. */
  const onMap = (s: Selection | null): { kind: 'person' | 'site'; id: string } | null =>
    s?.kind !== 'parcel'
      ? (s as { kind: 'person' | 'site'; id: string } | null)
      : {
          kind: 'site',
          id:
            data?.sites.find((x) => x.building?.parcel === s.id && !x.id.startsWith('firm:'))?.id ??
            'parcel:' + s.id,
        };

  const occupied = new Map<string, { here: number; awake: number }>();
  const style = (): Style => plan?.character.style ?? 'eu';
  function standing(lot: Lot): Standing {
    const [kind, id] = [
      lot.id.slice(0, lot.id.indexOf(':')),
      lot.id.slice(lot.id.indexOf(':') + 1),
    ];
    if (kind === 'house')
      return {
        building: houses.get(lot.id)?.state === 'site' ? styled(style(), 'worksite') : lot.building,
      };
    if (kind === 'decor') return { building: lot.building };
    const site = plots.find((p) => p.lot === lot)?.site;
    if (site)
      return {
        building:
          kind === 'place'
            ? (buildingOfPlace(style(), site.locationId ?? id) ?? buildingOfSite(style(), site))
            : buildingOfSite(style(), site),
        name: signOf(site),
      };
    // Until somebody builds on it, granted land lies as a garden or a playground.
    if (kind === 'place') return { building: undefined };
    // Nor is anything made up on land that is somebody's.
    return { building: undefined };
  }
  /** Real windows shine when someone is in; scenery follows the habits of the hour. */
  let lightsKey = '';
  function lights(force = false) {
    if (!stage || !data) return;
    const { hour } = winterLight(simulated);
    const key = Math.floor(hour * 6) + '/' + data.commit;
    if (!force && key === lightsKey) return;
    lightsKey = key;
    const evening =
      smooth(15.5, 17.5, hour) * (1 - smooth(21.2, 24, hour)) +
      smooth(5.4, 6.8, hour) * (1 - smooth(8, 9.5, hour)) * 0.7;
    const work = smooth(7, 8.2, hour) * (1 - smooth(18.5, 21, hour));
    stage.light((lot) => {
      const plot = plots.find((p) => p.lot === lot);
      if (plot) {
        const { site } = plot;
        if (site.bankBalance !== undefined) return work;
        const inside = occupied.get(site.locationId ?? '');
        if (site.kind === 'residence') return inside?.awake ? 0.72 : inside?.here ? 0.06 : 0;
        return inside?.awake ? 1 : 0;
      }
      const house = houses.get(lot.id);
      // As many windows are lit as households live there; nobody is in one that is being built.
      if (house?.state === 'site' && house.households === 0) return 0;
      const lived =
        house && house.homes > 0
          ? (house.households + (house.flats?.length ?? 0)) / house.homes
          : 1;
      const worn = house?.worn === true;
      const n = (seed(lot.id) % 100) / 100;
      const { role } = lot.building;
      if (role === 'landmark') return 0.25 + 0.7 * Math.max(evening, work * 0.6);
      const { awake } = themes[style()];
      const lit = Math.min(
        0.92,
        lived *
          (0.06 + 0.14 * (1 - work) * awake + (0.24 + 0.42 * n) * evening * awake + 0.1 * work),
      );
      return worn ? -0.01 - lit : lit;
    });
  }

  function annotate() {
    ctx.clearRect(0, 0, width, height);
    pins = [];
    bubbles = [];
    if (!data || !stage || !plan || !ways || !data.map) return;
    const { scale } = stage;
    const project = stage.project.bind(stage);
    // Nothing is written under the paper that lies open on the right.
    const right = paper && width > 840 ? width - 385 : width;
    const labels = new Labels(ctx, { width: right, height });
    const chosen = onMap(selected);
    if (chosen?.kind === 'person') {
      for (const { line } of where?.trips.get(chosen.id)?.way ?? [])
        if (line) pathInk(ctx, project, line.points, '#8dffe0', true);
    }
    function pin(
      s: { kind: 'person' | 'site'; id: string },
      tone: 'plain' | 'chosen' | 'fresh',
      custom?: string,
    ) {
      const at = anchor(s);
      if (!at || !stage || !data) return;
      const site =
        s.kind === 'site'
          ? (plotAt(s.id)?.site ?? data.sites.find((x) => x.id === s.id))
          : undefined;
      const person =
        s.kind === 'person' ? data.people.find((p) => p.residentId === s.id) : undefined;
      const inside = person && where?.indoors.get(person.residentId);
      const count = site?.locationId ? occupied.get(site.locationId)?.here : undefined;
      const text =
        custom ??
        (person
          ? news.name(person.residentId) + ' · ' + stageLabel(person.activity.stage)
          : (tone === 'fresh' ? (site?.firms.length ? '新店 · ' : '新房 · ') : '') +
            (site?.building?.houseType?.name ||
              buildingUse(site?.building?.uses) ||
              (site && signOf(site)) ||
              parcelName(data.map, s.id)) +
            (count ? ` · ${count} 人` : ''));
      const top =
        s.kind === 'site'
          ? (stage.heights.get(lotOf(s.id)?.id ?? '') ?? 5)
          : inside
            ? (stage.heights.get(inside.id) ?? 5)
            : people.get(s.id)?.bus
              ? 4
              : 3.8;
      const v = project(at, top);
      const fill =
        tone === 'chosen'
          ? '#0c7a68'
          : tone === 'fresh'
            ? '#a5621a'
            : person
              ? 'rgba(10,84,74,.88)'
              : 'rgba(14,24,50,.8)';
      const box = labels.put(text, v.x, v.y - 17, fill, {
        tail: true,
        size: tone === 'plain' ? 12 : 13,
      });
      if (box) pins.push({ ...box, s });
    }
    if (chosen && (chosen.kind === 'person' || labelled)) pin(chosen, 'chosen');
    const head = {
      name: (id: string) => news.name(id),
      over(id: string) {
        const lot = where?.indoors.get(id),
          at = people.get(id) ?? lot;
        if (!at) return undefined;
        const top = lot ? (stage!.heights.get(lot.id) ?? 5) + 1 : 3.9;
        const v = project(at, top);
        return v.x < 0 || v.x > right || v.y < 0 || v.y > height
          ? undefined
          : { ...v, indoors: !!lot };
      },
    };
    // Words come before names, and whose words are up needs no other label.
    if (layer === 'streets')
      bubbles = speak(ctx, labels, data.lately.sayings, simulated, scale, head);
    if (hover && hover.id !== chosen?.id) pin(hover, 'chosen');
    if (notices && performance.now() - notices.since < 6000)
      for (const change of notices.list)
        pin({ kind: change.kind === 'resident' ? 'person' : 'site', id: change.id }, 'fresh');
    if (raised && performance.now() - raised.since < 6000)
      for (const id of raised.ids) {
        const house = houses.get(id),
          lot = plan.lots.find((one) => one.id === id);
        if (!house || !lot) continue;
        const v = project(lot, stage.heights.get(id) ?? 5);
        labels.put(
          (house.state === 'site' ? '开工 · ' : '盖好 · ') + houseText(house),
          v.x,
          v.y - 17,
          'rgba(60,70,60,.86)',
          { tail: true, size: 12 },
        );
      }
    if (isStreet(layer)) {
      streetInk(ctx, project, data, plots, layer, (id) => stage!.heights.get(id) ?? 5, labels);
      return;
    }
    mapInk(
      ctx,
      project,
      labels,
      plan,
      data.map,
      busLines(data, ways),
      layer === 'roads' ? slowStreets(data, ways) : [],
      plots,
      layer,
      scale,
      !selected && (labelled || scale < 2.1),
    );
    if (layer !== 'streets') return;
    parcelInk(ctx, project, labels, plots, data, simulated);
    const fair = data.marketDay;
    if (fair?.isMarketDay)
      for (const id of fair.marketPlaces) {
        const site = plots.find((p) => p.site.locationId === id)?.site;
        if (site)
          pin(
            { kind: 'site', id: site.id },
            'fresh',
            `集市 · ${fair.stallPlaces?.filter((x) => x === id).length ?? 0} 摊`,
          );
      }
    // Close enough to tell people apart, everyone of the record on the street has a name.
    const heard = new Set(bubbles.map((b) => b.said.resident));
    if (scale > 5.5)
      for (const [id, p] of people)
        if (!p.bus && !heard.has(id)) pin({ kind: 'person', id }, 'plain');
    const riders = new Map<string, string[]>();
    for (const [id, p] of people) if (p.bus) riders.set(p.bus, [...(riders.get(p.bus) ?? []), id]);
    for (const ids of riders.values())
      pin({ kind: 'person', id: ids[0]! }, 'plain', `公交 · ${ids.length} 人`);
    if (labelled || scale > 3.4)
      for (const { site } of plots)
        if (labelled || site.firms.some((f) => f.status === 'active') || scale > 6)
          pin({ kind: 'site', id: site.id }, 'plain');
    purse.draw(ctx, scale, performance.now(), head, bubbles);
  }

  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  let last = performance.now(),
    handle = 0;
  function tick(now: number) {
    handle = requestAnimationFrame(tick);
    const dt = Math.min(1, (now - last) / 1000);
    last = now;
    if (!stage || !data) return;
    if (follow && selected?.kind === 'person') {
      const p = anchor(selected);
      if (p) Object.assign(goal, { x: p.x, z: p.z });
    }
    const ease = reduce.matches ? 1 : 1 - Math.exp(-dt * 7);
    const { centre } = stage;
    stage.centre = {
      x: centre.x + (goal.x - centre.x) * ease,
      z: centre.z + (goal.z - centre.z) * ease,
    };
    stage.distance *= (goal.distance / stage.distance) ** ease;
    stage.yaw += (0.5 + (turn * Math.PI) / 2 - stage.yaw) * ease;
    const wide = width > 840;
    const aside = (selected || paper) && wide ? 0.5 - 165 / width : 0.5,
      up = !wide && (selected || paper) ? 0.28 : 0.52;
    stage.aim = {
      x: stage.aim.x + (aside - stage.aim.x) * ease,
      y: stage.aim.y + (up - stage.aim.y) * ease,
    };
    lights();
    stage.draw(
      simulated,
      reduce.matches ? 0 : dt,
      people,
      selected?.kind === 'person' ? selected.id : undefined,
    );
    annotate();
    // For whoever measures a frame from outside.
    canvas.dataset.frame = JSON.stringify(stage.stats());
  }
  handle = requestAnimationFrame(tick);

  function resize() {
    width = Math.max(1, canvas.clientWidth);
    height = Math.max(1, canvas.clientHeight);
    stage?.resize(width, height);
    const ratio = Math.min(window.devicePixelRatio, 2);
    overlay.width = width * ratio;
    overlay.height = height * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);

  function whole() {
    if (!stage || !plan) return;
    // All of the town's streets, both banks of the river where both are built.
    const built = plan.streets.filter((s) => s.kind !== 'rural').flatMap((s) => s.line.points);
    const [xs, zs] = [built.map((p) => p.x), built.map((p) => p.z)];
    const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
    Object.assign(goal, {
      x: (x0 + x1) / 2,
      z: (z0 + z1) / 2 + (z1 - z0) * 0.03,
      distance: stage.fit((x1 - x0) * 1.3, (z1 - z0) * 1.65),
    });
    turn = Math.round(turn / 4) * 4;
  }
  function downtown() {
    if (!stage || !plan) return;
    Object.assign(goal, { x: plan.square.x, z: plan.square.z + 22, distance: stage.fit(235, 170) });
  }

  type Found = { s: { kind: 'person' | 'site'; id: string } } | { scenery: Scenery['what'] };
  function pick(x: number, y: number): Found | undefined {
    const said = bubbles.find(
      (b) => Math.abs(x - b.x) < b.w / 2 && Math.abs(y - b.y) < b.h / 2,
    )?.said;
    if (said) return { scenery: said };
    const pinned = pins.find((p) => Math.abs(x - p.x) < p.w / 2 && Math.abs(y - p.y) < p.h / 2);
    if (pinned) return { s: pinned.s as { kind: 'person' | 'site'; id: string } };
    if (!stage || !plan) return undefined;
    let best = Math.max(9, stage.scale * 1.1),
      person = '';
    for (const [id, p] of people) {
      const v = stage.project(p, 1),
        d = Math.hypot(x - v.x, y - v.y);
      if (d < best) {
        best = d;
        person = id;
      }
    }
    if (person) return { s: { kind: 'person', id: person } };
    const trip = stage.movers.hit(stage.floor(x, y));
    if (trip) return { scenery: { trip } };
    const lot = stage.hit(x, y);
    if (lot) {
      const house = houses.get(lot.id);
      if (house) return { scenery: { house } };
      const plot = plots.find((p) => p.lot === lot);
      if (plot) return { s: { kind: 'site', id: plot.site.id } };
      if (lot.id.startsWith('parcel:') && (granted(lot) || !standing(lot).building))
        return { s: { kind: 'site', id: lot.id } };
      return { scenery: '楼' };
    }
    const floor = stage.floor(x, y);
    const scenery = stage.scenery(floor);
    return scenery === undefined ? undefined : { scenery };
  }

  const events = new AbortController(),
    options = { signal: events.signal };
  let drag: { x: number; y: number; moved: boolean } | undefined;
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
        const found = pick(e.offsetX, e.offsetY);
        hover = found && 's' in found ? found.s : null;
        canvas.style.cursor =
          hover || (found && 'scenery' in found && typeof found.scenery !== 'string')
            ? 'pointer'
            : 'grab';
        return;
      }
      if (!drag.moved && Math.hypot(e.offsetX - drag.x, e.offsetY - drag.y) < 4) return;
      if (!drag.moved) {
        detach();
        onScenery(null);
      }
      if (stage) {
        const a = stage.floor(drag.x, drag.y),
          b = stage.floor(e.offsetX, e.offsetY);
        goal.x += a.x - b.x;
        goal.z += a.z - b.z;
        stage.centre = { x: stage.centre.x + a.x - b.x, z: stage.centre.z + a.z - b.z };
        const r = 700;
        goal.x = Math.max(-r, Math.min(r, goal.x));
        goal.z = Math.max(-r, Math.min(r, goal.z));
      }
      drag = { x: e.offsetX, y: e.offsetY, moved: true };
      hover = null;
    },
    options,
  );
  canvas.addEventListener(
    'pointerup',
    (e) => {
      if (drag && !drag.moved) {
        const found = pick(e.offsetX, e.offsetY);
        if (found && 'scenery' in found) {
          if (typeof found.scenery === 'string') onSelect(null);
          onScenery({ what: found.scenery, x: e.offsetX, y: e.offsetY });
        } else {
          onScenery(null);
          onSelect(
            found?.s.id.startsWith('parcel:')
              ? { kind: 'parcel', id: found.s.id.slice(7) }
              : (found?.s ?? null),
          );
        }
      }
      drag = undefined;
    },
    options,
  );
  canvas.addEventListener('pointercancel', () => (drag = undefined), options);
  canvas.addEventListener('pointerleave', () => (hover = null), options);
  function magnify(factor: number, x?: number, y?: number) {
    const before = goal.distance;
    goal.distance = Math.min(furthest, Math.max(nearest, goal.distance / factor));
    if (x === undefined || y === undefined || !stage) return;
    // What is under the pointer stays under it.
    const p = stage.floor(x, y),
      k = 1 - goal.distance / before;
    goal.x += (p.x - goal.x) * k;
    goal.z += (p.z - goal.z) * k;
  }
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      onScenery(null);
      magnify(Math.exp(-e.deltaY * 0.0014), e.offsetX, e.offsetY);
    },
    { ...options, passive: false },
  );

  let signature = '';
  return {
    update(
      next: TownAtlas,
      target: Selection | null,
      following: boolean,
      chronicle: Chronicle,
      reading: boolean,
      shown: Layer,
    ) {
      news = chronicle;
      layer = shown;
      paper = reading;
      const changed = selected?.id !== target?.id || selected?.kind !== target?.kind;
      const before = data;
      data = next;
      follow = following;
      if (next !== before && next.map) {
        const initial = !stage;
        const ordinary = next.settlement?.houses ?? [];
        const known = houses;
        houses = new Map(ordinary.map((house) => ['house:' + house.id, house]));
        let moved = false;
        // A new stretch of road is a new plan of the town; houses come and go on the one there is.
        if (!plan || !stage || !ways || roads !== next.map.roadSegments.length) {
          roads = next.map.roadSegments.length;
          plan = townPlan(next.map, town);
          plan.settle(ordinary);
          moved = true;
          ways = waysOf(plan, next.map);
          stage = new Stage(
            canvas,
            plan,
            next.map.transitLines.flatMap((line) => line.stops),
            stage,
          );
          resize();
        } else moved = plan.settle(ordinary);
        simulated = next.at;
        // From frame to frame every sum shows once; after a jump, those of the last minutes.
        const onward = before && next.commit > before.commit && next.at - before.at < 20 * 60_000;
        purse.turn(next.lately.payments, onward ? before.commit : undefined);
        plots = plotsOf(plan, next.sites);
        occupied.clear();
        for (const p of next.people)
          if (!p.journey) {
            const had = occupied.get(p.locationId) ?? { here: 0, awake: 0 };
            had.here++;
            if (p.activity.stage !== 'sleeping') had.awake++;
            occupied.set(p.locationId, had);
          }
        const key = JSON.stringify(
          plots.map((p) => [
            p.site.id,
            p.lot.id,
            buildingOfSite(style(), p.site).id,
            p.site.building?.status,
          ]),
        );
        const changes = next.keyframes.at(-1)?.changes ?? [];
        const later = !!before && next.commit > before.commit;
        const arriving = later && changes.length > 0;
        // What was begun or finished since the frame before, the first few of them named.
        const begun = later
          ? [...houses].flatMap(([id, { state }]) =>
              state !== 'empty' && known.get(id)?.state !== state ? [id] : [],
            )
          : [];
        if (later && known.size) raised = { since: performance.now(), ids: begun.slice(0, 12) };
        if (moved || key !== signature) {
          signature = key;
          stage.build(
            standing,
            new Set(
              reduce.matches || begun.length > 40
                ? []
                : [...begun, ...(arriving ? changes.flatMap((c) => lotOf(c.id)?.id ?? []) : [])],
            ),
          );
          lights(true);
        }
        notices = arriving ? { since: performance.now(), list: changes } : undefined;
        stage.movers.take(next.traffic, next.at, ways, houses);
        where = whereabouts(plan, ways, next.people);
        people = where.at(simulated);
        if (initial) {
          downtown();
          // With talk not far from the square, that is where one looks first.
          const { square } = plan;
          const far = (p: P) => Math.hypot(p.x - square.x, p.z - square.z);
          const talk = next.lately.sayings
            .flatMap(({ resident }) => people.get(resident) ?? where?.indoors.get(resident) ?? [])
            .sort((a, b) => far(a) - far(b))[0];
          if (talk) Object.assign(goal, { x: talk.x, z: talk.z });
          stage.centre = { x: goal.x, z: goal.z };
          stage.distance = goal.distance;
        }
      }
      selected = target;
      if (changed) {
        hover = null;
        const s = onMap(target);
        const lot = s?.kind === 'site' ? lotOf(s.id) : undefined;
        stage?.outline(lot);
        const point = s && anchor(s);
        if (point && stage) {
          Object.assign(goal, { x: point.x, z: point.z });
          const room = lot ?? (s.kind === 'person' ? where?.indoors.get(s.id) : undefined);
          goal.distance = Math.min(
            goal.distance,
            stage.fit(room ? Math.max(62, room.w * 3) : 46, 40),
          );
        }
      }
    },
    sample(at: number) {
      if (!data) return;
      simulated = at;
      if (where?.trips.size) people = where.at(at);
    },
    command(action: CameraAction) {
      if (action === 'reset') {
        whole();
        detach();
      }
      if (action === 'core') {
        downtown();
        detach();
      }
      if (action === 'rotate') turn++;
      if (action === 'in') magnify(1.5);
      if (action === 'out') magnify(1 / 1.5);
      if (action === 'labels') labelled = !labelled;
    },
    dispose() {
      events.abort();
      observer.disconnect();
      cancelAnimationFrame(handle);
      stage?.dispose();
    },
  };
}
