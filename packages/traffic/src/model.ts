/**
 * Who is on the streets, and why. Nobody moves without a trip: every one has somewhere it comes
 * from, somewhere it goes and a reason, takes one or more legs, and lies on the streets it takes.
 * Residents and loads of goods are listed one by one. Ordinary people, who have no name, are listed
 * by the street they come from, the street they go to and the hour, with how many they are.
 *
 * Every full hour the list for that hour is drawn up, put on the streets, and what comes out is how
 * fast one gets along on each piece of them until the next. Whoever sets out meanwhile goes by that.
 */
import type { Stand, Streets } from './streets';

export const TRAFFIC_VERSION = 'traffic-v1' as const;

/** How somebody or something moves; `wait` is standing at a stop. */
export type Mode = 'walk' | 'ebike' | 'car' | 'bus' | 'lorry';
export type Leg = {
  readonly mode: Mode | 'wait';
  /** The nodes it passes, the first and the last included. */
  readonly path: readonly number[];
  readonly metres: number;
  readonly seconds: number;
  readonly line?: string;
};

export type Purpose =
  | 'work'
  | 'school'
  | 'shopping'
  | 'market'
  | 'meal'
  | 'visit'
  | 'care'
  | 'errand'
  | 'home'
  | 'away'
  | 'delivery'
  | 'empty'
  | 'service';
export type TripWho =
  | 'household'
  | 'villager'
  | 'visitor'
  | 'builder'
  | 'shop'
  | 'firm'
  | 'courier'
  | 'bus';
/** An end of a trip: where it is on the streets and what that is called, a place or a street. */
export type End = Stand & { readonly place?: string; readonly street?: string };
export type Trip = {
  readonly id: string;
  readonly who: TripWho;
  readonly purpose: Purpose;
  /** People, or vehicles where it is one that is driven. */
  readonly n: number;
  readonly from: End;
  readonly to: End;
  readonly legs: readonly Leg[];
  /** They set out one after another between these instants. */
  readonly departs: readonly [number, number];
  /** So long they stay where they went before they are listed going back. */
  readonly staysMs?: number;
  /** A firm's or a courier's. */
  readonly of?: string;
  readonly goods?: string;
  readonly aboard?: number;
  /** What is on the lorry, by the ids of the loads: it is there when the lorry is (`lorryTimes`). */
  readonly carries?: readonly string[];
  /** The ordinary house a lorry supplies. */
  readonly house?: string;
};
/** When a lorry leaves, and when it is there, to the full minute. */
export const lorryTimes = ({ departs, legs }: Pick<Trip, 'departs' | 'legs'>) => ({
  departsAt: departs[0],
  arrivesAt: Math.ceil((departs[0] + secondsOf(legs) * 1000) / 60_000) * 60_000,
});
/** A trip is over when the last of them is there. */
export const secondsOf = (legs: readonly Leg[]): number =>
  legs.reduce((sum, leg) => sum + leg.seconds, 0);

/**
 * One piece of street during an hour: between two nodes, how many people and vehicles pass, and how
 * fast one gets along on foot and on wheels, in thousandths of what it is on an empty street.
 */
export type RoadHour = readonly [
  a: number,
  b: number,
  people: number,
  vehicles: number,
  foot: number,
  wheels: number,
];

export type BusLine = {
  readonly lineId: string;
  readonly name: string;
  /** Places it stops at, from one end to the other; it runs both ways. */
  readonly stops: readonly string[];
  readonly headwayMinutes: number;
  readonly firstMinute: number;
  readonly lastMinute: number;
  readonly seats: number;
  readonly fareCents: number;
};
/** One bus on one run: from which end, and when. */
export const runKey = (line: string, back: boolean, departsAt: number): string =>
  `${line}/${back ? 'back' : 'out'}/${departsAt}`;

