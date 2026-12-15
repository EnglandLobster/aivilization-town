/**
 * The spatial part of a town definition, and the founding logic that turns it into places, areas
 * and the founding units ("settlements") every per-place or per-district founding rule iterates.
 *
 * Two layouts, both plain data:
 * - `replicated-districts` (town-districts-v1, the v0 town): a template map copied once per
 *   district. District 1 keeps the template's IDs; district k >= 2 suffixes every ID with `-dNN`.
 *   Districts sit row by row on a grid of fixed width and their gateways link to the left and upper
 *   neighbours, so distance between districts is real travel time. District k depends only on k
 *   and the template, so a running town can later gain district k + 1. How many districts there are
 *   is a founding input (at least what the population needs), not definition data.
 * - `explicit-areas` (town-explicit-areas-v1): named areas form one tree (city → district →
 *   neighbourhood); each place has a type the definition maps onto a mechanism role
 *   (`WorldLocationKind`), a capacity, an area and explicit links with travel times. Founding writes
 *   the areas and each place's `areaId` into the world.
 *
 * A settlement is a founding unit: a district of the replicated layout, or an area of the explicit
 * layout that holds places directly. Founding rules that act "per district" (endowments, sources,
 * construction sites, transit stops) act per settlement; `localId` namespaces what they found.
 *
 * Founding only: nothing here runs after a town exists, and no applier reads it.
 */
import { asLocationId, type LocationId } from '@aivilization/sim-core';
import { asAreaId, assertWorldAreas, type AreaId, type WorldAreaState } from './areas';
import type { WorldLocationKind, WorldLocationState } from './projection';
import {
  TOWN_ROAD_NETWORK_VERSION,
  type RoadNetworkMap,
  type RoadNetworkPlace,
} from './townRoadNetwork';

export const TOWN_DISTRICTS_VERSION = 'town-districts-v1';
export const TOWN_EXPLICIT_AREAS_VERSION = 'town-explicit-areas-v1';
export { TOWN_ROAD_NETWORK_VERSION };

const LOCATION_KINDS: readonly WorldLocationKind[] = [
  'residence',
  'education',
  'healthcare',
  'food',
  'market',
  'production',
  'social',
];

/** A place as founding writes it into the world (the world location's founding fields). */
export type TownPlace = {
  readonly locationId: LocationId;
  readonly name: string;
  readonly kind: WorldLocationKind;
  readonly activityAffinities: readonly string[];
  readonly capacity: number | null;
  readonly mapPosition?: WorldLocationState['mapPosition'];
  readonly connections?: readonly {
    readonly targetLocationId: LocationId;
    readonly travelDurationSeconds: number;
  }[];
  readonly regionId?: string;
  readonly areaId?: AreaId;
  readonly source: string;
};

export type ReplicatedDistrictsSpatial = {
  readonly layout: 'replicated-districts';
  readonly districts: {
    readonly version: typeof TOWN_DISTRICTS_VERSION;
    /** Founding residents each district takes, so a district's places hold all of them at once. */
    readonly residentsPerDistrict: number;
    readonly gridWidth: number;
    /** Template place where newcomers arrive and districts link (and transit stops). */
    readonly gatewayLocationId: string;
    readonly linkTravelDurationSeconds: number;
  };
  /** District 1's places; later districts are copies with suffixed IDs. */
  readonly template: readonly TownPlace[];
};

export type SpatialAreasDefinition = readonly {
  readonly areaId: string;
  readonly name: string;
  readonly kind: string;
  readonly parentAreaId: string | null;
  readonly gatewayLocationId?: string;
}[];

export type SpatialPlaceTypes = Readonly<
  Record<
    string,
    { readonly role: WorldLocationKind; readonly activityAffinities: readonly string[] }
  >
>;

export type ExplicitSpatialPlace = {
  readonly locationId: string;
  readonly name: string;
  readonly type: string;
  readonly areaId: string;
  readonly capacity: number | null;
  readonly mapPosition?: WorldLocationState['mapPosition'];
  readonly regionId?: string;
};

export type ExplicitSpatialLink = {
  readonly from: string;
  readonly to: string;
  readonly travelDurationSeconds: number;
};

