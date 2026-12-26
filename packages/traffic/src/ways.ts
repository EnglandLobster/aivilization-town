/**
 * The one way-finding of the town. A way is looked for on the pieces of street, each taking as long
 * as it does this hour, on foot, on a bicycle, by bus with the walk to and from the stop, or with a
 * lorry. What is compared is time, and money at what it is worth in time; people may also say how
 * they go and what it may cost.
 */
import {
  DAY_MS,
  runKey,
  secondsOf,
  type BusLine,
  type Leg,
  type Mode,
  type RoadHour,
  type TrafficState,
  type TrafficTerms,
} from './model';
import {
  edgeBetween,
  graphOf,
  type Edge,
  type Stand,
  type StreetGraph,
  type Streets,
} from './streets';

type Pace = { readonly foot: number; readonly wheels: number };
const EMPTY: Pace = { foot: 1, wheels: 1 };
const paces = new WeakMap<readonly RoadHour[], WeakMap<StreetGraph, readonly Pace[]>>();
/** How fast one gets along each edge this hour, as a share of an empty street. */
export function pacesOf(graph: StreetGraph, roads: readonly RoadHour[]): readonly Pace[] {
  let byGraph = paces.get(roads);
  if (byGraph === undefined) paces.set(roads, (byGraph = new WeakMap()));
  let known = byGraph.get(graph);
  if (known === undefined) {
    const out: Pace[] = graph.edges.map(() => EMPTY);
    for (const [a, b, , , foot, wheels] of roads) {
      // A street cut in two by a new road is empty until the next hour.
      if (!graph.at[a]?.some((i) => graph.edges[i]!.a === b || graph.edges[i]!.b === b)) continue;
      out[edgeBetween(graph, a, b)] = { foot: foot / 1000, wheels: wheels / 1000 };
    }
    byGraph.set(graph, (known = out));
  }
  return known;
}

/** A lorry, a bus or a car keeps to streets made for it as long as there are any. */
const WIDE = { main: 1, street: 1, rural: 1, lane: 1.6, path: 4 } as const;
const isHeavy = (mode: Mode) => mode === 'car' || mode === 'bus' || mode === 'lorry';

/** The fewest seconds from one node to every other, and the node each is reached from. */
type Tree = { readonly cost: Float64Array; readonly from: Int32Array };
const trees = new WeakMap<readonly RoadHour[], WeakMap<StreetGraph, Map<string, Tree>>>();

function grow(graph: StreetGraph, pace: number, mode: Mode, roads: readonly Pace[], start: number) {
  const n = graph.at.length;
  const cost = new Float64Array(n).fill(Infinity);
  const from = new Int32Array(n).fill(-1);
  const done = new Uint8Array(n);
  cost[start] = 0;
  // A binary heap of node numbers by cost, then by number.
  const heap: number[] = [start];
  const at: number[] = [0];
  const less = (i: number, j: number) =>
    at[i]! < at[j]! || (at[i]! === at[j]! && heap[i]! < heap[j]!);
  const swap = (i: number, j: number) => {
    [heap[i], heap[j]] = [heap[j]!, heap[i]!];
    [at[i], at[j]] = [at[j]!, at[i]!];
  };
  const push = (node: number, value: number) => {
    heap.push(node);
    at.push(value);
    for (let i = heap.length - 1; i > 0; ) {
      const up = (i - 1) >> 1;
      if (!less(i, up)) break;
      swap(i, up);
      i = up;
    }
  };
  while (heap.length > 0) {
    const node = heap[0]!;
    swap(0, heap.length - 1);
    heap.pop();
    at.pop();
    for (let i = 0; ; ) {
      const [l, r] = [2 * i + 1, 2 * i + 2];
      let least = i;
      if (l < heap.length && less(l, least)) least = l;
      if (r < heap.length && less(r, least)) least = r;
      if (least === i) break;
      swap(i, least);
      i = least;
    }
    if (done[node]) continue;
    done[node] = 1;
    for (const i of graph.at[node]!) {
      const edge = graph.edges[i]!;
      const to = edge.a === node ? edge.b : edge.a;
      if (done[to]) continue;
      const next =
        cost[node]! +
        secondsAlong(edge, pace, mode, roads[i]!) * (isHeavy(mode) ? WIDE[edge.kind] : 1);
      if (next < cost[to]!) {
        cost[to] = next;
        from[to] = node;
        push(to, next);
      }
    }
  }
  return { cost, from };
}
const secondsAlong = (edge: Edge, pace: number, mode: Mode, road: Pace): number =>
  edge.metres / (pace * (mode === 'walk' ? road.foot : road.wheels));

