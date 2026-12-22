import { refusal } from '@aivilization/sim-core';
import { PUBLIC_SERVICES_POLICY, publicFundsSplit, spendableCents } from './publicServices';

/**
 * town-transit-v1: a public transit network is infrastructure the code provides and keeps running
 * (SOCIETY_ARCHITECTURE §4.1); whether to ride, and the terms it runs on, are the residents'.
 *
 * The network is a fixed set of stops (chosen at founding from public places). On every headway
 * of the founding instant's grid one departure leaves every stop; it has a number of seats, taken
 * first come, first served, and carries its riders directly to the stop each named, faster than
 * walking by the speed factor. A rider at a stop takes the first departure with a free seat among
 * the next few; the wait and the ride are real time. The fare is held in escrow from booking and
 * goes to the treasury when the departure leaves. Every departure costs its operating cost, paid
 * when it is due from the infrastructure budget account first and then from the treasury (its own
 * fares count, having just arrived there). A departure the two cannot pay is cancelled: its riders
 * get their fares back and are free at their stop. Nothing is owed and no money is made.
 *
 * Fare, headway (0 suspends service), seats, speed and operating cost are public settings with
 * bounds in code, changed by residents (`set-transit`); the operating cost cannot fall below a
 * floor that grows with seats and speed, so a level of service always has a price.
 */
export const PUBLIC_TRANSIT_POLICY = {
  version: 'town-transit-v1',
  /** Departures leave on multiples of this from the founding instant; a headway is whole steps. */
  gridMs: 900_000,
  /** A ride takes the first departure with a free seat among this many next departures. */
  lookAheadDepartures: 4,
  /** Whole cents per ride. */
  maxFare: 10_000,
  /** Minutes; 0 suspends service, otherwise a multiple of the grid up to this. */
  maxHeadwayMinutes: 240,
  maxSeats: 40,
  minSpeedFactor: 1.5,
  maxSpeedFactor: 4,
  /** The speed factor is a whole number of these steps. */
  speedFactorStep: 0.5,
  maxCostPerDeparture: 100_000,
  /** Floor of the operating cost of one departure: this much per seat per unit of speed. */
  costPerSeatSpeed: 50,
  /**
   * Operating costs are paid from this public budget account first, then from the treasury: the
   * one infrastructure payment order (public-services-v1 `publicFundsSplit`), whole or not at all.
   */
  budgetService: PUBLIC_SERVICES_POLICY.accounts.infrastructure,
} as const;
/**
 * A town's money scale for its transit network, from its definition: the highest fare. A town
 * whose definition gives one runs `town-transit-v2`, the same network with that bound; without one
 * it runs `town-transit-v1` and its bound above, unchanged.
 */
export type PublicTransitScale = { readonly maxFare: number };
export const PUBLIC_TRANSIT_SCALED_VERSION = 'town-transit-v2';
/**
 * town-transit-v3: town-transit-v2 (with the scale's fare bound, or v1's without one) in which a
 * scheduled departure nobody booked does not run: no operating cost is paid for it and nothing is
 * recorded; the schedule simply moves on to the next departure. A departure with at least one
 * booked rider runs, is paid for and carries its riders exactly as before.
 */
export const PUBLIC_TRANSIT_DEMAND_VERSION = 'town-transit-v3';
/**
 * A further capability of the same network, recorded beside its policy version: a rider who is
 * still waiting may cancel before departure. It is a separate versioned flag so a town founded
 * without it keeps an identical `publicTransit.policy`.
 */