export type ExplicitAreasSpatial = {
  readonly layout: 'explicit-areas';
  readonly version: typeof TOWN_EXPLICIT_AREAS_VERSION;
  /**
   * One tree with a single root. An area that holds places directly is a settlement and names its
   * gateway (one of its own places: where newcomers arrive, and its transit stop); an area that
   * holds no places names none.
   */
  readonly areas: SpatialAreasDefinition;
  /** Place types (面馆, 小卖部, farmland…) and the mechanism role each plays. */
  readonly placeTypes: SpatialPlaceTypes;
  readonly places: readonly ExplicitSpatialPlace[];
  /** Walkable links, each applied in both directions. */
  readonly links: readonly ExplicitSpatialLink[];
};

/**
 * `town-road-network-v1`: the explicit-areas layout's settlement tree with map coordinates, a
 * connected road network, parcels and bus lines. `links` are the compiled walking connections
 * (`compileRoadNetworkLinks`), so the world integration stays the same place graph; the full map
 * data is kept here for export and for reads (rent bands, street frontage, parcels).
 */
export type RoadNetworkSpatial = Omit<ExplicitAreasSpatial, 'version' | 'places'> &
  RoadNetworkMap & {
    readonly version: typeof TOWN_ROAD_NETWORK_VERSION;
    readonly places: readonly RoadNetworkPlace[];
  };

export type SpatialTerms = ReplicatedDistrictsSpatial | ExplicitAreasSpatial | RoadNetworkSpatial;

/** A founding unit: a district, or an area holding places. */
export type TownSettlement = {
  /** 1-based, in founding order. */
  readonly index: number;
  readonly areaId?: AreaId;
  /** Its places in template (or declaration) order, with the ID each has in the template. */
  readonly places: readonly { readonly templateId: string; readonly location: TownPlace }[];
  readonly gatewayLocationId: LocationId;
  /** Founding residents it takes before the next settlement fills. */
  readonly residentCapacity: number;
  /** The ID something founded in this settlement gets from a template-level base ID. */
  readonly localId: (base: string) => string;
};

export type FoundedTownLayout = {
  readonly locations: readonly TownPlace[];
  /** Present only when the layout declares areas. */
  readonly areas?: readonly WorldAreaState[];
  readonly settlements: readonly TownSettlement[];
  /** What a manifest records about the layout it was founded on. */
  readonly provenance: Readonly<Record<string, string>>;
};

