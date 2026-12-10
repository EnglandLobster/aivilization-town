import { registerTableIndex, type Brand, type LocationId } from '@aivilization/sim-core';

import type { WorldLocationState } from './projection';

/**
 * Spatial hierarchy of a world: one tree of areas (for example city → district →
 * neighbourhood) with places attached to areas.
 *
 * - A world without `areas` reads as one implicit root that holds every location;
 *   every town founded before areas existed reads this way, and its projection
 *   carries neither `areas` nor any `location.areaId`.
 * - A world that declares areas declares exactly one root (`parentAreaId: null`),
 *   so "the whole town" is itself an area and any two areas share an ancestor.
 * - A location without `areaId` in a world that declares areas belongs to the
 *   root; a declared `areaId` must name an existing area.
 *
 * `kind` is a free label chosen by the town definition (district, ward, village…);
 * it carries no mechanism and code must not branch on its value.
 */
export type AreaId = Brand<string, 'AreaId'>;

export function asAreaId(value: string): AreaId {
  return value as AreaId;
}

export type WorldAreaState = {
  readonly areaId: AreaId;
  readonly name: string;
  readonly kind: string;
  readonly parentAreaId: AreaId | null;
};

export type WorldAreas = Readonly<Record<string, WorldAreaState>>;

type WorldLocations = Readonly<Record<string, WorldLocationState>>;

export type WorldSpatialHierarchy = {
  readonly areas?: WorldAreas;
  readonly locations: WorldLocations;
};

/**
 * Validates a declared area tree and the locations' area references. `areas`
 * undefined is the implicit single root; then no location may name an area.
 */
export function assertWorldAreas(areas: WorldAreas | undefined, locations: WorldLocations): void {
  if (areas !== undefined) {
    assertAreaTree(areas);
  }
  for (const location of Object.values(locations)) {
    if (location.areaId === undefined) continue;
    if (areas?.[location.areaId] === undefined) {
      throw new Error(`location ${location.locationId} area ${location.areaId} is not declared`);
    }
  }
}

function assertAreaTree(areas: WorldAreas): void {
  let rootAreaId: AreaId | null = null;
  for (const [key, area] of Object.entries(areas)) {
    if (area.areaId !== key) {
      throw new Error(`area ${key} is keyed under a different id than ${area.areaId}`);
    }
    if (area.areaId.length === 0 || area.name.length === 0 || area.kind.length === 0) {
      throw new Error(`area ${key} must have a non-empty id, name and kind`);
    }
    if (area.parentAreaId === null) {
      if (rootAreaId !== null) {
        throw new Error(`areas declare more than one root: ${rootAreaId}, ${area.areaId}`);
      }
      rootAreaId = area.areaId;
    } else if (areas[area.parentAreaId] === undefined) {
      throw new Error(`area ${area.areaId} parent ${area.parentAreaId} is not declared`);
    }
  }
  if (rootAreaId === null) {
    throw new Error('areas must declare exactly one root');
  }
  // With every parent resolving and one root, an area is in the tree iff its
  // parent chain reaches the root; a chain that revisits an area is a cycle.
  const reachesRoot = new Set<AreaId>([rootAreaId]);
  for (const area of Object.values(areas)) {
    const chain: AreaId[] = [];
    const onChain = new Set<AreaId>();
    let cursor: WorldAreaState = area;
    while (!reachesRoot.has(cursor.areaId)) {
      if (onChain.has(cursor.areaId)) {
        throw new Error(`area ${cursor.areaId} is part of a parent cycle`);
      }
      onChain.add(cursor.areaId);
      chain.push(cursor.areaId);
      // Non-root areas have a declared parent (checked above).
      cursor = areas[cursor.parentAreaId!]!;
    }
    for (const areaId of chain) reachesRoot.add(areaId);
  }
}

/** The declared root area, or `null` when the world has the implicit root. */
export function resolveRootAreaId(areas: WorldAreas | undefined): AreaId | null {
  return areas === undefined ? null : resolveAreaTreeIndex(areas).rootAreaId;
}

/** Ancestors of a declared area, nearest parent first and the root last; the root has none. */
export function listAreaAncestors(areas: WorldAreas, areaId: AreaId): readonly AreaId[] {
  const ancestors: AreaId[] = [];
  let parentAreaId = requireArea(areas, areaId).parentAreaId;
  while (parentAreaId !== null) {
    ancestors.push(parentAreaId);
    parentAreaId = requireArea(areas, parentAreaId).parentAreaId;
  }
  return ancestors;
}

