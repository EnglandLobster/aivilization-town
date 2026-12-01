import { asLocationId, type LocationId } from '@aivilization/sim-core';
import { townLocations, type TownLocationConfig } from './locations';
import { allocateScenarioLocationIds, allocateScenarioResidenceLocationIds } from './scenarios';

/**
 * World generation for open-resident towns: the town is a grid of districts, each a copy of the
 * small-town map (`townLocations`) sized for `residentsPerDistrict` people, so that every place a
 * mechanic requires residents to be at (home, school, workplace) and the square where newcomers
 * arrive holds all of a district's residents at once. District 1 keeps the template's IDs, so a
 * town of up to that many residents is the historical map; district k >= 2 suffixes every ID with
 * `-dNN`. Districts sit row by row on a grid of fixed width and their town squares are linked to
 * the left and upper neighbours, so distance between districts is real travel time. District k
 * (its places, its links to earlier districts and its residents) depends only on k and the
 * template, so a running town can later gain district k + 1 with this function.
 */
export const TOWN_DISTRICTS_POLICY = {
  version: 'town-districts-v1',
  residentsPerDistrict: 40,
  gridWidth: 5,
  gatewayLocationId: 'town-square',
  linkTravelDurationSeconds: 900,
} as const;

export type TownDistrictLink = {
  readonly fromLocationId: LocationId;
  readonly toLocationId: LocationId;
  readonly travelDurationSeconds: number;
};
export type TownDistrict = {
  readonly index: number;
  readonly locations: readonly TownLocationConfig[];
  /** Links from this district's gateway to earlier districts; applied in both directions. */
  readonly links: readonly TownDistrictLink[];
};

export function townDistrictCount(residents: number): number {
  assertPositiveInteger(residents, 'residents');
  return Math.ceil(residents / TOWN_DISTRICTS_POLICY.residentsPerDistrict);
}

/** District of the resident at a 0-based position in creation order. */
export function townDistrictOfResident(residentIndex: number): number {
  if (!Number.isSafeInteger(residentIndex) || residentIndex < 0)
    throw new Error('residentIndex must be a non-negative integer');
  return Math.floor(residentIndex / TOWN_DISTRICTS_POLICY.residentsPerDistrict) + 1;
}

export function townDistrictLocationId(templateId: string, district: number): LocationId {
  assertPositiveInteger(district, 'district');
  return asLocationId(
    district === 1 ? templateId : `${templateId}-d${String(district).padStart(2, '0')}`,
  );
}

/**
 * District k of the grid. `residenceCapacity`, when given, replaces the template's capacity of the
 * district's residential place: a world-generation choice of how much pre-built housing there is.
 */
export function townDistrict(district: number, residenceCapacity?: number): TownDistrict {
  assertPositiveInteger(district, 'district');
  if (residenceCapacity !== undefined)
    assertPositiveInteger(residenceCapacity, 'residenceCapacity');
  const { gridWidth, gatewayLocationId, linkTravelDurationSeconds, version } =
    TOWN_DISTRICTS_POLICY;
  const capacity = (template: TownLocationConfig) =>
    template.kind === 'residence' && residenceCapacity !== undefined
      ? residenceCapacity
      : template.capacity;
  const locations = townLocations.map(
    (template): TownLocationConfig =>
      district === 1
        ? {
            ...template,
            capacity: capacity(template),
            connections: template.connections.map((c) => ({ ...c })),
          }
        : {
            locationId: townDistrictLocationId(template.locationId, district),
            name: `${template.name} (District ${district})`,
            kind: template.kind,
            activityAffinities: template.activityAffinities,
            capacity: capacity(template),
            connections: template.connections.map((c) => ({
              targetLocationId: townDistrictLocationId(c.targetLocationId, district),
              travelDurationSeconds: c.travelDurationSeconds,
            })),
            source: `${version} district ${district} copy of: ${template.source}`,
          },
  );
  const column = (district - 1) % gridWidth;
  const neighbours = [
    ...(column > 0 ? [district - 1] : []),
    ...(district > gridWidth ? [district - gridWidth] : []),
  ];
  return {
    index: district,
    locations,
    links: neighbours.map((neighbour) => ({
      fromLocationId: townDistrictLocationId(gatewayLocationId, district),
      toLocationId: townDistrictLocationId(gatewayLocationId, neighbour),
      travelDurationSeconds: linkTravelDurationSeconds,
    })),
  };
}

/**
 * Districts 1..count with their links applied in both directions. One district is `townLocations`
 * (with the given residential capacity, if any).
 */
export function createTownDistrictLocations(
  districts: number,
  residenceCapacity?: number,
): TownLocationConfig[] {
  assertPositiveInteger(districts, 'districts');
  const built = Array.from({ length: districts }, (_, index) =>
    townDistrict(index + 1, residenceCapacity),
  );
  const connections = new Map(
    built.flatMap((d) => d.locations.map((l) => [l.locationId, [...(l.connections ?? [])]])),
  );
  for (const link of built.flatMap((d) => d.links)) {
    connections.get(link.fromLocationId)!.push({
      targetLocationId: link.toLocationId,
      travelDurationSeconds: link.travelDurationSeconds,
    });
    connections.get(link.toLocationId)!.push({
      targetLocationId: link.fromLocationId,
      travelDurationSeconds: link.travelDurationSeconds,
    });
  }
  return built.flatMap((d) =>
    d.locations.map((l) => ({ ...l, connections: connections.get(l.locationId)! })),
  );
}

/**
 * Initial places for `count` residents filled district by district: each lives in its district's
 * residence; settled residents start spread over their district's places as on the small-town map,
 * newcomers at their district's gateway.
 */
export function allocateTownDistrictResidents(
  count: number,
  initialization: 'settled' | 'newcomers',
): {
  readonly initialLocationIds: readonly (LocationId | null)[];
  readonly residenceLocationIds: readonly (LocationId | null)[];
} {
  assertPositiveInteger(count, 'count');
  const initialLocationIds: (LocationId | null)[] = [];
  const residenceLocationIds: (LocationId | null)[] = [];
  for (let district = 1; initialLocationIds.length < count; district += 1) {
    const residents = Math.min(
      TOWN_DISTRICTS_POLICY.residentsPerDistrict,
      count - initialLocationIds.length,
    );
    const { locations } = townDistrict(district);
    initialLocationIds.push(
      ...(initialization === 'newcomers'
        ? Array.from({ length: residents }, () =>
            townDistrictLocationId(TOWN_DISTRICTS_POLICY.gatewayLocationId, district),
          )
        : allocateScenarioLocationIds(residents, locations)),
    );
    residenceLocationIds.push(...allocateScenarioResidenceLocationIds(residents, locations));
  }
  return { initialLocationIds, residenceLocationIds };
}

function assertPositiveInteger(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value <= 0)
    throw new Error(`${name} must be a positive integer`);
}

/**
 * town-transit-v1: the transit network's stops, one at each district's gateway (its town square).
 * The squares are public, every district has one, and they are where districts already link, so
 * the network connects the districts without adding places or links; inside a district everything
 * is a few minutes' walk. A town of one district has one stop and so no transit.
 */
export function townTransitStops(districts: number): LocationId[] {
  assertPositiveInteger(districts, 'districts');
  return Array.from({ length: districts }, (_, index) =>
    townDistrictLocationId(TOWN_DISTRICTS_POLICY.gatewayLocationId, index + 1),
  );
}
