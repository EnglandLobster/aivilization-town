/**
 * What ordinary households do in town and when: in the early morning a day of theirs passes (who
 * comes and leaves, what is built), then their builders buy materials, and twice a day some of them
 * go round the residents' shops; in the evening their builders' workers take beds at an inn.
 */
import { portQuote } from '@aivilization/economy';
import {
  createEventEnvelope,
  createSeededRandom,
  type RefusalReason,
  type SeededRandom,
} from '@aivilization/sim-core';
import {
  BUILDERS_FUND,
  BUILDERS_OUTSIDE,
  buildersMoney,
  buildersWages,
  commoditySatietyRecovery,
  decideRoad,
  freightOf,
  graphOf,
  metresBetween,
  trafficOf,
  type DayInput,
  homesLet,
  HOUSEHOLDS_OUTSIDE,
  industryStateOf,
  landOf,
  nominalConstructionMaterials,
  openSites,
  publicServiceBalance,
  servingOf,
  homeRentCents,
  landPricesOf,
  settledMap,
  spotAt,
  spotOfHouse,
  settlementDay,
  settlementOf,
  townRuleValue,
  type House,
  type HouseSite,
  type LaidRoad,
  type SettlementDay,
  type Side,
  type TownDefinition,
  type TownSettlementTerms,
  type WorldCommandPolicies,
  type WorldEvent,
  type WorldProjection,
  type Zone,
} from '@aivilization/world';
import { createMoneyTransfer, economicAccount } from '@aivilization/economy';
import { mergeStepEffects } from '../agreements/settlement';
import { homesTakenBack } from '../housing/ordinaryHomes';
import { applyOpenSocietyEffects } from '../state';
import { homesWithRoom } from '../newcomers/townOpenings';
import { outsidePortOf, shopRound, type Errand } from '../outside';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import { nightCentsAt } from './inn';
import { residentShops, shopsSelling } from './shops';

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
/** Their town's day passes before anybody is about. */
const DAWN = 6 * 60;

type Due = {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly requestId: string;
};
type At = Due & {
  readonly definition: TownDefinition;
  readonly terms: TownSettlementTerms;
  readonly now: number;
};

const minutesOf = ({ trade }: TownSettlementTerms): readonly number[] =>
  [DAWN, trade.builders.atMinute, ...trade.households.atMinutes].sort((a, b) => a - b);

/** The next instant they do something. */
export function nextSettlementBoundary(
  state: OpenSocietyState,
  definition: TownDefinition | undefined,
): number | undefined {
  const terms = definition?.gen2?.settlement;
  if (terms === undefined || settlementOf(state.world) === undefined) return undefined;
  const { now } = state.world.clock;
  const midnight = Math.floor(now / DAY_MS) * DAY_MS;
  const minutes = minutesOf(terms);
  const next = minutes.find((minute) => midnight + minute * MINUTE_MS > now);
  return next === undefined
    ? midnight + DAY_MS + minutes[0]! * MINUTE_MS
    : midnight + next * MINUTE_MS;
}

export function settlementEffects(input: Due): OpenSocietyEffects | undefined {
  const { state, manifest } = input;
  const definition = manifest.townDefinition;
  const terms = definition?.gen2?.settlement;
  const settled = settlementOf(state.world);
  if (definition === undefined || terms === undefined || settled === undefined) return undefined;
  const { now } = state.world.clock;
  const minute = (now % DAY_MS) / MINUTE_MS;
  const due = { ...input, definition, terms, now };
  if (minute === DAWN) {
    const event = dawn(due);
    if (event === undefined) return undefined;
    const passed = { worldEvents: [event] };
    return mergeStepEffects(
      passed,
      homesTakenBack({ ...due, state: applyOpenSocietyEffects(state, passed) }),
    );
  }
  if (now <= (settled.servedAt ?? -1) || settled.town.tap === 0) return undefined;
  const { builders, households } = terms.trade;
  const events =
    minute === builders.atMinute
      ? materials(due)
      : households.atMinutes.includes(minute)
        ? [...round(due), ...(minute === households.atMinutes.at(-1) ? lodging(due) : [])]
        : [];
  return events.length === 0 ? undefined : { worldEvents: events.map((make, i) => make(i + 1)) };
}

