/**
 * Buying at the counters of the other towns. Each town tells its neighbours what stands on its
 * counters (`town.public`), so what a town knows of another is what has got here, no older than the
 * road for messages and the hour between two letters. Whoever orders pays at once: the price travels
 * with the order, the freight goes to the carrier. When the order reaches the seller's town the
 * counter serves it like anybody from outside (`goodsOnSale.ts`): the goods leave the shelf, the
 * money is the seller's, and the next lorry takes them. What the counter cannot serve comes back as
 * a refund.
 *
 * A town reads only its own projection and the envelopes delivered to it; freight is counted per
 * line, per direction (this town's dispatches), per day. This file reads the projection, decides,
 * and builds the facts, each carrying the envelopes it sends; `interTownTradeApplier.ts` applies
 * them, and every cent has its books (`interTownAccounting.ts`).
 */
import { enterpriseMayOperate, isEnterpriseOperational } from '@aivilization/enterprise';
import { roundCents } from '@aivilization/economy';
import type { CounterElsewhere, InterTownOrder } from '@aivilization/commerce';
import {
  refusal,
  type CivEnvelope,
  type CivReceiptWatermark,
  type RefusalReason,
} from '@aivilization/sim-core';
import { goodsOnSaleHere, servingOf } from '../goodsOnSale';
import { madeGoodsAmong, type MadeGood } from '../industryProjection';
import { interTownBuyerAccount, interTownPurchase, interTownRefund } from '../interTownAccounting';
import type { PostElsewhere, TownPublicChange } from '../interTownTradeEvents';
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

export const INTER_TOWN_TRADE_STATE_VERSION = 'inter-town-trade-state-v3' as const;
const EPSILON = 1e-9;

export type InterTownOrderRecord = InterTownOrder & {
  /** Which side of the order this town is on. */
  readonly side: 'buyer' | 'seller';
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
};
export const NOTHING_HEARD: TownElsewhere = { counters: {}, posts: {} };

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
  };
  /** By town: what it has open. */
  readonly elsewhere: Readonly<Record<string, TownElsewhere>>;
  readonly orders: Readonly<Record<string, InterTownOrderRecord>>;
  /** Orders this town's counters could not serve, with the reason. */
  readonly refused: Readonly<Record<string, string>>;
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
    told: { counters: {}, posts: {} },
    elsewhere: {},
    orders: {},
    refused: {},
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
  };
  if (Object.values(change).every((list) => list.length === 0)) return [];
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
        payload: { ...change, ...(made.length === 0 ? {} : { made }) },
      }),
    ),
    at,
  });
  return builder.events;
}