export const PUBLIC_TRANSIT_RIDE_CANCEL_VERSION = 'town-transit-ride-cancel-v1';
export type PublicTransitPolicy = (
  | typeof PUBLIC_TRANSIT_POLICY
  | (Omit<typeof PUBLIC_TRANSIT_POLICY, 'version' | 'maxFare'> & {
      readonly version: typeof PUBLIC_TRANSIT_SCALED_VERSION | typeof PUBLIC_TRANSIT_DEMAND_VERSION;
      readonly maxFare: number;
    })
) & {
  /** Absent: no waiting cancellation command in this town. */
  readonly rideCancellation?: typeof PUBLIC_TRANSIT_RIDE_CANCEL_VERSION;
};
/** Throws `invalid-public-transit-scale`. */
export function assertPublicTransitScale(scale: PublicTransitScale): void {
  if (
    typeof scale !== 'object' ||
    scale === null ||
    Array.isArray(scale) ||
    Object.keys(scale).length !== 1 ||
    !whole(scale.maxFare, 1, Number.MAX_SAFE_INTEGER)
  )
    throw Error('invalid-public-transit-scale');
}
/**
 * The transit policy a town runs: v1 without a scale, v2 with the scale's fare bound; asked for
 * `town-transit-v3`, v3 with the scale's fare bound (v1's without one).
 */
export function publicTransitPolicy(
  scale?: PublicTransitScale,
  version?: typeof PUBLIC_TRANSIT_DEMAND_VERSION,
  rideCancellation?: typeof PUBLIC_TRANSIT_RIDE_CANCEL_VERSION,
): PublicTransitPolicy {
  if (version !== undefined && version !== PUBLIC_TRANSIT_DEMAND_VERSION)
    throw Error('invalid-public-transit-version');
  const base: PublicTransitPolicy =
    scale === undefined && version === undefined
      ? PUBLIC_TRANSIT_POLICY
      : (() => {
          if (scale !== undefined) assertPublicTransitScale(scale);
          return {
            ...PUBLIC_TRANSIT_POLICY,
            version: version ?? PUBLIC_TRANSIT_SCALED_VERSION,
            maxFare: scale?.maxFare ?? PUBLIC_TRANSIT_POLICY.maxFare,
          };
        })();
  return rideCancellation === undefined ? base : { ...base, rideCancellation };
}
/** The scale a transit policy was made from (undefined for v1; v3 always records its bound). */
export function publicTransitScaleOf(policy: PublicTransitPolicy): PublicTransitScale | undefined {
  return policy.version === PUBLIC_TRANSIT_POLICY.version ? undefined : { maxFare: policy.maxFare };
}

export type PublicTransitTerms = {
  /** Whole money per ride, to the treasury. */
  readonly fare: number;
  /** Minutes between departures from each stop; 0 suspends service. */
  readonly headwayMinutes: number;
  readonly seats: number;
  /** A ride takes the walking time between the stops divided by this. */
  readonly speedFactor: number;
  /** Whole money each departure costs to run, paid when it is due. */
  readonly costPerDeparture: number;
};
export type PublicTransitSource =
  | { readonly kind: 'founding' }
  | {
      /** A voted decision, or an office act (its ID in `proposalId`). */
      readonly kind: 'public-decision';
      readonly proposalId: string;
      readonly actorId: string;
      readonly procedureRevision: number;
    };
