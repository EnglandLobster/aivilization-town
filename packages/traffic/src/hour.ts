/**
 * The list of an hour. Ordinary people go out for the occasions the town's definition names, as
 * many as there are households for, each lot of them from a house somebody lives in to one that has
 * what they go for, the nearer the likelier; when their time there is over the same ones are listed
 * going back. Village people come in for the market, visitors for what they come for, vans to the
 * shops, builders to their sites, and the buses run by their timetable. Goods that changed hands in
 * the hour before are driven in this one.
 *
 * Whoever goes looks at the streets as they were in the hour before to choose a way; what they then
 * add up to is how the streets are now.
 */
import { createSeededRandom, type SeededRandom } from '@aivilization/sim-core';
import { crowding, fairAround, type Fair } from './crowding';
import {
  DAY_MS,
  HOUR_MS,
  runKey,
  secondsOf,
  type End,
  type Leg,
  type Mode,
  type Outing,
  type Purpose,
  type Trip,
  type TrafficHour,
  type TrafficState,
  type TripWho,
} from './model';
import { bestWay, EMPTY_ROADS, legAlong, legBetween, walkFrom, waysBetween } from './ways';

/** A door of ordinary people: who lives there, what work and what shop there is. */
export type Door = End & {
  readonly households: number;
  readonly jobs: number;
  /** 1 for a shop. */
  readonly shop: number;
  /** An ordinary house, by its id, that gets its goods by van. */
  readonly restocks?: string;
};
export type HourInput = {
  readonly at: number;
  readonly fair: boolean;
  readonly seed: string;
  readonly doors: readonly Door[];
  /** Where roads from the villages come in. */
  readonly roadsIn: readonly End[];
  /** The square, which the market spreads over. */
  readonly squareSqm: number;
  /** Buyers from outside who come in this hour, and where they go. */
  readonly visits: readonly { readonly n: number; readonly to: readonly End[] }[];
  /** Houses being built, with the hands that come from outside. */
  readonly sites: readonly (End & { readonly id: string; readonly hands: number })[];
  readonly headways?: Readonly<Record<string, number>>;
  readonly busesStopped?: true;
};

/** So many lots of people are listed for one occasion in an hour, at most. */
const LOTS = 30;
/** The second metre is walked less gladly than the first: how far one thinks of going, on foot. */
const NEAR_S = 11 * 60;
/** One after another out of the door within so long. */
const SPREAD_MS = 9 * 60_000;

type Owns = { readonly ebike?: boolean; readonly car?: boolean };
type Set_ = { readonly end: End; readonly weight: number };
function draw(rng: SeededRandom, list: readonly Set_[]): End | undefined {
  let left = rng.nextFloat() * list.reduce((sum, { weight }) => sum + weight, 0);
  for (const { end, weight } of list) if (weight > 0 && (left -= weight) <= 0) return end;
  return undefined;
}
const endOf = ({ node, metres, place, street }: End): End => ({
  node,
  metres,
  ...(place === undefined ? {} : { place }),
  ...(street === undefined ? {} : { street }),
});

class Hour {
  readonly trips: Trip[] = [];
  private made = 0;
  private readonly seats: Record<string, number>;
  readonly seatsTaken: Record<string, number> = {};
  readonly there: string[] = [];
  private readonly day: number;
  private readonly clock: number;
  constructor(
    private readonly state: TrafficState,
    private readonly input: HourInput,
  ) {
    this.seats = { ...state.seats };
    this.day = Math.floor(input.at / DAY_MS);
    this.clock = Math.floor((input.at % DAY_MS) / HOUR_MS);
  }
  private rng(...key: readonly (string | number)[]): SeededRandom {
    return createSeededRandom([this.input.seed, 'traffic', ...key].join(':'));
  }
  private place(id: string): End {
    return { ...this.state.streets.doors[id]!, place: id };
  }
  private add(trip: Omit<Trip, 'id'>): void {
    this.trips.push({ id: `${this.day}-${this.clock}-${(this.made += 1)}`, ...trip });
  }
  private depart(rng: SeededRandom): [number, number] {
    const from = this.input.at + Math.floor(rng.nextFloat() * (HOUR_MS - SPREAD_MS));
    return [from, from + SPREAD_MS];
  }

