import type { Roads } from './roads';
import type { AtlasJourney, TownAtlas } from '@aivilization/observability';
import { riverX, seed, type Plot, type Point } from './layout';

export type Traveller = Point & { y: number; angle: number; step: number; bus?: string };
type Path = { points: Point[]; length: number; mapped?: boolean };
type Trip = { journey: AtlasJourney; path: Path; lane: number };

const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.z - a.z);

// Recorded stops constrain the itinerary. The streets between stops are illustrative.
// Walkers keep to the near pavement. Coaches use the road centre. Only bridges cross the water.
export function streetPath(
  stops: readonly Point[],
  bridges: readonly number[],
  riding = false,
): Path | undefined {
  const start = stops[0],
    end = stops.at(-1);
  if (!start || !end || stops.length < 2) return;
  const points: Point[] = [];
  let length = 0;
  const push = (x: number, z: number) => {
    const last = points.at(-1);
    if (last && last.x === x && last.z === z) return;
    if (last) length += distance(last, { x, z });
    points.push({ x, z });
  };
  const curb = riding ? 5 : 4.32;
  if (!riding) push(start.x, start.z + 2.65);
  push(start.x, start.z + curb);
  for (const [i, b] of stops.entries()) {
    const a = stops[i - 1];
    if (!a) continue;
    const az = a.z + curb,
      bz = b.z + curb;
    if ((a.x - riverX) * (b.x - riverX) < 0) {
      const closest = [...bridges].sort(
        (x, y) => Math.abs(x - az) + Math.abs(x - bz) - Math.abs(y - az) - Math.abs(y - bz),
      )[0];
      if (closest === undefined) return;
      const dir = Math.sign(b.x - a.x);
      push(riverX - dir * 4, az);
      push(riverX - dir * 4, closest);
      push(riverX + dir * 4, closest);
      push(riverX + dir * 4, bz);
    } else if (az !== bz) {
      const turn = b.x + (a.x < b.x ? -5 : 5);
      push(turn, az);
      push(turn, bz);
    }
    push(b.x, bz);
  }
  if (!riding) push(end.x, end.z + 2.65);
  return length > 0 ? { points, length } : undefined;
}

export function journeyFraction(j: AtlasJourney, at: number) {
  return Math.max(0, Math.min(1, (at - j.departedAt) / Math.max(1, j.arrivesAt - j.departedAt)));
}

export function sampleTrip({ journey, path, lane }: Trip, at: number): Traveller {
  const fraction = journeyFraction(journey, at);
  const travelled = path.length * fraction;
  let left = travelled;
  for (let i = 1; i < path.points.length; i++) {
    const a = path.points[i - 1]!,
      b = path.points[i]!;
    const d = distance(a, b);
    if (left > d && i < path.points.length - 1) {
      left -= d;
      continue;
    }
    const dx = (b.x - a.x) / d,
      dz = (b.z - a.z) / d;
    const offset = lane * Math.min(1, left, d - left);
    const x = a.x + left * dx + offset * dz,
      z = a.z + left * dz - offset * dx;
    const y = path.mapped
      ? 0.12
      : 0.12 + 0.3 * Math.max(0, Math.min(1, 5.9 - Math.abs(x - riverX)));
    const pose = { x, z, y, angle: Math.atan2(dx, dz), step: Math.sin(travelled * 4.9) };
    return journey.mode === 'ride'
      ? {
          ...pose,
          bus: JSON.stringify([journey.departedAt, journey.via, journey.from, journey.to]),
        }
      : pose;
  }
  throw Error('empty street path');
}

export function trafficPlan(plots: readonly Plot[], people: TownAtlas['people'], roads?: Roads) {
  const addresses = new Map(
    plots.filter((p) => p.site.id.startsWith('place:')).map((p) => [p.site.locationId, p]),
  );
  const bridges = roads
    ? []
    : [...new Set(plots.flatMap((p) => [p.z - 5, p.z + 5]).filter((z) => (z + 5) % 20 === 0))];
  const indoors = new Map<string, Plot>();
  const waiting = new Map<string, Traveller>();
  const trips = new Map<string, Trip>();
  for (const p of people) {
    const id = p.residentId,
      place = addresses.get(p.locationId),
      journey = p.journey;
    const n = seed(id);
    if (journey) {
      const ids = [journey.from, ...journey.via, journey.to].filter(
        (key, i, a) => key !== a[i - 1],
      );
      const path = roads
        ? roads.route(ids, journey.mode === 'ride')
        : ids.every((key) => addresses.has(key))
          ? streetPath(
              ids.map((key) => addresses.get(key)!),
              bridges,
              journey.mode === 'ride',
            )
          : undefined;
      if (path)
        trips.set(id, { journey, path, lane: journey.mode === 'ride' ? 0 : ((n % 9) - 4) * 0.075 });
    } else if (place) {
      if (p.activity.stage === 'waiting-transit' || p.activity.stage === 'leaving') {
        waiting.set(id, {
          x: place.x + ((n % 17) - 8) * 0.29,
          z: place.z + (place.depth ?? 6.72) / 2 + (n % 5) * 0.18,
          y: 0.12,
          angle: ((n % 9) - 4) / 5,
          step: 0,
        });
      } else indoors.set(id, place);
    }
  }
  return {
    indoors,
    trips,
    at(time: number) {
      const markers = new Map(waiting);
      for (const [id, trip] of trips) markers.set(id, sampleTrip(trip, time));
      return markers;
    },
  };
}
