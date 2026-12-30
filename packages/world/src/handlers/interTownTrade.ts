/**
 * Buying at the counters of the other towns. Each town tells its neighbours what stands on its
 * counters (`town.public`), so what a town knows of another is what has got here, no older than the
 * road for messages and the hour between two letters. Whoever orders pays at once: the price travels
 * with the order, the freight goes to the carrier, and the price they were told is the price. When
 * the order reaches the seller's town it gets its place on the first lorry with room, and the counter
 * serves it like anybody from outside (`goodsOnSale.ts`): the goods leave the shelf and the money is
 * the seller's. What the shelf has not got then is kept for the order as it comes in
 * (`interTownWaiting.ts`) until the lorry leaves with what there is, and the rest is paid back. What
 * two people agreed on goes the same way (`orderForDeal`): the buyer's town orders it when it is due,
 * and the seller's gives it out of the seller's own stock, at once and whole.
 *
 * A town reads only its own projection and the envelopes delivered to it; freight is counted per
 * line, per direction (this town's dispatches), per day. This file reads the projection, decides,
 * and builds the facts, each carrying the envelopes it sends; `interTownTradeApplier.ts` applies
 * them, and every cent has its books (`interTownAccounting.ts`).
 */
import { enterpriseMayOperate, isEnterpriseOperational } from '@aivilization/enterprise';
import { roundCents } from '@aivilization/economy';
import {
  interTownOrderLess,
  interTownShareOf,
  isUnderWay,
  type CounterElsewhere,
  type DealDelivery,
  type InterTownOrder,
} from '@aivilization/commerce';
import {
  refusal,
  refusalCodeOf,
  type CivEnvelope,
  type CivReceiptWatermark,
  type RefusalReason,
} from '@aivilization/sim-core';
import { goodsOnSaleHere, isOnSaleHere, servingOf } from '../goodsOnSale';
import { waitingAt, type WaitingOrder } from '../interTownWaiting';
import { madeGoodsAmong, type MadeGood } from '../industryProjection';
import { interTownBuyerAccount, interTownPurchase, interTownRefund } from '../interTownAccounting';
import {
  agreementSettlement,
  otherTownParty,
  type AgreementSettlementPayload,
} from '../agreementSettlement';
import { parseEnterprisePartyId } from '../goodsAccounts';
import type { OrderOnLorry, PostElsewhere, TownPublicChange } from '../interTownTradeEvents';
import type { CivFederationTerms, InterTownRouteTerms } from '../interTownTradeTerms';
import type { WorldEvent } from '../events';
import { freightOf } from '../freight';
import type { WorldProjection } from '../projection';
import { publicInfraAddedCapacityOf } from '../publicInfra';
import type { TownDefinition } from '../townDefinition';
import { eventBuilder, rejected, type W3Command, type W3HandlerResult } from './custody';
import {
  interTownEnvelope,
  interTownFreightTimes,
  interTownNeighbours,
  interTownReceived,
  interTownRouteTo,
  interTownUnitWeightKg,
} from './federation';

export const INTER_TOWN_TRADE_STATE_VERSION = 'inter-town-trade-state-v4' as const;
const EPSILON = 1e-9;

export type InterTownOrderRecord = WaitingOrder & {
  /** Seller's side: when it was put on the lorry, and the room it has there. */
  readonly sentAt?: number;
  readonly weightKg?: number;
  readonly capacityKey?: string;
  /** Buyer's side: what of it was paid back last, when and why. */
  readonly paidBack?: {
    readonly quantity: number;
    readonly cents: number;
    readonly why: string;
    readonly at: number;
  };
};

/** One town's cumulative trade with one neighbour (its side of CV3). */
export type InterTownFlows = {
  readonly dispatched: Readonly<Record<string, number>>;
  readonly arrived: Readonly<Record<string, number>>;
  readonly escrowPaidCents: number;
  readonly refundsCents: number;
  readonly settlementsCents: number;
};

export const EMPTY_INTER_TOWN_FLOWS: InterTownFlows = {
  dispatched: {},
  arrived: {},
  escrowPaidCents: 0,
  refundsCents: 0,
  settlementsCents: 0,
};

/** What another town has open, as it told. */
export type TownElsewhere = {
  readonly counters: Readonly<Record<string, CounterElsewhere & { readonly saidAt: number }>>;
  readonly posts: Readonly<Record<string, PostElsewhere>>;
  /** What its lorries carry already, by `<routeId>:<service day>`. */
  readonly roadUsedKg: Readonly<Record<string, number>>;
};
export const NOTHING_HEARD: TownElsewhere = { counters: {}, posts: {}, roadUsedKg: {} };

