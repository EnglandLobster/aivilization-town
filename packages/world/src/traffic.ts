/**
 * The streets as the world holds them (`packages/traffic` has the rules): the network with every
 * road that was opened, the doors of all places, the list of the hour, and what is still to be
 * driven. Every event here carries its final figures: which way somebody goes and how long it takes
 * was found when they set out, and a replay only writes it down again.
 */
import {
  createMoneyTransfer,
  economicAccount,
  type AccountingTransaction,
} from '@aivilization/economy';
import type { AgentId, LocationId } from '@aivilization/sim-core';
import type { House, OpenedRoad } from '@aivilization/settlement';
import {
  applyTrafficHour,
  DAY_MS,
  edgeBetween,
  foundTraffic,
  graphOf,
  legAt,
  standAt,
  streetsOf,
  walkFrom,
  withRoad,
  type End,
  type Leg,
  type Load,
  type Purpose,
  type Stand,
  type Streets,
  type TrafficHour,
  type TrafficState,
  type TrafficTerms,
  type Way,
} from '@aivilization/traffic';
import { applyCityTransaction } from './handlers/districts';
import type { WorldProjection } from './projection';

type WithTraffic = WorldProjection & { readonly traffic?: TrafficState };
export const trafficOf = (w: WorldProjection): TrafficState | undefined =>
  (w as WithTraffic).traffic;
export const writeTraffic = (w: WorldProjection, traffic: TrafficState): WorldProjection =>
  ({ ...w, traffic }) as WithTraffic;

/** The town opens with its streets, those included that ordinary people opened before its first day. */
export function foundTownTraffic(
  w: WorldProjection,
  terms: TrafficTerms,
  map: Parameters<typeof streetsOf>[0],
  opened: readonly OpenedRoad[],
): WorldProjection {
  return writeTraffic(w, foundTraffic(terms, opened.reduce(withRoad, streetsOf(map)), w.clock.now));
}

/** A road is open from now on, to everybody. */
export function withRoadOpened(w: WorldProjection, road: OpenedRoad): WorldProjection {
  const traffic = trafficOf(w);
  return traffic === undefined
    ? w
    : writeTraffic(w, { ...traffic, streets: withRoad(traffic.streets, road) });
}
export function withDoor(w: WorldProjection, placeId: string, door: Stand): WorldProjection {
  const traffic = trafficOf(w);
  if (traffic === undefined) return w;
  const { streets } = traffic;
  return writeTraffic(w, {
    ...traffic,
    streets: { ...streets, doors: { ...streets.doors, [placeId]: door } },
  });
}
/**
 * Goods that are their new owner's already, or have left town: they are driven in the next hour, and
 * nobody waits for them. What somebody waits for is on the way instead (`freight.ts`).
 */
export function withLoad(w: WorldProjection, load: Partial<Load>): WorldProjection {
  const traffic = trafficOf(w);
  const { from, to, goods, of } = load;
  if (traffic === undefined || from === undefined || to === undefined || from === to) return w;
  if (goods === undefined || of === undefined) return w;
  return writeTraffic(w, {
    ...traffic,
    loads: [
      ...traffic.loads,
      { from, to, goods, of, ...(load.courier === true ? { courier: true } : {}) },
    ],
  });
}

/** Where an offer's goods are taken from, and whose they are. */
export function soldAt(w: WorldProjection, offerId: string): Partial<Load> {
  const offer = w.residentCommerce?.offers[offerId];
  return offer?.placeId === undefined
    ? {}
    : { from: offer.placeId, of: offer.sellerAccount?.id ?? offer.sellerId };
}

/** Seconds on foot from a place to any other this hour; none where there are no streets. */
export function secondsOnFoot(
  w: WorldProjection,
  from: string | null | undefined,
): (to: string) => number | undefined {
  const traffic = trafficOf(w);
  const door = from === null || from === undefined ? undefined : traffic?.streets.doors[from];
  if (traffic === undefined || door === undefined) return () => undefined;
  const seconds = walkFrom(traffic, door);
  return (to) => {
    const there = traffic.streets.doors[to];
    const s = to === from ? 0 : there === undefined ? Infinity : seconds(there);
    return Number.isFinite(s) ? Math.ceil(s) : undefined;
  };
}

/** The middle of the front of an ordinary house. */
export const houseFront = ({ ground: { x, y, depthM, facing } }: Pick<House, 'ground'>) => ({
  x: x + (Math.sin(facing) * depthM) / 2,
  y: y + (Math.cos(facing) * depthM) / 2,
});
const doorsKnown = new WeakMap<Streets['pieces'], WeakMap<House['ground'], Stand>>();
/** The door of an ordinary house, in the middle of its front, on its street. */
export function houseDoor(streets: Streets, house: Pick<House, 'ground' | 'street'>): End {
  const { ground, street } = house;
  let known = doorsKnown.get(streets.pieces);
  if (known === undefined) doorsKnown.set(streets.pieces, (known = new WeakMap()));
  let stand = known.get(ground);
  if (stand === undefined) {
    stand = standAt(streets, houseFront(house), street);
    known.set(ground, stand);
  }
  return { ...stand, street };
}