export type PublicTransitRevision = {
  readonly revision: number;
  readonly terms: PublicTransitTerms;
  readonly changedAt: number;
  readonly source: PublicTransitSource;
};
/** One booked ride, waiting for its departure. */
export type PublicTransitRide = {
  readonly id: string;
  readonly riderId: string;
  readonly fromStopId: string;
  readonly toStopId: string;
  readonly bookedAt: number;
  readonly departureAt: number;
  /** Uncongested walking time between the stops; the ride takes it divided by the speed factor. */
  readonly walkSeconds: number;
  readonly rideSeconds: number;
  readonly arrivesAt: number;
  readonly fare: number;
  /** The terms revision the ride was booked under. */
  readonly revision: number;
};
/** A departure someone has booked: its riders in booking order. */
export type PublicTransitBookedDeparture = {
  readonly at: number;
  readonly stopId: string;
  readonly riderIds: readonly string[];
};
export type PublicTransitStats = {
  readonly departuresRun: number;
  readonly departuresCancelled: number;
  readonly ridesBooked: number;
  readonly ridersCarried: number;
  readonly ridersRefunded: number;
  readonly fareRevenue: number;
  readonly faresRefunded: number;
  readonly operatingCostPaid: number;
  readonly paidFromBudget: number;
  readonly paidFromTreasury: number;
};
export type PublicTransitState = {
  readonly policy: PublicTransitPolicy;
  readonly foundedAt: number;
  readonly stops: readonly string[];
  readonly current: PublicTransitRevision;
  /** The next scheduled departure instant while service runs; absent while suspended. */
  readonly nextAt?: number;
  /** Booked departures by `departureKey`. */
  readonly departures: Readonly<Record<string, PublicTransitBookedDeparture>>;
  /** Booked rides by rider: one at a time. */
  readonly rides: Readonly<Record<string, PublicTransitRide>>;
  /** Fares held for booked rides (`rides`' fares). */
  readonly escrow: number;
  readonly stats: PublicTransitStats;
};
export type PublicTransitChanged = {
  readonly previousRevision: number;
  readonly next: PublicTransitRevision;
  readonly nextAt?: number;
};
export type PublicTransitRiderOutcome = {
  readonly rideId: string;
  readonly riderId: string;
  readonly toStopId: string;
  readonly fare: number;
  readonly rideSeconds: number;
  readonly arrivesAt: number;
  readonly bookedAt: number;
  /** boarded: rides on; refunded: departure cancelled; absent: no longer in town (fare kept). */
  readonly outcome: 'boarded' | 'refunded' | 'absent';
};
export type PublicTransitDepartureOutcome = {
  readonly stopId: string;
  readonly status: 'ran' | 'cancelled';
  readonly riders: readonly PublicTransitRiderOutcome[];
  /** Fares that went to the treasury (all of a departure that ran; absentees' otherwise). */
  readonly faresToTreasury: number;
  readonly cost: number;
  readonly fromBudget: number;
  readonly fromTreasury: number;
};
/** The departures due at one instant, in stop order, with the terms in force and their source. */
export type PublicTransitSettlement = {
  readonly policyVersion: PublicTransitPolicy['version'];
  readonly at: number;
  readonly revision: number;
  readonly source: PublicTransitSource;
  readonly departures: readonly PublicTransitDepartureOutcome[];
  readonly nextAt?: number;
};

const MINUTE = 60_000;
const EMPTY_STATS: PublicTransitStats = {
  departuresRun: 0,
  departuresCancelled: 0,
  ridesBooked: 0,
  ridersCarried: 0,
  ridersRefunded: 0,
  fareRevenue: 0,
  faresRefunded: 0,
  operatingCostPaid: 0,
  paidFromBudget: 0,
  paidFromTreasury: 0,
};
export const departureKey = (at: number, stopId: string) => `${at}|${stopId}`;
/** The lowest operating cost a departure may have at these seats and speed. */
export function publicTransitCostFloor(t: Pick<PublicTransitTerms, 'seats' | 'speedFactor'>) {
  return Math.ceil(t.seats * t.speedFactor * PUBLIC_TRANSIT_POLICY.costPerSeatSpeed);
}
const whole = (n: unknown, min: number, max: number): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= min && n <= max;