/** The `interTownTrade` sidecar a federated trading town carries from genesis. */
export type InterTownTradeState = {
  readonly version: typeof INTER_TOWN_TRADE_STATE_VERSION;
  readonly civilizationId: string;
  readonly townId: string;
  /** The town's own federation clause, copied at founding (receipts and cadences read only this). */
  readonly federation: CivFederationTerms;
  /** What this town has told the others it has open, and when it last wrote. */
  readonly told: {
    readonly at?: number;
    readonly counters: Readonly<Record<string, CounterElsewhere>>;
    readonly posts: Readonly<Record<string, PostElsewhere>>;
    readonly roadUsedKg: Readonly<Record<string, number>>;
  };
  /** By town: what it has open. */
  readonly elsewhere: Readonly<Record<string, TownElsewhere>>;
  readonly orders: Readonly<Record<string, InterTownOrderRecord>>;
  /** Exactly-once receipt per sending town. */
  readonly received: Readonly<Record<string, CivReceiptWatermark>>;
  /** Kilograms dispatched by `<routeId>:<service day>` in this town's direction. */
  readonly freightUsedKg: Readonly<Record<string, number>>;
  /** Cumulative trade by neighbour town. */
  readonly flows: Readonly<Record<string, InterTownFlows>>;
};

type WorldProjectionWithTrade = WorldProjection & {
  readonly interTownTrade?: InterTownTradeState;
};

export function readInterTownTradeState(
  projection: WorldProjection,
): InterTownTradeState | undefined {
  return (projection as WorldProjectionWithTrade).interTownTrade;
}

export function writeInterTownTradeState(
  projection: WorldProjection,
  state: InterTownTradeState,
): WorldProjection {
  return { ...projection, interTownTrade: state } as WorldProjectionWithTrade;
}

/** The genesis sidecar of a trading member town. */
export function foundInterTownTradeState(federation: CivFederationTerms): InterTownTradeState {
  return {
    version: INTER_TOWN_TRADE_STATE_VERSION,
    civilizationId: federation.civilizationId,
    townId: federation.townId,
    federation,
    told: { counters: {}, posts: {}, roadUsedKg: {} },
    elsewhere: {},
    orders: {},
    received: {},
    freightUsedKg: {},
    flows: {},
  };
}

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.trim() === value;
const isWhole = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

// --- What this town has open, for the others to know ---------------------------------------------

/** Every counter of this town that has something on it. */
function countersOpenHere(
  projection: WorldProjection,
  nameOf: (sellerId: string) => string,
): Readonly<Record<string, CounterElsewhere>> {
  const open: Record<string, CounterElsewhere> = {};
  for (const offer of Object.values(projection.residentCommerce?.offers ?? {})) {
    if (offer.counter !== true) continue;
    const left = goodsOnSaleHere(projection, offer);
    if (left < 1) continue;
    const firm =
      offer.sellerAccount === undefined
        ? undefined
        : projection.enterprises[offer.sellerAccount.id];
    if (offer.sellerAccount !== undefined && (firm === undefined || !isEnterpriseOperational(firm)))
      continue;
    open[offer.id] = {
      offerId: offer.id,
      commodity: offer.commodity,
      unitPriceCents: roundCents(offer.unitPrice),
      left,
      sellerId: offer.sellerId,
      ...(firm === undefined ? {} : { enterpriseId: firm.enterpriseId }),
      sellerName: firm?.name ?? nameOf(offer.sellerId),
    };
  }
  return open;
}

/**
 * What changed in what this town has open since it last told the others, written to all of them at
 * once; nothing when it wrote within the hour or nothing changed.
 */
export function townPublicSentEvents(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  /** The posts on the town's online boards now. */
  readonly posts: Readonly<Record<string, PostElsewhere>>;
  readonly nameOf: (residentId: string) => string;
}): readonly WorldEvent[] {
  const state = readInterTownTradeState(input.projection);
  if (state === undefined) return [];
  const { federation, told } = state;
  const at = input.command.issuedAt;
  if (told.at !== undefined && at < told.at + federation.epochMs) return [];
  const neighbours = interTownNeighbours(federation);
  if (neighbours.length === 0) return [];
  const counters = changesIn(told.counters, countersOpenHere(input.projection, input.nameOf));
  const posts = changesIn(told.posts, input.posts);
  const change: TownPublicChange = {
    counters: counters.now,
    countersGone: counters.gone,
    posts: posts.now,
    postsGone: posts.gone,
    roadUsedKg: roadAhead(state, at),
  };
  const { roadUsedKg: road, ...lists } = change;
  if (Object.values(lists).every((list) => list.length === 0) && isSame(told.roadUsedKg, road))
    return [];
  /** What this town put on a lorry for them since it last wrote. */
  const onLorry = (toTown: string): readonly OrderOnLorry[] =>
    Object.values(state.orders).flatMap(
      ({ side, buyerTown, sentAt = 0, orderId, departsAt, arrivesAt }) =>
        side === 'seller' &&
        buyerTown === toTown &&
        departsAt !== undefined &&
        sentAt > (told.at ?? -1)
          ? [{ orderId, departsAt, arrivesAt }]
          : [],
    );
  const made = madeGoodsAmong(
    input.projection,
    change.counters.map(({ commodity }) => commodity),
  );
  const builder = eventBuilder(input.command);
  builder.push('TownPublicSent', {
    ...change,
    envelopes: neighbours.map((toTown) =>
      interTownEnvelope({
        federation,
        kind: 'town.public',
        toTown,
        channelSeq: input.command.nextSequence,
        sentAt: at,
        deliverAt: at + interTownRouteTo(federation, toTown)!.messageLatencyMs,
        payload: {
          ...change,
          ...(made.length === 0 ? {} : { made }),
          onLorry: onLorry(toTown),
        },
      }),
    ),
    at,
  });
  return builder.events;
}

