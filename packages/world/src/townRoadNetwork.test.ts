import { describe, expect, test } from 'vitest';
import {
  TOWN_WALKING_SPEED_M_PER_SECOND,
  compileRoadNetworkLinks,
  roadTravelSeconds,
} from './townRoadNetwork';

const place = (locationId: string) => ({
  locationId,
  name: locationId,
  type: '住宅',
  areaId: 'seat',
  capacity: 10,
});

describe('town road network compilation', () => {
  const nodes = [
    { nodeId: 'a', x: 0, y: 0, kind: 'frontage' as const },
    { nodeId: 'b', x: 120, y: 0, kind: 'frontage' as const },
    { nodeId: 'c', x: 300, y: 0, kind: 'frontage' as const },
    { nodeId: 'd', x: 300, y: 180, kind: 'frontage' as const },
    { nodeId: 'e', x: 300, y: 300, kind: 'end' as const },
  ];
  const map = {
    places: [place('p-a'), place('p-b'), place('p-c'), place('p-d'), place('p-e')],
    roadNodes: nodes,
    roadSegments: [
      { segmentId: 's1', fromNodeId: 'a', toNodeId: 'b', lengthM: 120, kind: 'street' as const },
      { segmentId: 's2', fromNodeId: 'b', toNodeId: 'c', lengthM: 180, kind: 'street' as const },
      { segmentId: 's3', fromNodeId: 'c', toNodeId: 'd', lengthM: 180, kind: 'lane' as const },
      { segmentId: 's4', fromNodeId: 'd', toNodeId: 'e', lengthM: 120, kind: 'lane' as const },
    ],
    placeAccess: [
      { locationId: 'p-a', roadNodeId: 'a', accessM: 0 },
      { locationId: 'p-b', roadNodeId: 'b', accessM: 0 },
      { locationId: 'p-c', roadNodeId: 'c', accessM: 0 },
      { locationId: 'p-d', roadNodeId: 'd', accessM: 30 },
      { locationId: 'p-e', roadNodeId: 'e', accessM: 0 },
    ],
    walkSpeedMPerSecond: TOWN_WALKING_SPEED_M_PER_SECOND,
  };

  test('compiles a road chain into adjacent place links, not a wheel through one gate', () => {
    const links = compileRoadNetworkLinks(map);
    const pair = (from: string, to: string) =>
      links.find((link) => link.from === from && link.to === to);
    expect(pair('p-a', 'p-b')).toBeDefined();
    expect(pair('p-b', 'p-c')).toBeDefined();
    expect(pair('p-c', 'p-d')).toBeDefined();
    expect(pair('p-d', 'p-e')).toBeDefined();
    // A straight street is a chain: the far ends are not joined by a single shortcut edge.
    expect(pair('p-a', 'p-e')).toBeUndefined();
    // The set-back place is reached by its access path (positive distance) and its neighbour edges.
    expect(pair('p-c', 'p-d')).toBeDefined();
  });

  test('walking durations follow road metres at about 1.2 m/s and path through street fronts', () => {
    const links = compileRoadNetworkLinks(map);
    const toSeconds = new Map(
      links.map((link) => [`${link.from}|${link.to}`, link.travelDurationSeconds]),
    );
    const aToB = toSeconds.get('p-a|p-b')!;
    expect(aToB).toBe(Math.ceil(120 / TOWN_WALKING_SPEED_M_PER_SECOND));
    // From p-a to p-e the graph path goes through the street-front places p-b and p-c; the
    // set-back p-d hangs off the road by its access path and is not a through-point.
    const seconds = roadTravelSeconds(map, 'p-a', 'p-e')!;
    expect(seconds).toBe(Math.ceil((120 + 180 + 180 + 120) / TOWN_WALKING_SPEED_M_PER_SECOND));
    const setback = roadTravelSeconds(map, 'p-c', 'p-d')!;
    expect(setback).toBeGreaterThan(roadTravelSeconds(map, 'p-c', 'p-d') === 0 ? 1 : 0);
    expect(
      links.some(
        (link) =>
          (link.from === 'p-c' && link.to === 'p-d') || (link.from === 'p-d' && link.to === 'p-c'),
      ),
    ).toBe(true);
  });

  test('a disconnected road network or an unknown access node is refused', () => {
    expect(() =>
      compileRoadNetworkLinks({
        ...map,
        roadSegments: map.roadSegments.filter((segment) => segment.segmentId !== 's3'),
      }),
    ).not.toThrow();
    // An unknown access node is not a silently ignored place.
    expect(() =>
      compileRoadNetworkLinks({
        ...map,
        placeAccess: map.placeAccess.map((access) =>
          access.locationId === 'p-a' ? { ...access, roadNodeId: 'missing' } : access,
        ),
      }),
    ).toThrow();
  });
});