/** Within the bounds of the transit policy in force (`PUBLIC_TRANSIT_POLICY` for v1). */
export function assertPublicTransitTerms(t: PublicTransitTerms, p: PublicTransitPolicy): void {
  const gridMinutes = p.gridMs / MINUTE;
  const speedSteps =
    typeof t?.speedFactor === 'number' ? t.speedFactor / p.speedFactorStep : Number.NaN;
  if (
    !t ||
    typeof t !== 'object' ||
    Array.isArray(t) ||
    Object.keys(t).length !== 5 ||
    !whole(t.fare, 0, p.maxFare) ||
    !whole(t.headwayMinutes, 0, p.maxHeadwayMinutes) ||
    t.headwayMinutes % gridMinutes !== 0 ||
    !whole(t.seats, 1, p.maxSeats) ||
    !Number.isSafeInteger(speedSteps) ||
    t.speedFactor < p.minSpeedFactor ||
    t.speedFactor > p.maxSpeedFactor ||
    !whole(t.costPerDeparture, 1, p.maxCostPerDeparture) ||
    t.costPerDeparture < publicTransitCostFloor(t)
  )
    throw Error('public-transit-terms-outside-bounds');
}
const headwayMs = (t: PublicTransitTerms) => t.headwayMinutes * MINUTE;
/** The first scheduled departure strictly after `at` at this headway; undefined when suspended. */
function departureAfter(
  s: Pick<PublicTransitState, 'foundedAt'>,
  t: PublicTransitTerms,
  at: number,
) {
  const h = headwayMs(t);
  if (h === 0) return undefined;
  return s.foundedAt + (Math.floor((at - s.foundedAt) / h) + 1) * h;
}

/**
 * The town is founded with service running on its founding terms (the town definition's: fare,
 * headway, seats, speed and operating cost are the town's calibration, within the bounds above).
 */
export function createPublicTransitState(input: {
  readonly at: number;
  readonly stops: readonly string[];
  readonly terms: PublicTransitTerms;
  /** The town's transit scale (its definition's); absent: town-transit-v1. */
  readonly scale?: PublicTransitScale;
  /** `town-transit-v3`: departures nobody booked do not run; absent: v1 or v2 as the scale says. */
  readonly version?: typeof PUBLIC_TRANSIT_DEMAND_VERSION;
  /** `town-transit-ride-cancel-v1`: a waiting rider may cancel before departure. */
  readonly rideCancellation?: typeof PUBLIC_TRANSIT_RIDE_CANCEL_VERSION;
}): PublicTransitState {
  if (!Number.isSafeInteger(input.at) || input.at < 0)
    throw Error('invalid-public-transit-founding');
  if (
    input.stops.length < 2 ||
    new Set(input.stops).size !== input.stops.length ||
    input.stops.some((id) => typeof id !== 'string' || id.length === 0)
  )
    throw Error('public-transit-needs-two-stops');
  const terms = { ...input.terms };
  const policy = publicTransitPolicy(input.scale, input.version, input.rideCancellation);
  assertPublicTransitTerms(terms, policy);
  const base = { foundedAt: input.at };
  const nextAt = departureAfter(base, terms, input.at);
  return {
    policy: { ...policy },
    foundedAt: input.at,
    stops: [...input.stops],
    current: { revision: 1, terms, changedAt: input.at, source: { kind: 'founding' } },
    ...(nextAt === undefined ? {} : { nextAt }),
    departures: {},
    rides: {},
    escrow: 0,
    stats: { ...EMPTY_STATS },
  };
}

/** A change of terms. A new headway reschedules the next departure; booked rides keep theirs. */
export function enactPublicTransit(input: {
  readonly state: PublicTransitState;
  readonly at: number;
  readonly expectedRevision: number;
  readonly terms: PublicTransitTerms;
  readonly source: Extract<PublicTransitSource, { kind: 'public-decision' }>;
}): PublicTransitChanged {
  const s = input.state;
  if (input.expectedRevision !== s.current.revision)
    throw Error('public-transit-revision-conflict');
  assertPublicTransitTerms(input.terms, s.policy);
  const t = input.terms;
  const terms: PublicTransitTerms = {
    fare: t.fare,
    headwayMinutes: t.headwayMinutes,
    seats: t.seats,
    speedFactor: t.speedFactor,
    costPerDeparture: t.costPerDeparture,
  };
  const nextAt =
    terms.headwayMinutes === s.current.terms.headwayMinutes
      ? s.nextAt
      : departureAfter(s, terms, input.at);
  return {
    previousRevision: s.current.revision,
    next: {
      revision: s.current.revision + 1,
      terms,
      changedAt: input.at,
      source: { ...input.source },
    },
    ...(nextAt === undefined ? {} : { nextAt }),
  };
}
export function applyPublicTransitChange(
  s: PublicTransitState,
  c: PublicTransitChanged,
): PublicTransitState {
  if (c.previousRevision !== s.current.revision || c.next.revision !== s.current.revision + 1)
    throw Error('public-transit-revision-conflict');
  const { nextAt: _old, ...rest } = s;
  void _old;
  return {
    ...rest,
    current: structuredClone(c.next),
    ...(c.nextAt === undefined ? {} : { nextAt: c.nextAt }),
  };
}