/** Throws `invalid-spatial-terms:<detail>`. */
export function assertSpatialTerms(spatial: SpatialTerms): void {
  const fail = (detail: string): never => {
    throw new Error(`invalid-spatial-terms:${detail}`);
  };
  if (typeof spatial !== 'object' || spatial === null) fail('shape');
  const finiteCapacity = (capacity: number | null) =>
    capacity === null || (Number.isSafeInteger(capacity) && capacity > 0);
  const positive = (value: number) => Number.isSafeInteger(value) && value > 0;
  if (spatial.layout === 'replicated-districts') {
    const d = spatial.districts;
    if (d?.version !== TOWN_DISTRICTS_VERSION) fail('districts-version');
    if (![d.residentsPerDistrict, d.gridWidth, d.linkTravelDurationSeconds].every(positive))
      fail('districts-parameters');
    if (!Array.isArray(spatial.template) || spatial.template.length === 0) fail('template');
    const ids = new Set<string>();
    for (const place of spatial.template) {
      if (typeof place.locationId !== 'string' || place.locationId.trim() === '')
        fail('template-place-id');
      if (ids.has(place.locationId)) fail(`duplicate-place:${place.locationId}`);
      ids.add(place.locationId);
      if (!LOCATION_KINDS.includes(place.kind)) fail(`place-kind:${place.locationId}`);
      if (!finiteCapacity(place.capacity)) fail(`place-capacity:${place.locationId}`);
      if (place.areaId !== undefined) fail(`template-place-area:${place.locationId}`);
    }
    for (const place of spatial.template)
      for (const c of place.connections ?? []) {
        if (!ids.has(c.targetLocationId)) fail(`unknown-link-target:${c.targetLocationId}`);
        if (!positive(c.travelDurationSeconds)) fail(`link-duration:${place.locationId}`);
      }
    if (!ids.has(d.gatewayLocationId)) fail(`unknown-gateway:${d.gatewayLocationId}`);
    return;
  }
  if (spatial.layout !== 'explicit-areas')
    fail(`layout:${String((spatial as SpatialTerms).layout)}`);
  if (
    spatial.version !== TOWN_EXPLICIT_AREAS_VERSION &&
    spatial.version !== TOWN_ROAD_NETWORK_VERSION
  )
    fail('explicit-areas-version');
  if (!Array.isArray(spatial.areas) || !Array.isArray(spatial.places)) fail('shape');
  const areas: Record<string, WorldAreaState> = {};
  for (const area of spatial.areas) {
    if (areas[area.areaId] !== undefined) fail(`duplicate-area:${area.areaId}`);
    areas[area.areaId] = areaState(area);
  }
  const places = new Map<string, string>();
  for (const place of spatial.places) {
    if (typeof place.locationId !== 'string' || place.locationId.trim() === '') fail('place-id');
    if (places.has(place.locationId)) fail(`duplicate-place:${place.locationId}`);
    places.set(place.locationId, place.areaId);
    const type = spatial.placeTypes[place.type];
    if (type === undefined) fail(`unknown-place-type:${place.type}`);
    if (!LOCATION_KINDS.includes(type!.role)) fail(`place-type-role:${place.type}`);
    if (areas[place.areaId] === undefined) fail(`unknown-place-area:${place.locationId}`);
    if (!finiteCapacity(place.capacity)) fail(`place-capacity:${place.locationId}`);
  }
  try {
    assertWorldAreas(areas, {});
  } catch (error) {
    fail(`areas:${error instanceof Error ? error.message : String(error)}`);
  }
  for (const area of spatial.areas) {
    const holds = [...places].some(([, areaId]) => areaId === area.areaId);
    if (holds && area.gatewayLocationId === undefined) fail(`missing-gateway:${area.areaId}`);
    if (!holds && area.gatewayLocationId !== undefined)
      fail(`gateway-without-places:${area.areaId}`);
    if (area.gatewayLocationId !== undefined && places.get(area.gatewayLocationId) !== area.areaId)
      fail(`gateway-outside-area:${area.areaId}`);
  }
  if (places.size === 0) fail('no-places');
  for (const link of spatial.links) {
    if (!places.has(link.from) || !places.has(link.to) || link.from === link.to)
      fail(`link:${link.from}->${link.to}`);
    if (!positive(link.travelDurationSeconds)) fail(`link-duration:${link.from}->${link.to}`);
  }
  if (spatial.version === TOWN_ROAD_NETWORK_VERSION) {
    const road = spatial;
    const finiteNonNegative = (value: unknown) =>
      typeof value === 'number' && Number.isFinite(value) && value >= 0;
    if (typeof road.mapId !== 'string' || road.mapId.trim() === '') fail('map-id');
    if (
      road.mapBounds === undefined ||
      !Number.isFinite(road.mapBounds.widthM) ||
      !(road.mapBounds.widthM > 0) ||
      !Number.isFinite(road.mapBounds.heightM) ||
      !(road.mapBounds.heightM > 0)
    )
      fail('map-bounds');
    if (!(Number.isFinite(road.walkSpeedMPerSecond) && road.walkSpeedMPerSecond > 0))
      fail('walk-speed');
    if (!Array.isArray(road.blocks) || !Array.isArray(road.transitLines)) fail('road-shape');
    const blockIds = new Set<string>();
    for (const block of road.blocks) {
      if (typeof block.blockId !== 'string' || block.blockId.trim() === '') fail('block-id');
      if (blockIds.has(block.blockId)) fail(`duplicate-block:${block.blockId}`);
      blockIds.add(block.blockId);
      if (!['street', 'square', 'lane', 'riverside', 'outer'].includes(block.kind))
        fail(`block-kind:${block.blockId}`);
    }
    const nodeIds = new Set<string>();
    const nodes = new Map<string, RoadNetworkMap['roadNodes'][number]>();
    if (!Array.isArray(road.roadNodes) || !Array.isArray(road.roadSegments))
      fail('road-network-shape');
    for (const node of road.roadNodes) {
      if (typeof node.nodeId !== 'string' || node.nodeId.trim() === '') fail('road-node-id');
      if (nodeIds.has(node.nodeId)) fail(`duplicate-road-node:${node.nodeId}`);
      if (!finiteNonNegative(node.x) || !finiteNonNegative(node.y))
        fail(`road-node-coordinate:${node.nodeId}`);
      if (!['intersection', 'frontage', 'end', 'stop'].includes(node.kind))
        fail(`road-node-kind:${node.nodeId}`);
      nodeIds.add(node.nodeId);
      nodes.set(node.nodeId, node);
    }
    const segmentIds = new Set<string>();
    for (const segment of road.roadSegments) {
      if (typeof segment.segmentId !== 'string' || segment.segmentId.trim() === '')
        fail('road-segment-id');
      if (segmentIds.has(segment.segmentId)) fail(`duplicate-road-segment:${segment.segmentId}`);
      segmentIds.add(segment.segmentId);
      if (
        !nodeIds.has(segment.fromNodeId) ||
        !nodeIds.has(segment.toNodeId) ||
        segment.fromNodeId === segment.toNodeId
      )
        fail(`road-segment-endpoints:${segment.segmentId}`);
      if (
        typeof segment.lengthM !== 'number' ||
        !Number.isFinite(segment.lengthM) ||
        !(segment.lengthM > 0)
      )
        fail(`road-segment-length:${segment.segmentId}`);
      if (!['street', 'lane', 'rural', 'path'].includes(segment.kind))
        fail(`road-segment-kind:${segment.segmentId}`);
      const from = nodes.get(segment.fromNodeId)!;
      const to = nodes.get(segment.toNodeId)!;
      const actual = Math.hypot(to.x - from.x, to.y - from.y);
      if (Math.abs(actual - segment.lengthM) > 1)
        fail(`road-segment-distance:${segment.segmentId}`);
    }
    for (const place of road.places) {
      if (!finiteNonNegative(place.x) || !finiteNonNegative(place.y))
        fail(`place-coordinate:${place.locationId}`);
      else if (typeof place.block === 'string' && !blockIds.has(place.block))
        fail(`place-block:${place.locationId}`);
      if (
        !finiteNonNegative(place.mapPosition?.x) ||
        !finiteNonNegative(place.mapPosition?.y) ||
        !(place.mapPosition !== undefined && place.mapPosition.width > 0) ||
        !(place.mapPosition !== undefined && place.mapPosition.height > 0)
      )
        fail(`place-map-position:${place.locationId}`);
      if (place.mapPosition!.x > 1 || place.mapPosition!.y > 1)
        fail(`place-map-position:${place.locationId}`);
      if (!(place.block === undefined || blockIds.has(place.block)))
        fail(`place-block:${place.locationId}`);
    }
    const accessByPlace = new Map<string, { roadNodeId: string; accessM: number }>();
    if (!Array.isArray(road.placeAccess)) fail('place-access-shape');
    for (const access of road.placeAccess) {
      if (!places.has(access.locationId)) fail(`place-access-place:${access.locationId}`);
      if (accessByPlace.has(access.locationId)) fail(`duplicate-place-access:${access.locationId}`);
      if (!nodeIds.has(access.roadNodeId)) fail(`place-access-node:${access.locationId}`);
      if (!finiteNonNegative(access.accessM)) fail(`place-access-distance:${access.locationId}`);
      accessByPlace.set(access.locationId, access);
    }
    for (const placeId of places.keys())
      if (!accessByPlace.has(placeId)) fail(`missing-place-access:${placeId}`);
    // The road graph must connect every node to every other node (no stranded street).
    const adjacency = new Map<string, string[]>();
    for (const nodeId of nodeIds) adjacency.set(nodeId, []);
    for (const segment of road.roadSegments) {
      adjacency.get(segment.fromNodeId)!.push(segment.toNodeId);
      adjacency.get(segment.toNodeId)!.push(segment.fromNodeId);
    }
    if (nodeIds.size > 0) {
      const first = [...nodeIds].sort((a, b) => a.localeCompare(b, 'en'))[0]!;
      const seen = new Set<string>([first]);
      const queue = [first];
      while (queue.length > 0) {
        const current = queue.pop()!;
        for (const next of adjacency.get(current) ?? [])
          if (!seen.has(next)) {
            seen.add(next);
            queue.push(next);
          }
      }
      if (seen.size !== nodeIds.size) fail('road-network-not-connected');
    }
    if (!Array.isArray(road.parcels)) fail('parcels-shape');
    const parcelIds = new Set<string>();
    for (const parcel of road.parcels) {
      if (typeof parcel.parcelId !== 'string' || parcel.parcelId.trim() === '') fail('parcel-id');
      if (parcelIds.has(parcel.parcelId)) fail(`duplicate-parcel:${parcel.parcelId}`);
      parcelIds.add(parcel.parcelId);
      if (
        !finiteNonNegative(parcel.x) ||
        !finiteNonNegative(parcel.y) ||
        !(parcel.widthM > 0) ||
        !(parcel.heightM > 0) ||
        !(parcel.areaSqm > 0)
      )
        fail(`parcel-geometry:${parcel.parcelId}`);
      if (typeof parcel.use !== 'string' || parcel.use.trim() === '')
        fail(`parcel-use:${parcel.parcelId}`);
      if (parcel.block !== undefined && !blockIds.has(parcel.block))
        fail(`parcel-block:${parcel.parcelId}`);
      if (parcel.locationId !== undefined && !places.has(parcel.locationId))
        fail(`parcel-place:${parcel.parcelId}`);
    }
    const lineIds = new Set<string>();
    for (const line of road.transitLines) {
      if (typeof line.lineId !== 'string' || line.lineId.trim() === '') fail('transit-line-id');
      if (lineIds.has(line.lineId)) fail(`duplicate-transit-line:${line.lineId}`);
      lineIds.add(line.lineId);
      if (
        !Array.isArray(line.stops) ||
        line.stops.length < 2 ||
        line.stops.some((stop: string) => !places.has(stop)) ||
        new Set(line.stops).size !== line.stops.length
      )
        fail(`transit-line-stops:${line.lineId}`);
      if (!positive(line.headwayMs) || !positive(line.seatCapacity))
        fail(`transit-line-terms:${line.lineId}`);
      if (!finiteNonNegative(line.farePerSegment)) fail(`transit-line-fare:${line.lineId}`);
    }
    if (!Array.isArray(road.landUses)) fail('land-uses-shape');
    for (const use of road.landUses) {
      if (typeof use.useId !== 'string' || use.useId.trim() === '') fail('land-use-id');
      if (
        !finiteNonNegative(use.x) ||
        !finiteNonNegative(use.y) ||
        !(use.widthM > 0) ||
        !(use.heightM > 0) ||
        !(use.areaSqm > 0)
      )
        fail(`land-use-geometry:${use.useId}`);
    }
  }
}