const isSame = (a: object | undefined, b: object) =>
  a !== undefined && JSON.stringify(a) === JSON.stringify(b);

/** What the lorries of this town carry already, today's and later ones. */
function roadAhead(
  { federation, freightUsedKg }: InterTownTradeState,
  at: number,
): Readonly<Record<string, number>> {
  const today = serviceDayOf(federation, at);
  return Object.fromEntries(
    Object.entries(freightUsedKg)
      .filter(([key]) => Number(key.slice(key.lastIndexOf(':') + 1)) >= today)
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );
}

function changesIn<T extends object>(
  before: Readonly<Record<string, T>>,
  now: Readonly<Record<string, T>>,
): { readonly now: readonly T[]; readonly gone: readonly string[] } {
  const ids = (record: Readonly<Record<string, T>>) => Object.keys(record).sort();
  return {
    now: ids(now)
      .filter((id) => !isSame(before[id], now[id]!))
      .map((id) => now[id]!),
    gone: ids(before).filter((id) => now[id] === undefined),
  };
}

// --- What this town knows of the others' counters ------------------------------------------------

/** What an order of so many costs landed here, and when it would be. */
export type LandedQuote = {
  readonly quantity: number;
  readonly goodsCents: number;
  readonly freightCents: number;
  readonly totalCents: number;
  readonly arrivesAt: number;
};
export type CounterNextDoor = {
  /** `<town>/<offer>`: every town numbers its own offers. */
  readonly id: string;
  readonly town: string;
  readonly counter: CounterElsewhere;
  /**
   * On the shelf by the last letter, less what has been ordered from here since; no more than one of
   * the lorries ahead has room for.
   */
  readonly left: number;
  readonly unitWeightKg: number;
  readonly quote: (quantity: number) => LandedQuote;
};

type TradeContext = {
  readonly projection: WorldProjection;
  readonly definition: TownDefinition;
};

/**
 * The counters of the towns next door with something left on them, and what it costs landed here:
 * the one calculation that the market table, a shop's restocking and an order all read.
 */
export function countersNextDoor(
  { projection, definition }: TradeContext,
  only?: { readonly id?: string; readonly commodity?: string },
): readonly CounterNextDoor[] {
  const state = readInterTownTradeState(projection);
  if (state === undefined) return [];
  const { federation } = state;
  const now = projection.clock.now;
  const found: CounterNextDoor[] = [];
  for (const [town, { counters, roadUsedKg }] of Object.entries(state.elsewhere)) {
    const route = interTownRouteTo(federation, town);
    if (route === undefined) continue;
    const at = now + route.messageLatencyMs;
    const capacityKg = roadCapacityKg(projection, route);
    const road = { federation, route, at, capacityKg };
    // By what that town said its lorries carry, and what has been ordered from here since.
    const usedKg = Object.values(state.orders)
      .filter(
        ({ side, status, sellerTown }) =>
          side === 'buyer' && status === 'ordered' && sellerTown === town,
      )
      .reduce<Readonly<Record<string, number>>>((used, one) => {
        const weightKg =
          (interTownUnitWeightKg(projection, definition, one.commodity) ?? 0) * one.quantity;
        const key = lorryWithRoom({ ...road, weightKg, usedKg: used })?.capacityKey;
        return key === undefined ? used : { ...used, [key]: (used[key] ?? 0) + weightKg };
      }, roadUsedKg);
    const roomKg = Math.max(
      ...lorriesAhead(road).map(({ capacityKey }) => capacityKg - (usedKg[capacityKey] ?? 0)),
    );
    for (const { saidAt, ...counter } of Object.values(counters)) {
      const id = `${town}/${counter.offerId}`;
      if (only?.id !== undefined && id !== only.id) continue;
      if (only?.commodity !== undefined && counter.commodity !== only.commodity) continue;
      const unitWeightKg = interTownUnitWeightKg(projection, definition, counter.commodity);
      if (unitWeightKg === undefined) continue;
      const left = Math.min(
        counter.left - orderedSince(state, town, counter.offerId, route, saidAt),
        Math.floor(roomKg / unitWeightKg + EPSILON),
      );
      if (left < 1) continue;
      // A full one leaves the goods for the next.
      const trip = (quantity: number) =>
        lorryWithRoom({ ...road, weightKg: unitWeightKg * quantity, usedKg }) ??
        interTownFreightTimes(federation, route, at);
      found.push({
        id,
        town,
        counter,
        left,
        unitWeightKg,
        quote: (quantity) => {
          const goodsCents = roundCents(counter.unitPriceCents * quantity);
          const freightCents = freightFee(route, unitWeightKg * quantity);
          const totalCents = goodsCents + freightCents;
          const { arrivesAt } = trip(quantity);
          return { quantity, goodsCents, freightCents, totalCents, arrivesAt };
        },
      });
    }
  }
  return found.sort(
    (a, b) =>
      a.quote(1).totalCents - b.quote(1).totalCents ||
      a.quote(1).arrivesAt - b.quote(1).arrivesAt ||
      (a.id < b.id ? -1 : 1),
  );
}

