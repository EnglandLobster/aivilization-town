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