/** A road laid through the town by hand, if it can lie where it is drawn. */
export function roadLaid(input: {
  readonly state: OpenSocietyState;
  readonly definition: TownDefinition | undefined;
  readonly simulationId: string;
  readonly requestId: string;
  readonly road: LaidRoad;
}):
  | { readonly accepted: true; readonly event: WorldEvent; readonly road: LaidRoad }
  | { readonly accepted: false; readonly reason: RefusalReason } {
  const { state, definition, requestId } = input;
  const town = settlementOf(state.world)?.town;
  if (town === undefined || definition === undefined || !('roadNodes' in definition.spatial))
    return { accepted: false, reason: 'settlement-not-founded' };
  const decided = decideRoad({
    map: settledMap(definition.spatial, town.roads),
    houses: Object.values(town.houses),
    road: input.road,
  });
  if (!decided.accepted) return decided;
  const { now } = state.world.clock;
  return {
    ...decided,
    event: createEventEnvelope({
      id: `${requestId}:laid`,
      simulationId: input.simulationId,
      type: 'RoadLaid',
      sequence: state.worldSequence + 1,
      occurredAt: now,
      payload: { at: now, road: decided.road },
    }),
  };
}
export const settlementTapEvent = (input: {
  readonly state: OpenSocietyState;
  readonly simulationId: string;
  readonly requestId: string;
  readonly tap: number;
}): WorldEvent =>
  createEventEnvelope({
    id: `${input.requestId}:set`,
    simulationId: input.simulationId,
    type: 'SettlementTapSet',
    sequence: input.state.worldSequence + 1,
    occurredAt: input.state.world.clock.now,
    payload: { at: input.state.world.clock.now, tap: input.tap },
  });

/** One fact with its place in the commit. */
type Make = (offset: number) => WorldEvent;
const fact =
  <T extends WorldEvent['type']>(
    { state, manifest, now, requestId }: At,
    type: T,
    name: string,
    payload: Extract<WorldEvent, { type: T }>['payload'],
  ): Make =>
  (offset) =>
    // The payload belongs to the type by the signature above.
    createEventEnvelope({
      id: `${requestId}:${name}`,
      simulationId: manifest.simulationId,
      type,
      sequence: state.worldSequence + offset,
      occurredAt: now,
      payload,
    }) as unknown as WorldEvent;

/** What a unit of a good costs whoever fetches it from the port today. */
const atPort = ({ state, manifest, now }: At) => {
  const port = outsidePortOf(state, manifest);
  return (commodity: string): number | undefined =>
    port === undefined ? undefined : portQuote(port, commodity, 'import', now)?.unitPrice;
};

/** Sites no lorry was at since the last dawn, or that wait for one still. */
function sitesLate(w: WorldProjection, now: number): { readonly late?: ReadonlySet<string> } {
  const settled = settlementOf(w);
  if (settled === undefined || trafficOf(w) === undefined) return {};
  const waiting = new Set(
    Object.values(freightOf(w)).flatMap((one) => (one.for.kind === 'house' ? [one.for.id] : [])),
  );
  const late = Object.values(settled.town.houses).flatMap(({ houseId, state }) =>
    state === 'site' && (waiting.has(houseId) || (settled.supplied?.[houseId] ?? -1) < now - DAY_MS)
      ? [houseId]
      : [],
  );
  return { late: new Set(late) };
}