  /** Whoever has a car has no use for a bicycle that day. */
  private owns(roll: number, bikes: number, cars: number): Owns {
    return { car: roll < cars, ebike: roll >= cars && roll < cars + bikes };
  }
  /** People who choose how they go. */
  private people(
    rng: SeededRandom,
    trip: Pick<Trip, 'who' | 'purpose' | 'n' | 'from' | 'to' | 'staysMs'>,
    { ebike = false, car = false }: Owns,
  ): void {
    const { state } = this;
    const departs = this.depart(rng);
    const way = bestWay(
      state,
      waysBetween({ ...state, seats: this.seats }, { ...trip, at: departs[0], ebike, car }),
    );
    if (way === undefined || way.seconds === 0) return;
    for (const run of way.runs) {
      this.seats[run] = (this.seats[run] ?? 0) + trip.n;
      this.seatsTaken[run] = (this.seatsTaken[run] ?? 0) + trip.n;
    }
    this.add({
      ...trip,
      from: endOf(trip.from),
      to: endOf(trip.to),
      legs: way.legs,
      // Who is for the same bus sets out together.
      departs: way.by === 'bus' ? [departs[0], departs[0]] : departs,
    });
  }
  private vehicle(
    mode: Mode,
    trip: Omit<Trip, 'id' | 'legs' | 'departs'>,
    departs: readonly [number, number],
  ): boolean {
    const leg = legBetween(this.state, mode, trip.from, trip.to);
    if (leg === undefined || leg.metres === 0) return false;
    this.add({ ...trip, from: endOf(trip.from), to: endOf(trip.to), legs: [leg], departs });
    return true;
  }

  /** An occasion: those who set out for it this hour, and those whose time there is over. */
  outing(outing: Outing, index: number): void {
    const { doors, fair } = this.input;
    const { terms } = this.state;
    const households = doors.reduce((sum, door) => sum + door.households, 0);
    const a = fair ? (outing.onMarketDay ?? outing.perHousehold) : outing.perHousehold;
    const homes = doors.map((end) => ({ end, weight: end.households }));
    const [school, market] = [this.place(terms.school), this.place(terms.market)];
    const goals = (home: End): readonly Set_[] => {
      if (outing.to === 'school') return [{ end: school, weight: 1 }];
      if (outing.to === 'market') return [{ end: market, weight: 1 }];
      const away = walkFrom({ ...this.state, roads: EMPTY_ROADS }, home);
      const pull = (door: Door) =>
        outing.to === 'work' ? door.jobs : outing.to === 'shops' ? door.shop : door.households;
      return doors.map((end) => ({ end, weight: pull(end) * Math.exp(-away(end) / NEAR_S) }));
    };
    for (const back of [false, true]) {
      const hour = back ? this.clock - outing.staysHours : this.clock;
      const share = outing.byHour[hour];
      if (share === undefined) continue;
      // The same occasion takes the same people out on every day, and the same ones back.
      const rng = this.rng(index, hour);
      const all = Math.floor(households * a * share + rng.nextFloat());
      const lots = Math.min(all, LOTS);
      for (let i = 0; i < lots; i += 1) {
        const n = Math.floor(all / lots) + (i < all % lots ? 1 : 0);
        const own = this.rng(index, hour, i);
        const home = draw(own, homes);
        const owns = this.owns(own.nextFloat(), terms.bikes, terms.cars);
        const goal = home === undefined ? undefined : draw(own, goals(home));
        if (home === undefined || goal === undefined) continue;
        this.people(
          this.rng(index, this.clock, i, back ? 'back' : 'out'),
          {
            who: 'household',
            purpose: back ? 'home' : outing.purpose,
            n,
            from: back ? goal : home,
            to: back ? home : goal,
            ...(back ? {} : { staysMs: outing.staysHours * HOUR_MS }),
          },
          owns,
        );
      }
    }
  }

