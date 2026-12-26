import type { AtlasHouse, AtlasTraffic, AtlasTrip } from '@aivilization/observability';
import { Color } from 'three';
import { figure } from './beasts';
import type { Garage, Troupe, Vehicle } from './figures';
import type { TownPlan } from './plan';
import { alongWay, type Traveller, type Walked, type Ways } from './residents';
import { seed, within, type P } from './shape';
import type { View } from './stock';
import { themes } from './theme';

/**
 * Whoever is on the streets without being a resident of the record: the list of the hour, and
 * nobody else. A lot of eight people on it is eight figures, who set out one after another from
 * where they come from, by the way they take, and are gone when they are there; those who came to
 * the market stand about on the square till they leave. With so many in view that not all can be
 * drawn, some are left out; nobody is put in.
 *
 * People here go at a sixth of their pace, for the town stands for one six times as wide. The
 * picture runs that much faster, or it would look like a town of snails; it goes round within the
 * hour of the frame until the next one comes.
 */
const PICTURE_PACE = 6;
const HOUR = 3600;
/** So many are drawn standing about the square at once. */
const STANDING = 420;

const linear = (hex: string) => {
  const c = new Color(hex);
  return [c.r, c.g, c.b] as const;
};
const coats = '#a83236 #2d4f7c #2f6d58 #c57a26 #6b3f73 #38404d #8c6a4a #b9b1a4 #41707f #7d2f49'
  .split(' ')
  .map(linear);
const paints = '#b3262e #e6e2da #24507e #2b2f36 #8d949c #1f6b4a #c98a1b #5b7f95 #7a2d55 #d8d3c8'
  .split(' ')
  .map(linear);
const fleet = linear('#a5273d');

type Listed = {
  readonly trip: AtlasTrip;
  readonly way: readonly Walked[];
  readonly seconds: number;
  /** Of the hour: the first sets out, and the last. */
  readonly from: number;
  readonly to: number;
  readonly vehicle: Vehicle | undefined;
  readonly seed: number;
};
/** One of a trip, where it was drawn last. */
export type Mover = P & { readonly r: number; readonly trip: AtlasTrip };

export class Movers {
  /** Everybody drawn in the last picture. */
  readonly seen: Mover[] = [];
  private listed: readonly Listed[] = [];
  /** Who stands about the square: when they come and go, in seconds of the hour. */
  private standing: readonly {
    readonly trip: AtlasTrip;
    readonly from: number;
    readonly to: number;
    readonly spots: readonly [P, P];
    readonly seed: number;
  }[] = [];
  private clock = 0;
  private at = -1;
  constructor(private readonly plan: TownPlan) {}

  /** Takes the list of the hour, seen at a moment of it. */
  take(
    traffic: AtlasTraffic | undefined,
    now: number,
    ways: Ways,
    houses: ReadonlyMap<string, AtlasHouse>,
  ) {
    if (traffic === undefined) {
      this.listed = [];
      this.standing = [];
      return;
    }
    if (traffic.at === this.at) return;
    this.at = traffic.at;
    this.clock = Math.max(0, Math.min(HOUR - 1, (now - traffic.at) / 1000));
    const { plan } = this;
    const onStreet = new Map<string, { door: P; lived: boolean }[]>();
    for (const lot of plan.lots) {
      const house = houses.get(lot.id);
      if (house === undefined || house.state === 'empty') continue;
      const one = { door: lot.door, lived: house.households > 0 };
      onStreet.set(house.street, [...(onStreet.get(house.street) ?? []), one]);
    }
    /** The door a lot of people come out of: the place's, or that of a house near on the street. */
    const doorOf = ({ place, street }: AtlasTrip['from'], node: P | undefined, n: number) => {
      if (place !== undefined) return plan.places.get(place)?.door;
      if (node === undefined || street === undefined) return undefined;
      const near = (onStreet.get(street) ?? []).filter(
        ({ door }) => Math.hypot(door.x - node.x, door.z - node.z) < 45,
      );
      return near[n % Math.max(1, near.length)]?.door;
    };
    const seconds = (at: number) => (at - traffic.at) / 1000;
    this.listed = traffic.trips.flatMap((trip): Listed[] => {
      const [first, last] = [trip.legs[0], trip.legs.at(-1)];
      if (!first || !last) return [];
      const n = seed(trip.id + trip.who);
      const way = ways.way(
        trip.legs,
        doorOf(trip.from, ways.nodeAt(first.path[0]!), n),
        doorOf(trip.to, ways.nodeAt(last.path.at(-1)!), n >>> 3),
      );
      return [
        {
          trip,
          way,
          seconds: way.reduce((sum, leg) => sum + leg.seconds, 0),
          from: seconds(trip.departs[0]),
          to: seconds(trip.departs[1]),
          vehicle: vehicleOf(trip, n),
          seed: n,
        },
      ];
    });
    const spot = this.spots();
    const standing = [...traffic.there, ...traffic.trips].flatMap((trip) => {
      if (trip.purpose !== 'market' || trip.staysMs === undefined) return [];
      const takes = trip.legs.reduce((sum, leg) => sum + leg.seconds, 0);
      const n = seed(trip.id);
      return Array.from({ length: trip.n }, (_, i) => {
        const from =
          seconds(trip.departs[0]) +
          ((trip.departs[1] - trip.departs[0]) / 1000) * ((i + 0.5) / trip.n) +
          takes;
        return {
          trip,
          from,
          to: from + trip.staysMs! / 1000,
          spots: [spot(n + i * 7919), spot(n + i * 104729 + 1)] as const,
          seed: n + i,
        };
      });
    });
    this.standing = standing.filter((_, i) => i % Math.ceil(standing.length / STANDING) === 0);
  }
  /** Places on the square, clear of the fountain and the tree. */
  private spots(): (n: number) => P {
    const { square, character } = this.plan;
    const shows = themes[character.style].square.filter((show) => show.room);
    const part = (n: number, k: number) => (seed(n + '/' + k) % 10_000) / 10_000 - 0.5;
    return (n) => {
      for (let k = 0; k < 24; k += 1) {
        const [x, z] = [part(n, k) * (square.w - 7), part(n, k + 100) * (square.d - 8)];
        if (shows.every((show) => Math.hypot(show.x - x, show.z - z) > show.room!))
          return within(square, x, z);
      }
      return within(square, square.w / 2 - 4, square.d / 2 - 4);
    };
  }

