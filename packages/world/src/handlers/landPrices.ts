/**
 * What ground goes for, reckoned from the town as it stands: every few days, before anybody is
 * about, and once when the town opens. How things are at each piece of street is gathered here; what
 * they come to is `packages/premises/src/landPrice.ts`.
 */
import {
  assertLandPriceTerms,
  LAND_USES,
  nextPrice,
  priceFactor,
  REACHED,
  type LandPriceTerms,
  type LandUse,
  type SpotFacts,
} from '@aivilization/premises';
import type { House } from '@aivilization/settlement';
import { DAY_MS, HOUR_MS } from '@aivilization/traffic';
import { isMarketDayIndex, marketCalendarScheduleOf } from '../marketCalendar';
import { firmAt } from '../shopfronts';
import {
  landPricesOf,
  nearestSpot,
  writeLandPrices,
  type LandPricedPayload,
  type LandPricesState,
  type LandSpot,
} from '../landPrices';
import type { WorldProjection } from '../projection';
import { homesLet, settlementOf } from '../settlement';
import type { TownDefinition } from '../townDefinition';
import { houseFront, trafficOf, withTrafficHour, writeTraffic } from '../traffic';
import { nearnessInTown, planTrafficHour } from './traffic';

/** Prices are reckoned at this hour of the day. */
const AT_HOUR = 5;

export function planLandPrices(input: {
  readonly projection: WorldProjection;
  readonly definition: TownDefinition;
}): LandPricedPayload | undefined {
  const { projection: w, definition } = input;
  const { now } = w.clock;
  const known = landPricesOf(w);
  if (known === undefined || now % DAY_MS !== AT_HOUR * HOUR_MS) return undefined;
  const { everyDays, step } = known.terms;
  if (now <= known.at || Math.floor(now / DAY_MS) % everyDays !== 0) return undefined;
  return { at: now, spots: spotsNow(w, definition, known.terms, known.spots, step) };
}

/**
 * Before the town opens an ordinary day and a market day pass on its streets: that is who goes by its
 * doors, each counted for as many such days as there are.
 */
export function foundLandPrices(
  w: WorldProjection,
  definition: TownDefinition,
  terms: LandPriceTerms,
): WorldProjection {
  assertLandPriceTerms(terms);
  const today = Math.floor(w.clock.now / DAY_MS);
  const schedule = marketCalendarScheduleOf(definition, w);
  const isFair = (day: number) => schedule !== undefined && isMarketDayIndex(schedule, day);
  const days = Array.from({ length: 10 }, (_, i) => today + i);
  const by: Record<string, number> = {};
  for (const kind of [true, false]) {
    const alike = days.filter((day) => isFair(day) === kind);
    if (alike.length === 0) continue;
    for (const [id, n] of Object.entries(passersOn(w, definition, alike[0]!)))
      by[id] = (by[id] ?? 0) + (n * alike.length) / days.length;
  }
  const counted = writeTraffic(w, { ...trafficOf(w)!, passed: { since: w.clock.now, by } });
  return writeLandPrices(w, {
    terms,
    at: w.clock.now,
    spots: spotsNow(counted, definition, terms, {}, 1),
  });
}
/** Who passes each piece of street on a day, as the town stands. Its buses and fares are nobody's. */
function passersOn(w: WorldProjection, definition: TownDefinition, day: number) {
  let running = w;
  for (let hour = 0; hour < 24; hour += 1) {
    const now = day * DAY_MS + hour * HOUR_MS;
    const projection = { ...running, clock: { ...running.clock, now } };
    const plan = planTrafficHour({ projection, definition, requestId: 'before-the-opening' });
    if (plan !== undefined) running = withTrafficHour(projection, { hour: plan.hour });
  }
  return trafficOf(running)!.passed.by;
}

