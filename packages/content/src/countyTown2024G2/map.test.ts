import { describe, expect, test } from 'vitest';
import { TOWN_ROAD_NETWORK_VERSION } from '@aivilization/world';
import { countyG2Opening, countyTownG2DefinitionFor } from './definition';
import { COUNTY_G2_MAP_ID, exportCountyG2Map, rentBandOfPlace } from './map';
import { COUNTY_V2_PLACES } from '../countyTown2024V2/spatial';

function walkingGraph(
  links: readonly { from: string; to: string; travelDurationSeconds: number }[],
) {
  const adjacency = new Map<string, { to: string; seconds: number }[]>();
  const add = (from: string, to: string, seconds: number) => {
    const list = adjacency.get(from) ?? [];
    list.push({ to, seconds });
    adjacency.set(from, list);
  };
  for (const link of links) {
    add(link.from, link.to, link.travelDurationSeconds);
    add(link.to, link.from, link.travelDurationSeconds);
  }
  return adjacency;
}

function shortestPath(
  links: readonly { from: string; to: string; travelDurationSeconds: number }[],
  from: string,
  to: string,
): { seconds: number; path: string[] } | undefined {
  const adjacency = walkingGraph(links);
  const distance = new Map<string, number>([[from, 0]]);
  const previous = new Map<string, string>();
  const visited = new Set<string>();
  for (;;) {
    let current: string | undefined;
    let best = Number.POSITIVE_INFINITY;
    for (const [id, seconds] of distance)
      if (!visited.has(id) && seconds < best) {
        best = seconds;
        current = id;
      }
    if (current === undefined) return undefined;
    if (current === to) {
      const path = [to];
      let cursor = to;
      while (cursor !== from && previous.has(cursor)) {
        cursor = previous.get(cursor)!;
        path.unshift(cursor);
      }
      return { seconds: best, path };
    }
    visited.add(current);
    for (const edge of adjacency.get(current) ?? []) {
      const candidate = best + edge.seconds;
      if (candidate < (distance.get(edge.to) ?? Number.POSITIVE_INFINITY)) {
        distance.set(edge.to, candidate);
        previous.set(edge.to, current);
      }
    }
  }
}

