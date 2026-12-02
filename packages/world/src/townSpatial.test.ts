import { createHash } from 'node:crypto';
import { canonicalJson } from '@aivilization/sim-core';
import { TOWN_DEFINITION_V0, townLocations } from '@aivilization/content';
import { describe, expect, test } from 'vitest';
import {
  allocateFoundingResidents,
  assertSpatialTerms,
  createTownDistrictLocations,
  foundTownLayout,
  minimumTownSettlements,
  townDistrict,
  townDistrictLocationId,
  type ExplicitAreasSpatial,
  type ReplicatedDistrictsSpatial,
  type TownPlace,
} from './index';

const V0 = TOWN_DEFINITION_V0.spatial as ReplicatedDistrictsSpatial;
const districtOf = (id: string) => Number(/-d(\d+)$/.exec(id)?.[1] ?? 1);
const pin = (value: unknown) => createHash('sha256').update(canonicalJson(value)).digest('hex');
const layoutOf = (residents: number, districts?: number) =>
  foundTownLayout(V0, { residents, ...(districts === undefined ? {} : { districts }) });

describe('replicated districts (the v0 town, town-districts-v1)', () => {
  test('founding outputs are the v0 generator outputs (pins moved from content)', () => {
    // Moved with their values from packages/content/src/v0TablePins.test.ts (`DERIVED`) when the
    // district generator moved out of content.
    expect({
      townDistrict1: pin(townDistrict(V0, 1)),
      townDistrict2: pin(townDistrict(V0, 2)),
      locations1: pin(createTownDistrictLocations(V0, 1)),
      locations3: pin(createTownDistrictLocations(V0, 3)),
      locations3Capacity12: pin(createTownDistrictLocations(V0, 3, 12)),
      transitStops3: pin(layoutOf(1, 3).settlements.map((s) => s.gatewayLocationId)),
      allocateSettled2: pin(allocateFoundingResidents(layoutOf(2), 2, 'settled')),
      allocateNewcomers90: pin(allocateFoundingResidents(layoutOf(90), 90, 'newcomers')),
    }).toEqual({
      townDistrict1: 'b2d1603b665a06a2c6152e5201a368514316068882802123896edc73addb92e8',
      townDistrict2: '6ddf52dbde82bbd582c4bea7fbe26d7cc5705bbcd903fce521db0c7a987424b3',
      locations1: '94a3adcb7fcbeca2994e283c7b267491884ab21107c00f6f5500b95a69777c0f',
      locations3: 'b8b07c32041312642f50adc8fcdf34c106bdfae2b54ea51d99ae985806c26f60',
      locations3Capacity12: 'f1f2c78541808e6b1674f4752384daf1bcda3986ccec28d4a5b2d116eeaaad78',
      transitStops3: '494f7e5319fdeb14a16b04cae5be39eb33953b017337d63850d599303a6ef190',
      allocateSettled2: '41decdb631382d8c5461679407ba1dd6535dd8c87e50d1eacecf81249a6532da',
      allocateNewcomers90: '2347b30102b3f95e3625d6c88c8bfb949f2c65fcc0f1f20e29f4422167a8c89e',
    });
  });

  test('one district is the small-town map; IDs of later districts carry a sortable suffix', () => {
    expect(() => assertSpatialTerms(V0)).not.toThrow();
    expect(createTownDistrictLocations(V0, 1)).toEqual(townLocations);
    expect(minimumTownSettlements(V0, 1)).toBe(1);
    expect(minimumTownSettlements(V0, 40)).toBe(1);
    expect(minimumTownSettlements(V0, 41)).toBe(2);
    expect(minimumTownSettlements(V0, 300)).toBe(8);
    expect(minimumTownSettlements(V0, 1000)).toBe(25);
    expect(townDistrictLocationId('school', 1)).toBe('school');
    expect(townDistrictLocationId('school', 7)).toBe('school-d07');
    expect(() => townDistrict(V0, 0)).toThrow();
    expect(layoutOf(41).provenance).toEqual({
      townWorld: 'town-districts-v1',
      townDistricts: '2',
    });
    expect(layoutOf(41).areas).toBeUndefined();
  });

  test('every place a mechanic requires, and the arrival square, holds all of a district', () => {
    const required = V0.template.filter(
      (l) =>
        l.kind === 'residence' ||
        l.kind === 'education' ||
        l.kind === 'social' ||
        l.activityAffinities.includes('work'),
    );
    expect(required.map((l) => l.kind).sort()).toEqual([
      'education',
      'production',
      'residence',
      'social',
    ]);
    for (const l of required)
      expect(l.capacity).toBeGreaterThanOrEqual(V0.districts.residentsPerDistrict);
  });

  test('district k depends only on k: a larger town only adds links from later districts', () => {
    const withoutLaterLinks = (locations: readonly TownPlace[], k: number) =>
      locations
        .filter((l) => districtOf(l.locationId) === k)
        .map((l) => ({
          ...l,
          connections: l.connections?.filter((c) => districtOf(c.targetLocationId) <= k),
        }));
    const small = createTownDistrictLocations(V0, 7);
    const large = createTownDistrictLocations(V0, 23);
    for (const k of [1, 2, 6, 7])
      expect(withoutLaterLinks(large, k)).toEqual(withoutLaterLinks(small, k));
    expect(large.slice(0, small.length).map((l) => l.locationId)).toEqual(
      small.map((l) => l.locationId),
    );
  });

  test('the district grid is one reciprocal, connected graph with real travel between districts', () => {
    const locations = createTownDistrictLocations(V0, 23);
    const byId = new Map(locations.map((l) => [l.locationId, l]));
    expect(byId.size).toBe(23 * V0.template.length);
    for (const l of locations)
      for (const c of l.connections ?? []) {
        const back = byId
          .get(c.targetLocationId)
          ?.connections?.find((r) => r.targetLocationId === l.locationId);
        expect(back?.travelDurationSeconds).toBe(c.travelDurationSeconds);
      }
    const reached = new Set([locations[0]!.locationId]);
    for (const id of reached)
      for (const c of byId.get(id)!.connections ?? []) reached.add(c.targetLocationId);
    expect(reached.size).toBe(locations.length);
    const crossings = locations.flatMap((l) =>
      (l.connections ?? []).filter(
        (c) => districtOf(c.targetLocationId) !== districtOf(l.locationId),
      ),
    );
    expect(crossings.length).toBeGreaterThan(0);
    expect(
      crossings.every(
        (c) =>
          c.travelDurationSeconds === V0.districts.linkTravelDurationSeconds &&
          c.targetLocationId.startsWith(V0.districts.gatewayLocationId),
      ),
    ).toBe(true);
  });

  test('residents fill districts in order, live and start in their own district, within capacity', () => {
    const layout = layoutOf(1000);
    const locations = new Map(layout.locations.map((l) => [l.locationId as string, l]));
    for (const initialization of ['settled', 'newcomers'] as const) {
      const placement = allocateFoundingResidents(layout, 1000, initialization);
      const occupancy = new Map<string, number>();
      const homes = new Map<string, number>();
      placement.initialLocationIds.forEach((at, index) => {
        const home = placement.residenceLocationIds[index]!;
        const district = Math.floor(index / V0.districts.residentsPerDistrict) + 1;
        expect(at).not.toBeNull();
        expect(districtOf(at!)).toBe(district);
        expect(districtOf(home)).toBe(district);
        expect(locations.get(home)?.kind).toBe('residence');
        if (initialization === 'newcomers')
          expect(at).toBe(townDistrictLocationId(V0.districts.gatewayLocationId, district));
        occupancy.set(at!, (occupancy.get(at!) ?? 0) + 1);
        homes.set(home, (homes.get(home) ?? 0) + 1);
      });
      for (const [id, n] of [...occupancy, ...homes])
        expect(n).toBeLessThanOrEqual(locations.get(id)!.capacity!);
      expect(homes.size).toBe(25);
    }
    expect(allocateFoundingResidents(layoutOf(8), 8, 'settled').initialLocationIds).toEqual([
      ...V0.template.map((l) => l.locationId),
      'town-square',
    ]);
  });
});

