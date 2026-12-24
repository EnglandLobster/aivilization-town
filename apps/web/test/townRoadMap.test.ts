import { expect, test } from 'vitest';
import type { AtlasMap, AtlasSite, TownAtlas } from '@aivilization/observability';
import { townPlan } from '../client/society/atlas/city/plan';
import { journeysOf, plotsOf, whereabouts } from '../client/society/atlas/city/residents';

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
const plan = townPlan(map, 'other');

test('a trip follows the recorded itinerary and is never declared finished by the clock', () => {
  const journeys = journeysOf(plan, map);
  const journey = { from: 'a', to: 'b', via: ['a', 'shop', 'b'], departedAt: 100, arrivesAt: 400 };
  const person: TownAtlas['people'][number] = {
    residentId: 'walker',
    locationId: 'a',
    category: 'resident',
    activity: { stage: 'walking', since: 100 },
    journey: { ...journey, mode: 'walk' },
  };
  const riders = ['one', 'two'].map((residentId) => ({
    ...person,
    residentId,
    journey: { ...journey, via: ['a', 'b'], mode: 'ride' as const },
  }));
  const where = whereabouts(plan, journeys, [person, ...riders]);
  const { path } = where.trips.get('walker')!;
  const shop = plan.at(80, 80);
  expect(path.nearest(shop).distance).toBeLessThan(10);
  expect(where.trips.get('one')!.path.nearest(shop).distance).toBeGreaterThan(20);
  expect(where.at(250).get('one')).toEqual(where.at(250).get('two'));
  expect(where.at(999)).toEqual(where.at(400));
  expect(where.indoors.size).toBe(0);
  expect(journeys.route(['a', 'unknown', 'b'], false)).toBeUndefined();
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