  /** People from outside who come for something and go home again. */
  private comers(input: {
    readonly key: string;
    readonly who: TripWho;
    readonly purpose: Purpose;
    readonly n: number;
    readonly from: readonly End[];
    readonly to: readonly End[];
    readonly back: boolean;
    readonly staysHours: number;
    readonly bikes: number;
    readonly cars: number;
  }): void {
    const { key, who, purpose, back, from, to } = input;
    const lots = Math.min(input.n, LOTS);
    if (from.length === 0 || to.length === 0) return;
    for (let i = 0; i < lots; i += 1) {
      const n = Math.floor(input.n / lots) + (i < input.n % lots ? 1 : 0);
      const own = this.rng(key, i);
      const start = from[Math.floor(own.nextFloat() * from.length)]!;
      const goal = to[Math.floor(own.nextFloat() * to.length)]!;
      const owns = this.owns(own.nextFloat(), input.bikes, input.cars);
      this.people(
        this.rng(key, i, this.clock),
        {
          who,
          purpose: back ? 'home' : purpose,
          n,
          from: back ? goal : start,
          to: back ? start : goal,
          ...(back ? {} : { staysMs: input.staysHours * HOUR_MS }),
        },
        owns,
      );
    }
  }
  private fairComers(hour: number): number {
    const { fair } = this.state.terms;
    const households = this.input.doors.reduce((sum, door) => sum + door.households, 0);
    return Math.round(households * fair.comersPerHousehold * (fair.byHour[hour] ?? 0));
  }
  fromOutside(): void {
    const { fair, visits, sites, roadsIn } = this.input;
    const { terms } = this.state;
    const gate = this.place(terms.gate);
    if (fair)
      for (const back of [false, true]) {
        const hour = back ? this.clock - terms.fair.staysHours : this.clock;
        this.comers({
          key: `fair:${this.day}:${hour}`,
          who: 'villager',
          purpose: 'market',
          n: this.fairComers(hour),
          from: roadsIn,
          to: [this.place(terms.market)],
          back,
          staysHours: terms.fair.staysHours,
          bikes: 0.7,
          cars: 0.12,
        });
      }
    visits.forEach(({ n, to }, i) =>
      this.comers({
        key: `visit:${this.input.at}:${i}`,
        who: 'visitor',
        purpose: 'shopping',
        n,
        from: [gate],
        to,
        back: false,
        staysHours: 1,
        bikes: 0,
        cars: 0.6,
      }),
    );
    for (const [hour, back] of [
      [7, false],
      [17, true],
    ] as const)
      if (this.clock === hour)
        for (const site of sites)
          this.comers({
            key: `site:${site.id}:${this.day}`,
            who: 'builder',
            purpose: 'work',
            n: site.hands,
            from: [gate],
            to: [site],
            back,
            staysHours: 10,
            bikes: 0.3,
            cars: 0.3,
          });
  }
  /** Everybody who is at the market now, those of this hour included. */
  atFair(): number {
    const { fair, outings } = this.state.terms;
    const households = this.input.doors.reduce((sum, door) => sum + door.households, 0);
    let n = 0;
    for (let ago = 0; ago < fair.staysHours; ago += 1) n += this.fairComers(this.clock - ago);
    for (const { to, perHousehold, onMarketDay = perHousehold, byHour, staysHours } of outings)
      if (to === 'market')
        for (let ago = 0; ago < staysHours; ago += 1)
          n += households * onMarketDay * (byHour[this.clock - ago] ?? 0);
    return n;
  }

  /** A lorry there with the goods, and back without. */
  private haul(
    rng: SeededRandom,
    trip: Pick<Trip, 'who' | 'from' | 'to' | 'of' | 'goods' | 'carries' | 'house'>,
    readyAt = 0,
  ): void {
    const at = Math.max(this.depart(rng)[0], readyAt);
    if (!this.vehicle('lorry', { ...trip, purpose: 'delivery', n: 1 }, [at, at])) {
      this.there.push(...(trip.carries ?? []));
      return;
    }
    const { goods: _goods, carries: _carries, house: _house, ...empty } = trip;
    void [_goods, _carries, _house];
    const later = at + secondsOf(this.trips.at(-1)!.legs) * 1000 + 10 * 60_000;
    this.vehicle('lorry', { ...empty, purpose: 'empty', n: 1, from: trip.to, to: trip.from }, [
      later,
      later,
    ]);
  }
  goods(): void {
    const { terms, loads } = this.state;
    const gate = this.place(terms.gate);
    const byWay = new Map<
      string,
      { load: (typeof loads)[number]; goods: string[]; carries: string[]; readyAt: number }
    >();
    for (const load of loads) {
      const to = typeof load.to === 'string' ? load.to : `${load.to.node}/${load.to.metres}`;
      const key = [load.from, to, load.of, load.courier === true].join('|');
      const one = byWay.get(key) ?? { load, goods: [], carries: [], readyAt: 0 };
      if (!one.goods.includes(load.goods)) one.goods.push(load.goods);
      if (load.id !== undefined) one.carries.push(load.id);
      one.readyAt = Math.max(one.readyAt, load.readyAt ?? 0);
      byWay.set(key, one);
    }
    for (const [key, { load, goods, carries, readyAt }] of byWay) {
      const [from, to] = [load.from, load.to].map((end): End | undefined => {
        if (typeof end !== 'string') return end;
        const door = this.state.streets.doors[end];
        return door === undefined ? undefined : { ...door, place: end };
      });
      if (from === undefined || to === undefined) {
        this.there.push(...carries);
        continue;
      }
      const rng = this.rng('load', this.input.at, key);
      const trip = {
        from,
        to,
        of: load.of,
        goods: goods.join('、'),
        ...(carries.length === 0 ? {} : { carries }),
        ...(load.house === undefined ? {} : { house: load.house }),
      };
      if (load.courier === true)
        this.vehicle(
          'ebike',
          { ...trip, who: 'courier', purpose: 'delivery', n: 1 },
          this.depart(rng),
        );
      else this.haul(rng, { ...trip, who: load.house === undefined ? 'firm' : 'builder' }, readyAt);
    }
    const { everyDays, hours } = terms.restock;
    const slot = hours.indexOf(this.clock);
    if (slot >= 0)
      this.input.doors.forEach((door, i) => {
        if (
          // What residents' shops get is bought by somebody and driven for them.
          door.restocks !== undefined &&
          // A shop that has nothing yet gets the next van there is.
          (door.shop === 0 ||
            (this.day * hours.length + slot) % (everyDays * hours.length) ===
              i % (everyDays * hours.length))
        )
          this.haul(this.rng('restock', this.input.at, i), {
            who: 'shop',
            from: gate,
            to: door,
            house: door.restocks,
          });
      });
    if (this.clock === 8)
      for (const site of this.input.sites)
        this.haul(this.rng('site', this.input.at, site.id), {
          who: 'builder',
          from: gate,
          to: site,
          goods: '建材',
          house: site.id,
        });
  }
  buses(): void {
    if (this.input.busesStopped === true) return;
    const { terms, streets } = this.state;
    const { at } = this.input;
    const midnight = this.day * DAY_MS;
    for (const line of terms.lines)
      for (const back of [false, true]) {
        const stops = back ? [...line.stops].reverse() : line.stops;
        const legs = stops
          .slice(1)
          .map(
            (stop, k) =>
              legBetween(this.state, 'bus', streets.doors[stops[k]!]!, streets.doors[stop]!)!,
          );
        const step = line.headwayMinutes * 60_000;
        const first = midnight + line.firstMinute * 60_000;
        for (let k = Math.max(0, Math.ceil((at - first) / step)); ; k += 1) {
          const run = first + k * step;
          if (run >= at + HOUR_MS || run > midnight + line.lastMinute * 60_000) break;
          this.add({
            who: 'bus',
            purpose: 'service',
            n: 1,
            from: this.place(stops[0]!),
            to: this.place(stops.at(-1)!),
            legs: legs.map((leg) => ({ ...leg, line: line.lineId })),
            departs: [run, run],
            of: line.lineId,
            aboard: this.seats[runKey(line.lineId, back, run)] ?? 0,
          });
        }
      }
  }
}