const freightFee = (route: InterTownRouteTerms, weightKg: number): number =>
  roundCents(weightKg * route.distanceKm * route.freight.feePerKgKm);

const serviceDayOf = (federation: CivFederationTerms, at: number): number =>
  Math.floor((at - federation.startsAt) / federation.dayLengthMs);

/** How many days goods wait for a lorry with room before the order is sent back. */
const LORRY_DAYS = 3;

type Road = {
  readonly federation: CivFederationTerms;
  readonly route: InterTownRouteTerms;
  readonly at: number;
  readonly capacityKg: number;
};
type Lorry = {
  readonly departsAt: number;
  readonly arrivesAt: number;
  readonly capacityKey: string;
};

/** The next lorry of each day goods wait for one, and whose road it uses. */
function lorriesAhead({ federation, route, at }: Road): readonly Lorry[] {
  const ahead: Lorry[] = [];
  let from = at;
  for (let day = 0; day < LORRY_DAYS; day += 1) {
    const trip = interTownFreightTimes(federation, route, from);
    const serviceDay = serviceDayOf(federation, trip.departsAt);
    ahead.push({ ...trip, capacityKey: `${route.routeId}:${serviceDay}` });
    from = federation.startsAt + (serviceDay + 1) * federation.dayLengthMs;
  }
  return ahead;
}

/** The first lorry with room for so much. */
const lorryWithRoom = (
  input: Road & {
    readonly weightKg: number;
    readonly usedKg: Readonly<Record<string, number>>;
  },
): Lorry | undefined =>
  lorriesAhead(input).find(
    ({ capacityKey }) =>
      (input.usedKg[capacityKey] ?? 0) + input.weightKg <= input.capacityKg + EPSILON,
  );

/** What the road here from a town, or from here to it, still takes today. */
export function roadLeftTodayKg(
  projection: WorldProjection,
  route: InterTownRouteTerms,
): { readonly goingKg: number; readonly comingKg: number } {
  const state = readInterTownTradeState(projection)!;
  const key = `${route.routeId}:${serviceDayOf(state.federation, projection.clock.now)}`;
  const other = route.towns.find((town) => town !== state.townId)!;
  const left = (used: number | undefined) =>
    Math.max(0, roadCapacityKg(projection, route) - (used ?? 0));
  return {
    goingKg: left(state.freightUsedKg[key]),
    comingKg: left(state.elsewhere[other]?.roadUsedKg[key]),
  };
}

const roadCapacityKg = (projection: WorldProjection, route: InterTownRouteTerms): number =>
  route.freight.dailyCapacityKg + publicInfraAddedCapacityOf(projection, 'road');

/** Ordered from here and not yet known there when they last wrote. */
const orderedSince = (
  state: InterTownTradeState,
  town: string,
  offerId: string,
  route: InterTownRouteTerms,
  saidAt: number,
): number =>
  Object.values(state.orders)
    .filter(
      (one) =>
        one.side === 'buyer' &&
        one.sellerTown === town &&
        one.offerId === offerId &&
        one.status !== 'refunded' &&
        one.orderedAt + route.messageLatencyMs > saidAt,
    )
    .reduce((sum, one) => sum + one.quantity, 0);