/** The next departures from a stop that a booking now could take, with seats taken and free. */
export function upcomingPublicTransitDepartures(
  s: PublicTransitState,
  stopId: string,
  at: number,
): readonly { readonly at: number; readonly seatsTaken: number; readonly seatsFree: number }[] {
  const t = s.current.terms;
  const first = departureAfter(s, t, at);
  if (first === undefined) return [];
  return Array.from({ length: s.policy.lookAheadDepartures }, (_, k) => {
    const when = first + k * headwayMs(t);
    const taken = s.departures[departureKey(when, stopId)]?.riderIds.length ?? 0;
    return { at: when, seatsTaken: taken, seatsFree: Math.max(0, t.seats - taken) };
  });
}

/**
 * A ride from the stop the rider is at to another stop: the first departure with a free seat in
 * the look-ahead window, the fare paid into escrow now. Refused with the reason otherwise.
 */
export function decidePublicTransitRide(input: {
  readonly state: PublicTransitState;
  readonly at: number;
  readonly rideId: string;
  readonly riderId: string;
  readonly fromStopId: string;
  readonly toStopId: string;
  /** Uncongested walking seconds between the stops; undefined when there is no route. */
  readonly walkSeconds: number | undefined;
  readonly balance: number;
}): { accepted: true; ride: PublicTransitRide } | { accepted: false; reason: string } {
  const s = input.state,
    t = s.current.terms;
  const no = (reason: string) => ({ accepted: false as const, reason });
  if (!s.stops.includes(input.fromStopId)) return no(refusal('transit-not-at-a-stop'));
  if (!s.stops.includes(input.toStopId)) return no(refusal('transit-unknown-stop'));
  if (input.toStopId === input.fromStopId) return no(refusal('transit-already-at-this-stop'));
  if (Object.hasOwn(s.rides, input.riderId)) return no(refusal('transit-ride-already-booked'));
  if (t.headwayMinutes === 0) return no(refusal('transit-service-suspended'));
  if (input.walkSeconds === undefined || !(input.walkSeconds > 0))
    return no(refusal('transit-no-route'));
  const departure = upcomingPublicTransitDepartures(s, input.fromStopId, input.at).find(
    (d) => d.seatsFree > 0,
  );
  if (!departure) return no(refusal('transit-departures-full'));
  if (!(input.balance >= t.fare)) return no(refusal('transit-fare-unaffordable'));
  const rideSeconds = Math.ceil(input.walkSeconds / t.speedFactor);
  return {
    accepted: true,
    ride: {
      id: input.rideId,
      riderId: input.riderId,
      fromStopId: input.fromStopId,
      toStopId: input.toStopId,
      bookedAt: input.at,
      departureAt: departure.at,
      walkSeconds: input.walkSeconds,
      rideSeconds,
      arrivesAt: departure.at + rideSeconds * 1000,
      fare: t.fare,
      revision: s.current.revision,
    },
  };
}
export function applyPublicTransitRide(
  s: PublicTransitState,
  ride: PublicTransitRide,
): PublicTransitState {
  if (Object.hasOwn(s.rides, ride.riderId)) throw Error('transit-ride-already-booked');
  const key = departureKey(ride.departureAt, ride.fromStopId);
  const booked = s.departures[key];
  return {
    ...s,
    departures: {
      ...s.departures,
      [key]: {
        at: ride.departureAt,
        stopId: ride.fromStopId,
        riderIds: [...(booked?.riderIds ?? []), ride.riderId],
      },
    },
    rides: { ...s.rides, [ride.riderId]: structuredClone(ride) },
    escrow: s.escrow + ride.fare,
    stats: { ...s.stats, ridesBooked: s.stats.ridesBooked + 1 },
  };
}