/** Draws up the list of an hour, and how the streets are with it on them. */
export function trafficHour(before: TrafficState, input: HourInput): TrafficHour {
  const { headways, busesStopped, at, fair } = input;
  const lines = before.terms.lines.map((line) => ({
    ...line,
    headwayMinutes: headways?.[line.lineId] ?? line.headwayMinutes,
  }));
  const { busesStopped: _was, ...rest } = before;
  void _was;
  const state: TrafficState = {
    ...rest,
    terms: { ...before.terms, lines },
    ...(busesStopped === true ? { busesStopped } : {}),
  };
  const hour = new Hour(state, input);
  state.terms.outings.forEach((outing, i) => hour.outing(outing, i));
  hour.fromOutside();
  hour.goods();
  hour.buses();
  const market = state.streets.doors[state.terms.market]!;
  const stalls: Fair | undefined =
    fair && hour.atFair() > 0
      ? fairAround(state, market, hour.atFair(), input.squareSqm)
      : undefined;
  // Residents of the hour before stand for those who will go in this one: they decide as it runs.
  const named = before.went.map((leg) => ({ n: 1, legs: [leg] }));
  let trips: readonly Trip[] = hour.trips;
  let roads = crowding(state, [...trips, ...named], stalls);
  // How long each takes depends on the others: twice round, and it hardly moves any more.
  for (let i = 0; i < 2; i += 1) {
    const on = { ...state, roads };
    trips = trips.map((trip) => ({ ...trip, legs: trip.legs.map((leg) => again(on, leg)) }));
    roads = crowding(state, [...trips, ...named], stalls);
  }
  return {
    at,
    fair,
    trips,
    roads,
    seats: hour.seatsTaken,
    ...(hour.there.length === 0 ? {} : { there: hour.there }),
    ...(headways === undefined ? {} : { headways }),
    ...(busesStopped === true ? { busesStopped } : {}),
  };
}
/** The same leg, as long as it takes with everybody on the streets. */
function again(on: Pick<TrafficState, 'streets' | 'roads' | 'terms'>, leg: Leg): Leg {
  const { mode, path, metres } = leg;
  if (mode === 'wait' || metres === 0) return leg;
  const ends = Math.max(0, metres - legAlong(on, mode, path).metres);
  const setOff = mode === 'ebike' || mode === 'car' ? (on.terms.setOff[mode] ?? 0) : 0;
  return { ...leg, seconds: legAlong(on, mode, path, ends).seconds + setOff };
}