function dawn(due: At): WorldEvent | undefined {
  const { state, definition, terms, now, requestId } = due;
  const { world } = state;
  const settled = settlementOf(world)!;
  const today = Math.floor(now / DAY_MS);
  if (today <= (settled.town.days.at(-1)?.day ?? 0) || !('roadNodes' in definition.spatial))
    return undefined;
  const rules = definition.gen2?.townRules;
  const zones =
    rules === undefined ? undefined : (townRuleValue(rules, world, 'growth.zones') as string[]);
  const towards =
    rules === undefined ? undefined : (townRuleValue(rules, world, 'growth.roads') as string);
  const day = settlementDay(settled.town, {
    day: today,
    terms: terms.town,
    map: settledMap(definition.spatial, settled.town.roads),
    land: landOf,
    residentShops: residentShops(world, definition),
    let: homesLet(world),
    ...sitesLate(world, now),
    ...growthWays(world),
    ...growthMarket(world, terms.home.monthlyCents),
    ...(zones === undefined
      ? {}
      : { zones: zones.includes('none') ? [] : (zones as readonly string[] as readonly Zone[]) }),
    ...(towards === undefined || towards === 'any' ? {} : { towards: towards as Side | 'crowded' }),
  });
  const sites = newSites(due, day);
  // Whatever is no longer needed for the houses still going up goes back to who paid it in.
  const open = Object.values(openSites(settled.sites, day));
  const kept =
    open.reduce((sum, site) => sum + site.goodsCents, 0) +
    Math.min(
      buildersWages(world),
      open.reduce((sum, site) => sum + site.wagesCents, 0),
    );
  const back = publicServiceBalance(world, BUILDERS_FUND) - kept;
  const paid = Object.values(sites).reduce((sum, one) => sum + one.goodsCents + one.wagesCents, 0);
  const id = `${requestId}:day`;
  return fact(due, 'SettlementDayPassed', 'day', {
    at: now,
    day,
    sites,
    ...(paid > 0
      ? {
          paidIn: buildersMoney({
            transactionId: `${id}:paid-in`,
            direction: 'in',
            amount: paid,
          }),
        }
      : {}),
    ...(back > 0
      ? {
          paidBack: buildersMoney({
            transactionId: `${id}:paid-back`,
            direction: 'back',
            amount: back,
          }),
        }
      : {}),
  })(1);
}

/** What ground and homes go for, for whoever builds and whoever looks for a home. */
function growthMarket(world: WorldProjection, usualCents: number): Pick<DayInput, 'market'> {
  const prices = landPricesOf(world);
  if (prices === undefined) return {};
  const rents = new Map<string, number>();
  return {
    market: {
      price: (use, p, street) => spotAt(world, p, street)?.price[use] ?? 1,
      rent: (house) => {
        const key = `${house.houseId}:${house.grade}`;
        const known = rents.get(key);
        if (known !== undefined) return known;
        const spot = spotOfHouse(world, house);
        const rent =
          spot === undefined
            ? 1
            : homeRentCents(prices, spot, usualCents, house.grade) / usualCents;
        rents.set(key, rent);
        return rent;
      },
    },
  };
}

/** How far things are along the streets, for whoever lays a road. */
function growthWays(world: WorldProjection): Pick<DayInput, 'ways'> {
  const traffic = trafficOf(world);
  if (traffic === undefined) return {};
  const { streets, days } = traffic;
  const node = new Map(streets.nodes.map(({ nodeId }, i) => [nodeId, i]));
  const { edges, at } = graphOf(streets);
  const busiest = (name: string) =>
    Math.max(
      0,
      ...days.map((day) => {
        const one = day.streets[name];
        return one === undefined ? 0 : one.people + one.vehicles;
      }),
    );
  return {
    ways: {
      between: (a, b) =>
        metresBetween(
          streets,
          { node: node.get(a)!, metres: 0 },
          { node: node.get(b)!, metres: 0 },
        ) ?? 0,
      crowd: (id) => Math.max(0, ...at[node.get(id)!]!.map((i) => busiest(edges[i]!.name))),
    },
  };
}