/**
 * `town-transit-ride-cancel-v1`: a rider still waiting may cancel before the departure leaves.
 * At or after the departure instant the departure's own settlement is the first thing that
 * happens, so a ride still on the books then is refused as `transit-riding` (the rider rides on
 * and gets off at the next stop if they wish).
 */
export function decidePublicTransitRideCancellation(input: {
  readonly state: PublicTransitState;
  readonly riderId: string;
  readonly at: number;
}):
  | { readonly accepted: true; readonly ride: PublicTransitRide }
  | { readonly accepted: false; readonly reason: string } {
  const s = input.state;
  if (s.policy.rideCancellation !== PUBLIC_TRANSIT_RIDE_CANCEL_VERSION)
    return { accepted: false, reason: 'transit-ride-cancel-not-enabled' };
  const ride = s.rides[input.riderId];
  if (ride === undefined) return { accepted: false, reason: 'transit-no-booked-ride' };
  if (!(ride.departureAt > input.at)) return { accepted: false, reason: refusal('transit-riding') };
  return { accepted: true, ride };
}
/**
 * Releases the cancelled ride's seat and escrow. No statistic key is added: how often riders
 * cancel is derived from the committed events, and a town without the capability keeps a
 * byte-identical `stats`.
 */
export function applyPublicTransitRideCancellation(
  s: PublicTransitState,
  ride: PublicTransitRide,
): PublicTransitState {
  const held = s.rides[ride.riderId];
  if (held === undefined || held.id !== ride.id) throw Error('transit-no-booked-ride');
  const key = departureKey(ride.departureAt, ride.fromStopId);
  const booked = s.departures[key];
  if (booked === undefined || !booked.riderIds.includes(ride.riderId))
    throw Error('transit-ride-reservation-mismatch');
  const riderIds = booked.riderIds.filter((id) => id !== ride.riderId);
  const departures = { ...s.departures };
  if (riderIds.length) departures[key] = { ...booked, riderIds };
  else delete departures[key];
  const rides = { ...s.rides };
  delete rides[ride.riderId];
  const escrow = s.escrow - ride.fare;
  if (escrow < -1e-9) throw Error('transit-fare-escrow-mismatch');
  return { ...s, departures, rides, escrow };
}

/** The next instant something is due: a scheduled departure or a booked one; undefined: none. */
export function nextPublicTransitDue(s: PublicTransitState): number | undefined {
  let next = s.nextAt;
  for (const d of Object.values(s.departures)) if (next === undefined || d.at < next) next = d.at;
  return next;
}

/**
 * Due exactly at `nextPublicTransitDue`. Every stop's scheduled departure (when on the grid) and
 * every booked departure at this instant, in stop order: its fares go to the treasury and its
 * operating cost is paid (budget, then treasury); when that cannot be paid it is cancelled and its
 * riders' fares come back. A rider no longer in town does not board; their fare stays paid. Under
 * town-transit-v3 a departure with no booked rider does not run and costs nothing.
 */
