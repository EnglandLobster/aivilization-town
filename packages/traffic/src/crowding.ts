/**
 * How the streets are while a list of trips is on them. Everybody on a piece of street takes some
 * of its room; the less room is left for each, the slower all of them get along. How people on foot
 * slow down with the room they have is as Weidmann measured it (Transporttechnik der Fussgänger,
 * 1993); whoever is on wheels needs three times the room ahead to go at their own pace.
 */
import type { Leg, RoadHour, Trip, TrafficState, TrafficTerms } from './model';
import {
  edgeBetween,
  graphOf,
  type Edge,
  type Stand,
  type StreetGraph,
  type Streets,
} from './streets';
import { EMPTY_ROADS, nearnessOf } from './ways';

const PACKED = 5.4;
const WHEELS_FEEL = 3;
/** Even through a crowd one gets on, stopping and starting. */
const SLOWEST = 0.12;
/** The share of their pace people keep with so many of them on a square metre. */
const paceAt = (density: number): number =>
  density <= 0.05
    ? 1
    : Math.max(SLOWEST, 1 - Math.exp(-1.913 * (1 / Math.min(density, PACKED - 0.2) - 1 / PACKED)));

/** What stands on the streets all hour: stalls, and people going round them. */
export type Fair = {
  /** The pieces of street stalls stand on. */
  readonly edges: ReadonlySet<number>;
  /** People to a square metre there. */
  readonly density: number;
};
export function fairAround(
  on: Pick<TrafficState, 'streets' | 'terms'>,
  market: Stand,
  people: number,
  /** Open ground beside the streets they are spread over too. */
  squareSqm: number,
): Fair {
  const graph = graphOf(on.streets);
  const { fair, pace } = on.terms;
  const near = nearnessOf({ ...on, roads: EMPTY_ROADS }, { market: [market] })['market']!;
  const within = (node: number) => near({ node, metres: 0 }) * pace.walk <= fair.stallsWithinM;
  const edges = new Set(
    graph.edges.flatMap(({ a, b, kind }, i) =>
      kind !== 'rural' && within(a) && within(b) ? [i] : [],
    ),
  );
  let area = squareSqm;
  for (const i of edges) area += floorOf(graph.edges[i]!, on.terms, true);
  return { edges, density: people / Math.max(1, area) };
}

const floorOf = (edge: Edge, { clear }: TrafficTerms, stalls: boolean): number =>
  edge.metres *
  edge.widthM *
  (edge.bridge ? clear.bridge : stalls ? Math.min(clear.stalls, clear.street) : clear.street);

/** What each piece of street carries this hour, and how fast one gets along on it. */
export function crowding(
  { streets, terms }: { readonly streets: Streets; readonly terms: TrafficTerms },
  trips: readonly Pick<Trip, 'n' | 'legs'>[],
  fair?: Fair,
): RoadHour[] {
  const graph: StreetGraph = graphOf(streets);
  const count = graph.edges.length;
  const people = new Float64Array(count);
  const vehicles = new Float64Array(count);
  /** People on foot and what takes their room, on it at any moment. */
  const present = new Float64Array(count);
  const put = (n: number, { mode, path, metres, seconds }: Leg) => {
    if (mode === 'wait' || metres === 0) return;
    for (let i = 1; i < path.length; i += 1) {
      const k = edgeBetween(graph, path[i - 1]!, path[i]!);
      (mode === 'walk' ? people : vehicles)[k]! += n;
      const there = (seconds * graph.edges[k]!.metres) / metres;
      present[k]! += (n * terms.room[mode] * there) / 3600;
    }
  };
  for (const { n, legs } of trips) for (const leg of legs) put(n, leg);
  const thousandths = (share: number) => Math.round(share * 1000);
  return graph.edges.flatMap((edge, k): RoadHour[] => {
    const stalls = fair?.edges.has(k) === true;
    if (people[k] === 0 && vehicles[k] === 0 && !stalls) return [];
    const density =
      present[k]! / floorOf(edge, terms, stalls) + (stalls ? (fair?.density ?? 0) : 0);
    return [
      [
        edge.a,
        edge.b,
        Math.round(people[k]!),
        Math.round(vehicles[k]!),
        thousandths(paceAt(density)),
        thousandths(paceAt(density * WHEELS_FEEL)),
      ],
    ];
  });
}