/** What finding a way needs to know of the town. */
export type OnStreets = Pick<TrafficState, 'streets' | 'roads'> & {
  readonly terms: Pick<TrafficTerms, 'pace'>;
};
type Traveller = Pick<TrafficState, 'streets' | 'roads' | 'terms' | 'seats' | 'busesStopped'>;
/** Streets with nobody on them. */
export const EMPTY_ROADS: readonly RoadHour[] = [];

function treeFrom({ streets, roads, terms }: OnStreets, mode: Mode, start: number): Tree {
  const graph = graphOf(streets);
  let byGraph = trees.get(roads);
  if (byGraph === undefined) trees.set(roads, (byGraph = new WeakMap()));
  let known = byGraph.get(graph);
  if (known === undefined) byGraph.set(graph, (known = new Map()));
  const key = `${mode}/${terms.pace[mode]}/${start}`;
  let tree = known.get(key);
  if (tree === undefined)
    known.set(key, (tree = grow(graph, terms.pace[mode], mode, pacesOf(graph, roads), start)));
  return tree;
}

/** The leg along given nodes, as long as it takes this hour. */
export function legAlong(
  on: OnStreets,
  mode: Mode,
  path: readonly number[],
  /** Metres to the first node and from the last. */
  ends = 0,
): Leg {
  const graph = graphOf(on.streets);
  const roads = pacesOf(graph, on.roads);
  let metres = ends;
  let seconds = ends / on.terms.pace[mode];
  for (let i = 1; i < path.length; i += 1) {
    const k = edgeBetween(graph, path[i - 1]!, path[i]!);
    metres += graph.edges[k]!.metres;
    seconds += secondsAlong(graph.edges[k]!, on.terms.pace[mode], mode, roads[k]!);
  }
  return {
    mode,
    path,
    metres: Math.round(metres * 10) / 10,
    seconds: metres === 0 ? 0 : Math.max(1, Math.ceil(seconds - 1e-9)),
  };
}

/** One leg from door to door by one means, or none where no street leads there. */
export function legBetween(on: OnStreets, mode: Mode, from: Stand, to: Stand): Leg | undefined {
  const tree = treeFrom(on, mode, from.node);
  if (!Number.isFinite(tree.cost[to.node]!)) return undefined;
  const path = [to.node];
  for (let at = to.node; at !== from.node; path.push(at)) at = tree.from[at]!;
  path.reverse();
  // Two doors on one piece of street are as far apart as they are, not by way of its corner.
  const ends = from.node === to.node ? Math.abs(from.metres - to.metres) : from.metres + to.metres;
  return legAlong(on, mode, path, ends);
}

const PACE_ONE = { walk: 1, ebike: 1, car: 1, bus: 1, lorry: 1 };
/** Metres from door to door along the streets. */
export const metresBetween = (streets: Streets, from: Stand, to: Stand): number | undefined =>
  legBetween({ streets, roads: EMPTY_ROADS, terms: { pace: PACE_ONE } }, 'walk', from, to)?.metres;

/** Seconds on foot from somewhere to every node; the walk from there to a door is not in it. */
export function walkFrom(on: OnStreets, from: Stand): (to: Stand) => number {
  const { cost } = treeFrom(on, 'walk', from.node);
  const pace = on.terms.pace.walk;
  return (to) =>
    to.node === from.node
      ? Math.abs(from.metres - to.metres) / pace
      : cost[to.node]! + (from.metres + to.metres) / pace;
}

