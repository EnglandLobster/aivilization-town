import { describe, expect, test, vi } from 'vitest';
import { Box3, Raycaster, Vector3, InstancedMesh, ShaderMaterial } from 'three';
import type { AtlasFirm, AtlasSite, TownAtlas } from '@aivilization/observability';
import { trafficPlan, streetPath, journeyFraction } from '../client/society/atlas/travel';
import { winterLight } from '../client/society/atlas/daylight';
import { catchUp, playbackTime, skippedMoments } from '../client/society/atlas/playback';
import { villagers } from '../client/society/atlas/scenery';
import { layout, riverX } from '../client/society/atlas/layout';
import { buildingModel, buildSite } from '../client/society/atlas/models';
import { parseAtlas } from '../client/society/atlas/source';
import { Miniatures } from '../client/society/atlas/geometry';

function site(slot: number): AtlasSite {
  const locationId = slot === 1 ? 'county-office' : 'lot-' + slot;
  return {
    slot,
    id: 'place:' + locationId,
    locationId,
    name: locationId,
    kind: 'production',
    firms: [],
  };
}

describe('winter town map', () => {
  test('growth, earlier demolition and rewind leave occupied lots in place and the river clear', () => {
    const town = Array.from({ length: 250 }, (_, i) => site(i));
    const founding = town.slice(0, 45).map((s) => s.locationId!);
    const all = layout(town, founding);
    const before = layout(town.slice(0, 45), founding);
    expect(all.slice(0, 45)).toEqual(before);
    expect(
      layout(
        town.filter((s) => s.slot !== 1),
        founding,
      ),
    ).toEqual(all.filter((p) => p.site.slot !== 1));
    expect(new Set(all.map((p) => [p.x, p.z].join(','))).size).toBe(town.length);
    for (const p of all) expect(Math.abs(p.x - riverX)).toBeGreaterThanOrEqual(4);
  });
  test('shared-address firms do not duplicate residents, and a person only follows a recorded move', () => {
    const origin = site(1),
      destination = site(2);
    const plots = layout([origin, destination, { ...origin, id: 'firm:new', slot: 3 }], []);
    const people: TownAtlas['people'] = Array.from({ length: 40 }, (_, i) => ({
      residentId: 'p' + i,
      category: 'resident',
      locationId: origin.locationId!,
      activity: { stage: 'idle', since: 0 },
    }));
    const plan = trafficPlan(plots, people);
    expect(plan.indoors.size).toBe(40);
    expect(plan.at(300).size).toBe(0);
    expect(plan.indoors.get('p0')).toBe(plots[0]);
    const moved = trafficPlan(plots, [{ ...people[0]!, locationId: destination.locationId! }]);
    expect(moved.indoors.get('p0')).toBe(plots[1]);
    expect(trafficPlan(plots, [{ ...people[0]!, locationId: 'unknown' }]).indoors.size).toBe(0);
  });
  test('roads visit the recorded stops, cross only on a bridge, and never cut corners through a building', () => {
    const path = streetPath(
      [
        { x: 0, z: 0 },
        { x: 10, z: 10 },
        { x: 38, z: 0 },
      ],
      [-5, 15],
    )!;
    expect(path.points).toContainEqual({ x: 10, z: 14.32 });
    expect(path.points.at(-1)).toEqual({ x: 38, z: 2.65 });
    let crossings = 0;
    path.points.slice(1).forEach((b, index) => {
      const a = path.points[index]!;
      expect(a.x === b.x || a.z === b.z).toBe(true);
      if ((a.x - riverX) * (b.x - riverX) < 0) {
        expect([-5, 15]).toContain(a.z);
        crossings++;
      }
    });
    expect(crossings).toBe(1);
    expect(
      streetPath(
        [
          { x: 0, z: 0 },
          { x: 38, z: 0 },
        ],
        [],
      ),
    ).toBeUndefined();
  });
  test('walking is reversible, arrival time does not assert presence and riders share a bus', () => {
    const plots = layout([site(2), site(3)], []);
    const [from, to] = plots.map((p) => p.site.locationId!) as [string, string];
    const journey = {
      from,
      to,
      via: [from, to],
      mode: 'walk' as const,
      departedAt: 100,
      arrivesAt: 500,
    };
    const walker = {
      residentId: 'p',
      category: 'resident' as const,
      locationId: from,
      activity: { stage: 'walking' as const, since: 100 },
      journey,
    };
    const route = trafficPlan(plots, [walker]);
    const half = route.at(300);
    expect(journeyFraction(journey, 300)).toBe(0.5);
    expect(half.get('p')).not.toEqual(route.at(100).get('p'));
    expect(route.at(550)).toEqual(route.at(500));
    expect(route.indoors.size).toBe(0);
    expect(half).toEqual(route.at(300));
    const bus = trafficPlan(
      plots,
      ['a', 'b'].map((residentId) => ({
        ...walker,
        residentId,
        journey: { ...journey, mode: 'ride' as const },
      })),
    );
    const riders = bus.at(300);
    expect(riders.get('a')?.bus).toBeTruthy();
    expect(riders.get('a')).toEqual(riders.get('b'));
    const coach = villagers(riders);
    const single = villagers(new Map([['a', riders.get('a')!]]));
    try {
      const counts = (m: typeof coach) =>
        m.group.children.map((mesh) => (mesh instanceof InstancedMesh ? mesh.count : 0));
      expect(counts(coach)).toEqual(counts(single));
    } finally {
      coach.dispose();
      single.dispose();
    }
  });
  test('winter light varies continuously and repeats with the simulation calendar', () => {
    const hour = 3600000;
    expect(winterLight(0).lamps).toBe(1);
    expect(winterLight(10 * hour).lamps).toBe(0);
    expect(winterLight(17.25 * hour).lamps).toBeGreaterThan(0);
    expect(winterLight(17.25 * hour).lamps).toBeLessThan(1);
    expect(winterLight(17.25 * hour)).toEqual(winterLight(41.25 * hour));
    expect(winterLight(7 * hour).day).toBeGreaterThan(winterLight(6 * hour).day);
  });
  test('live catch-up preserves same-time movement and growth in commit order', async () => {
    const frame: TownAtlas = {
      schema: 'town-atlas-v1',
      commit: 12,
      at: 300,
      foundingLocations: [],
      sites: [],
      people: [],
      overview: {
        population: { residents: 0, visitors: 0 },
        enterprises: { open: 0, founded: 0, closed: 0, bankrupt: 0 },
        currency: '元',
        moneySupply: 0,
        trades: { total: 0, insideTown: 0 },
        speech: { inPerson: 0, directMessages: 0 },
      },
      keyframes: [
        { commit: 0, at: 0 },
        { commit: 4, at: 100, departures: ['p'] },
        { commit: 5, at: 100, changes: [{ kind: 'resident', id: 'p2', name: 'x' }] },
        { commit: 7, at: 100, arrivals: ['p'] },
        { commit: 10, at: 200 },
        { commit: 12, at: 300 },
      ],
    };
    const through = (commit: number) => {
      const keyframes = frame.keyframes.filter((k) => k.commit <= commit);
      return { ...frame, keyframes, commit, at: keyframes.at(-1)!.at };
    };
    const abort = new AbortController();
    const presented: number[] = [];
    vi.useFakeTimers();
    try {
      const run = catchUp(
        through(0),
        frame,
        abort.signal,
        (c) => Promise.resolve(through(c)),
        (f) => presented.push(f.commit),
      );
      await vi.runAllTimersAsync();
      await run;
      expect(presented).toEqual([4, 5, 7, 12]);
      const cancelled = catchUp(
        through(0),
        frame,
        abort.signal,
        (c) => Promise.resolve(through(c)),
        (f) => presented.push(f.commit),
      );
      abort.abort();
      await cancelled;
      expect(presented).toEqual([4, 5, 7, 12]);
    } finally {
      vi.useRealTimers();
    }
    expect(skippedMoments(frame, 3).map((k) => k.commit)).toEqual([4, 5, 7]);
    expect(skippedMoments(frame, 5).map((k) => k.commit)).toEqual([7]);
    expect(playbackTime(frame, { commit: 13, at: 900 }, 0.25)).toBe(450);
    expect(playbackTime(frame, { commit: 13, at: 300 }, 0.75)).toBe(300);
  });
  test('opening animation restores exact bind poses and leaves other addresses untouched', () => {
    const m = new Miniatures();
    try {
      for (const id of ['a', 'b']) {
        m.at(0, 0, id);
        m.box('red', 0, 2, 0, 1, 4, 1);
      }
      const mesh = m.build().children[0]!;
      expect(mesh).toBeInstanceOf(InstancedMesh);
      if (!(mesh instanceof InstancedMesh)) return;
      const before = Array.from(mesh.instanceMatrix.array);
      const lift = m.reveal(new Set(['b']));
      lift(0.3);
      expect(Array.from(mesh.instanceMatrix.array).slice(0, 16)).toEqual(before.slice(0, 16));
      expect(Array.from(mesh.instanceMatrix.array)).not.toEqual(before);
      lift(1);
      expect(Array.from(mesh.instanceMatrix.array)).toEqual(before);
    } finally {
      m.dispose();
    }
  });
  test('county lots have individual models inside their plots, including all eight homes', () => {
    // The two older archives predate the fishpond and woodlot.
    const names = [
      'appliance',
      'barber',
      'brickworks',
      'carpentry',
      'cement',
      'clinic',
      'clothing',
      'furniture',
      'garment',
      'gate',
      'grocery',
      'gym',
      'hardware',
      'inn',
      'market',
      'middle',
      'mill',
      'noodle-shop',
      'office',
      'oil-press',
      'power',
      'repair',
      'restaurant',
      'school',
      'slaughter',
      'supermarket',
      'tavern',
      'teahouse',
      'textile',
      'tofu',
      'transport',
      'vocational',
      'warehouse',
      ...Array.from({ length: 8 }, (_, i) => 'home-' + (i + 1)),
    ];
    for (const extra of [[], ['fishpond', 'woodlot']]) {
      const founding = [...names, ...extra]
        .map((n) => 'county-' + n)
        .concat('farm-fields')
        .sort();
      const places: AtlasSite[] = founding.map((locationId, slot) => ({
        ...site(slot),
        id: 'place:' + locationId,
        locationId,
      }));
      places.push({
        id: 'institution:bank',
        kind: 'bank',
        name: '银行',
        firms: [],
        slot: places.length,
        bankBalance: 0,
      });
      const models = places.map((p) => buildingModel(p));
      expect(new Set(models).size).toBe(places.length);
      const all = layout([...places, site(66)], founding);
      expect(new Set(all.map((p) => [p.x, p.z].join('/'))).size).toBe(all.length);
      expect(layout(places.slice(1), founding)).toEqual(all.slice(1, -1));
      for (const place of places) {
        const parts = new Miniatures();
        try {
          const height = buildSite(parts, place);
          const { min, max } = new Box3().setFromObject(parts.build());
          expect.soft(max.y, place.id).toBeGreaterThan(2);
          expect.soft(max.y, place.id).toBeLessThanOrEqual(height + 0.1);
          expect.soft(Math.max(max.x, max.z, -min.x, -min.z), place.id).toBeLessThan(4.5);
        } finally {
          parts.dispose();
        }
      }
    }
  });

  test('new shops use production, descriptive signs and industry even at a shared address', () => {
    const firm: AtlasFirm = {
      id: 'new',
      name: '新店',
      owner: 'a',
      occupation: '店员',
      status: 'active',
      employees: [],
      inventory: {},
      cash: 0,
      sales: 0,
      purchases: 0,
      foundedAt: 1,
    };
    const model = (info: Partial<AtlasFirm>) =>
      buildingModel({
        ...site(1),
        id: 'firm:new',
        name: info.name ?? firm.name,
        firms: [{ ...firm, ...info }],
      });
    const existing = (key: string) => buildingModel({ ...site(2), id: 'place:county-' + key });
    expect(model({ productionRecipeId: 'make-tofu', name: '老街面馆' })).toBe(existing('tofu'));
    expect(model({ productionRecipeId: 'mill-rice' })).toBe(existing('mill'));
    expect(model({ productionRecipeId: 'log-timber' })).toBe(existing('woodlot'));
    expect(model({ industryTag: 'logistics' })).toBe(existing('transport'));
    expect(model({ industryTag: 'retail', name: '星星超市' })).toBe(existing('supermarket'));
    expect(model({ occupation: '茶馆老板' })).toBe(existing('teahouse'));
  });

  test('snow reflections and halos share one pass and never obscure the picked address', () => {
    const parts = new Miniatures();
    try {
      parts.at(7, 3, 'shop');
      parts.part('pane', '#ffda88', 0, 1, 0, 1, 1, 0.1);
      parts.pool(0, 1, 4, 4);
      parts.glow(0, 1, 0.4, 3);
      parts.build();
      parts.lights.mount(parts.group);
      const layers = parts.group.children.filter(
        (child) => child instanceof InstancedMesh && child.material instanceof ShaderMaterial,
      );
      expect(layers).toHaveLength(1);
      expect(layers[0]).toMatchObject({
        count: 2,
        material: { transparent: true, depthWrite: false },
      });
      const ray = new Raycaster(new Vector3(7.1, 1.1, 9), new Vector3(0, 0, -1));
      const hits = ray.intersectObject(parts.group);
      expect(hits).toHaveLength(1);
      expect(parts.pick(hits[0]!.object, hits[0]!.instanceId)).toBe('shop');
    } finally {
      parts.dispose();
    }
  });

  test('a model override affects a single address', () => {
    const parts = new Miniatures();
    try {
      const only = new Map([[site(2).id, () => 123]]);
      expect(buildSite(parts, site(2), only)).toBe(123);
      expect(buildSite(parts, site(3), only)).not.toBe(123);
    } finally {
      parts.dispose();
    }
  });
});

