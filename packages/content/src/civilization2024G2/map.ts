/**
 * Where the towns are and which roads join them. Ten named county towns, each living on what
 * `endowments.ts` says under its own id, `chengguan` in the middle and `nandu` at the border port;
 * and rings of numbered towns round a county seat for any other count. Data and geometry only.
 */
import { createSeededRandom } from '@aivilization/sim-core';
import type { InterTownRouteTerms } from '@aivilization/world';
import type { TownEndowmentId } from '../countyTown2024G2/endowments';

export const MIN_CIVILIZATION_TOWNS = 2;
export const MAX_CIVILIZATION_TOWNS = 100;
export const MIN_CORRIDOR_DISTANCE_KM = 42;

const HOUR_MS = 3_600_000;

export type TownNode = {
  readonly townId: string;
  /** What its people's ids begin with. No colon: the town's records join their parts with one. */
  readonly namespacePrefix: string;
  readonly name: string;
  readonly endowment: TownEndowmentId;
  readonly coordinatesKm: { readonly xKm: number; readonly yKm: number };
  /** Kilometres from the town's gate to the border port. */
  readonly borderDistanceKm: number;
};
export type CivilizationMap = {
  readonly nodes: readonly TownNode[];
  readonly routes: readonly InterTownRouteTerms[];
};

export type NamedTownId = Exclude<TownEndowmentId, 'county'>;
type NamedTown = TownNode & { readonly townId: NamedTownId };

export const NAMED_TOWNS: readonly NamedTown[] = (
  [
    ['chengguan', 'cg-', '城关镇', 0, 0, 65],
    ['qingxi', 'qx-', '清溪镇', -42, 36, 95],
    ['pingchuan', 'pc-', '平川镇', 48, 28, 85],
    ['liuhe', 'lh-', '柳河镇', 38, -32, 78],
    ['hewan', 'hw-', '河湾镇', -76, 12, 105],
    ['lingkou', 'lk-', '岭口镇', -82, -34, 115],
    ['jinxi', 'jx-', '锦溪镇', 24, 56, 72],
    ['tieshan', 'ts-', '铁山镇', -48, -18, 100],
    ['xinqiao', 'xq-', '新桥镇', 10, -44, 58],
    ['nandu', 'nd-', '南渡镇', 30, -84, 8],
  ] as const
).map(([townId, namespacePrefix, name, xKm, yKm, borderDistanceKm]) => ({
  townId,
  namespacePrefix,
  name,
  endowment: townId,
  coordinatesKm: { xKm, yKm },
  borderDistanceKm,
}));
const namedTown = (id: NamedTownId): NamedTown => NAMED_TOWNS.find(({ townId }) => townId === id)!;

/**
 * The county's roads. A mountain road winds more than one across the plain.
 */
const CORRIDORS: readonly (readonly [from: NamedTownId, to: NamedTownId, windingFactor: number])[] =
  [
    // Central hub spokes from chengguan
    ['chengguan', 'qingxi', 1.18],
    ['chengguan', 'pingchuan', 1.12],
    ['chengguan', 'liuhe', 1.12],
    ['chengguan', 'tieshan', 1.18],
    ['chengguan', 'xinqiao', 1.1],
    ['chengguan', 'jinxi', 1.14],
    ['chengguan', 'nandu', 1.08], // Direct expressway between county seat & border port
    // West resource / industry corridor
    ['lingkou', 'tieshan', 1.25],
    ['lingkou', 'hewan', 1.38], // Mountain road
    ['hewan', 'qingxi', 1.32],
    ['hewan', 'chengguan', 1.22],
    ['lingkou', 'chengguan', 1.3], // The old road past the hills
    ['tieshan', 'qingxi', 1.2],
    // North textile / grain corridor
    ['qingxi', 'jinxi', 1.16],
    ['jinxi', 'pingchuan', 1.14],
    ['pingchuan', 'liuhe', 1.12],
    // South industrial / border port corridor
    ['xinqiao', 'tieshan', 1.15],
    ['xinqiao', 'liuhe', 1.12],
    ['xinqiao', 'nandu', 1.1],
    ['liuhe', 'nandu', 1.14],
  ];

const round1 = (v: number) => Math.round(v * 10) / 10;

function makeRoute(a: TownNode, b: TownNode, windingFactor: number): InterTownRouteTerms {
  const [left, right] = a.townId < b.townId ? [a, b] : [b, a];
  const dx = left.coordinatesKm.xKm - right.coordinatesKm.xKm;
  const dy = left.coordinatesKm.yKm - right.coordinatesKm.yKm;
  const euclidean = Math.hypot(dx, dy);
  const distanceKm = Math.max(MIN_CORRIDOR_DISTANCE_KM, Math.round(euclidean * windingFactor));
  return {
    routeId: `${left.townId}-${right.townId}`,
    towns: [left.townId, right.townId],
    distanceKm,
    freight: {
      departures: [0, 8 * 60, 14 * 60],
      speedKmPerHour: 40,
      dailyCapacityKg: 20_000,
      feePerKgKm: 0.12,
    },
    passenger: {
      departures: [7 * 60 + 30, 12 * 60 + 30, 17 * 60 + 30],
      speedKmPerHour: 40,
      farePerKm: 40,
    },
    messageLatencyMs: HOUR_MS,
    // Each town puts its bulletin on the net: a neighbour has it as soon as a letter.
    gazetteLatencyMs: HOUR_MS,
  };
}