/**
 * Fewest settlements a founding population needs: districts of the replicated layout (each takes
 * `residentsPerDistrict`), or every settlement of the explicit layout (its size is fixed).
 */
export function minimumTownSettlements(spatial: SpatialTerms, residents: number): number {
  assertPositiveInteger(residents, 'residents');
  if (spatial.layout === 'replicated-districts')
    return Math.ceil(residents / spatial.districts.residentsPerDistrict);
  return explicitSettlementAreas(spatial).length;
}

/**
 * The places, areas and settlements a town is founded with. `districts` (at least what `residents`
 * need) and `residenceCapacity` (the capacity of each district's residence) are founding inputs of
 * the replicated layout only; an explicit layout is founded exactly as declared and refuses them.
 */
export function foundTownLayout(
  spatial: SpatialTerms,
  input: {
    readonly residents: number;
    readonly districts?: number;
    readonly residenceCapacity?: number;
  },
): FoundedTownLayout {
  if (spatial.layout === 'replicated-districts') {
    const districts = input.districts ?? minimumTownSettlements(spatial, input.residents);
    const settlements = Array.from({ length: districts }, (_, index) =>
      replicatedSettlement(spatial, index + 1, input.residenceCapacity),
    );
    return {
      locations: linkReplicatedDistricts(settlements),
      settlements,
      provenance: {
        townWorld: spatial.districts.version,
        townDistricts: String(districts),
        ...(input.residenceCapacity === undefined
          ? {}
          : { townResidenceCapacity: String(input.residenceCapacity) }),
      },
    };
  }
  if (input.districts !== undefined) throw new Error('town-districts-require-replicated-layout');
  if (input.residenceCapacity !== undefined)
    throw new Error('town-residence-capacity-requires-replicated-layout');
  const connections = new Map<
    string,
    { targetLocationId: LocationId; travelDurationSeconds: number }[]
  >(spatial.places.map((place) => [place.locationId, []]));
  for (const link of spatial.links) {
    connections.get(link.from)!.push({
      targetLocationId: asLocationId(link.to),
      travelDurationSeconds: link.travelDurationSeconds,
    });
    connections.get(link.to)!.push({
      targetLocationId: asLocationId(link.from),
      travelDurationSeconds: link.travelDurationSeconds,
    });
  }
  const locations = spatial.places.map((place): TownPlace => {
    const type = spatial.placeTypes[place.type]!;
    return {
      locationId: asLocationId(place.locationId),
      name: place.name,
      kind: type.role,
      activityAffinities: type.activityAffinities,
      capacity: place.capacity,
      ...(place.mapPosition === undefined ? {} : { mapPosition: place.mapPosition }),
      connections: connections.get(place.locationId)!,
      ...(place.regionId === undefined ? {} : { regionId: place.regionId }),
      areaId: asAreaId(place.areaId),
      source: `${spatial.version} place type: ${place.type}`,
    };
  });
  const settlements = explicitSettlementAreas(spatial).map((area, index): TownSettlement => {
    const places = locations
      .filter((location) => location.areaId === area.areaId)
      .map((location) => ({ templateId: location.locationId, location }));
    return {
      index: index + 1,
      areaId: asAreaId(area.areaId),
      places,
      gatewayLocationId: asLocationId(area.gatewayLocationId!),
      residentCapacity: places
        .filter(({ location }) => location.kind === 'residence')
        .reduce((sum, { location }) => sum + (location.capacity ?? Infinity), 0),
      localId: (base) => `${base}-${area.areaId}`,
    };
  });
  return {
    locations,
    areas: spatial.areas.map(areaState),
    settlements,
    provenance: { townWorld: spatial.version },
  };
}