/** A root, two districts, each with a home, a noodle shop, a field and a square. */
const TWO_AREA_LAYOUT: ExplicitAreasSpatial = {
  layout: 'explicit-areas',
  version: 'town-explicit-areas-v1',
  areas: [
    { areaId: 'town', name: '镇', kind: 'town', parentAreaId: null },
    {
      areaId: 'east',
      name: '东街',
      kind: 'street',
      parentAreaId: 'town',
      gatewayLocationId: 'east-square',
    },
    {
      areaId: 'west',
      name: '西村',
      kind: 'village',
      parentAreaId: 'town',
      gatewayLocationId: 'west-square',
    },
  ],
  placeTypes: {
    住宅: { role: 'residence', activityAffinities: ['sleep'] },
    面馆: { role: 'food', activityAffinities: ['eat', 'trade'] },
    农田: { role: 'production', activityAffinities: ['work', 'produce'] },
    广场: { role: 'social', activityAffinities: ['socialize', 'trade'] },
  },
  places: [
    { locationId: 'east-home', name: '东街住宅', type: '住宅', areaId: 'east', capacity: 4 },
    { locationId: 'east-noodles', name: '面馆', type: '面馆', areaId: 'east', capacity: 10 },
    { locationId: 'east-field', name: '东田', type: '农田', areaId: 'east', capacity: 10 },
    { locationId: 'east-square', name: '东街口', type: '广场', areaId: 'east', capacity: 20 },
    { locationId: 'west-home', name: '西村住宅', type: '住宅', areaId: 'west', capacity: 4 },
    { locationId: 'west-noodles', name: '小饭馆', type: '面馆', areaId: 'west', capacity: 10 },
    { locationId: 'west-field', name: '西田', type: '农田', areaId: 'west', capacity: 10 },
    { locationId: 'west-square', name: '西村口', type: '广场', areaId: 'west', capacity: 20 },
  ],
  links: [
    { from: 'east-home', to: 'east-square', travelDurationSeconds: 120 },
    { from: 'east-noodles', to: 'east-square', travelDurationSeconds: 60 },
    { from: 'east-field', to: 'east-square', travelDurationSeconds: 300 },
    { from: 'west-home', to: 'west-square', travelDurationSeconds: 120 },
    { from: 'west-noodles', to: 'west-square', travelDurationSeconds: 60 },
    { from: 'west-field', to: 'west-square', travelDurationSeconds: 300 },
    { from: 'east-square', to: 'west-square', travelDurationSeconds: 1800 },
  ],
};