/** An occasion ordinary households go out for, as data of the town. */
export type Outing = {
  readonly purpose: Purpose;
  readonly to: 'work' | 'school' | 'shops' | 'market' | 'homes';
  /** So many of a household go on a day; on a market day the second number, where it differs. */
  readonly perHousehold: number;
  readonly onMarketDay?: number;
  /** When they set out, as shares of all who go, by the hour of the day. */
  readonly byHour: Readonly<Record<number, number>>;
  readonly staysHours: number;
};
export type TrafficTerms = {
  readonly version: typeof TRAFFIC_VERSION;
  /** Metres of the map in a second on an empty street. */
  readonly pace: Readonly<Record<Mode, number>>;
  /** Getting the bicycle out and locking it, loading a lorry: before one is off, in seconds. */
  readonly setOff: Readonly<Partial<Record<Mode, number>>>;
  /** What driving a kilometre costs whoever owns a car. */
  readonly carCentsPerKm: number;
  /** What a yuan is worth in seconds to somebody choosing how to go. */
  readonly secondsPerYuan: number;
  /** Of the ground between the houses, how much one can move on; on a bridge, and beside stalls. */
  readonly clear: { readonly street: number; readonly bridge: number; readonly stalls: number };
  /** People on foot a vehicle takes the room of. */
  readonly room: Readonly<Record<Mode, number>>;
  readonly lines: readonly BusLine[];
  /** What a run costs the town, all in. */
  readonly runCents: number;
  readonly outings: readonly Outing[];
  /** Of ordinary people who go out, how many have an electric bicycle at hand, and how many a car. */
  readonly bikes: number;
  readonly cars: number;
  /** Village people who come on a market day, for each household of the town, and when. */
  readonly fair: {
    readonly comersPerHousehold: number;
    readonly byHour: Readonly<Record<number, number>>;
    readonly staysHours: number;
    /** Stalls stand along the streets this near to the market, in metres. */
    readonly stallsWithinM: number;
  };
  /** An ordinary shop gets a van of goods every so many days, in these hours. */
  readonly restock: { readonly everyDays: number; readonly hours: readonly number[] };
  /** Work of ordinary people that is in no house of theirs: the places, and the share of it at each. */
  readonly otherWork: Readonly<Record<string, number>>;
  /** Hands that come from outside to a house being built. */
  readonly siteHands: number;
  /** Where everything from outside comes in. */
  readonly gate: string;
  readonly market: string;
  readonly school: string;
  readonly clinic: string;
};

/** Goods that change hands between two places, waiting for the lorry of the next hour. */
export type Load = {
  /** Places by their id, or a door that is none. */
  readonly from: string;
  readonly to: string | End;
  readonly goods: string;
  readonly of: string;
  readonly courier?: true;
  /** Somebody waits for it: its id, and since when it is there to be loaded. */
  readonly id?: string;
  readonly readyAt?: number;
  /** The ordinary house it is for. */
  readonly house?: string;
};

/** A street on one day: its busiest hour, and its slowest. */
export type StreetDay = {
  readonly people: number;
  readonly vehicles: number;
  readonly busiest: number;
  readonly foot: number;
  readonly wheels: number;
  readonly slowest: number;
};
export type TrafficDay = {
  readonly day: number;
  readonly fair: boolean;
  readonly streets: Readonly<Record<string, StreetDay>>;
  readonly buses: Readonly<Record<string, { readonly runs: number; readonly riders: number }>>;
  /** What residents did on them, all together. */
  readonly residents: {
    readonly trips: number;
    readonly seconds: number;
    readonly rides: number;
    readonly fareCents: number;
  };
};
const NO_RESIDENTS: TrafficDay['residents'] = { trips: 0, seconds: 0, rides: 0, fareCents: 0 };

export type TrafficState = {
  readonly version: typeof TRAFFIC_VERSION;
  readonly terms: TrafficTerms;
  readonly streets: Streets;
  /** The hour that runs: its list, and how the streets are. */
  readonly at: number;
  readonly fair: boolean;
  readonly trips: readonly Trip[];
  readonly roads: readonly RoadHour[];
  /** Lists of the hours before of those who came to the market and are still there. */
  readonly there: readonly Trip[];
  /** Seats taken on runs that have not ended, by `runKey`. */
  readonly seats: Readonly<Record<string, number>>;
  /** The town had no money to run them this hour. */
  readonly busesStopped?: true;
  /** What residents went by since the hour began, and goods still to be driven. */
  readonly went: readonly Leg[];
  readonly loads: readonly Load[];
  readonly days: readonly TrafficDay[];
  /** People and vehicles that passed each piece of street since they were last counted up. */
  readonly passed: { readonly since: number; readonly by: Readonly<Record<string, number>> };
};

/** An hour as it is drawn up, with its final figures. */
export type TrafficHour = {
  readonly at: number;
  readonly fair: boolean;
  readonly trips: readonly Trip[];
  readonly roads: readonly RoadHour[];
  /** Seats ordinary people take, by run. */
  readonly seats: Readonly<Record<string, number>>;
  readonly busesStopped?: true;
  /** Loads that have no way to go: they are where they are wanted. */
  readonly there?: readonly string[];
  /** Lines whose timetable is another from now on. */
  readonly headways?: Readonly<Record<string, number>>;
};

export const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;
const DAYS_KEPT = 10;

export function foundTraffic(terms: TrafficTerms, streets: Streets, now: number): TrafficState {
  assertTrafficTerms(terms, streets);
  return {
    version: TRAFFIC_VERSION,
    terms,
    streets,
    at: now,
    fair: false,
    trips: [],
    roads: [],
    there: [],
    seats: {},
    went: [],
    loads: [],
    days: [],
    passed: { since: now, by: {} },
  };
}