type Stock = { readonly x: number; readonly y: number; all: number; free: number };
/** How much there is of each round about, and how much of it stands empty. */
function stockOf(w: WorldProjection, definition: TownDefinition): Record<LandUse, Stock[]> {
  const out: Record<LandUse, Stock[]> = { home: [], shop: [], work: [] };
  const let_ = homesLet(w);
  const ground = (house: House) => houseFront(house);
  for (const house of Object.values(settlementOf(w)?.town.houses ?? {})) {
    const at = ground(house);
    const opened = house.state === 'open';
    if (house.homes > 0 && (opened || house.state === 'empty'))
      out.home.push({
        ...at,
        all: house.homes,
        free: Math.max(0, house.homes - house.households - (let_[house.houseId] ?? 0)),
      });
    if (house.use === 'shop' || house.use === 'work')
      out[house.use].push({ ...at, all: 1, free: opened || house.state === 'site' ? 0 : 1 });
  }
  const lots = trafficOf(w)?.streets.lots ?? {};
  for (const { parcelId, placeId, use } of definition.w1?.land.shopfronts ?? []) {
    const lot = lots[parcelId];
    if (lot !== undefined)
      out[use].push({ x: lot.x, y: lot.y, all: 1, free: firmAt(w, placeId) === undefined ? 1 : 0 });
  }
  return out;
}

function spotsNow(
  w: WorldProjection,
  definition: TownDefinition,
  terms: LandPriceTerms,
  before: LandPricesState['spots'],
  step: number,
): LandPricesState['spots'] {
  const traffic = trafficOf(w);
  const near = nearnessInTown(w);
  if (traffic === undefined || near === undefined) throw new Error('land-prices-without-streets');
  const { streets, passed } = traffic;
  const counted = Math.max(1, (w.clock.now - passed.since) / DAY_MS);
  const stock = stockOf(w, definition);
  const shareFree = (list: readonly Stock[]) => {
    const all = list.reduce((sum, one) => sum + one.all, 0);
    return all === 0 ? terms.usualEmpty : list.reduce((sum, one) => sum + one.free, 0) / all;
  };
  const inTown = Object.fromEntries(LAND_USES.map((use) => [use, shareFree(stock[use])])) as Record<
    LandUse,
    number
  >;
  const { spatial } = definition;
  const dusty = ('landUses' in spatial ? spatial.landUses : []).filter(({ kind }) =>
    /kiln|pit/u.test(kind),
  );
  const node = new Map(streets.nodes.map((one, index) => [one.nodeId, { ...one, index }]));
  const minutes = (seconds: number) => Math.round(Math.min(seconds, 86_400) / 6) / 10;
  const spots: Record<string, LandSpot> = {};
  for (const piece of streets.pieces) {
    const [a, b] = [node.get(piece.fromNodeId)!, node.get(piece.toNodeId)!];
    const [x, y] = [(a.x + b.x) / 2, (a.y + b.y) / 2].map((m) => Math.round(m * 10) / 10) as [
      number,
      number,
    ];
    const halfway = piece.lengthM / 2;
    const facts: SpotFacts = {
      minutes: Object.fromEntries(
        REACHED.map((kind) => [
          kind,
          minutes(
            Math.min(...[a, b].map(({ index }) => near[kind]!({ node: index, metres: halfway }))),
          ),
        ]),
      ) as SpotFacts['minutes'],
      passers: Math.round((passed.by[piece.segmentId] ?? 0) / counted),
      empty: Object.fromEntries(
        LAND_USES.map((use) => {
          // The town as a whole counts for so much as eight more houses beside it.
          let [all, free] = [8, 8 * inTown[use]];
          for (const one of stock[use]) {
            const share = 1 - Math.hypot(one.x - x, one.y - y) / terms.emptyWithinM;
            if (share <= 0) continue;
            all += share * one.all;
            free += share * one.free;
          }
          return [use, Math.round((free / all) * 1000) / 1000];
        }),
      ) as SpotFacts['empty'],
      dust:
        Math.round(
          Math.max(
            0,
            ...dusty.map(
              (one) =>
                1 -
                Math.max(
                  0,
                  Math.hypot(one.x + one.widthM / 2 - x, one.y + one.heightM / 2 - y) -
                    one.widthM / 2,
                ) /
                  terms.dustM,
            ),
          ) * 100,
        ) / 100,
      widthM: piece.widthM ?? 5,
    };
    const was = (before[piece.segmentId] ?? nearestSpot(before, { x, y }))?.price;
    spots[piece.segmentId] = {
      x,
      y,
      ...(piece.kind === 'rural' ? { rural: true as const } : {}),
      ...facts,
      price: Object.fromEntries(
        LAND_USES.map((use) => [use, nextPrice(was?.[use], priceFactor(terms, use, facts), step)]),
      ) as LandSpot['price'],
    };
  }
  return spots;
}