  step(dt: number) {
    this.clock = (this.clock + dt * PICTURE_PACE) % HOUR;
  }

  draw(
    view: View,
    lamps: number,
    troupe: Troupe,
    garage: Garage,
    residents: ReadonlyMap<string, Traveller>,
  ) {
    this.seen.length = 0;
    const seen = (p: P, r: number) => Math.hypot(p.x - view.x, p.z - view.z) < view.r + r;
    const near = view.scale > 13;
    const size = figure(view.scale);
    const on = lamps > 0.05 ? 1 : 0.25;
    // A bus a resident sits in is drawn with them.
    const taken = [...residents.values()].flatMap(({ line, boardedAt }) =>
      line === undefined || boardedAt === undefined ? [] : [{ line, boardedAt }],
    );
    for (const { trip, way, seconds, from, to, vehicle, seed: n } of this.listed) {
      if (
        trip.who === 'bus' &&
        taken.some(
          ({ line, boardedAt }) =>
            line === trip.of && Math.abs(boardedAt - trip.departs[0]) < 90_000,
        )
      )
        continue;
      for (let i = 0; i < trip.n; i++) {
        const leaves = from + (to - from) * ((i + 0.5) / trip.n);
        // Who set out late in the hour is still on the way when the picture begins it again.
        const since = this.clock >= leaves ? this.clock - leaves : this.clock + HOUR - leaves;
        if (since > seconds) continue;
        const now = alongWay(way, since);
        // On the bus one sees the bus.
        if (!now?.leg.line || (now.leg.mode === 'bus' && trip.who !== 'bus')) continue;
        const { line, mode } = now.leg;
        const own = n + i * 31;
        const wheels = mode !== 'walk';
        // Side by side on the pavement; whoever cycles keeps to the kerb.
        const off = wheels ? (mode === 'ebike' ? 1.1 : 0) : ((own % 9) / 8 - 0.5) * 1.5;
        const p = line.sample(now.s, off);
        if (!seen(p, wheels ? 12 : 6)) continue;
        const [a, b] = [line.sample(Math.max(0, now.s - 2)), line.sample(now.s + 2)];
        const angle = Math.atan2(b.x - a.x, b.z - a.z);
        if (wheels) {
          const family = mode === 'ebike' ? 'bike' : (vehicle ?? 'car');
          garage.add(garage.pick(family, (own % 1000) / 1000), view.scale > 10, {
            x: p.x,
            z: p.z,
            angle,
            dye: mode === 'bus' ? fleet : paints[own % paints.length]!,
            on,
          });
        } else if (view.scale > 1.1)
          troupe.add(own, near, {
            x: p.x,
            z: p.z,
            angle,
            size: size * (0.94 + (own % 21) / 100),
            dye: coats[own % coats.length]!,
            walked: now.walked,
            walks: true,
          });
        this.seen.push({ x: p.x, z: p.z, r: wheels ? (mode === 'ebike' ? 1.4 : 3) : 1.1, trip });
      }
    }
    if (view.scale <= 1.1) return;
    for (const { trip, from, to, spots, seed: n } of this.standing) {
      if (this.clock < from || this.clock > to) continue;
      // They look at something, go on to something else, and back.
      const round = 40 + (n % 50),
        t = (this.clock / PICTURE_PACE + (n % 97)) % (2 * round);
      const [a, b] = t < round ? spots : [spots[1], spots[0]];
      const far = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      const gone = Math.min(far, Math.max(0, (t % round) - 12) * 0.9);
      const p = { x: a.x + ((b.x - a.x) * gone) / far, z: a.z + ((b.z - a.z) * gone) / far };
      if (!seen(p, 6)) continue;
      troupe.add(n, near, {
        ...p,
        angle: Math.atan2(b.x - a.x, b.z - a.z),
        size,
        dye: coats[n % coats.length]!,
        walked: gone,
        walks: gone > 0 && gone < far,
      });
      this.seen.push({ ...p, r: 1.1, trip });
    }
  }
  /** Who is at a point of the ground, the nearest first. */
  hit(p: P): AtlasTrip | undefined {
    let best: { trip: AtlasTrip; far: number } | undefined;
    for (const one of this.seen) {
      const far = Math.hypot(one.x - p.x, one.z - p.z) / one.r;
      if (far < 1 && (!best || far < best.far)) best = { trip: one.trip, far };
    }
    return best?.trip;
  }
}

function vehicleOf({ who, legs }: AtlasTrip, n: number): Vehicle | undefined {
  if (who === 'bus') return 'bus';
  if (legs[0]?.mode === 'lorry') return who === 'shop' ? 'van' : 'truck';
  return n % 10 < 7 ? 'car' : n % 10 < 9 ? 'wagon' : 'van';
}