/** The houses begun today, with what their builders pay in for hands and materials of the town. */
function newSites(due: At, day: SettlementDay): Readonly<Record<string, HouseSite>> {
  const { state, definition, terms, policies } = due;
  const { tap } = settlementOf(state.world)!.town;
  const specs = definition.w2?.builtStock?.specs;
  if (tap === 0 || specs === undefined) return {};
  const { builders } = terms.trade;
  const wage = state.world.publicLabor?.configuration.occupationWages[builders.post] ?? 0;
  const priceOf = atPort(due);
  const begun = day.houses.filter(
    (house) => house.state === 'site' && house.since === day.figures.day,
  );
  return Object.fromEntries(
    begun.map((house) => {
      const all = nominalConstructionMaterials({
        spec: specFor(house, specs),
        floorAreaSqm: Math.min(house.areaSqm, builders.floorSqm) * tap,
        ...(policies.useSpace === undefined ? {} : { useSpace: policies.useSpace }),
      });
      const needs = Object.fromEntries(
        Object.entries(all).map(([good, quantity]) => [good, Math.ceil(quantity)]),
      );
      const hands = builders.handsAHouse * tap;
      const days = (house.doneOn ?? day.figures.day + 1) - day.figures.day;
      return [
        house.houseId,
        {
          needs,
          hands,
          goodsCents: Object.entries(needs).reduce(
            (sum, [good, quantity]) => sum + Math.ceil((priceOf(good) ?? 0) * quantity),
            0,
          ),
          wagesCents: Math.round(hands * days * wage),
        },
      ];
    }),
  );
}
/** The town's building law for a house: a shed for work on one floor, a frame for a high one. */
function specFor<S extends { readonly maxFloors: number }>(house: House, specs: readonly S[]): S {
  const low = [...specs].sort((a, b) => a.maxFloors - b.maxFloors);
  const fits = low.filter((spec) => spec.maxFloors >= house.floors);
  return (house.use === 'work' ? fits[0] : fits.find((spec) => spec.maxFloors > 1)) ?? low.at(-1)!;
}

/** Each site buys what it still needs from whoever here sells it for no more than the port does. */
function materials(due: At): Make[] {
  const { state, requestId, now } = due;
  const { sites } = settlementOf(state.world)!;
  const priceOf = atPort(due);
  const random = createSeededRandom(`${settlementOf(state.world)!.town.seed}:materials:${now}`);
  let { world } = state;
  const out: Make[] = [];
  for (const [houseId, site] of Object.entries(sites).sort(([a], [b]) => (a < b ? -1 : 1))) {
    let purse = site.goodsCents;
    const servings = [];
    const taken = new Map<string, number>();
    for (const [good, needed] of Object.entries(site.needs).sort(([a], [b]) => (a < b ? -1 : 1))) {
      const port = priceOf(good);
      if (port === undefined) continue;
      const bought = shopRound({
        world,
        random,
        most: (commodity) => (commodity === good ? port : 0),
        // One errand for each unit: its money buys one, and what it saves is not spent.
        errands: Array.from({ length: Math.ceil(needed) }, () => ({
          cents: port,
          units: 1,
          wants: () => true,
        })),
      });
      for (const [offerId, quantity] of bought) {
        const offer = world.residentCommerce!.offers[offerId]!;
        const n = Math.min(quantity, Math.floor(purse / offer.unitPrice));
        if (n < 1) continue;
        const serving = servingOf(offer, n, `${requestId}:site:${houseId}`, {
          accountId: `public-service:${BUILDERS_FUND}`,
          sector: 'public-service',
          reason: 'house-builders-goods',
        });
        purse -= serving.amount;
        servings.push(serving);
        taken.set(offerId, n);
      }
    }
    if (servings.length === 0) continue;
    world = withoutSold(world, taken);
    out.push(
      fact(due, 'PassersByServed', `site:${houseId}`, { at: now, forHouse: houseId, servings }),
    );
  }
  return out;
}
/** What is left on sale for the next one, within one commit. */
function withoutSold(world: WorldProjection, taken: ReadonlyMap<string, number>): WorldProjection {
  const commerce = world.residentCommerce!;
  const offers = { ...commerce.offers };
  for (const [id, n] of taken) {
    const offer = offers[id]!;
    offers[id] =
      offer.counter === true
        ? { ...offer, shelf: (offer.shelf ?? 0) - n }
        : { ...offer, maxQuantity: offer.maxQuantity - n };
  }
  return { ...world, residentCommerce: { ...commerce, offers } };
}

/**
 * Households spread over all the shops in town: those of residents get what falls to so many shops,
 * as far as the tap is open.
 */