/** Buys at a counter of another town, for oneself or for a firm one runs. */
export function handleOrderNextDoorCommand(
  input: TradeContext & {
    readonly command: W3Command;
    /** `CounterNextDoor.id`. */
    readonly counterId: string;
    readonly quantity: number;
    readonly asEnterpriseId?: string;
    /** For the town's works, by an officer who may order them: the treasury pays. */
    readonly forWorksId?: string;
  },
): W3HandlerResult {
  const { projection, command, counterId, quantity, asEnterpriseId, forWorksId } = input;
  const state = readInterTownTradeState(projection);
  if (state === undefined) return rejected(refusal('trade:route-unknown'));
  if (!isName(counterId) || !isWhole(quantity)) return rejected('trade:payload');
  const [found] = countersNextDoor(input, { id: counterId });
  if (found === undefined) return rejected(refusal('trade:counter-empty'));
  if (quantity > found.left) return rejected(refusal('trade:counter-short', { left: found.left }));
  const buyer =
    forWorksId === undefined
      ? interTownBuyerAccount(projection, command.actorId, asEnterpriseId)
      : { balance: projection.treasury ?? 0 };
  if (buyer === undefined) return rejected(refusal('trade:not-authorized'));
  const { counter, town } = found;
  return placeOrder({
    ...input,
    state,
    balanceCents: buyer.balance,
    quote: found.quote(quantity),
    order: {
      offerId: counter.offerId,
      sellerTown: town,
      sellerId: counter.sellerId,
      ...(counter.enterpriseId === undefined ? {} : { sellerEnterpriseId: counter.enterpriseId }),
      buyerId: command.actorId,
      ...(asEnterpriseId === undefined ? {} : { buyerEnterpriseId: asEnterpriseId }),
      ...(forWorksId === undefined ? {} : { buyerWorksId: forWorksId }),
      commodity: counter.commodity,
      unitPriceCents: counter.unitPriceCents,
    },
  });
}

/** What the goods of a deal cost to have them brought from another town now. */
export function dealFreight(
  { projection, definition }: TradeContext,
  { town, commodity, quantity }: { town: string; commodity: string; quantity: number },
): { readonly freightCents: number; readonly arrivesAt: number } | undefined {
  const state = readInterTownTradeState(projection);
  const route = state === undefined ? undefined : interTownRouteTo(state.federation, town);
  const unitWeightKg = interTownUnitWeightKg(projection, definition, commodity);
  if (state === undefined || route === undefined || unitWeightKg === undefined) return undefined;
  const { arrivesAt } = interTownFreightTimes(
    state.federation,
    route,
    projection.clock.now + route.messageLatencyMs,
  );
  return { freightCents: freightFee(route, unitWeightKg * quantity), arrivesAt };
}

/** One delivery of a deal with somebody in another town is due: it is ordered from there and paid. */
export function orderForDeal(
  input: TradeContext & {
    readonly command: W3Command;
    readonly deal: DealDelivery;
    readonly sellerTown: string;
    readonly sellerId: string;
    /** Whose purse pays and whose stock it goes to. */
    readonly buyer: { readonly id: string; readonly enterpriseId?: string };
    readonly commodity: string;
    readonly quantity: number;
    readonly goodsCents: number;
  },
): W3HandlerResult {
  const { projection, sellerTown, sellerId, buyer, commodity, quantity, goodsCents, deal } = input;
  const state = readInterTownTradeState(projection);
  const freight = dealFreight(input, { town: sellerTown, commodity, quantity });
  if (state === undefined || freight === undefined)
    return rejected(refusal('trade:commodity-unweighable'));
  const account =
    buyer.enterpriseId === undefined
      ? projection.agents[buyer.id]
      : projection.enterprises[buyer.enterpriseId];
  if (account === undefined) return rejected(refusal('trade:not-authorized'));
  return placeOrder({
    ...input,
    state,
    balanceCents: account.balance,
    quote: { ...freight, quantity, goodsCents, totalCents: goodsCents + freight.freightCents },
    order: {
      deal,
      sellerTown,
      sellerId,
      buyerId: buyer.id,
      ...(buyer.enterpriseId === undefined ? {} : { buyerEnterpriseId: buyer.enterpriseId }),
      commodity,
      unitPriceCents: Math.round(goodsCents / quantity),
    },
  });
}

/** An order paid for and sent off, or refused for want of money. */
function placeOrder(input: {
  readonly command: W3Command;
  readonly state: InterTownTradeState;
  readonly balanceCents: number;
  readonly quote: LandedQuote;
  readonly order: Pick<
    InterTownOrder,
    | 'offerId'
    | 'deal'
    | 'sellerTown'
    | 'sellerId'
    | 'sellerEnterpriseId'
    | 'buyerId'
    | 'buyerEnterpriseId'
    | 'buyerWorksId'
    | 'commodity'
    | 'unitPriceCents'
  >;
}): W3HandlerResult {
  const { command, state, balanceCents } = input;
  const { quantity, goodsCents, freightCents, totalCents, arrivesAt } = input.quote;
  if (balanceCents < totalCents)
    return rejected(
      refusal('balance-short', { requiredCents: totalCents, availableCents: balanceCents }),
    );
  const { federation } = state;
  const at = command.issuedAt;
  const order: InterTownOrder = {
    ...input.order,
    orderId: `${federation.townId}:order:${command.nextSequence}`,
    buyerTown: federation.townId,
    quantity,
    goodsCents,
    freightCents,
    orderedAt: at,
    arrivesAt,
    status: 'ordered',
  };
  const { sellerTown } = order;
  const builder = eventBuilder(command);
  builder.push('InterTownOrderPlaced', {
    order,
    transactions: interTownPurchase(order),
    envelope: interTownEnvelope({
      federation,
      kind: 'trade.order',
      toTown: sellerTown,
      channelSeq: command.nextSequence,
      sentAt: at,
      deliverAt: at + interTownRouteTo(federation, sellerTown)!.messageLatencyMs,
      payload: { order },
    }),
    at,
  });
  return {
    status: 'accepted',
    events: builder.events,
    data: { orderId: order.orderId, goodsCents, freightCents, totalCents, arrivesAt },
  };
}

