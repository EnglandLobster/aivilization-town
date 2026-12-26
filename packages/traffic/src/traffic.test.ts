import { describe, expect, test } from 'vitest';
import {
  applyTrafficHour,
  bestWay,
  edgeBetween,
  foundTraffic,
  graphOf,
  HOUR_MS,
  lorryTimes,
  runKey,
  secondsOf,
  standAt,
  trafficHour,
  waysBetween,
  withRoad,
  type Door,
  type HourInput,
  type Streets,
  type TrafficState,
  type TrafficTerms,
} from '.';

/** A main street from the gate over a bridge to the market and on to the school, houses along it. */
const node = (nodeId: string, x: number, y = 0) => ({ nodeId, x, y, kind: 'frontage' as const });
const piece = (from: string, to: string, lengthM: number, widthM = 10, kind = 'main' as const) => ({
  segmentId: `${from}-${to}`,
  fromNodeId: from,
  toNodeId: to,
  lengthM,
  name: '大街',
  kind,
  widthM,
  zone: 'home' as const,
});
const streets: Streets = {
  nodes: [node('gate', 0), node('bridge', 200), node('market', 260), node('school', 700)],
  pieces: [
    piece('gate', 'bridge', 200),
    { ...piece('bridge', 'market', 60), bridge: true },
    piece('market', 'school', 440),
  ],
  doors: {
    gate: { node: 0, metres: 0 },
    market: { node: 2, metres: 0 },
    school: { node: 3, metres: 0 },
  },
  lots: {},
};
const terms: TrafficTerms = {
  version: 'traffic-v1',
  pace: { walk: 0.2, ebike: 0.74, car: 1, bus: 0.6, lorry: 0.6 },
  setOff: { ebike: 60 },
  secondsPerYuan: 200,
  clear: { street: 0.6, bridge: 0.45, stalls: 0.3 },
  room: { walk: 1, ebike: 2.5, car: 12, bus: 20, lorry: 20 },
  lines: [
    {
      lineId: 'one',
      name: '1路',
      stops: ['gate', 'market', 'school'],
      headwayMinutes: 20,
      firstMinute: 360,
      lastMinute: 1260,
      seats: 4,
      fareCents: 100,
    },
  ],
  runCents: 300,
  outings: [
    { purpose: 'work', to: 'work', perHousehold: 1, byHour: { 7: 1 }, staysHours: 4 },
    {
      purpose: 'market',
      to: 'market',
      perHousehold: 0.4,
      onMarketDay: 1,
      byHour: { 8: 1 },
      staysHours: 1,
    },
  ],
  bikes: 0.4,
  cars: 0.1,
  carCentsPerKm: 60,
  fair: { comersPerHousehold: 3, byHour: { 8: 1 }, staysHours: 2, stallsWithinM: 70 },
  restock: { everyDays: 1, hours: [6] },
  otherWork: {},
  siteHands: 2,
  gate: 'gate',
  market: 'market',
  school: 'school',
  clinic: 'school',
};
const town = (): TrafficState => foundTraffic(terms, streets, 0);
const doors: readonly Door[] = Array.from({ length: 20 }, (_, i) => ({
  ...standAt(streets, { x: 20 + i * 33, y: 0 }),
  street: '大街',
  households: 12,
  jobs: i % 3 === 0 ? 30 : 0,
  shop: i % 5 === 0 ? 1 : 0,
}));
const input = (hour: number, more: Partial<HourInput> = {}): HourInput => ({
  at: hour * HOUR_MS,
  fair: false,
  seed: 's',
  doors,
  roadsIn: [{ node: 0, metres: 0, street: '大街' }],
  squareSqm: 200,
  visits: [],
  sites: [],
  ...more,
});
const names = () => ({ name: '', id: '' });
const [gate, market, school] = [streets.doors.gate!, streets.doors.market!, streets.doors.school!];

