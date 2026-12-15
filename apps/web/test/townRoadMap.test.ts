import { expect, test } from 'vitest';
import type { AtlasMap, AtlasSite, TownAtlas } from '@aivilization/observability';
import { mappedPlots, roadNetwork } from '../client/society/atlas/roads';
import { trafficPlan } from '../client/society/atlas/travel';
import { landscape } from '../client/society/atlas/landscape';

const nodes = [
  { nodeId: 'a', x: 0, y: 0 },
  { nodeId: 'turn', x: 0, y: 80 },
  { nodeId: 'shop', x: 80, y: 80 },
  { nodeId: 'b', x: 80, y: 0 },
];
const sites: AtlasSite[] = ['a', 'shop', 'b'].map((locationId, slot) => ({
  locationId,
  slot,
  id: 'place:' + locationId,
  name: locationId,
  kind: 'market',
  firms: [],
}));
const map: AtlasMap = {
  version: 'town-road-network-v1',
  mapId: 'other',
  bounds: { widthM: 240, heightM: 320 },
  blocks: [],
  landUses: [],
  roadNodes: nodes,
  places: nodes
    .filter((n) => n.nodeId !== 'turn')
    .map((n) => ({ ...n, locationId: n.nodeId, widthM: 40, heightM: 32 })),
  placeAccess: sites.map((s) => ({ locationId: s.name, roadNodeId: s.name, accessM: 0 })),
  roadSegments: nodes.map((n, i) => ({
    fromNodeId: n.nodeId,
    toNodeId: nodes[(i + 1) % nodes.length]!.nodeId,
    lengthM: 80,
    kind: 'street',
  })),
  parcels: [
    {
      parcelId: 'parcel',
      x: 120,
      y: 144,
      widthM: 16,
      heightM: 32,
      areaSqm: 512,
      use: 'residential',
    },
  ],
  transitLines: [{ name: 'bus', stops: ['a', 'b'], headwayMs: 60000, rideSeconds: 20 }],
};
test('recorded intermediate frontages override the direct street, with junctions filled by distance', () => {
  const plots = mappedPlots(map, sites);
  const roads = roadNetwork(map, plots);
  const journey = {
    from: 'a',
    to: 'b',
    via: ['a', 'shop', 'b'],
    departedAt: 100,
    arrivesAt: 400,
    mode: 'walk' as const,
  };
  const walker: TownAtlas['people'][number] = {
    residentId: 'walker',
    locationId: 'a',
    category: 'resident',
    activity: { stage: 'walking', since: 100 },
    journey,
  };
  const riders = ['one', 'two'].map((residentId) => ({
    ...walker,
    residentId,
    journey: { ...journey, via: ['a', 'b'], mode: 'ride' as const },
  }));
  const plan = trafficPlan(plots, [walker, ...riders], roads);
  expect(plan.trips.get('walker')?.path.points).toEqual([
    { x: 0, z: 0 },
    { x: 0, z: 10 },
    { x: 10, z: 10 },
    { x: 10, z: 0 },
  ]);
  expect(plan.at(300).get('walker')).toMatchObject({ x: 10, z: 10 });
  const earlier = plan.at(200);
  expect(earlier.get('walker')).toMatchObject({ x: 0, z: 10 });
  expect(plan.at(250).get('one')).toMatchObject({ x: 5, z: 0 });
  expect(earlier.get('one')).toEqual(earlier.get('two'));
  expect(plan.trips.get('one')?.path).toEqual(roads.lines[0]!.path);
  expect(plan.at(200)).toEqual(earlier);
  expect(roads.route(['a', 'unknown', 'b'], false)).toBeUndefined();
  const broken = roadNetwork({ ...map, roadSegments: map.roadSegments.slice(0, 3) }, plots);
  expect(broken.route(['a', 'b'], false)).toBeUndefined();
  expect(broken.route(['a', 'b'], true)?.length).toBe(30);
});
test('the parcel wins over slots and addresses, including after rewind, and no lot is invented', () => {
  const project: AtlasSite = {
    id: 'stock:new',
    slot: 90,
    kind: 'construction',
    name: 'site',
    firms: [],
    building: {
      id: 'new',
      parcel: 'parcel',
      area: 70,
      status: 'under-construction',
      uses: ['residential'],
    },
  };
  const home = {
    ...project,
    id: 'place:new',
    locationId: 'new',
    kind: 'residence',
    building: { ...project.building!, status: 'completed' },
  };
  const plots = mappedPlots(map, [
    ...sites,
    home,
    { ...sites[0]!, id: 'firm:tenant' },
    { ...project, building: { ...project.building!, parcel: 'missing' } },
    { id: 'institution:bank', slot: 20, name: 'bank', kind: 'bank', firms: [] },
  ]);
  expect(plots).toHaveLength(4);
  for (const p of [plots.at(-1), mappedPlots(map, [project])[0]])
    expect(p).toMatchObject({ x: 16, z: 20, width: 2, depth: 4 });
  const roads = roadNetwork(map, plots);
  expect(roads.route(['a', 'b', 'new'], false)?.points).toEqual([
    { x: 0, z: 0 },
    { x: 10, z: 0 },
    { x: 16, z: 20 },
  ]);
  const town = landscape(map, plots, roads);
  try {
    expect(town.heights.size).toBe(4);
    expect(town.heights.get(home.id)).toBeGreaterThan(0);
  } finally {
    town.m.dispose();
  }
});

test('both directions of a bus use the same junctions when routes tie', () => {
  const loop = {
    ...map,
    roadNodes: [
      { nodeId: 'a', x: 0, y: 0 },
      { nodeId: 'b', x: 8, y: 8 },
      { nodeId: 'x', x: 2, y: 6 },
      { nodeId: 'y', x: 6, y: 2 },
    ],
    roadSegments: [
      { fromNodeId: 'a', toNodeId: 'x', lengthM: 6, kind: 'street' },
      { fromNodeId: 'x', toNodeId: 'b', lengthM: 4, kind: 'street' },
      { fromNodeId: 'a', toNodeId: 'y', lengthM: 4, kind: 'street' },
      { fromNodeId: 'y', toNodeId: 'b', lengthM: 6, kind: 'street' },
    ],
  };
  const roads = roadNetwork(loop, []);
  const outbound = roads.lines[0]!.path!.points;
  expect(roads.route(['b', 'a'], true)?.points).toEqual([...outbound].reverse());
});
