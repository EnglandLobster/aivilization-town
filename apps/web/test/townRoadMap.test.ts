import { expect, test } from 'vitest';
import type { AtlasMap, AtlasSite, TownAtlas } from '@aivilization/observability';
import { townPlan } from '../client/society/atlas/city/plan';
import { plotsOf, waysOf, whereabouts } from '../client/society/atlas/city/residents';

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
    .map((n) => ({
      ...n,
      locationId: n.nodeId,
      widthM: 40,
      heightM: 32,
      ground: {
        x: n.x,
        y: n.y + (n.y ? 20 : -20),
        widthM: 14,
        depthM: 12,
        facing: n.y ? Math.PI : 0,
      },
    })),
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
  square: { x: 160, y: 40, widthM: 30, depthM: 20, facing: 0 },
  middle: { x: 40, y: 40 },
  waters: [],
  transitLines: [{ name: 'bus', stops: ['a', 'b'], headwayMs: 60000, rideSeconds: 20 }],
};
const plan = townPlan(map, 'other');

test('a trip follows the recorded itinerary and is never declared finished by the clock', () => {
  const ways = waysOf(plan, map);
  const walk = { mode: 'walk' as const, path: [0, 1, 2, 3], seconds: 3 };
  const journey = {
    from: 'a',
    to: 'b',
    purpose: 'shopping' as const,
    legs: [walk],
    departedAt: 1000,
    arrivesAt: 4000,
  };
  const person: TownAtlas['people'][number] = {
    residentId: 'walker',
    locationId: 'a',
    category: 'resident',
    activity: { stage: 'walking', since: 100 },
    journey,
  };
  const bus = [
    { mode: 'wait' as const, path: [0], seconds: 1, line: 'one' },
    { mode: 'bus' as const, path: [0, 3], seconds: 2, line: 'one' },
  ];
  const riders = ['one', 'two'].map((residentId) => ({
    ...person,
    residentId,
    journey: { ...journey, legs: bus },
  }));
  const where = whereabouts(plan, ways, [person, ...riders]);
  const shop = plan.at(80, 80);
  expect(where.trips.get('walker')!.way[0]!.line!.nearest(shop).distance).toBeLessThan(10);
  expect(where.trips.get('one')!.way[1]!.line!.nearest(shop).distance).toBeGreaterThan(15);
  // They wait at the stop, and then sit in the same bus.
  expect(where.at(1500).get('one')).toMatchObject({ mode: 'wait', walked: 0 });
  expect(where.at(2500).get('one')).toEqual(where.at(2500).get('two'));
  expect(where.at(2500).get('one')!.bus).toBeDefined();
  expect(where.at(9990)).toEqual(where.at(4000));
  expect(where.indoors.size).toBe(0);
});

test('a tenant shares its address, a building stands on its own parcel, and no lot is invented', () => {
  const project: AtlasSite = {
    id: 'stock:new',
    slot: 90,
    kind: 'construction',
    name: 'site',
    firms: [],
    building: { id: 'new', parcel: 'parcel', area: 70, status: 'under-construction' },
  };
  const plots = plotsOf(plan, [
    ...sites,
    project,
    { ...sites[0]!, id: 'firm:tenant' },
    { ...project, id: 'lost', building: { ...project.building!, parcel: 'missing' } },
  ]);
  expect(plots.map((p) => p.lot.id)).toEqual(['place:a', 'place:shop', 'place:b', 'parcel:parcel']);
});
