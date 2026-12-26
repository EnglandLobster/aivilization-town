/**
 * The full hour on the streets: who is going to be on them, from the town as it stands (houses,
 * shops, work, the market, building sites, what outsiders come for, goods that changed hands), and
 * what the buses of the hour cost and bring in. The rules of drawing up and spreading out are
 * `packages/traffic`; what is known of the town is gathered here.
 */
import { createMoneyTransfer, economicAccount } from '@aivilization/economy';
import {
  DAY_MS,
  EMPTY_ROADS,
  graphOf,
  HOUR_MS,
  nearnessOf,
  trafficHour,
  type Door,
  type End,
  type HourInput,
  type Load,
  type TrafficState,
} from '@aivilization/traffic';
import { isMarketDayIndex, marketCalendarScheduleOf } from '../marketCalendar';
import { outsiderFlowVisits } from '../outsiderFlow';
import type { WorldProjection } from '../projection';
import { settlementOf } from '../settlement';
import type { TownDefinition } from '../townDefinition';
import { readTownRule } from '../townRules';
import {
  BUS_RIDERS_OUTSIDE,
  BUS_RUNNING_OUTSIDE,
  houseDoor,
  trafficOf,
  type TrafficHourBeganPayload,
} from '../traffic';

/** The next full hour. */
export function nextTrafficBoundary(w: WorldProjection): number | undefined {
  return trafficOf(w) === undefined ? undefined : (Math.floor(w.clock.now / HOUR_MS) + 1) * HOUR_MS;
}

/** Everybody's doors: ordinary houses, residents' shops, and where else ordinary people work. */
function doorsOf(w: WorldProjection, { streets, terms }: TrafficState): Door[] {
  const town = settlementOf(w)?.town;
  const none = { households: 0, jobs: 0, shop: 0 };
  const at = (placeId: string): End | undefined => {
    const door = streets.doors[placeId];
    return door === undefined ? undefined : { ...door, place: placeId };
  };
  return [
    ...Object.values(town?.houses ?? {}).flatMap((house): Door[] =>
      house.state === 'empty' || (house.state === 'site' && house.openedOn === undefined)
        ? []
        : [
            {
              ...houseDoor(streets, house),
              households: house.households,
              jobs: house.jobs,
              shop: house.use === 'shop' && house.state === 'open' ? 1 : 0,
            },
          ],
    ),
    ...shopPlaces(w).flatMap((placeId): Door[] => {
      const door = at(placeId);
      return door === undefined ? [] : [{ ...door, ...none, shop: 1 }];
    }),
    ...Object.entries(terms.otherWork).flatMap(([placeId, share]): Door[] => {
      const door = at(placeId);
      return door === undefined
        ? []
        : [{ ...door, ...none, jobs: Math.round((town?.otherJobs ?? 0) * share) }];
    }),
  ];
}
/** Where residents sell something, each place once. */
const shopPlaces = (w: WorldProjection): readonly string[] =>
  [
    ...new Set(
      Object.values(w.enterprises).flatMap(({ status, placeId }) => {
        const kind = placeId === undefined ? undefined : w.locations[placeId]?.kind;
        return status === 'active' && (kind === 'market' || kind === 'food') ? [placeId!] : [];
      }),
    ),
  ].sort();

/** The outer ends of the country roads, by which the villages come. */
function roadsIn({ streets }: TrafficState): End[] {
  const { edges, at } = graphOf(streets);
  return at.flatMap((here, node): End[] => {
    const only = here.length === 1 ? edges[here[0]!]! : undefined;
    return only?.kind === 'rural' ? [{ node, metres: 0, street: only.name }] : [];
  });
}