export type AgentTravelStartedPayload = {
  readonly agentId: AgentId;
  readonly fromLocationId: LocationId;
  readonly toLocationId: LocationId;
  readonly by: Way['by'];
  readonly purpose: Purpose;
  readonly legs: readonly Leg[];
  /** What it takes on empty streets. */
  readonly usualSeconds: number;
  readonly travelDurationSeconds: number;
  readonly departedAt: number;
  readonly arrivesAt: number;
  /** The runs a seat is taken on, and the fare for them. */
  readonly runs?: readonly string[];
  readonly fare?: AccountingTransaction;
  readonly reason: string;
};
export type TrafficHourBeganPayload = {
  readonly hour: TrafficHour;
  /** Fares of ordinary riders, and what the runs cost the town. */
  readonly transactions?: readonly AccountingTransaction[];
};

export const busFare = (transactionId: string, riderId: string, amount: number) =>
  createMoneyTransfer({
    transactionId,
    reason: 'bus-fare',
    from: economicAccount('agent', riderId),
    to: economicAccount('treasury', 'public-treasury'),
    amount,
  });
export const BUS_RIDERS_OUTSIDE = 'external:ordinary-households';
export const BUS_RUNNING_OUTSIDE = 'external:bus-running';

/** Somebody set out: their seat and fare are taken, and the streets have one more on them. */
export function withTravelStarted(
  w: WorldProjection,
  payload: AgentTravelStartedPayload,
): WorldProjection {
  const { fare, runs = [], legs, by, departedAt, travelDurationSeconds } = payload;
  const paid = fare === undefined ? w : applyCityTransaction(w, fare, 'AgentTravelStarted');
  const traffic = trafficOf(paid);
  if (traffic === undefined) return paid;
  const seats = { ...traffic.seats };
  for (const run of runs) seats[run] = (seats[run] ?? 0) + 1;
  const day = Math.floor(departedAt / DAY_MS);
  const had = traffic.days.at(-1);
  const today =
    had?.day === day ? had : { day, fair: traffic.fair, streets: {}, buses: {}, residents: NOBODY };
  const { trips, seconds, rides, fareCents } = today.residents;
  return writeTraffic(paid, {
    ...traffic,
    seats,
    went: [...traffic.went, ...legs.filter(({ mode }) => mode !== 'wait' && mode !== 'bus')],
    days: [
      ...traffic.days.filter((one) => one.day !== day),
      {
        ...today,
        residents: {
          trips: trips + 1,
          seconds: seconds + travelDurationSeconds,
          rides: rides + (by === 'bus' ? 1 : 0),
          fareCents: fareCents + Math.max(0, ...(fare?.entries.map(({ amount }) => amount) ?? [0])),
        },
      },
    ],
  });
}
const NOBODY = { trips: 0, seconds: 0, rides: 0, fareCents: 0 };

/** The places whose door is on the street somebody goes along, their own ends left out. */
export function placesPassed(
  w: WorldProjection,
  {
    legs,
    fromLocationId,
    toLocationId,
  }: Pick<AgentTravelStartedPayload, 'legs' | 'fromLocationId' | 'toLocationId'>,
): readonly string[] {
  const doors = trafficOf(w)?.streets.doors ?? {};
  const passed = new Set(
    legs.flatMap(({ mode, path }) => (mode === 'walk' || mode === 'ebike' ? path : [])),
  );
  return Object.entries(doors).flatMap(([id, { node, metres }]) =>
    metres < 1 && passed.has(node) && id !== fromLocationId && id !== toLocationId ? [id] : [],
  );
}

/** What somebody on the way is doing now: walking, waiting for the bus, riding. */
export const modeNow = (
  trip: Pick<AgentTravelStartedPayload, 'legs' | 'departedAt'>,
  now: number,
): Leg['mode'] => legAt(trip.legs, trip.departedAt, now)?.leg.mode ?? 'walk';

const streetPiece = ({ streets }: TrafficState) => {
  const graph = graphOf(streets);
  return (a: number, b: number) => {
    const { segmentId: id, name = '' } = streets.pieces[edgeBetween(graph, a, b)]!;
    return { id, name };
  };
};

export function withTrafficHour(
  w: WorldProjection,
  { hour, transactions = [] }: TrafficHourBeganPayload,
): WorldProjection {
  const traffic = trafficOf(w);
  if (traffic === undefined) throw new Error('traffic-not-founded');
  const paid = transactions.reduce(
    (world, transaction) => applyCityTransaction(world, transaction, 'TrafficHourBegan'),
    w,
  );
  return writeTraffic(paid, applyTrafficHour(traffic, hour, streetPiece(traffic)));
}