function round(due: At): Make[] {
  const { state, terms, policies, requestId, now } = due;
  const { world } = state;
  const { town } = settlementOf(world)!;
  const { atMinutes, spending, mostOverPort } = terms.trade.households;
  const random = createSeededRandom(`${town.seed}:households:${now}`);
  const selling = shopsSelling(world);
  let ordinary = 0;
  let households = 0;
  for (const house of Object.values(town.houses)) {
    households += house.households;
    if (house.use === 'shop' && house.state === 'open') ordinary += 1;
  }
  const out = Math.floor(
    (households * town.tap * selling) / Math.max(1, ordinary + selling) / atMinutes.length +
      random.nextFloat(),
  );
  const { goods } = industryStateOf(world);
  const madeFood = (commodity: string) =>
    goods[commodity] !== undefined &&
    (commoditySatietyRecovery(
      world,
      policies.satietyRecoveryByCommodity,
      commodity,
      policies.useSpace,
    ) ?? 0) > 0;
  const priceOf = atPort(due);
  const local = new Map(
    (due.definition.gen2?.passersBy?.meals ?? []).flatMap(({ menu }) =>
      menu.map((dish) => [dish.commodity, dish.maxUnitPrice] as const),
    ),
  );
  const bought = shopRound({
    world,
    random,
    most: (commodity) => {
      const port = priceOf(commodity);
      return port === undefined ? (local.get(commodity) ?? Infinity) : port * (1 + mostOverPort);
    },
    errands: Array.from({ length: out }).flatMap(() => errandsOf(spending, random, madeFood)),
  });
  if (bought.size === 0) return [];
  return [
    fact(due, 'PassersByServed', 'households', {
      at: now,
      households: true,
      servings: [...bought].map(([offerId, quantity]) =>
        servingOf(world.residentCommerce!.offers[offerId]!, quantity, `${requestId}:households`, {
          accountId: HOUSEHOLDS_OUTSIDE,
          reason: 'ordinary-household-purchase',
        }),
      ),
    }),
  ];
}
const errandsOf = (
  spending: TownSettlementTerms['trade']['households']['spending'],
  random: SeededRandom,
  madeFood: (commodity: string) => boolean,
): Errand[] =>
  spending
    .filter(({ oneIn }) => random.nextFloat() * oneIn < 1)
    .map((one) => ({
      cents: one.cents,
      wants: (commodity) =>
        one.commodities.includes(commodity) || (one.madeFood === true && madeFood(commodity)),
    }));

/** Workers from outside sleep where an inn of the town has beds free, at what it asks a night. */
function lodging(due: At): Make[] {
  const { state, definition, terms, now } = due;
  const { world } = state;
  const settled = settlementOf(world)!;
  const { lodgersAHouse, nightCents, usualNightCents } = terms.trade.builders;
  let looking = Math.round(Object.keys(settled.sites).length * lodgersAHouse * settled.town.tap);
  const out: Make[] = [];
  for (const inn of homesWithRoom(state, definition).filter((home) => home.inn === true)) {
    const firm = Object.values(world.enterprises).find(
      ({ placeId, status }) => placeId === inn.placeId && status === 'active',
    );
    const bedCents = nightCentsAt(world, inn.placeId, usualNightCents);
    const beds = Math.min(looking, Math.ceil(inn.beds / 2));
    if (firm === undefined || beds < 1 || bedCents < 1 || bedCents > nightCents) continue;
    looking -= beds;
    out.push(
      fact(due, 'BuildersLodged', `lodged:${inn.placeId}`, {
        at: now,
        placeId: inn.placeId,
        enterpriseId: firm.enterpriseId,
        beds,
        bedCents,
        transaction: createMoneyTransfer({
          transactionId: `${due.requestId}:lodged:${inn.placeId}`,
          reason: 'house-builders-lodging-rent',
          from: { accountId: BUILDERS_OUTSIDE, sector: 'external' },
          to: economicAccount('enterprise', firm.enterpriseId),
          amount: beds * bedCents,
        }),
      }),
    );
  }
  return out;
}