export function planTrafficHour(input: {
  readonly projection: WorldProjection;
  readonly definition: TownDefinition;
  readonly requestId: string;
}): TrafficHourBeganPayload | undefined {
  const { projection: w, definition, requestId } = input;
  const traffic = trafficOf(w);
  const { now: at } = w.clock;
  if (traffic === undefined || at % HOUR_MS !== 0) return undefined;
  if (at <= traffic.at && traffic.days.length > 0) return undefined;
  const { terms } = traffic;
  const schedule = marketCalendarScheduleOf(definition, w);
  const day = Math.floor(at / DAY_MS);
  const shops = shopPlaces(w).flatMap((place): End[] => {
    const door = traffic.streets.doors[place];
    return door === undefined ? [] : [{ ...door, place }];
  });
  const rule = readTownRule(w, 'bus.headway');
  const headways =
    typeof rule === 'number' && terms.lines.some((line) => line.headwayMinutes !== rule)
      ? Object.fromEntries(terms.lines.map(({ lineId }) => [lineId, rule]))
      : undefined;
  const clock = (at % DAY_MS) / 60_000;
  const lines = terms.lines.map((line) => ({
    ...line,
    headwayMinutes: headways?.[line.lineId] ?? line.headwayMinutes,
  }));
  const runs = lines.reduce((sum, { firstMinute, lastMinute, headwayMinutes: step }) => {
    const first = Math.max(0, Math.ceil((clock - firstMinute) / step));
    const last = Math.floor((Math.min(clock + 59, lastMinute) - firstMinute) / step);
    return sum + 2 * Math.max(0, last - first + 1);
  }, 0);
  const cost = runs * terms.runCents;
  const square = definition.spatial.square;
  const plan: HourInput = {
    at,
    fair: schedule !== undefined && isMarketDayIndex(schedule, day),
    seed: settlementOf(w)?.town.seed ?? definition.spatial.mapId,
    doors: doorsOf(w, traffic),
    roadsIn: roadsIn(traffic),
    squareSqm: square === undefined ? 0 : square.widthM * square.depthM,
    visits: outsiderFlowVisits({
      definition,
      ...(schedule === undefined ? {} : { schedule }),
      from: at - 1,
      to: at + HOUR_MS - 1,
      dayMs: DAY_MS,
    }).map(({ demands, placeIds }) => ({
      n: demands.reduce((sum, { buyers }) => sum + buyers, 0),
      to:
        placeIds === undefined ? shops : shops.filter(({ place = '' }) => placeIds.includes(place)),
    })),
    sites: Object.values(settlementOf(w)?.town.houses ?? {}).flatMap((house) =>
      house.state === 'site'
        ? [{ ...houseDoor(traffic.streets, house), id: house.houseId, hands: terms.siteHands }]
        : [],
    ),
    ...(headways === undefined ? {} : { headways }),
    ...(cost > (w.treasury ?? 0) ? { busesStopped: true } : {}),
  };
  const hour = trafficHour({ ...traffic, loads: [...traffic.loads, ...parcelsCome(w, at)] }, plan);
  if (hour.trips.length === 0 && traffic.trips.length === 0 && traffic.roads.length === 0)
    return undefined;
  const fares = Object.entries(hour.seats).reduce((sum, [run, n]) => {
    const line = terms.lines.find(({ lineId }) => run.startsWith(`${lineId}/`));
    return sum + n * (line?.fareCents ?? 0);
  }, 0);
  const treasury = economicAccount('treasury', 'public-treasury');
  const transactions = [
    ...(fares === 0
      ? []
      : [
          createMoneyTransfer({
            transactionId: `${requestId}:fares`,
            reason: 'ordinary-household-bus-fare',
            from: { accountId: BUS_RIDERS_OUTSIDE, sector: 'external' },
            to: treasury,
            amount: fares,
          }),
        ]),
    ...(cost === 0 || plan.busesStopped === true
      ? []
      : [
          createMoneyTransfer({
            transactionId: `${requestId}:runs`,
            reason: 'bus-running',
            from: treasury,
            to: { accountId: BUS_RUNNING_OUTSIDE, sector: 'external' },
            amount: cost,
          }),
        ]),
  ];
  return { hour, ...(transactions.length === 0 ? {} : { transactions }) };
}

/** Parcels from outside that came in within the hour go to where they are picked up. */
function parcelsCome(w: WorldProjection, at: number): Load[] {
  const gate = trafficOf(w)!.terms.gate;
  return Object.values(w.onlineTrade?.orders ?? {}).flatMap((order) =>
    order.arrivesAt > at - HOUR_MS && order.arrivesAt <= at && order.pickupLocationId !== gate
      ? [
          {
            from: gate,
            to: order.pickupLocationId,
            goods: order.commodity,
            of: order.stationEnterpriseId ?? 'post',
          },
        ]
      : [],
  );
}

/**
 * How long one walks from any door to the nearest work, shop, school and clinic, on empty streets:
 * what growth goes by, and what whoever prices land will want to know.
 */
export function nearnessInTown(w: WorldProjection) {
  const traffic = trafficOf(w);
  if (traffic === undefined) return undefined;
  const doors = doorsOf(w, traffic);
  const { terms, streets } = traffic;
  return nearnessOf(
    { ...traffic, roads: EMPTY_ROADS },
    {
      work: doors.filter(({ jobs }) => jobs > 0),
      shop: doors.filter(({ shop }) => shop > 0),
      market: [streets.doors[terms.market]!],
      school: [streets.doors[terms.school]!],
      clinic: [streets.doors[terms.clinic]!],
    },
  );
}