export function decidePublicTransitSettlement(
  s: PublicTransitState,
  at: number,
  facts: {
    readonly budget: number;
    readonly treasury: number;
    readonly present: (riderId: string) => boolean;
  },
): PublicTransitSettlement | undefined {
  if (at !== nextPublicTransitDue(s)) return undefined;
  const t = s.current.terms;
  const scheduled = s.nextAt === at;
  // Whole cents, as every public payment (publicFundsSplit): what each can pay now, never rounded up.
  let budget = spendableCents(facts.budget),
    treasury = spendableCents(facts.treasury);
  const costCents = Math.round(t.costPerDeparture);
  const departures: PublicTransitDepartureOutcome[] = [];
  for (const stopId of s.stops) {
    const booked = s.departures[departureKey(at, stopId)];
    if (!scheduled && !booked) continue;
    if (s.policy.version === PUBLIC_TRANSIT_DEMAND_VERSION && !booked?.riderIds.length) continue;
    const rides = (booked?.riderIds ?? []).map((id) => s.rides[id]!);
    const fares = rides.reduce((sum, r) => sum + r.fare, 0);
    const faresCents = Math.round(fares);
    const split = publicFundsSplit({
      amountCents: costCents,
      accountCents: budget,
      treasuryCents: treasury + faresCents,
    });
    const outcome = (r: PublicTransitRide, o: PublicTransitRiderOutcome['outcome']) => ({
      rideId: r.id,
      riderId: r.riderId,
      toStopId: r.toStopId,
      fare: r.fare,
      rideSeconds: r.rideSeconds,
      arrivesAt: r.arrivesAt,
      bookedAt: r.bookedAt,
      outcome: o,
    });
    if (split.unpaidCents === 0) {
      budget -= split.accountCents;
      treasury += faresCents - split.treasuryCents;
      departures.push({
        stopId,
        status: 'ran',
        riders: rides.map((r) => outcome(r, facts.present(r.riderId) ? 'boarded' : 'absent')),
        faresToTreasury: fares,
        cost: t.costPerDeparture,
        fromBudget: split.accountCents,
        fromTreasury: split.treasuryCents,
      });
      continue;
    }
    const riders = rides.map((r) => outcome(r, facts.present(r.riderId) ? 'refunded' : 'absent'));
    const kept = riders.filter((r) => r.outcome === 'absent').reduce((a, r) => a + r.fare, 0);
    treasury += Math.round(kept);
    departures.push({
      stopId,
      status: 'cancelled',
      riders,
      faresToTreasury: kept,
      cost: 0,
      fromBudget: 0,
      fromTreasury: 0,
    });
  }
  const nextAt = scheduled ? departureAfter(s, t, at) : s.nextAt;
  return {
    policyVersion: s.policy.version,
    at,
    revision: s.current.revision,
    source: structuredClone(s.current.source),
    departures,
    ...(nextAt === undefined ? {} : { nextAt }),
  };
}
export function applyPublicTransitSettlement(
  s: PublicTransitState,
  x: PublicTransitSettlement,
): PublicTransitState {
  const departures = { ...s.departures };
  const rides = { ...s.rides };
  let escrow = s.escrow;
  const stats = { ...s.stats };
  for (const d of x.departures) {
    delete departures[departureKey(x.at, d.stopId)];
    for (const r of d.riders) {
      delete rides[r.riderId];
      escrow -= r.fare;
      if (r.outcome === 'boarded') stats.ridersCarried++;
      if (r.outcome === 'refunded') {
        stats.ridersRefunded++;
        stats.faresRefunded += r.fare;
      }
    }
    stats.fareRevenue += d.faresToTreasury;
    if (d.status === 'ran') stats.departuresRun++;
    else stats.departuresCancelled++;
    stats.operatingCostPaid += d.cost;
    stats.paidFromBudget += d.fromBudget;
    stats.paidFromTreasury += d.fromTreasury;
  }
  const { nextAt: _old, ...rest } = s;
  void _old;
  return {
    ...rest,
    ...(x.nextAt === undefined ? {} : { nextAt: x.nextAt }),
    departures,
    rides,
    escrow,
    stats,
  };
}