export type Way = {
  readonly by: 'walk' | 'ebike' | 'car' | 'bus';
  readonly legs: readonly Leg[];
  readonly seconds: number;
  readonly cents: number;
  /** The runs it takes a seat on. */
  readonly runs: readonly string[];
};

/** The next run of a line one way, at a stop after an instant, with the seats it has free. */
export function nextRun(
  line: BusLine,
  after: number,
  /** From leaving the first stop to being at this one. */
  offsetMs: number,
  free: (departsAt: number) => boolean = () => true,
): number | undefined {
  const step = line.headwayMinutes * 60_000;
  const midnight = Math.floor(after / DAY_MS) * DAY_MS;
  const first = midnight + line.firstMinute * 60_000;
  // Tonight's last bus is gone: nobody waits at a stop until tomorrow.
  const last = midnight + line.lastMinute * 60_000;
  const next = Math.max(0, Math.ceil((after - offsetMs - first) / step));
  for (let tried = 0; tried < 16; tried += 1) {
    const departsAt = first + (next + tried) * step;
    if (departsAt > last) return undefined;
    if (free(departsAt)) return departsAt;
  }
  return undefined;
}

/** Longer than this nobody waits at a stop. */
const PATIENCE_S = 45 * 60;

/** By bus, with the walks to and from the stops; earliest there. */
function busWay(on: Traveller, from: Stand, to: Stand, at: number): Way | undefined {
  const { terms, streets, seats } = on;
  if (on.busesStopped === true) return undefined;
  type Label = {
    readonly stop: string;
    readonly at: number;
    readonly legs: readonly Leg[];
    readonly cents: number;
    readonly runs: readonly string[];
  };
  const stand = (stop: string): Stand => streets.doors[stop]!;
  const best = new Map<string, number>();
  const open: Label[] = [];
  const reach = (label: Label) => {
    if (label.at >= (best.get(label.stop) ?? Infinity)) return;
    best.set(label.stop, label.at);
    open.push(label);
  };
  for (const stop of new Set(terms.lines.flatMap((line) => line.stops))) {
    const walk = legBetween(on, 'walk', from, stand(stop));
    if (walk !== undefined)
      reach({
        stop,
        at: at + walk.seconds * 1000,
        legs: walk.metres === 0 ? [] : [walk],
        cents: 0,
        runs: [],
      });
  }
  let arrived: Way | undefined;
  while (open.length > 0) {
    open.sort((a, b) => a.at - b.at || (a.stop < b.stop ? -1 : 1));
    const label = open.shift()!;
    if (label.at > best.get(label.stop)!) continue;
    if (label.runs.length > 0) {
      const walk = legBetween(on, 'walk', stand(label.stop), to);
      if (walk !== undefined) {
        const legs = walk.metres === 0 ? label.legs : [...label.legs, walk];
        const seconds = secondsOf(legs);
        if (arrived === undefined || seconds < arrived.seconds)
          arrived = { by: 'bus', legs, seconds, cents: label.cents, runs: label.runs };
      }
    }
    if (label.runs.length === 2) continue;
    for (const line of terms.lines)
      for (const back of [false, true]) {
        const stops = back ? [...line.stops].reverse() : line.stops;
        const i = stops.indexOf(label.stop);
        if (i < 0 || i === stops.length - 1) continue;
        const rides = stops
          .slice(1)
          .map((stop, k) => legBetween(on, 'bus', stand(stops[k]!), stand(stop))!);
        const offset = secondsOf(rides.slice(0, i)) * 1000;
        const run = nextRun(line, label.at, offset, (departsAt) => {
          const key = runKey(line.lineId, back, departsAt);
          return (seats[key] ?? 0) < line.seats;
        });
        if (run === undefined) continue;
        const wait = Math.ceil((run + offset - label.at) / 1000);
        if (wait > PATIENCE_S) continue;
        for (let k = i; k < rides.length; k += 1) {
          const ride = rides.slice(i, k + 1);
          reach({
            stop: stops[k + 1]!,
            at: label.at + (wait + secondsOf(ride)) * 1000,
            cents: label.cents + line.fareCents,
            runs: [...label.runs, runKey(line.lineId, back, run)],
            legs: [
              ...label.legs,
              {
                mode: 'wait',
                path: [stand(label.stop).node],
                metres: 0,
                seconds: wait,
                line: line.lineId,
              },
              {
                mode: 'bus',
                path: ride.flatMap((leg, r) => (r === 0 ? leg.path : leg.path.slice(1))),
                metres: ride.reduce((sum, leg) => sum + leg.metres, 0),
                seconds: secondsOf(ride),
                line: line.lineId,
              },
            ],
          });
        }
      }
  }
  return arrived;
}

