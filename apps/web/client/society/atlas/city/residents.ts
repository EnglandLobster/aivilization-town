import {
  openAir,
  type AtlasJourney,
  type AtlasLeg,
  type AtlasMap,
  type AtlasSite,
  type TownAtlas,
} from '@aivilization/observability';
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
  readonly mode?: AtlasLeg['mode'];
  /** The run of a bus they are on: who has the same sits in the same one. */
  readonly bus?: string;
  readonly line?: string | undefined;
  readonly boardedAt?: number;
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

/** The ways of the record, drawn along the streets: the nodes somebody passes, one after another. */
export function waysOf(plan: TownPlan, map: AtlasMap) {
  const nodes = map.roadNodes.map((n) => ({ ...n, p: plan.at(n.x, n.y) }));
  const index = new Map(nodes.map((n, i) => [n.nodeId, i]));
  const key = (a: number, b: number) => (a < b ? `${a}/${b}` : `${b}/${a}`);
  /** What each piece of street has become in this town. */
  const kinds = new Map<string, StreetKind>();
  for (const s of map.roadSegments) {
    const [a, b] = [index.get(s.fromNodeId)!, index.get(s.toNodeId)!];
    const recorded = (s.kind in profile ? s.kind : 'lane') as StreetKind;
    const [p, q] = [nodes[a]!.p, nodes[b]!.p];
    const middle = { x: (p.x + q.x) / 2, z: (p.z + q.z) / 2 };
    const drawn = plan.streets.find((one) => one.line.nearest(middle).distance < 0.8);
    kinds.set(key(a, b), recorded === 'rural' ? recorded : (drawn?.kind ?? recorded));
  }
  const aside = (kind: StreetKind, wheels: boolean) => {
    const { road, walk } = profile[kind];
    return wheels ? driving(kind) : road / 2 + (walk ? walk / 2 : 0.9);
  };
  /** From a door along its street to a node of it. */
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
  /** One leg, on the pavement or in the lane, from a door and to one where it begins or ends there. */
  function leg(path: readonly number[], wheels: boolean, from?: P, to?: P): Line | undefined {
    const centre: (P & { kind: StreetKind })[] = [];
    for (let k = 1; k < path.length; k++) {
      const [a, b] = [nodes[path[k - 1]!], nodes[path[k]!]];
      const kind = kinds.get(key(path[k - 1]!, path[k]!));
      if (!a || !b || !kind) return undefined;
      const n = Math.max(1, Math.round(Math.hypot(b.p.x - a.p.x, b.p.z - a.p.z) / 4));
      for (let t = centre.length ? 1 : 0; t <= n; t++)
        centre.push({
          x: a.p.x + ((b.p.x - a.p.x) * t) / n,
          z: a.p.z + ((b.p.z - a.p.z) * t) / n,
          kind,
        });
    }
    const only = nodes[path[0] ?? -1];
    if (!centre.length && only) centre.push({ ...only.p, kind: 'lane' });
    if (!centre.length) return undefined;
    // The two sides of a bend meet on the corner of the pavement, not somewhere on the crossing.
    const points: P[] =
      centre.length < 2
        ? []
        : centre.map((p, i) => {
            const a = centre[Math.max(0, i - 1)]!,
              b = centre[Math.min(centre.length - 1, i + 1)]!;
            const way = (from: P, to: P) => {
              const l = Math.hypot(to.x - from.x, to.z - from.z) || 1;
              return { x: (to.x - from.x) / l, z: (to.z - from.z) / l };
            };
            const before = a === p ? way(p, b) : way(a, p),
              after = b === p ? before : way(p, b);
            const across = 1 + before.x * after.x + before.z * after.z,
              off = aside(p.kind, wheels) / Math.max(0.5, across);
            return {
              x: p.x - (before.z + after.z) * off,
              z: p.z + (before.x + after.x) * off,
            };
          });
    if (from && !wheels) points.unshift(from, ...lead(from, centre[0]!));
    if (to && !wheels) points.push(...lead(to, centre.at(-1)!).reverse(), to);
    const line = new Line(
      points.filter(
        (p, i) => !i || Math.hypot(p.x - points[i - 1]!.x, p.z - points[i - 1]!.z) > 0.05,
      ),
    );
    return line.points.length > 1 ? line : undefined;
  }
  /** A whole way, leg by leg; a wait has no line, and is stood through where the leg before ended. */
  function way(legs: readonly AtlasLeg[], from?: P, to?: P): Walked[] {
    return legs.map(({ mode, path, seconds, line }, i) => ({
      mode,
      seconds,
      ...(line === undefined ? {} : { bus: line }),
      line:
        mode === 'wait'
          ? undefined
          : leg(
              path,
              mode !== 'walk',
              i === 0 ? from : undefined,
              i === legs.length - 1 ? to : undefined,
            ),
      at: nodes[path[0] ?? 0]!.p,
    }));
  }
  const nodeAt = (i: number): P | undefined => nodes[i]?.p;
  const stopOf = (id: string) => {
    const access = map.placeAccess.find((p) => p.locationId === id);
    return access === undefined ? undefined : index.get(access.roadNodeId);
  };
  return {
    way,
    nodeAt,
    /** Of the bus lines, their stops; the way between them is what the buses of the hour take. */
    lines: map.transitLines.map((line) => ({
      ...line,
      at: line.stops.flatMap((stop) => {
        const i = stopOf(stop);
        return i === undefined ? [] : [nodes[i]!.p];
      }),
    })),
  };
}
export type Ways = ReturnType<typeof waysOf>;
/** A leg as it is drawn. */
export type Walked = {
  readonly mode: AtlasLeg['mode'];
  readonly seconds: number;
  readonly line: Line | undefined;
  readonly bus?: string;
  readonly at: P;
};
/** Where somebody is so many seconds after they set out: on which leg, and how far along it. */
export function alongWay(way: readonly Walked[], seconds: number) {
  const gone = Math.max(0, seconds);
  let since = 0;
  let at = way[0]?.at;
  let walked = 0;
  for (const [i, leg] of way.entries()) {
    if (gone <= since + leg.seconds || i === way.length - 1) {
      const s = (leg.line?.length ?? 0) * Math.min(1, (gone - since) / (leg.seconds || 1));
      return { leg, s, at: at ?? leg.at, walked: walked + s, since };
    }
    since += leg.seconds;
    walked += leg.line?.length ?? 0;
    at = leg.line?.points.at(-1) ?? at;
  }
  return undefined;
}