/** Who gives the goods of a deal out of whose stock, or why nobody does. */
export type DealGiver = { readonly partyId: string } | { readonly refused: RefusalReason };

/** The facts a delivered envelope commits here, or a named refusal (nothing commits). */
export function receiveTradeEnvelope(
  input: TradeContext & {
    readonly command: W3Command;
    readonly envelope: CivEnvelope;
    /** Of an order for a deal: whose goods they are. */
    readonly giverOf?: (order: InterTownOrder) => DealGiver;
  },
): W3HandlerResult {
  const { projection, command, envelope } = input;
  const { envelopeId, fromTown } = envelope;
  const state = readInterTownTradeState(projection);
  if (state === undefined) return rejected(refusal('trade:route-unknown'));
  if (interTownReceived(state.received, envelopeId))
    return rejected(`civ-envelope-duplicate:${envelope.channelSeq}`);
  if (interTownRouteTo(state.federation, fromTown) === undefined)
    return rejected(refusal('trade:route-unknown'));
  const at = command.issuedAt;
  const builder = eventBuilder(command);
  const done = (): W3HandlerResult => ({
    status: 'accepted',
    events: builder.events,
    data: { envelopeId },
  });
  /** The order this town placed there and has not heard the end of. */
  const waitingFor = (orderId: unknown): InterTownOrder | undefined => {
    const order = isName(orderId) ? state.orders[orderId] : undefined;
    return order?.side === 'buyer' && isUnderWay(order) && order.sellerTown === fromTown
      ? order
      : undefined;
  };
  switch (envelope.kind) {
    case 'town.public': {
      const { counters, countersGone, posts, postsGone, roadUsedKg, made, onLorry } =
        envelope.payload as TownPublicChange & {
          readonly made?: readonly MadeGood[];
          readonly onLorry?: readonly OrderOnLorry[];
        };
      builder.push('TownPublicCame', {
        envelopeId,
        fromTown,
        saidAt: envelope.sentAt,
        counters,
        countersGone,
        posts,
        postsGone,
        roadUsedKg,
        ...(made === undefined ? {} : { made }),
        // Of what this town still waits for: another letter may have been quicker.
        onLorry: (onLorry ?? []).filter(({ orderId }) => waitingFor(orderId)?.status === 'ordered'),
        at,
      });
      return done();
    }
    case 'trade.order': {
      const { order } = envelope.payload as { readonly order: InterTownOrder };
      if (order.buyerTown !== fromTown || order.sellerTown !== state.federation.townId)
        return rejected('trade:payload');
      takeOrder({ ...input, state, order, builder });
      return done();
    }
    case 'trade.shipment': {
      const { orderId, commodity, quantity } = envelope.payload;
      const order = waitingFor(orderId);
      if (order?.commodity !== commodity || order?.quantity !== quantity)
        return rejected('trade:payload');
      builder.push('InterTownOrderArrived', {
        envelopeId,
        orderId,
        fromTown,
        commodity,
        quantity,
        stationId: state.federation.freightStationId,
        at,
      });
      return done();
    }
    case 'trade.refused': {
      const { orderId, quantity, goodsCents, reason } = envelope.payload as RefusedPart;
      const order = waitingFor(orderId);
      const back = order === undefined ? undefined : interTownShareOf(order, quantity);
      if (order === undefined || back?.goodsCents !== goodsCents) return rejected('trade:payload');
      builder.push('InterTownOrderRefunded', {
        envelopeId,
        orderId,
        fromTown,
        ...back,
        why: refusalCodeOf(reason),
        transactions: interTownRefund(projection, order, back),
        at,
      });
      return done();
    }
    default:
      return rejected(`envelope-kind-not-wired:${envelope.kind}`);
  }
}

/** What an answer says of an order, or of the part of it, that is not sent. */
type RefusedPart = {
  readonly orderId: string;
  readonly quantity: number;
  readonly goodsCents: number;
  readonly reason: RefusalReason;
};

type Answering = TradeContext & {
  readonly command: W3Command;
  readonly state: InterTownTradeState;
  readonly builder: ReturnType<typeof eventBuilder>;
};