/**
 * Initial places for `count` founding residents, filled settlement by settlement up to each one's
 * resident capacity: each lives in its settlement's residences (sorted by ID, by capacity);
 * settled residents start spread over their settlement's places by capacity, newcomers at its
 * gateway. Throws `town-layout-too-small` when the settlements cannot take everyone.
 */
export function allocateFoundingResidents(
  layout: FoundedTownLayout,
  count: number,
  initialization: 'settled' | 'newcomers',
): {
  readonly initialLocationIds: readonly (LocationId | null)[];
  readonly residenceLocationIds: readonly (LocationId | null)[];
} {
  assertPositiveInteger(count, 'count');
  const initialLocationIds: (LocationId | null)[] = [];
  const residenceLocationIds: (LocationId | null)[] = [];
  for (const settlement of layout.settlements) {
    if (initialLocationIds.length >= count) break;
    const residents = Math.min(settlement.residentCapacity, count - initialLocationIds.length);
    if (residents <= 0) continue;
    const locations = settlement.places.map((place) => place.location);
    initialLocationIds.push(
      ...(initialization === 'newcomers'
        ? Array.from({ length: residents }, () => settlement.gatewayLocationId)
        : allocateInitialLocationIds(residents, locations)),
    );
    residenceLocationIds.push(...allocateResidenceLocationIds(residents, locations));
  }
  if (initialLocationIds.length < count) throw new Error('town-layout-too-small');
  return { initialLocationIds, residenceLocationIds };
}

