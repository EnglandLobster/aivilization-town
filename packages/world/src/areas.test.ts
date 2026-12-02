import { asAgentId, asLocationId, type LocationId } from '@aivilization/sim-core';
import { describe, expect, test } from 'vitest';

import {
  asAreaId,
  assertWorldAreas,
  listAreaAncestors,
  listLocationIdsInArea,
  resolveLocationAreaId,
  resolveRootAreaId,
  type AreaId,
  type WorldAreaState,
} from './areas';
import { createWorldProjection, normalizeLegacyWorldProjectionSnapshot } from './projection';
import type { WorldLocationState, WorldProjection } from './projection';

const area = (areaId: string, parentAreaId: string | null): WorldAreaState => ({
  areaId: asAreaId(areaId),
  name: `Area ${areaId}`,
  kind: parentAreaId === null ? 'city' : 'district',
  parentAreaId: parentAreaId === null ? null : asAreaId(parentAreaId),
});

const place = (locationId: string, areaId?: string): WorldLocationState => ({
  locationId: asLocationId(locationId),
  name: `Place ${locationId}`,
  kind: 'social',
  activityAffinities: [],
  capacity: null,
  ...(areaId === undefined ? {} : { areaId: asAreaId(areaId) }),
});

const byId = <T extends { readonly areaId: AreaId } | { readonly locationId: LocationId }>(
  entries: readonly T[],
): Record<string, T> =>
  Object.fromEntries(
    entries.map((entry) => ['locationId' in entry ? entry.locationId : entry.areaId, entry]),
  );

// city ── north ── harbour
//      └─ south
const AREAS = [
  area('city', null),
  area('north', 'city'),
  area('south', 'city'),
  area('harbour', 'north'),
];
const LOCATIONS = [
  place('pier', 'harbour'),
  place('hall'),
  place('market', 'south'),
  place('school', 'north'),
  place('dock', 'harbour'),
];

describe('assertWorldAreas', () => {
  test('accepts the implicit root and a single rooted tree', () => {
    expect(() => assertWorldAreas(undefined, byId([place('hall')]))).not.toThrow();
    expect(() => assertWorldAreas(byId(AREAS), byId(LOCATIONS))).not.toThrow();
  });

  test.each([
    ['no root', [], 'exactly one root'],
    ['two roots', [area('a', null), area('b', null)], 'more than one root'],
    ['an unknown parent', [area('a', null), area('b', 'ghost')], 'parent ghost is not declared'],
    ['a self parent', [area('a', null), area('b', 'b')], 'parent cycle'],
    [
      'a detached cycle',
      [area('a', null), area('b', 'c'), area('c', 'd'), area('d', 'b')],
      'parent cycle',
    ],
    ['an empty kind', [{ ...area('a', null), kind: '' }], 'non-empty id, name and kind'],
  ] as const)('rejects %s', (_label, areas, message) => {
    expect(() => assertWorldAreas(byId(areas), {})).toThrow(message);
  });

  test('rejects a record key that differs from the area id', () => {
    expect(() => assertWorldAreas({ other: area('a', null) }, {})).toThrow('different id');
  });

  test('rejects location areas that are not declared', () => {
    expect(() => assertWorldAreas(byId(AREAS), byId([place('x', 'ghost')]))).toThrow(
      'area ghost is not declared',
    );
    expect(() => assertWorldAreas(undefined, byId([place('x', 'city')]))).toThrow(
      'area city is not declared',
    );
  });
});

describe('area helpers', () => {
  const world = { areas: byId(AREAS), locations: byId(LOCATIONS) };

  test('resolve the root and the ancestors of an area', () => {
    expect(resolveRootAreaId(undefined)).toBeNull();
    expect(resolveRootAreaId(world.areas)).toBe('city');
    expect(listAreaAncestors(world.areas, asAreaId('harbour'))).toEqual(['north', 'city']);
    expect(listAreaAncestors(world.areas, asAreaId('city'))).toEqual([]);
    expect(() => listAreaAncestors(world.areas, asAreaId('ghost'))).toThrow('unknown area');
  });

  test('resolve the area of a location, defaulting to the root', () => {
    expect(resolveLocationAreaId(world, asLocationId('pier'))).toBe('harbour');
    expect(resolveLocationAreaId(world, asLocationId('hall'))).toBe('city');
    expect(resolveLocationAreaId({ locations: world.locations }, asLocationId('hall'))).toBeNull();
    expect(() => resolveLocationAreaId(world, asLocationId('ghost'))).toThrow('unknown location');
  });

  test('list the locations of an area subtree in projection order', () => {
    expect(listLocationIdsInArea(world, asAreaId('harbour'))).toEqual(['pier', 'dock']);
    expect(listLocationIdsInArea(world, asAreaId('north'))).toEqual(['pier', 'school', 'dock']);
    expect(listLocationIdsInArea(world, asAreaId('south'))).toEqual(['market']);
    expect(listLocationIdsInArea(world, asAreaId('city'))).toEqual([
      'pier',
      'hall',
      'market',
      'school',
      'dock',
    ]);
    expect(() => listLocationIdsInArea(world, asAreaId('ghost'))).toThrow('unknown area');
    expect(() => listLocationIdsInArea({ locations: world.locations }, asAreaId('city'))).toThrow(
      'declares no areas',
    );
  });
});

describe('areas on the world projection', () => {
  const agent = {
    agentId: asAgentId('agent-1'),
    locationId: asLocationId('pier'),
    physiology: { energy: 100, satiety: 100, health: 100 },
    educationScore: 0,
    balance: 0,
    residentialTier: 1,
    job: null,
    inventory: {},
  };

  test('omitting areas writes no area key', () => {
    const projection = createWorldProjection({ agents: [agent], locations: [place('pier')] });
    expect(Object.hasOwn(projection, 'areas')).toBe(false);
    expect(JSON.stringify(projection)).not.toContain('area');
  });

  test('declared areas round-trip through snapshot hydration', () => {
    const projection = createWorldProjection({
      agents: [agent],
      areas: AREAS,
      locations: LOCATIONS,
    });
    expect(projection.areas).toEqual(byId(AREAS));
    expect(projection.locations['pier']?.areaId).toBe('harbour');
    const bytes = JSON.stringify(projection);
    const hydrated = normalizeLegacyWorldProjectionSnapshot(JSON.parse(bytes) as WorldProjection);
    expect(JSON.stringify(hydrated)).toBe(bytes);
  });

  test('construction and hydration reject invalid area trees', () => {
    expect(() =>
      createWorldProjection({ agents: [], areas: [area('a', null), area('a', null)] }),
    ).toThrow('duplicate area id a');
    expect(() => createWorldProjection({ agents: [], areas: [] })).toThrow('exactly one root');
    expect(() => createWorldProjection({ agents: [], locations: [place('x', 'ghost')] })).toThrow(
      'area ghost is not declared',
    );
    const projection = createWorldProjection({ agents: [], areas: AREAS, locations: LOCATIONS });
    expect(() =>
      normalizeLegacyWorldProjectionSnapshot({
        ...projection,
        areas: { ...projection.areas, city: { ...area('city', 'south') } },
      }),
    ).toThrow();
  });
});