/** A letter about an order back to the buyer's town, numbered by the event it goes with. */
function answer(
  { command, state: { federation }, builder }: Answering,
  order: InterTownOrder,
  letter: Pick<Parameters<typeof interTownEnvelope>[0], 'kind' | 'payload'> & {
    readonly deliverAt?: number;
  },
): CivEnvelope {
  const at = command.issuedAt;
  // No answer is there sooner than a word takes to get there.
  const soonest = at + interTownRouteTo(federation, order.buyerTown)!.messageLatencyMs;
  return interTownEnvelope({
    ...letter,
    federation,
    toTown: order.buyerTown,
    channelSeq: command.nextSequence + builder.events.length,
    sentAt: at,
    deliverAt: Math.max(soonest, letter.deliverAt ?? soonest),
  });
}

/** So much of an order is not to be had: its money goes back. */
function refuseOrder(
  input: Answering,
  order: InterTownOrder,
  part: { readonly quantity: number; readonly reason: RefusalReason; readonly envelopeId?: string },
): void {
  const { orderId } = order;
  const { quantity, reason } = part;
  const { goodsCents } = interTownShareOf(order, quantity);
  const payload: RefusedPart = { orderId, quantity, goodsCents, reason };
  input.builder.push('InterTownOrderRefused', {
    orderId,
    ...part,
    envelope: answer(input, order, { kind: 'trade.refused', payload }),
    at: input.command.issuedAt,
  });
}

/** Out of the stock and on its way. */
function sendOrder(
  input: Answering,
  order: InterTownOrder,
  { by, ...served }: Extract<Served, { readonly servings: unknown }>,
): void {
  const { orderId, commodity, quantity, goodsCents, arrivesAt } = order;
  input.builder.push('InterTownOrderSent', {
    order: { ...order, ...by },
    ...served,
    envelope: answer(input, order, {
      kind: 'trade.shipment',
      deliverAt: arrivesAt,
      payload: { orderId, commodity, quantity, goodsCents },
    }),
    at: input.command.issuedAt,
  });
}

/**
 * An order from another town: it gets its place on the first lorry with room, and goes with it at
 * once where all of it is there; else it waits at the counter.
 */
function takeOrder(
  input: Answering & {
    readonly envelope: CivEnvelope;
    readonly giverOf?: (order: InterTownOrder) => DealGiver;
    readonly order: InterTownOrder;
  },
): void {
  const { projection, definition, command, state, order, builder } = input;
  const { federation } = state;
  const { envelopeId } = input.envelope;
  const at = command.issuedAt;
  const route = interTownRouteTo(federation, order.buyerTown)!;
  const unitWeightKg = interTownUnitWeightKg(projection, definition, order.commodity);
  const weightKg = Math.round((unitWeightKg ?? 0) * order.quantity * 1000) / 1000;
  const refuse = (reason: RefusalReason) =>
    refuseOrder(input, order, { quantity: order.quantity, reason, envelopeId });
  if (unitWeightKg === undefined) return refuse(refusal('trade:commodity-unweighable'));
  const served =
    order.deal === undefined
      ? servedAtCounter(projection, order)
      : servedForDeal(input, input.giverOf?.(order) ?? { refused: 'trade:payload' });
  if (
    'refused' in served &&
    (order.deal !== undefined || counterOf(projection, order) === undefined)
  )
    return refuse(served.refused);
  const lorry = lorryWithRoom({
    federation,
    route,
    // Whoever waits for goods goes with a later one than the one that leaves now.
    at: 'refused' in served ? at + 1 : at,
    weightKg,
    usedKg: state.freightUsedKg,
    capacityKg: roadCapacityKg(projection, route),
  });
  if (lorry === undefined) return refuse(refusal('trade:over-capacity'));
  const { departsAt, arrivesAt, capacityKey } = lorry;
  const taken = { ...order, departsAt, arrivesAt };
  builder.push('InterTownOrderTaken', { order: taken, weightKg, capacityKey, envelopeId, at });
  if (!('refused' in served)) sendOrder(input, taken, served);
}

/**
 * An order that waited at a counter and whose lorry leaves now: it takes what there is, and what
 * there is not is paid back. One at a time: what the next finds is read after it.
 */
export function orderLeavingEvents(
  input: TradeContext & { readonly command: W3Command },
): readonly WorldEvent[] {
  const { projection, command } = input;
  const state = readInterTownTradeState(projection);
  const waiting = Object.values(state?.orders ?? {}).find(
    ({ side, status, departsAt }) =>
      side === 'seller' && status === 'ordered' && (departsAt ?? 0) <= command.issuedAt,
  );
  if (state === undefined || waiting === undefined) return [];
  const builder = eventBuilder(command);
  const answering = { ...input, state, builder };
  const left = keptFor(projection, waiting);
  const quantity = Math.min(left, waiting.quantity);
  if (quantity < waiting.quantity)
    refuseOrder(answering, waiting, {
      quantity: waiting.quantity - quantity,
      reason: left < 1 ? refusal('trade:counter-empty') : refusal('trade:counter-short', { left }),
    });
  if (quantity >= 1) {
    const less = interTownShareOf(waiting, waiting.quantity - quantity);
    const rest = quantity === waiting.quantity ? waiting : interTownOrderLess(waiting, less);
    sendOrder(answering, rest, overTheCounter(projection, rest));
  }
  return builder.events;
}

