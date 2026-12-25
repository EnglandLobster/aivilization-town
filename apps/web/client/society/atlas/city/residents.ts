import type { AtlasJourney, AtlasMap, AtlasSite, TownAtlas } from '@aivilization/observability';
import { driving, profile, type Lot, type StreetKind, type TownPlan } from './plan';
import { Line, seed, type P } from './shape';

/** An address of the record on its lot. */
export type Plot = {
  readonly site: AtlasSite;
  readonly lot: Lot;
  readonly x: number;
  readonly z: number;
};
export type Traveller = P & {
  readonly angle: number;
  /** Metres walked so far, which is also how far the legs have swung. */
  readonly walked: number;
  readonly bus?: string;
};

/** Which site stands on which lot. A tenant shares its host's address and never gets a second one. */
export function plotsOf(plan: TownPlan, sites: readonly AtlasSite[]): Plot[] {
  const tenants = new Map<string, AtlasSite['firms']>();
  for (const s of sites)
    if (s.locationId && s.id.startsWith('firm:'))
      tenants.set(s.locationId, [
        ...(tenants.get(s.locationId) ?? []),
        ...s.firms.filter((f) => f.status === 'active'),
      ]);
  return sites.flatMap((address) => {
    if (address.id.startsWith('firm:')) return [];
    const extra = address.locationId && tenants.get(address.locationId);
    const site = extra ? { ...address, firms: [...address.firms, ...extra] } : address;
    const parcel = site.building?.parcel;
    const lot = parcel ? plan.parcels.get(parcel) : plan.places.get(site.locationId ?? site.id);
    return lot ? [{ site, lot, x: lot.x, z: lot.z }] : [];
  });
}

type Edge = { to: string; length: number; kind: StreetKind };
/** Recorded itineraries, walked along the drawn streets. */
export function journeysOf(plan: TownPlan, map: AtlasMap) {
  const nodes = new Map(map.roadNodes.map((n) => [n.nodeId, n]));
  const access = new Map(map.placeAccess.map((p) => [p.locationId, p.roadNodeId]));
  const fronts = new Set(map.placeAccess.filter((p) => p.accessM === 0).map((p) => p.roadNodeId));
  const graph = new Map<string, Edge[]>();
  const connect = (from: string, edge: Edge) => graph.set(from, [...(graph.get(from) ?? []), edge]);
  for (const s of map.roadSegments) {
    const kind = (s.kind in profile ? s.kind : 'lane') as StreetKind;
    connect(s.fromNodeId, { to: s.toNodeId, length: s.lengthM, kind });
    connect(s.toNodeId, { to: s.fromNodeId, length: s.lengthM, kind });
  }
  type Leg = { id: string; kind: StreetKind }[];
  const cache = new Map<string, Leg | undefined>();
  // The engine folds junctions into a walking link and stops at the next frontage, so each recorded
  // leg is expanded by itself. A bus records only its ends, and passes the frontages between them.
  function between(from: string, to: string, ride: boolean): Leg | undefined {
    if (from > to) {
      const back = between(to, from, ride);
      return back?.map((_, i) => ({
        id: back[back.length - 1 - i]!.id,
        kind: back[Math.min(back.length - 1, back.length - i)]!.kind,
      }));
    }
    const key = [from, to, ride].join('|');
    if (cache.has(key)) return cache.get(key);
    const frontier = new Map([[from, 0]]),
      done = new Set<string>(),
      previous = new Map<string, { id: string; kind: StreetKind }>();
    let found: Leg | undefined;
    while (frontier.size) {
      let best = Infinity,
        id = '';
      for (const [candidate, d] of frontier)
        if (d < best || (d === best && candidate < id)) {
          best = d;
          id = candidate;
        }
      if (id === to) {
        found = [];
        for (let at = to; ; ) {
          const came = previous.get(at);
          found.unshift({ id: at, kind: came?.kind ?? 'lane' });
          if (!came) break;
          at = came.id;
        }
        break;
      }
      frontier.delete(id);
      done.add(id);
      if (!ride && id !== from && fronts.has(id)) continue;
      for (const e of graph.get(id) ?? []) {
        const d = best + e.length;
        if (done.has(e.to) || d >= (frontier.get(e.to) ?? Infinity)) continue;
        frontier.set(e.to, d);
        previous.set(e.to, { id, kind: e.kind });
      }
    }
    cache.set(key, found);
    return found;
  }
  const aside = (kind: StreetKind, ride: boolean) => {
    const { road, walk } = profile[kind];
    return ride ? driving(kind) : road / 2 + (walk ? walk / 2 : 0.9);
  };
  /** What a road of the record has become in this town. */
  const drawn = (kind: StreetKind, a: { x: number; y: number }, b: { x: number; y: number }) => {
    if (kind === 'rural') return kind;
    const middle = plan.at((a.x + b.x) / 2, (a.y + b.y) / 2);
    return plan.streets.find((s) => s.line.nearest(middle).distance < 0.8)?.kind ?? kind;
  };
  const lotOf = (location: string) => plan.places.get(location);
  /** From a door along its street to the node the record knows the address by. */
  const lead = (door: P, node: P): P[] => {
    const near = plan.streets
      .map((street) => ({ street, ...street.line.nearest(door) }))
      .sort((a, b) => a.distance - b.distance)[0]!;
    const end = near.street.line.nearest(node);
    if (end.distance > 4) return [];
    const off = aside(near.street.kind, false) * (end.s > near.s ? 1 : -1);
    const n = Math.max(1, Math.round(Math.abs(end.s - near.s) / 4));
    return Array.from({ length: n }, (_, i) =>
      near.street.line.sample(near.s + ((end.s - near.s) * i) / n, off),
    );
  };
  function route(ids: readonly string[], ride: boolean): Line | undefined {
    const centre: (P & { kind: StreetKind })[] = [];
    for (let i = 1; i < ids.length; i++) {
      const from = access.get(ids[i - 1]!),
        to = access.get(ids[i]!);
      const leg = from && to ? between(from, to, ride) : undefined;
      if (!leg) return undefined;
      for (let k = 1; k < leg.length; k++) {
        const a = nodes.get(leg[k - 1]!.id)!,
          b = nodes.get(leg[k]!.id)!;
        const kind = drawn(leg[k]!.kind, a, b);
        const p = plan.at(a.x, a.y),
          q = plan.at(b.x, b.y);
        const n = Math.max(1, Math.round(Math.hypot(q.x - p.x, q.z - p.z) / 4));
        for (let t = centre.length ? 1 : 0; t <= n; t++)
          centre.push({
            ...plan.at(a.x + ((b.x - a.x) * t) / n, a.y + ((b.y - a.y) * t) / n),
            kind,
          });
      }
    }
    if (centre.length < 2) return undefined;
    // The two sides of a bend meet on the corner of the pavement, not somewhere on the crossing.
    const points: P[] = centre.map((p, i) => {
      const a = centre[Math.max(0, i - 1)]!,
        b = centre[Math.min(centre.length - 1, i + 1)]!;
      const way = (from: P, to: P) => {
        const l = Math.hypot(to.x - from.x, to.z - from.z) || 1;
        return { x: (to.x - from.x) / l, z: (to.z - from.z) / l };
      };
      const before = a === p ? way(p, b) : way(a, p),
        after = b === p ? before : way(p, b);
      const across = 1 + before.x * after.x + before.z * after.z,
        off = aside(p.kind, ride) / Math.max(0.5, across);
      return {
        x: p.x - (before.z + after.z) * off,
        z: p.z + (before.x + after.x) * off,
      };
    });
    if (!ride) {
      const start = lotOf(ids[0]!),
        end = lotOf(ids.at(-1)!);
      if (start) points.unshift(start.door, ...lead(start.door, centre[0]!));
      if (end) points.push(...lead(end.door, centre.at(-1)!).reverse(), end.door);
    }
    const line = new Line(
      points.filter(
        (p, i) => !i || Math.hypot(p.x - points[i - 1]!.x, p.z - points[i - 1]!.z) > 0.05,
      ),
    );
    return line.points.length > 1 ? line : undefined;
  }
  return {
    route,
    lines: map.transitLines.map((line) => ({ ...line, path: route(line.stops, true) })),
  };
}
export type Journeys = ReturnType<typeof journeysOf>;