describe('explicit areas (town-explicit-areas-v1)', () => {
  test('founds the declared places with their roles, areas and reciprocal links', () => {
    expect(() => assertSpatialTerms(TWO_AREA_LAYOUT)).not.toThrow();
    const layout = foundTownLayout(TWO_AREA_LAYOUT, { residents: 6 });
    expect(layout.provenance).toEqual({ townWorld: 'town-explicit-areas-v1' });
    expect(layout.areas?.map((a) => a.areaId)).toEqual(['town', 'east', 'west']);
    const noodles = layout.locations.find((l) => l.locationId === 'east-noodles')!;
    expect(noodles).toMatchObject({ kind: 'food', areaId: 'east', name: '面馆' });
    expect(noodles.connections).toEqual([
      { targetLocationId: 'east-square', travelDurationSeconds: 60 },
    ]);
    expect(
      layout.locations.find((l) => l.locationId === 'west-square')!.connections,
    ).toContainEqual({ targetLocationId: 'east-square', travelDurationSeconds: 1800 });
    expect(
      layout.settlements.map((s) => [s.areaId, s.gatewayLocationId, s.residentCapacity]),
    ).toEqual([
      ['east', 'east-square', 4],
      ['west', 'west-square', 4],
    ]);
    expect(layout.settlements[1]!.localId('source-flour')).toBe('source-flour-west');
    expect(minimumTownSettlements(TWO_AREA_LAYOUT, 3)).toBe(2);
  });

  test('residents fill each area up to its homes; a town larger than its homes is refused', () => {
    const layout = foundTownLayout(TWO_AREA_LAYOUT, { residents: 6 });
    expect(allocateFoundingResidents(layout, 6, 'newcomers')).toEqual({
      initialLocationIds: [
        ...Array<string>(4).fill('east-square'),
        ...Array<string>(2).fill('west-square'),
      ],
      residenceLocationIds: [
        ...Array<string>(4).fill('east-home'),
        ...Array<string>(2).fill('west-home'),
      ],
    });
    expect(() => allocateFoundingResidents(layout, 9, 'settled')).toThrow('town-layout-too-small');
    expect(() => foundTownLayout(TWO_AREA_LAYOUT, { residents: 2, districts: 2 })).toThrow(
      'town-districts-require-replicated-layout',
    );
  });

  test('refuses a layout that is not one tree of typed, linked places with gateways', () => {
    const broken = (change: Partial<ExplicitAreasSpatial>) => () =>
      assertSpatialTerms({ ...TWO_AREA_LAYOUT, ...change });
    expect(
      broken({
        places: [...TWO_AREA_LAYOUT.places, { ...TWO_AREA_LAYOUT.places[0]!, type: '银行' }],
      }),
    ).toThrow('invalid-spatial-terms:duplicate-place:east-home');
    expect(
      broken({
        places: TWO_AREA_LAYOUT.places.map((p, i) => (i === 0 ? { ...p, type: '银行' } : p)),
      }),
    ).toThrow('invalid-spatial-terms:unknown-place-type:银行');
    expect(
      broken({ areas: TWO_AREA_LAYOUT.areas.map((a) => ({ ...a, parentAreaId: null })) }),
    ).toThrow('invalid-spatial-terms:areas:');
    expect(
      broken({
        areas: TWO_AREA_LAYOUT.areas.map((a) =>
          a.areaId === 'east' ? { ...a, gatewayLocationId: 'west-square' } : a,
        ),
      }),
    ).toThrow('invalid-spatial-terms:gateway-outside-area:east');
    expect(
      broken({ links: [{ from: 'east-home', to: 'nowhere', travelDurationSeconds: 1 }] }),
    ).toThrow('invalid-spatial-terms:link:east-home->nowhere');
  });
});