export function journeyFraction(j: AtlasJourney, at: number) {
  return Math.max(0, Math.min(1, (at - j.departedAt) / Math.max(1, j.arrivesAt - j.departedAt)));
}

/** How they go at a moment of it. */
export function legAt(
  { legs, departedAt }: AtlasJourney,
  at: number,
): AtlasLeg['mode'] | undefined {
  let left = Math.max(0, at - departedAt) / 1000;
  return (legs.find(({ seconds }) => (left -= seconds) < 0) ?? legs.at(-1))?.mode;
}

/** Where the record puts everybody: on the way, in front of an open-air place, or indoors. */
export function whereabouts(plan: TownPlan, ways: Ways, people: TownAtlas['people']) {
  const indoors = new Map<string, Lot>(),
    outside = new Map<string, Traveller>(),
    trips = new Map<string, { journey: AtlasJourney; way: readonly Walked[] }>();
  const seats = new Map<string, number>();
  for (const p of people) {
    const { residentId: id, journey } = p;
    if (journey) {
      const [from, to] = [journey.from, journey.to].map((place) => plan.places.get(place)?.door);
      trips.set(id, { journey, way: ways.way(journey.legs, from, to) });
      continue;
    }
    const lot = plan.places.get(p.locationId);
    if (!lot) continue;
    const { stage } = p.activity;
    if (
      stage !== 'waiting-transit' &&
      stage !== 'leaving' &&
      (stage === 'sleeping' || !openAir.test(p.locationId))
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
      for (const [id, { journey, way }] of trips) {
        const now = alongWay(way, (time - journey.departedAt) / 1000);
        if (!now) continue;
        const { leg, s, at, walked, since } = now;
        const p = leg.line?.sample(s);
        all.set(id, {
          x: p?.x ?? at.x,
          z: p?.z ?? at.z,
          angle: p ? Math.atan2(p.tx, p.tz) : 0,
          walked: p ? walked : 0,
          mode: leg.mode,
          ...(leg.mode === 'bus'
            ? {
                bus: `${leg.bus}/${leg.line?.points[0]?.x.toFixed()}/${Math.round((journey.departedAt + since * 1000) / 60_000)}`,
                line: leg.bus,
                boardedAt: journey.departedAt + since * 1000,
              }
            : {}),
        });
      }
      return all;
    },
  };
}