export function journeyFraction(j: AtlasJourney, at: number) {
  return Math.max(0, Math.min(1, (at - j.departedAt) / Math.max(1, j.arrivesAt - j.departedAt)));
}

const open = /market|gate|station|farm|woodlot|fishpond|brickworks|cement|gym/u;
/** Where the record puts everybody: on the way, in front of an open-air place, or indoors. */
export function whereabouts(plan: TownPlan, journeys: Journeys, people: TownAtlas['people']) {
  const indoors = new Map<string, Lot>(),
    outside = new Map<string, Traveller>(),
    trips = new Map<string, { journey: AtlasJourney; path: Line }>();
  const seats = new Map<string, number>();
  for (const p of people) {
    const { residentId: id, journey } = p;
    if (journey) {
      const ids = [journey.from, ...journey.via, journey.to].filter(
        (key, i, a) => key !== a[i - 1],
      );
      const path = journeys.route(ids, journey.mode === 'ride');
      if (path) trips.set(id, { journey, path });
      continue;
    }
    const lot = plan.places.get(p.locationId);
    if (!lot) continue;
    const { stage } = p.activity;
    if (
      stage !== 'waiting-transit' &&
      stage !== 'leaving' &&
      (stage === 'sleeping' || !open.test(p.locationId))
    ) {
      indoors.set(id, lot);
      continue;
    }
    const n = seats.get(lot.id) ?? 0;
    seats.set(lot.id, n + 1);
    // They stand about in loose rows on the pavement before the place, nobody quite in line.
    const jitter = (k: number) => ((seed(id + k) % 100) / 100 - 0.5) * 0.9;
    const wide = Math.max(3, Math.floor((lot.w - 3) / 1.9)),
      row = Math.floor(n / wide);
    const across = ((((n * 7) % wide) + 0.5) / wide - 0.5) * (lot.w - 3) + jitter(1),
      out = 0.2 + row * 1.25 + jitter(2) * 0.8;
    outside.set(id, {
      x: lot.door.x + Math.cos(lot.angle) * across + Math.sin(lot.angle) * out,
      z: lot.door.z - Math.sin(lot.angle) * across + Math.cos(lot.angle) * out,
      angle: lot.angle + (seed(id) % 63) / 10,
      walked: 0,
    });
  }
  return {
    indoors,
    trips,
    at(time: number): Map<string, Traveller> {
      const all = new Map(outside);
      for (const [id, { journey, path }] of trips) {
        const walked = path.length * journeyFraction(journey, time);
        const p = path.sample(walked);
        all.set(id, {
          x: p.x,
          z: p.z,
          angle: Math.atan2(p.tx, p.tz),
          walked,
          ...(journey.mode === 'ride'
            ? { bus: JSON.stringify([journey.departedAt, journey.via, journey.from, journey.to]) }
            : {}),
        });
      }
      return all;
    },
  };
}