function addUniqueRoute(
  routes: InterTownRouteTerms[],
  seen: Set<string>,
  a: TownNode,
  b: TownNode,
  windingFactor: number,
): void {
  if (a.townId === b.townId) return;
  const [left, right] = a.townId < b.townId ? [a.townId, b.townId] : [b.townId, a.townId];
  const key = `${left}::${right}`;
  if (seen.has(key)) return;
  seen.add(key);
  routes.push(makeRoute(a, b, windingFactor));
}

/** The named towns asked for (absent: all ten) and the roads between them. */
export function namedTownsMap(
  ids: readonly NamedTownId[] = NAMED_TOWNS.map(({ townId }) => townId),
): CivilizationMap {
  const routes: InterTownRouteTerms[] = [];
  const seen = new Set<string>();
  for (const [from, to, winding] of CORRIDORS)
    if (ids.includes(from) && ids.includes(to))
      addUniqueRoute(routes, seen, namedTown(from), namedTown(to), winding);
  return { nodes: ids.map(namedTown), routes };
}

/** `townCount` towns in rings round a county seat; the seed moves them a little. */
export function ringMap(townCount: number, seed: string): CivilizationMap {
  if (
    !Number.isInteger(townCount) ||
    townCount < MIN_CIVILIZATION_TOWNS ||
    townCount > MAX_CIVILIZATION_TOWNS
  )
    throw new Error(`invalid-multi-town-count:${String(townCount)}`);
  const rng = createSeededRandom(`${seed}:topology:${townCount}`);
  const nonHubArchetypes = NAMED_TOWNS.filter(({ townId }) => townId !== 'chengguan');
  const nodes: TownNode[] = [
    {
      townId: 'chengguan',
      namespacePrefix: 't00-',
      name: '城关镇',
      endowment: 'chengguan',
      coordinatesKm: { xKm: 0, yKm: 0 },
      borderDistanceKm: 65,
    },
  ];

  // Partition remaining N-1 towns into concentric rings (~6 towns on ring 1, growing outward).
  const rings: TownNode[][] = [[nodes[0]!]];
  let placed = 1;
  let ringIdx = 1;
  while (placed < townCount) {
    const ringCapacity = Math.min(townCount - placed, ringIdx === 1 ? 6 : 6 * ringIdx);
    const baseRadiusKm = 52 * ringIdx;
    const ringNodes: TownNode[] = [];
    for (let k = 0; k < ringCapacity; k += 1) {
      const idx = placed;
      const isOuterRing = placed + (ringCapacity - k) >= townCount;
      // Pick archetype cycling deterministically; bias border gateway (`nandu`) onto outer rings.
      let spec: NamedTown = nonHubArchetypes[(idx - 1) % nonHubArchetypes.length]!;
      if (isOuterRing && k === ringCapacity - 1 && townCount >= 3) {
        spec = namedTown('nandu');
      }
      const angle =
        (2 * Math.PI * k) / ringCapacity + (ringIdx % 2 === 0 ? Math.PI / ringCapacity : 0);
      const jitterR = (rng.nextFloat() - 0.5) * 8;
      const radius = baseRadiusKm + jitterR;
      const xKm = round1(Math.cos(angle) * radius);
      const yKm = round1(Math.sin(angle) * radius);
      const borderDistanceKm =
        spec.townId === 'nandu'
          ? 8
          : Math.max(25, Math.round(115 - ringIdx * 12 + (rng.nextFloat() - 0.5) * 16));
      const townId = `town-${String(idx).padStart(2, '0')}`;
      const node: TownNode = {
        townId,
        namespacePrefix: `t${String(idx).padStart(2, '0')}-`,
        name: `${spec.name.replace(/镇$/u, '')}${String(idx).padStart(2, '0')}镇`,
        endowment: spec.townId,
        coordinatesKm: { xKm, yKm },
        borderDistanceKm,
      };
      nodes.push(node);
      ringNodes.push(node);
      placed += 1;
    }
    rings.push(ringNodes);
    ringIdx += 1;
  }

  const routes: InterTownRouteTerms[] = [];
  const seen = new Set<string>();
  const hub = nodes[0]!;

  // Connect ring 1 to central hub.
  const ring1 = rings[1] ?? [];
  for (const node of ring1) {
    addUniqueRoute(routes, seen, hub, node, 1.15);
  }
  // Connect neighbors along every ring & connect outer rings to nearest nodes on previous ring.
  for (let r = 1; r < rings.length; r += 1) {
    const ring = rings[r]!;
    for (let i = 0; i < ring.length; i += 1) {
      if (ring.length >= 2) {
        addUniqueRoute(routes, seen, ring[i]!, ring[(i + 1) % ring.length]!, 1.18);
      }
    }
    if (r >= 2) {
      const inner = rings[r - 1]!;
      for (const node of ring) {
        let best = inner[0]!;
        let bestDist = Infinity;
        for (const cand of inner) {
          const d = Math.hypot(
            cand.coordinatesKm.xKm - node.coordinatesKm.xKm,
            cand.coordinatesKm.yKm - node.coordinatesKm.yKm,
          );
          if (d < bestDist) {
            bestDist = d;
            best = cand;
          }
        }
        addUniqueRoute(routes, seen, node, best, 1.16);
      }
    }
  }

  return { nodes, routes };
}
