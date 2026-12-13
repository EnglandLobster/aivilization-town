import { describe, expect, test } from 'vitest';
import { Box3, Raycaster, Vector3, InstancedMesh, ShaderMaterial } from 'three';
import type { AtlasFirm, AtlasSite, TownAtlas } from '@aivilization/observability';
import { layout, residentsAround, riverX } from '../client/society/atlas/layout';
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
    const markers = residentsAround(plots, people);
    expect(markers.size).toBe(40);
    expect(markers.get('p0')?.x).toBe(plots[0]?.x);
    const moved = residentsAround(plots, [{ ...people[0]!, locationId: destination.locationId! }]);
    expect(moved.get('p0')).not.toEqual(markers.get('p0'));
    expect(residentsAround(plots, [{ ...people[0]!, locationId: 'unknown' }]).size).toBe(0);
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