describe('generation-2 county street map', () => {
  test('all g2 bands default to the road-network spatial definition with a real street net', () => {
    for (const n of [40, 150, 300] as const) {
      const definition = countyTownG2DefinitionFor(n, n === 40 ? 's0' : 'county-town-2024-v2');
      const spatial = definition.spatial;
      expect(spatial.layout).toBe('explicit-areas');
      if (spatial.layout !== 'explicit-areas') continue;
      expect(spatial.version).toBe(TOWN_ROAD_NETWORK_VERSION);
      if (spatial.version !== TOWN_ROAD_NETWORK_VERSION) continue;
      expect(spatial.mapId).toBe(COUNTY_G2_MAP_ID);
      const blocks = new Set(spatial.blocks.map((block) => block.blockId));
      for (const name of ['车站街', '主街', '集市广场', '河沿', '老巷', '新街', '北坡', '农田'])
        expect(blocks.has(name), name).toBe(true);
      const places = new Set(spatial.places.map((place) => place.locationId));
      for (const old of COUNTY_V2_PLACES)
        expect(places.has(old.locationId), old.locationId).toBe(true);
      for (const added of ['county-woodlot', 'county-fishpond'])
        expect(places.has(added), added).toBe(true);
      // Every declared place has a road access and coordinates within the map.
      const access = new Set(spatial.placeAccess.map((entry) => entry.locationId));
      for (const place of spatial.places) {
        expect(access.has(place.locationId), place.locationId).toBe(true);
        expect(place.x).toBeGreaterThanOrEqual(0);
        expect(place.y).toBeGreaterThanOrEqual(0);
        expect(place.x).toBeLessThanOrEqual(spatial.mapBounds.widthM);
        expect(place.y).toBeLessThanOrEqual(spatial.mapBounds.heightM);
      }
      // The road graph is connected and every segment is a real positive length.
      const roadNodes = new Set(spatial.roadNodes.map((node) => node.nodeId));
      for (const segment of spatial.roadSegments) {
        expect(roadNodes.has(segment.fromNodeId)).toBe(true);
        expect(roadNodes.has(segment.toNodeId)).toBe(true);
        expect(segment.lengthM).toBeGreaterThan(0);
      }
      expect(spatial.links.length).toBeGreaterThan(0);
    }
  });

  test('walking time follows road distance: nearby visits cost less than cross-town trips', () => {
    const definition = countyTownG2DefinitionFor(150);
    const spatial = definition.spatial;
    if (spatial.layout !== 'explicit-areas') throw new Error('layout');
    const near = shortestPath(spatial.links, 'county-teahouse', 'county-tavern');
    const far = shortestPath(spatial.links, 'county-repair', 'county-brickworks');
    expect(near).toBeDefined();
    expect(far).toBeDefined();
    expect(near!.seconds).toBeLessThan(far!.seconds);
    // Main-street shops are street frontage: walking from the west end to the east end passes
    // intermediate shops (so their footfall can count the passing residents).
    const mainStreet = shortestPath(spatial.links, 'county-repair', 'county-clothing');
    expect(mainStreet).toBeDefined();
    expect(mainStreet!.path).toEqual(
      expect.arrayContaining(['county-noodle-shop', 'county-supermarket']),
    );
    // Outer production land is 2–4 km from the core: walking there takes longer than a core errand.
    const coreErrand = shortestPath(spatial.links, 'county-market', 'county-clinic');
    const outerTrip = shortestPath(spatial.links, 'county-market', 'farm-fields');
    expect(coreErrand!.seconds).toBeLessThan(outerTrip!.seconds);
  });

  test('every existing parcel id resolves to a placed map parcel and export carries the whole map', () => {
    const definition = countyTownG2DefinitionFor(150);
    const spatial = definition.spatial;
    if (spatial.layout !== 'explicit-areas' || spatial.version !== TOWN_ROAD_NETWORK_VERSION)
      throw new Error('road-network-map-required');
    const opening = countyG2Opening(150, 'county-town-2024-v2');
    const parcelIds = new Set(spatial.parcels.map((parcel) => parcel.parcelId));
    expect(parcelIds.size).toBe(spatial.parcels.length);
    for (const parcel of opening.parcels)
      expect(parcelIds.has(parcel.parcelId), parcel.parcelId).toBe(true);
    for (const parcelId of [
      'parcel-grant-centre-1',
      'parcel-grant-east-1',
      'parcel-grant-west-1',
      'parcel-grant-west-2',
      'parcel-grant-west-3',
      'parcel-commons-woodlot',
      'parcel-commons-fishpond',
    ])
      expect(parcelIds.has(parcelId), parcelId).toBe(true);
    for (const parcel of spatial.parcels) {
      expect(parcel.areaSqm).toBeGreaterThan(0);
      expect(parcel.widthM).toBeGreaterThan(0);
      expect(parcel.heightM).toBeGreaterThan(0);
      expect(parcel.use.length).toBeGreaterThan(0);
    }
    const exported = exportCountyG2Map(spatial);
    expect(exported.mapId).toBe(spatial.mapId);
    expect(exported.bounds).toEqual(spatial.mapBounds);
    expect(exported.places.length).toBe(spatial.places.length);
    expect(exported.roadNodes.length).toBe(spatial.roadNodes.length);
    expect(exported.roadSegments.length).toBe(spatial.roadSegments.length);
    expect(exported.parcels.length).toBe(spatial.parcels.length);
    expect(exported.transitLines.length).toBeGreaterThan(0);
    for (const line of exported.transitLines) {
      expect(line.stops.length).toBeGreaterThanOrEqual(2);
      expect(line.rideSeconds).toBeGreaterThan(0);
      expect(line.headwayMs).toBeGreaterThan(0);
      expect(line.seatCapacity).toBeGreaterThan(0);
    }
    expect(exported.walkingLinks.length).toBe(spatial.links.length);
    // The W3 transit lines use the map's own line ids, headways, seats and road-distance rides.
    const w3Lines = definition.w3?.transit?.lines ?? [];
    expect(w3Lines.length).toBe(exported.transitLines.length);
    for (const line of exported.transitLines) {
      const w3 = w3Lines.find((entry) => entry.lineId === line.lineId);
      expect(w3, line.lineId).toBeDefined();
      expect(w3!.headwayMs).toBe(line.headwayMs);
      expect(w3!.seatCapacity).toBe(line.seatCapacity);
      expect(w3!.rideSeconds).toBe(line.rideSeconds);
    }
  });

  test('opening default rents follow street bands (market/main dearer, back lanes cheaper)', () => {
    expect(rentBandOfPlace('county-market')).toBe('prime');
    expect(rentBandOfPlace('county-home-4')).toBe('back');
    expect(rentBandOfPlace('farm-fields')).toBe('outer');
    const opening = countyG2Opening(150, 'county-town-2024-v2');
    const rents = opening.enterprises.map((enterprise) => ({
      band: rentBandOfPlace(enterprise.placeId),
      rent: enterprise.monthlyRent,
    }));
    const primeRents = rents.filter((entry) => entry.band === 'prime').map((entry) => entry.rent);
    const cheaperRents = rents
      .filter((entry) => entry.band === 'side' || entry.band === 'back' || entry.band === 'outer')
      .map((entry) => entry.rent);
    expect(primeRents.length).toBeGreaterThan(0);
    expect(cheaperRents.length).toBeGreaterThan(0);
    expect(Math.max(...primeRents)).toBeGreaterThan(Math.min(...cheaperRents));
  });
});