/** Every way somebody has to get from one place to another now. */
export function waysBetween(
  on: Traveller,
  input: {
    readonly from: Stand;
    readonly to: Stand;
    readonly at: number;
    readonly ebike: boolean;
    readonly car?: boolean;
  },
): readonly Way[] {
  const { from, to, at } = input;
  const one = (by: 'walk' | 'ebike' | 'car'): Way[] => {
    const leg = legBetween(on, by, from, to);
    if (leg === undefined) return [];
    const seconds = leg.seconds + (leg.metres === 0 ? 0 : (on.terms.setOff[by] ?? 0));
    const cents = by === 'car' ? Math.round((leg.metres / 1000) * on.terms.carCentsPerKm) : 0;
    return [{ by, legs: [{ ...leg, seconds }], seconds, cents, runs: [] }];
  };
  const bus = busWay(on, from, to, at);
  return [
    ...one('walk'),
    ...(input.ebike ? one('ebike') : []),
    ...(input.car === true ? one('car') : []),
    ...(bus === undefined ? [] : [bus]),
  ];
}

/** The way that costs least, time and money together, among those one is ready to take. */
export function bestWay(
  { terms }: Pick<TrafficState, 'terms'>,
  ways: readonly Way[],
  wants: { readonly by?: Way['by']; readonly maxCents?: number } = {},
): Way | undefined {
  const { by, maxCents = Infinity } = wants;
  const worth = ({ seconds, cents }: Way) => seconds + (cents / 100) * terms.secondsPerYuan;
  return ways
    .filter((way) => (by === undefined || way.by === by) && way.cents <= maxCents)
    .reduce<
      Way | undefined
    >((best, way) => (best === undefined || worth(way) < worth(best) ? way : best), undefined);
}

/** Where somebody is on their way: the leg they are on, and what share of it lies behind them. */
export function legAt(
  legs: readonly Leg[],
  departedAt: number,
  now: number,
): { readonly leg: Leg; readonly index: number; readonly share: number } | undefined {
  let since = Math.max(0, now - departedAt) / 1000;
  for (const [index, leg] of legs.entries()) {
    if (since < leg.seconds || index === legs.length - 1)
      return { leg, index, share: Math.min(1, since / Math.max(1, leg.seconds)) };
    since -= leg.seconds;
  }
  return undefined;
}

/** How near everything is: seconds on foot from any door to the nearest of each kind. */
export type Nearness = Readonly<Record<string, (at: Stand) => number>>;
export function nearnessOf(
  on: OnStreets,
  kinds: Readonly<Record<string, readonly Stand[]>>,
): Nearness {
  const graph = graphOf(on.streets);
  const roads = pacesOf(graph, on.roads);
  const pace = on.terms.pace.walk;
  return Object.fromEntries(
    Object.entries(kinds).map(([kind, stands]) => {
      const cost = new Float64Array(graph.at.length).fill(Infinity);
      for (const { node, metres } of stands) cost[node] = Math.min(cost[node]!, metres / pace);
      // Relaxed from all of them at once until nothing gets nearer.
      const open = new Set(stands.map(({ node }) => node));
      for (const node of open) {
        open.delete(node);
        for (const i of graph.at[node]!) {
          const edge = graph.edges[i]!;
          const to = edge.a === node ? edge.b : edge.a;
          const next = cost[node]! + secondsAlong(edge, pace, 'walk', roads[i]!);
          if (next < cost[to]! - 1e-9) {
            cost[to] = next;
            open.add(to);
          }
        }
      }
      return [kind, ({ node, metres }: Stand) => cost[node]! + metres / pace];
    }),
  );
}
