import { expect, test } from 'vitest';
import { townLocations, type TownLocationConfig } from './locations';
import {
  TOWN_DISTRICTS_POLICY,
  allocateTownDistrictResidents,
  createTownDistrictLocations,
  townDistrict,
  townDistrictCount,
  townDistrictLocationId,
  townDistrictOfResident,
} from './townDistricts';

const districtOf = (id: string) => Number(/-d(\d+)$/.exec(id)?.[1] ?? 1);

test('one district is the small-town map; IDs of later districts carry a sortable suffix', () => {
  expect(createTownDistrictLocations(1)).toEqual(townLocations);
  expect(townDistrictCount(1)).toBe(1);
  expect(townDistrictCount(40)).toBe(1);
  expect(townDistrictCount(41)).toBe(2);
  expect(townDistrictCount(300)).toBe(8);
  expect(townDistrictCount(1000)).toBe(25);
  expect(townDistrictLocationId('school', 1)).toBe('school');
  expect(townDistrictLocationId('school', 7)).toBe('school-d07');
  expect(townDistrictOfResident(39)).toBe(1);
  expect(townDistrictOfResident(40)).toBe(2);
  expect(() => townDistrict(0)).toThrow();
});

test('every place a mechanic requires, and the arrival square, holds all of a district at once', () => {
  const required = townLocations.filter(
    (l) =>
      l.kind === 'residence' ||
      l.kind === 'education' ||
      l.kind === 'social' ||
      l.activityAffinities.some((a: string) => a === 'work'),
  );
  expect(required.map((l) => l.kind).sort()).toEqual([
    'education',
    'production',
    'residence',
    'social',
  ]);
  for (const l of required)
    expect(l.capacity).toBeGreaterThanOrEqual(TOWN_DISTRICTS_POLICY.residentsPerDistrict);
});

test('district k depends only on k: a larger town only adds links from later districts', () => {
  const withoutLaterLinks = (locations: readonly TownLocationConfig[], k: number) =>
    locations
      .filter((l) => districtOf(l.locationId) === k)
      .map((l) => ({
        ...l,
        connections: l.connections?.filter((c) => districtOf(c.targetLocationId) <= k),
      }));
  const small = createTownDistrictLocations(7);
  const large = createTownDistrictLocations(23);
  for (const k of [1, 2, 6, 7]) {
    expect(withoutLaterLinks(large, k)).toEqual(withoutLaterLinks(small, k));
    expect(townDistrict(k)).toEqual(townDistrict(k));
  }
  expect(large.slice(0, small.length).map((l) => l.locationId)).toEqual(
    small.map((l) => l.locationId),
  );
});

test('the district grid is one reciprocal, connected graph with real travel between districts', () => {
  const locations = createTownDistrictLocations(23);
  const byId = new Map(locations.map((l) => [l.locationId, l]));
  expect(byId.size).toBe(23 * townLocations.length);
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
        c.travelDurationSeconds === TOWN_DISTRICTS_POLICY.linkTravelDurationSeconds &&
        c.targetLocationId.startsWith(TOWN_DISTRICTS_POLICY.gatewayLocationId),
    ),
  ).toBe(true);
});

test('residents fill districts in order, live and start in their own district, and fit its capacity', () => {
  const locations = new Map<string, TownLocationConfig>(
    createTownDistrictLocations(25).map((l) => [l.locationId, l]),
  );
  for (const initialization of ['settled', 'newcomers'] as const) {
    const placement = allocateTownDistrictResidents(1000, initialization);
    const occupancy = new Map<string, number>();
    const homes = new Map<string, number>();
    placement.initialLocationIds.forEach((at, index) => {
      const home = placement.residenceLocationIds[index]!;
      const district = townDistrictOfResident(index);
      expect(at).not.toBeNull();
      expect(districtOf(at!)).toBe(district);
      expect(districtOf(home)).toBe(district);
      expect(locations.get(home)?.kind).toBe('residence');
      if (initialization === 'newcomers')
        expect(at).toBe(townDistrictLocationId(TOWN_DISTRICTS_POLICY.gatewayLocationId, district));
      occupancy.set(at!, (occupancy.get(at!) ?? 0) + 1);
      homes.set(home, (homes.get(home) ?? 0) + 1);
    });
    for (const [id, n] of [...occupancy, ...homes])
      expect(n).toBeLessThanOrEqual(locations.get(id)!.capacity!);
    expect(homes.size).toBe(25);
  }
  expect(allocateTownDistrictResidents(8, 'settled').initialLocationIds).toEqual([
    ...townLocations.map((l) => l.locationId),
    'town-square',
  ]);
});