/**
 * The area a location belongs to: its declared `areaId`, else the root area.
 * `null` means the world has no declared areas (the implicit root).
 */
export function resolveLocationAreaId(
  world: WorldSpatialHierarchy,
  locationId: LocationId,
): AreaId | null {
  const location = world.locations[locationId];
  if (location === undefined) {
    throw new Error(`unknown location ${locationId}`);
  }
  return location.areaId ?? resolveRootAreaId(world.areas);
}

/**
 * Locations within the subtree rooted at a declared area (the area itself and
 * all its descendants), in projection order.
 */
export function listLocationIdsInArea(
  world: WorldSpatialHierarchy,
  areaId: AreaId,
): readonly LocationId[] {
  if (world.areas === undefined) {
    throw new Error(`unknown area ${areaId}: the world declares no areas`);
  }
  requireArea(world.areas, areaId);
  const tree = resolveAreaTreeIndex(world.areas);
  if (areaId === tree.rootAreaId) {
    return Object.values(world.locations).map((location) => location.locationId);
  }
  const membership = resolveLocationMembershipIndex(world.locations);
  const members: LocationId[] = [];
  const pending: AreaId[] = [areaId];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    members.push(...(membership.locationIdsByAreaId.get(next) ?? []));
    pending.push(...(tree.childAreaIdsByAreaId.get(next) ?? []));
  }
  return members.sort(
    (left, right) =>
      membership.positionByLocationId.get(left)! - membership.positionByLocationId.get(right)!,
  );
}

function requireArea(areas: WorldAreas, areaId: AreaId): WorldAreaState {
  const area = areas[areaId];
  if (area === undefined) {
    throw new Error(`unknown area ${areaId}`);
  }
  return area;
}

// Derived indexes are memoized on the immutable projection records they are
// built from, so they never enter persisted state and rebuild only when a
// reducer replaces the record.
type AreaTreeIndex = {
  readonly rootAreaId: AreaId;
  readonly childAreaIdsByAreaId: ReadonlyMap<AreaId, readonly AreaId[]>;
};

const areaTreeIndexes = registerTableIndex(new WeakMap<WorldAreas, AreaTreeIndex>());

function resolveAreaTreeIndex(areas: WorldAreas): AreaTreeIndex {
  const cached = areaTreeIndexes.get(areas);
  if (cached !== undefined) return cached;
  let rootAreaId: AreaId | null = null;
  const childAreaIdsByAreaId = new Map<AreaId, AreaId[]>();
  for (const area of Object.values(areas)) {
    if (area.parentAreaId === null) {
      rootAreaId = area.areaId;
      continue;
    }
    const siblings = childAreaIdsByAreaId.get(area.parentAreaId);
    if (siblings === undefined) childAreaIdsByAreaId.set(area.parentAreaId, [area.areaId]);
    else siblings.push(area.areaId);
  }
  if (rootAreaId === null) {
    throw new Error('areas must declare exactly one root');
  }
  const index = { rootAreaId, childAreaIdsByAreaId };
  areaTreeIndexes.set(areas, index);
  return index;
}

type LocationMembershipIndex = {
  readonly locationIdsByAreaId: ReadonlyMap<AreaId, readonly LocationId[]>;
  readonly positionByLocationId: ReadonlyMap<LocationId, number>;
};

const locationMembershipIndexes = registerTableIndex(
  new WeakMap<WorldLocations, LocationMembershipIndex>(),
);

function resolveLocationMembershipIndex(locations: WorldLocations): LocationMembershipIndex {
  const cached = locationMembershipIndexes.get(locations);
  if (cached !== undefined) return cached;
  const locationIdsByAreaId = new Map<AreaId, LocationId[]>();
  const positionByLocationId = new Map<LocationId, number>();
  for (const location of Object.values(locations)) {
    positionByLocationId.set(location.locationId, positionByLocationId.size);
    if (location.areaId === undefined) continue;
    const members = locationIdsByAreaId.get(location.areaId);
    if (members === undefined) locationIdsByAreaId.set(location.areaId, [location.locationId]);
    else members.push(location.locationId);
  }
  const index = { locationIdsByAreaId, positionByLocationId };
  locationMembershipIndexes.set(locations, index);
  return index;
}