test('refuses mismatched commits and resident words without attribution', () => {
  const frame = {
    schema: 'town-atlas-v1',
    at: 0,
    commit: 1,
    overview: { trades: {}, enterprises: {} },
    people: [],
    sites: [],
    foundingLocations: [],
    keyframes: [{ commit: 1, at: 0 }],
  };
  expect(parseAtlas(frame, 1)).toEqual(frame);
  expect(() => parseAtlas(frame, 0)).toThrow();
  expect(() =>
    parseAtlas(
      { ...frame, resident: { residentId: 'p', day: { quotes: [{ authorId: 'p', text: 'hi' }] } } },
      1,
      'p',
    ),
  ).toThrow('resident-card:quote');
});

test('scaffolding, a home and a commercial frontage have distinct silhouettes within one lot', () => {
  const bounds = (status: string, use: string) => {
    const parts = new Miniatures();
    try {
      const height = buildSite(parts, {
        ...site(65),
        building: { id: 'recent', status, uses: [use], area: 80, floors: 1 },
      });
      const { min, max } = new Box3().setFromObject(parts.build());
      expect(Math.max(max.x, max.z, -min.x, -min.z)).toBeLessThan(4.5);
      expect(max.y).toBeLessThanOrEqual(height + 0.1);
      return max.y;
    } finally {
      parts.dispose();
    }
  };
  const home = bounds('completed', 'residential');
  const shop = bounds('completed', 'commercial');
  const frame = bounds('under-construction', 'commercial');
  expect(new Set([home, shop, frame]).size).toBe(3);
});