export function applyTrafficHour(
  state: TrafficState,
  hour: TrafficHour,
  pieceOf: (a: number, b: number) => { readonly name: string; readonly id: string },
): TrafficState {
  if (hour.at <= state.at && state.trips.length > 0) throw new Error('traffic-hour-order');
  const day = Math.floor(hour.at / DAY_MS);
  const clock = Math.floor((hour.at % DAY_MS) / HOUR_MS);
  const before = state.days.at(-1);
  const today: TrafficDay =
    before?.day === day
      ? before
      : { day, fair: hour.fair, streets: {}, buses: {}, residents: NO_RESIDENTS };
  const streets: Record<string, StreetDay> = { ...today.streets };
  const by: Record<string, number> = { ...state.passed.by };
  for (const [a, b, people, vehicles, foot, wheels] of hour.roads) {
    const { name, id } = pieceOf(a, b);
    by[id] = (by[id] ?? 0) + people + vehicles;
    if (name === '') continue;
    const had = streets[name];
    const busier = had === undefined || people + vehicles > had.people + had.vehicles;
    const slower = had === undefined || wheels < had.wheels || foot < had.foot;
    streets[name] = {
      people: busier ? people : had.people,
      vehicles: busier ? vehicles : had.vehicles,
      busiest: busier ? clock : had.busiest,
      foot: Math.min(foot, had?.foot ?? 1000),
      wheels: Math.min(wheels, had?.wheels ?? 1000),
      slowest: slower ? clock : had.slowest,
    };
  }
  const buses = { ...today.buses };
  for (const { who, of = '', n, aboard = 0 } of hour.trips)
    if (who === 'bus')
      buses[of] = {
        runs: (buses[of]?.runs ?? 0) + n,
        riders: (buses[of]?.riders ?? 0) + aboard,
      };
  const kept = Object.entries(state.seats).filter(
    ([key]) => Number(key.slice(key.lastIndexOf('/') + 1)) >= hour.at - HOUR_MS,
  );
  const { busesStopped: _stopped, ...rest } = state;
  void _stopped;
  const seats = Object.fromEntries(kept);
  for (const [key, n] of Object.entries(hour.seats)) seats[key] = (seats[key] ?? 0) + n;
  return {
    ...rest,
    ...(hour.busesStopped === true ? { busesStopped: true } : {}),
    at: hour.at,
    fair: hour.fair,
    trips: hour.trips,
    roads: hour.roads,
    there: [...state.there, ...state.trips].filter(
      ({ purpose, departs, legs, staysMs = 0 }) =>
        purpose === 'market' && departs[1] + secondsOf(legs) * 1000 + staysMs > hour.at,
    ),
    seats,
    went: [],
    loads: [],
    passed: { ...state.passed, by },
    days: [
      ...state.days.filter((one) => one.day !== day),
      { ...today, fair: hour.fair, streets, buses },
    ].slice(-DAYS_KEPT),
    ...(hour.headways === undefined
      ? {}
      : {
          terms: {
            ...state.terms,
            lines: state.terms.lines.map((line) => ({
              ...line,
              headwayMinutes: hour.headways![line.lineId] ?? line.headwayMinutes,
            })),
          },
        }),
  };
}

/** Throws `invalid-traffic:<detail>`. */
export function assertTrafficTerms(terms: TrafficTerms, { doors }: Pick<Streets, 'doors'>): void {
  const fail = (what: string): never => {
    throw new Error(`invalid-traffic:${what}`);
  };
  if (terms.version !== TRAFFIC_VERSION) fail('version');
  for (const mode of ['walk', 'ebike', 'car', 'bus', 'lorry'] as const) {
    if (!(terms.pace[mode] > 0)) fail(`pace:${mode}`);
    if (!(terms.room[mode] > 0)) fail(`room:${mode}`);
  }
  for (const [where, share] of Object.entries(terms.clear))
    if (!(share > 0 && share <= 1)) fail(`clear:${where}`);
  if (!(terms.secondsPerYuan > 0)) fail('seconds-per-yuan');
  if (!Number.isSafeInteger(terms.runCents) || terms.runCents < 0) fail('run-cents');
  for (const place of [terms.gate, terms.market, terms.school, terms.clinic])
    if (doors[place] === undefined) fail(`place:${place}`);
  const lines = new Set<string>();
  for (const line of terms.lines) {
    if (lines.has(line.lineId)) fail(`duplicate-line:${line.lineId}`);
    lines.add(line.lineId);
    if (line.stops.length < 2 || line.stops.some((stop) => doors[stop] === undefined))
      fail(`stops:${line.lineId}`);
    if (!(line.headwayMinutes >= 1 && line.seats >= 1 && line.fareCents >= 0))
      fail(`line:${line.lineId}`);
    if (!(line.firstMinute >= 0 && line.lastMinute > line.firstMinute && line.lastMinute < 1440))
      fail(`timetable:${line.lineId}`);
  }
  for (const { purpose, perHousehold, byHour, staysHours } of terms.outings) {
    const all = Object.values(byHour).reduce((sum, share) => sum + share, 0);
    if (!(perHousehold >= 0) || Math.abs(all - 1) > 1e-6 || !Number.isSafeInteger(staysHours))
      fail(`outing:${purpose}`);
  }
}