/**
 * Starting places for `count` people over `locations`: round robin in order, skipping places with
 * no capacity left; `null` once every place is full. A `null` capacity is unbounded.
 */
export function allocateInitialLocationIds(
  count: number,
  locations: readonly Pick<TownPlace, 'locationId' | 'capacity'>[],
): readonly (LocationId | null)[] {
  assertPositiveInteger(count, 'count');
  if (locations.length === 0) throw new Error('locations must not be empty');
  const remaining = locations.map((location) => location.capacity ?? count);
  const allocated: (LocationId | null)[] = [];
  let cursor = 0;
  for (let index = 0; index < count; index += 1) {
    let selected: number | undefined;
    for (let attempt = 0; attempt < locations.length; attempt += 1) {
      const candidate = (cursor + attempt) % locations.length;
      if ((remaining[candidate] ?? 0) > 0) {
        selected = candidate;
        break;
      }
    }
    if (selected === undefined) {
      allocated.push(null);
      continue;
    }
    allocated.push(locations[selected]!.locationId);
    remaining[selected] = remaining[selected]! - 1;
    cursor = (selected + 1) % locations.length;
  }
  return allocated;
}

/** Homes for `count` people: residences sorted by ID, each filled to its capacity; then `null`. */
export function allocateResidenceLocationIds(
  count: number,
  locations: readonly Pick<TownPlace, 'locationId' | 'capacity' | 'kind'>[],
): readonly (LocationId | null)[] {
  assertPositiveInteger(count, 'count');
  if (locations.length === 0) throw new Error('locations must not be empty');
  const slots: LocationId[] = [];
  for (const location of locations
    .filter((candidate) => candidate.kind === 'residence')
    .sort((left, right) => left.locationId.localeCompare(right.locationId))) {
    const available = location.capacity ?? count;
    for (let index = 0; index < available && slots.length < count; index += 1)
      slots.push(location.locationId);
  }
  return Array.from({ length: count }, (_, index) => slots[index] ?? null);
}