type Served =
  | { readonly refused: RefusalReason }
  | {
      readonly servings: readonly ReturnType<typeof servingOf>[];
      readonly settled?: AgreementSettlementPayload;
      /** Whose goods they turned out to be. */
      readonly by?: Pick<InterTownOrder, 'sellerId' | 'sellerEnterpriseId'>;
    };

/** The counter an order is for, while it still sells that. */
const counterOf = (projection: WorldProjection, { offerId, commodity }: InterTownOrder) => {
  const offer = projection.residentCommerce?.offers[offerId ?? ''];
  return offer?.counter === true && offer.commodity === commodity && isOnSaleHere(offer)
    ? offer
    : undefined;
};

/** What is on the shelf for an order that waits there: all that those before it do not take. */
function keptFor(projection: WorldProjection, order: InterTownOrderRecord): number {
  const before = waitingAt(projection, order.offerId ?? '');
  const ahead = before
    .slice(
      0,
      before.findIndex(({ orderId }) => orderId === order.orderId),
    )
    .reduce((sum, { quantity }) => sum + quantity, 0);
  return Math.max(0, (counterOf(projection, order)?.shelf ?? 0) - ahead);
}

/** Off the shelf, at the price they were told, into the till like any sale to somebody from outside. */
const overTheCounter = (projection: WorldProjection, order: InterTownOrder) => ({
  servings: [
    servingOf(
      { ...counterOf(projection, order)!, unitPrice: order.unitPriceCents },
      order.quantity,
      order.orderId,
      { accountId: `external:town:${order.buyerTown}`, reason: 'inter-town-goods' },
    ),
  ],
});

/** All of it, when it is there and nobody waits for it. */
function servedAtCounter(projection: WorldProjection, order: InterTownOrder): Served {
  const offer = counterOf(projection, order);
  if (offer === undefined) return { refused: refusal('trade:counter-empty') };
  const left = goodsOnSaleHere(projection, offer);
  return left < order.quantity
    ? { refused: refusal('trade:counter-short', { left }) }
    : overTheCounter(projection, order);
}

/** Out of the seller's own stock, at the price of the deal. */
function servedForDeal(
  { projection, order }: { projection: WorldProjection; order: InterTownOrder },
  giver: DealGiver,
): Served {
  if ('refused' in giver) return giver;
  const { partyId } = giver;
  const buyer = otherTownParty(order.buyerTown);
  const decided = agreementSettlement({
    projection,
    ref: order.deal!.ref,
    reason: 'obligation',
    transfers:
      order.goodsCents === 0
        ? []
        : [{ from: buyer, to: partyId, amount: order.goodsCents, what: 'price' }],
    goods: [{ from: partyId, to: buyer, commodity: order.commodity, quantity: order.quantity }],
    eventId: `${order.orderId}:settled`,
  });
  if (!decided.accepted)
    return {
      refused:
        decided.reason === 'settlement-goods-not-held'
          ? refusal('trade:seller-has-none')
          : decided.reason,
    };
  const sellerEnterpriseId = parseEnterprisePartyId(partyId);
  return {
    servings: [],
    settled: decided.payload,
    by: {
      sellerId: order.sellerId,
      ...(sellerEnterpriseId === undefined ? {} : { sellerEnterpriseId }),
    },
  };
}

/** Whether works of the town's still wait for something ordered in another town. */
export const worksWaitNextDoor = (projection: WorldProjection, worksId: string): boolean =>
  Object.values(readInterTownTradeState(projection)?.orders ?? {}).some(
    (one) => one.side === 'buyer' && isUnderWay(one) && one.buyerWorksId === worksId,
  );

/** What a firm has bought and still waits for, by good: ordered in other towns, or on the way here. */
export function comingTo(
  projection: WorldProjection,
  enterpriseId: string,
): Readonly<Record<string, number>> {
  const coming: Record<string, number> = {};
  for (const one of Object.values(readInterTownTradeState(projection)?.orders ?? {}))
    if (one.side === 'buyer' && isUnderWay(one) && one.buyerEnterpriseId === enterpriseId)
      coming[one.commodity] = (coming[one.commodity] ?? 0) + one.quantity;
  for (const { for: whom, goods, quantity } of Object.values(freightOf(projection)))
    if (whom.kind === 'enterprise' && whom.id === enterpriseId)
      coming[goods] = (coming[goods] ?? 0) + quantity;
  return coming;
}
