import { describe, expect, test } from 'vitest';
import type { AtlasSite, TownAtlas } from '@aivilization/observability';
import { layout, residentsAround, riverX } from '../client/society/atlas/layout';
import { buildSite } from '../client/society/atlas/models';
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