/** A template ID as it appears in district k of the replicated layout. */
export function townDistrictLocationId(templateId: string, district: number): LocationId {
  assertPositiveInteger(district, 'district');
  return asLocationId(
    district === 1 ? templateId : `${templateId}-d${String(district).padStart(2, '0')}`,
  );
}

/**
 * District k of the replicated layout: its places (with `residenceCapacity`, when given, replacing
 * the template capacity of its residences) and its links to earlier districts' gateways.
 */
export function townDistrict(
  spatial: ReplicatedDistrictsSpatial,
  district: number,
  residenceCapacity?: number,
): {
  readonly index: number;
  readonly locations: readonly TownPlace[];
  readonly links: readonly {
    readonly fromLocationId: LocationId;
    readonly toLocationId: LocationId;
    readonly travelDurationSeconds: number;
  }[];
} {
  assertPositiveInteger(district, 'district');
  if (residenceCapacity !== undefined)
    assertPositiveInteger(residenceCapacity, 'residenceCapacity');
  const { gridWidth, gatewayLocationId, linkTravelDurationSeconds, version } = spatial.districts;
  const capacity = (template: TownPlace) =>
    template.kind === 'residence' && residenceCapacity !== undefined
      ? residenceCapacity
      : template.capacity;
  const locations = spatial.template.map(
    (template): TownPlace =>
      district === 1
        ? {
            ...template,
            capacity: capacity(template),
            connections: (template.connections ?? []).map((c) => ({ ...c })),
          }
        : {
            locationId: townDistrictLocationId(template.locationId, district),
            name: `${template.name} (District ${district})`,
            kind: template.kind,
            activityAffinities: template.activityAffinities,
            capacity: capacity(template),
            connections: (template.connections ?? []).map((c) => ({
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

/** Districts 1..count of the replicated layout, linked in both directions. */
export function createTownDistrictLocations(
  spatial: ReplicatedDistrictsSpatial,
  districts: number,
  residenceCapacity?: number,
): TownPlace[] {
  assertPositiveInteger(districts, 'districts');
  return linkReplicatedDistricts(
    Array.from({ length: districts }, (_, index) =>
      replicatedSettlement(spatial, index + 1, residenceCapacity),
    ),
  );
}

function replicatedSettlement(
  spatial: ReplicatedDistrictsSpatial,
  district: number,
  residenceCapacity: number | undefined,
): TownSettlement & { readonly links: ReturnType<typeof townDistrict>['links'] } {
  const built = townDistrict(spatial, district, residenceCapacity);
  return {
    index: district,
    places: built.locations.map((location, index) => ({
      templateId: spatial.template[index]!.locationId,
      location,
    })),
    gatewayLocationId: townDistrictLocationId(spatial.districts.gatewayLocationId, district),
    residentCapacity: spatial.districts.residentsPerDistrict,
    localId: (base) => townDistrictLocationId(base, district),
    links: built.links,
  };
}

function linkReplicatedDistricts(
  built: readonly ReturnType<typeof replicatedSettlement>[],
): TownPlace[] {
  const connections = new Map(
    built.flatMap((d) =>
      d.places.map(({ location }) => [location.locationId, [...(location.connections ?? [])]]),
    ),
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
    d.places.map(({ location }) => ({
      ...location,
      connections: connections.get(location.locationId)!,
    })),
  );
}

function explicitSettlementAreas(spatial: Pick<ExplicitAreasSpatial, 'areas'>) {
  return spatial.areas.filter((area) => area.gatewayLocationId !== undefined);
}

function areaState(area: ExplicitAreasSpatial['areas'][number]): WorldAreaState {
  return {
    areaId: asAreaId(area.areaId),
    name: area.name,
    kind: area.kind,
    parentAreaId: area.parentAreaId === null ? null : asAreaId(area.parentAreaId),
  };
}

function assertPositiveInteger(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value <= 0)
    throw new Error(`${name} must be a positive integer`);
}