describe('one way-finding for everybody', () => {
  test('the bus is walked to, waited for and ridden, and costs its fare', () => {
    const state = town();
    const at = 8 * HOUR_MS + 5 * 60_000;
    const ways = waysBetween(state, { from: gate, to: school, at, ebike: false });
    const bus = ways.find(({ by }) => by === 'bus')!;
    expect(bus.legs.map(({ mode }) => mode)).toEqual(['wait', 'bus']);
    expect(bus.legs[0]!.seconds).toBe(15 * 60);
    expect(bus.cents).toBe(100);
    expect(bus.runs).toEqual([runKey('one', false, 8 * HOUR_MS + 20 * 60_000)]);
    // A yuan is worth two hundred seconds; without one they walk.
    expect(bestWay(state, ways)!.by).toBe('bus');
    expect(bestWay(state, ways, { maxCents: 0 })!.by).toBe('walk');
  });

  test('a full bus leaves without them, and after the last one there is none', () => {
    const full = { ...town(), seats: { [runKey('one', false, 8 * HOUR_MS)]: 4 } };
    const next = waysBetween(full, { from: gate, to: school, at: 8 * HOUR_MS, ebike: false });
    expect(next.find(({ by }) => by === 'bus')!.runs).toEqual([
      runKey('one', false, 8 * HOUR_MS + 20 * 60_000),
    ]);
    const night = waysBetween(town(), { from: gate, to: school, at: 23 * HOUR_MS, ebike: true });
    expect(night.map(({ by }) => by)).toEqual(['walk', 'ebike']);
  });

  test('a road that is opened is a way from then on', () => {
    const before = town();
    const seconds = (state: TrafficState) =>
      bestWay(state, waysBetween(state, { from: gate, to: school, at: 0, ebike: false }), {
        by: 'walk',
      })!.seconds;
    const bend: Streets = {
      ...streets,
      nodes: [
        node('gate', 0),
        node('bridge', 0, 300),
        node('market', 300, 300),
        node('school', 300),
      ],
      pieces: [
        piece('gate', 'bridge', 300),
        piece('bridge', 'market', 300),
        piece('market', 'school', 300),
      ],
    };
    const round = { ...before, streets: bend };
    const road = {
      roadId: 'new',
      name: '新路',
      kind: 'street' as const,
      widthM: 8,
      zone: 'home' as const,
      points: [
        { x: 0, y: 0 },
        { x: 300, y: 0 },
      ],
    };
    const opened = { ...round, streets: withRoad(bend, road) };
    expect(seconds(opened)).toBe(seconds(round) / 3);
    expect(opened.streets.nodes.slice(0, 4)).toEqual(bend.nodes);
  });
});

describe('the list of an hour', () => {
  test('whoever goes out comes back, and everybody is on streets that join', () => {
    let state = town();
    const count = { out: 0, back: 0 };
    for (let hour = 5; hour < 14; hour += 1) {
      const drawn = trafficHour(state, input(hour));
      const graph = graphOf(state.streets);
      for (const { who, purpose, n, from, to, legs } of drawn.trips) {
        expect(from.node === to.node && from.metres === to.metres).toBe(false);
        expect(secondsOf(legs)).toBeGreaterThan(0);
        for (const { path } of legs)
          path.slice(1).forEach((to_, i) => edgeBetween(graph, path[i]!, to_));
        if (who === 'household') count[purpose === 'home' ? 'back' : 'out'] += n;
      }
      state = applyTrafficHour(state, drawn, names);
    }
    expect(count.out).toBeGreaterThan(240);
    expect(count.back).toBe(count.out);
  });

  test('a market day slows the street by the market, more on wheels than on foot', () => {
    const slowest = (fair: boolean) => {
      const drawn = trafficHour(town(), input(8, { fair }));
      return drawn.roads.find(([a, b]) => a === 1 && b === 2)!;
    };
    const [plain, fair] = [slowest(false), slowest(true)];
    expect(fair[2]).toBeGreaterThan(plain[2]);
    expect(fair[5]).toBeLessThan(plain[5]);
    expect(fair[5]).toBeLessThan(fair[4]);
    const way = (roads: TrafficState['roads']) =>
      bestWay(
        { terms },
        waysBetween({ ...town(), roads }, { from: gate, to: market, at: 0, ebike: true }),
        {
          by: 'ebike',
        },
      )!.seconds;
    expect(way([fair])).toBeGreaterThan(way([plain]));
  });

  test('goods are loaded once they are in, and are there later when the street is crowded', () => {
    const readyAt = 8 * HOUR_MS + 50 * 60_000;
    const lorry = (fair: boolean) => {
      const load = { from: 'gate', to: 'school', goods: '砖', of: 'shop' };
      const hour = trafficHour(
        {
          ...town(),
          loads: [
            { ...load, id: 'a', readyAt },
            { ...load, id: 'b', readyAt: 0 },
          ],
        },
        input(8, { fair }),
      );
      const carrying = hour.trips.filter(({ carries }) => carries !== undefined);
      expect(carrying.map(({ carries, n }) => [carries, n])).toEqual([[['a', 'b'], 1]]);
      return lorryTimes(carrying[0]!);
    };
    const [calm, crowded] = [lorry(false), lorry(true)];
    expect(calm.departsAt).toBe(readyAt);
    expect(calm.arrivesAt).toBeGreaterThan(readyAt);
    expect(crowded.arrivesAt).toBeGreaterThan(calm.arrivesAt);
  });
  test('goods that changed hands are driven there, and the lorry goes back empty', () => {
    const state = {
      ...town(),
      loads: [{ from: 'gate', to: 'school', goods: '砖', of: 'firm-1' }],
    };
    const lorries = trafficHour(state, input(11)).trips.filter(({ who }) => who === 'firm');
    expect(lorries.map(({ purpose, goods }) => [purpose, goods])).toEqual([
      ['delivery', '砖'],
      ['empty', undefined],
    ]);
  });
});