function changesIn<T extends object>(
  before: Readonly<Record<string, T>>,
  now: Readonly<Record<string, T>>,
): { readonly now: readonly T[]; readonly gone: readonly string[] } {
  const same = (a: T | undefined, b: T) =>
    a !== undefined && JSON.stringify(a) === JSON.stringify(b);
  const ids = (record: Readonly<Record<string, T>>) => Object.keys(record).sort();
  return {
    now: ids(now)
      .filter((id) => !same(before[id], now[id]!))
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
  /** On the shelf by the last letter, less what has been ordered from here since; no more than the road takes in a day. */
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
  for (const [town, { counters }] of Object.entries(state.elsewhere)) {
    const route = interTownRouteTo(federation, town);
    if (route === undefined) continue;
    for (const { saidAt, ...counter } of Object.values(counters)) {
      const id = `${town}/${counter.offerId}`;
      if (only?.id !== undefined && id !== only.id) continue;
      if (only?.commodity !== undefined && counter.commodity !== only.commodity) continue;
      const unitWeightKg = interTownUnitWeightKg(projection, definition, counter.commodity);
      if (unitWeightKg === undefined) continue;
      const left = Math.min(
        counter.left - orderedSince(state, town, counter.offerId, route, saidAt),
        Math.floor(roadCapacityKg(projection, route) / unitWeightKg + EPSILON),
      );
      if (left < 1) continue;
      const { arrivesAt } = interTownFreightTimes(federation, route, now + route.messageLatencyMs);
      found.push({
        id,
        town,
        counter,
        left,
        unitWeightKg,
        quote: (quantity) => {
          const goodsCents = roundCents(counter.unitPriceCents * quantity);
          const freightCents = roundCents(
            unitWeightKg * quantity * route.distanceKm * route.freight.feePerKgKm,
          );
          const totalCents = goodsCents + freightCents;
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
  const { goodsCents, freightCents, totalCents, arrivesAt } = found.quote(quantity);
  if (buyer.balance < totalCents)
    return rejected(
      refusal('balance-short', { requiredCents: totalCents, availableCents: buyer.balance }),
    );
  const { federation } = state;
  const at = command.issuedAt;
  const { counter, town } = found;
  const order: InterTownOrder = {
    orderId: `${federation.townId}:order:${command.nextSequence}`,
    offerId: counter.offerId,
    sellerTown: town,
    sellerId: counter.sellerId,
    ...(counter.enterpriseId === undefined ? {} : { sellerEnterpriseId: counter.enterpriseId }),
    buyerTown: federation.townId,
    buyerId: command.actorId,
    ...(asEnterpriseId === undefined ? {} : { buyerEnterpriseId: asEnterpriseId }),
    ...(forWorksId === undefined ? {} : { buyerWorksId: forWorksId }),
    commodity: counter.commodity,
    quantity,
    unitPriceCents: counter.unitPriceCents,
    goodsCents,
    freightCents,
    orderedAt: at,
    status: 'ordered',
  };
  const builder = eventBuilder(command);
  builder.push('InterTownOrderPlaced', {
    order,
    transactions: interTownPurchase(order),
    envelope: interTownEnvelope({
      federation,
      kind: 'trade.order',
      toTown: town,
      channelSeq: command.nextSequence,
      sentAt: at,
      deliverAt: at + interTownRouteTo(federation, town)!.messageLatencyMs,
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

/** The facts a delivered envelope commits here, or a named refusal (nothing commits). */
export function receiveTradeEnvelope(
  input: TradeContext & { readonly command: W3Command; readonly envelope: CivEnvelope },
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
  /** The order this town placed and still waits for. */
  const waitingFor = (orderId: unknown): InterTownOrder | undefined => {
    const order = isName(orderId) ? state.orders[orderId] : undefined;
    return order?.side === 'buyer' && order.status === 'ordered' && order.sellerTown === fromTown
      ? order
      : undefined;
  };
  switch (envelope.kind) {
    case 'town.public': {
      const { counters, countersGone, posts, postsGone, made } =
        envelope.payload as TownPublicChange & { readonly made?: readonly MadeGood[] };
      builder.push('TownPublicCame', {
        envelopeId,
        fromTown,
        saidAt: envelope.sentAt,
        counters,
        countersGone,
        posts,
        postsGone,
        ...(made === undefined ? {} : { made }),
        at,
      });
      return done();
    }
    case 'trade.order': {
      const { order } = envelope.payload as { readonly order: InterTownOrder };
      if (order.buyerTown !== fromTown || order.sellerTown !== state.federation.townId)
        return rejected('trade:payload');
      serveOrder({ ...input, state, order, builder });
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
      const { orderId, goodsCents, reason } = envelope.payload;
      const order = waitingFor(orderId);
      if (order === undefined || order.goodsCents !== goodsCents) return rejected('trade:payload');
      builder.push('InterTownOrderRefunded', {
        envelopeId,
        orderId,
        fromTown,
        why: String(reason),
        transactions: interTownRefund(projection, order),
        at,
      });
      return done();
    }
    default:
      return rejected(`envelope-kind-not-wired:${envelope.kind}`);
  }
}

/** An order at a counter here: served from the shelf and put on the next lorry, or sent back. */
function serveOrder(
  input: TradeContext & {
    readonly command: W3Command;
    readonly envelope: CivEnvelope;
    readonly state: InterTownTradeState;
    readonly order: InterTownOrder;
    readonly builder: ReturnType<typeof eventBuilder>;
  },
): void {
  const { projection, definition, command, state, order, builder } = input;
  const { federation } = state;
  const { envelopeId } = input.envelope;
  const at = command.issuedAt;
  const route = interTownRouteTo(federation, order.buyerTown)!;
  const { departsAt, arrivesAt } = interTownFreightTimes(federation, route, at);
  const serviceDay = Math.floor((departsAt - federation.startsAt) / federation.dayLengthMs);
  const capacityKey = `${route.routeId}:${serviceDay}`;
  const unitWeightKg = interTownUnitWeightKg(projection, definition, order.commodity);
  const weightKg = Math.round((unitWeightKg ?? 0) * order.quantity * 1000) / 1000;
  const offer = projection.residentCommerce?.offers[order.offerId];
  const reason = ((): RefusalReason | undefined => {
    if (offer === undefined || offer.counter !== true || offer.commodity !== order.commodity)
      return refusal('trade:counter-empty');
    const left = goodsOnSaleHere(projection, offer);
    if (left < 1) return refusal('trade:counter-empty');
    if (left < order.quantity) return refusal('trade:counter-short', { left });
    if (roundCents(offer.unitPrice) > order.unitPriceCents) return refusal('trade:price-went-up');
    if (unitWeightKg === undefined) return refusal('trade:commodity-unweighable');
    const used = state.freightUsedKg[capacityKey] ?? 0;
    return used + weightKg > roadCapacityKg(projection, route) + EPSILON
      ? refusal('trade:over-capacity')
      : undefined;
  })();
  const sent = {
    federation,
    toTown: order.buyerTown,
    channelSeq: command.nextSequence,
    sentAt: at,
  };
  if (reason !== undefined) {
    builder.push('InterTownOrderRefused', {
      orderId: order.orderId,
      offerId: order.offerId,
      reason,
      envelopeId,
      envelope: interTownEnvelope({
        ...sent,
        kind: 'trade.refused',
        deliverAt: at + route.messageLatencyMs,
        payload: { orderId: order.orderId, goodsCents: order.goodsCents, reason },
      }),
      at,
    });
    return;
  }
  builder.push('InterTownOrderSent', {
    order,
    // Paid at the price they ordered at, into the till like any sale to somebody from outside.
    servings: [
      servingOf({ ...offer!, unitPrice: order.unitPriceCents }, order.quantity, order.orderId, {
        accountId: `external:town:${order.buyerTown}`,
        reason: 'inter-town-goods',
      }),
    ],
    weightKg,
    routeId: route.routeId,
    departsAt,
    arrivesAt,
    capacityKey,
    envelopeId,
    envelope: interTownEnvelope({
      ...sent,
      kind: 'trade.shipment',
      deliverAt: arrivesAt,
      payload: {
        orderId: order.orderId,
        commodity: order.commodity,
        quantity: order.quantity,
        weightKg,
      },
    }),
    at,
  });
}

/** Whether works of the town's still wait for something ordered in another town. */
export const worksWaitNextDoor = (projection: WorldProjection, worksId: string): boolean =>
  Object.values(readInterTownTradeState(projection)?.orders ?? {}).some(
    (one) => one.side === 'buyer' && one.status === 'ordered' && one.buyerWorksId === worksId,
  );

/** What a firm has bought and still waits for, by good: ordered in other towns, or on the way here. */
export function comingTo(
  projection: WorldProjection,
  enterpriseId: string,
): Readonly<Record<string, number>> {
  const coming: Record<string, number> = {};
  for (const one of Object.values(readInterTownTradeState(projection)?.orders ?? {}))
    if (one.side === 'buyer' && one.status === 'ordered' && one.buyerEnterpriseId === enterpriseId)
      coming[one.commodity] = (coming[one.commodity] ?? 0) + one.quantity;
  for (const { for: whom, goods, quantity } of Object.values(freightOf(projection)))
    if (whom.kind === 'enterprise' && whom.id === enterpriseId)
      coming[goods] = (coming[goods] ?? 0) + quantity;
  return coming;
}
