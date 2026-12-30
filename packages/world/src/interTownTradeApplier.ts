/**
 * Applies what passes between towns in public (`interTownTradeEvents.ts`) to a town that carries the
 * `interTownTrade` sidecar; every other town and type is left alone. Money and goods move by exactly
 * what the fact says: the buyer's by the transactions it carries, the seller's as any sale to
 * somebody from outside (`soldToOutsiders`). Every receipt advances the sender's watermark, so a
 * repeated envelope throws (CA3).
 */
import {
  assertInterTownTransition,
  interTownOrderLess,
  interTownShareOf,
  type InterTownOrder,
  type InterTownOrderStatus,
} from '@aivilization/commerce';
import {
  createAccountingTransaction,
  normalizeInventoryQuantity,
  type AccountingTransaction,
} from '@aivilization/economy';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { agreementSettled } from './agreementSettlement';
import { registerWorldEventApplier } from './applierRegistry';
import { cowSet } from './projectionDraft';
import {
  INTER_TOWN_TRADE_EVENT_TYPES,
  type InterTownTradeEventPayloadByType,
  type InterTownTradeEventType,
} from './interTownTradeEvents';
import {
  EMPTY_INTER_TOWN_FLOWS,
  NOTHING_HEARD,
  readInterTownTradeState,
  writeInterTownTradeState,
  type InterTownFlows,
  type InterTownOrderRecord,
  type InterTownTradeState,
} from './handlers/interTownTrade';
import { withInterTownReceipt } from './handlers/federation';
import { applyCityTransaction } from './handlers/districts';
import { withGoodsFromElsewhere } from './industryProjection';
import { soldToOutsiders } from './projectionReducers/residentCommerce';
import type { InterTownParty } from './interTownAccounting';
import { withGoodsBought } from './firmBooks';
import { withFreight } from './freight';
import { withWorksShort, worksPlace } from './publicInfra';
import { soldAt, withLoad } from './traffic';

const TYPES: ReadonlySet<string> = new Set(INTER_TOWN_TRADE_EVENT_TYPES);

type Payload<T extends InterTownTradeEventType> = InterTownTradeEventPayloadByType[T];

const fail = (detail: string): never => {
  throw new Error(`inter-town-trade-applier:${detail}`);
};

/** What an order costs and what comes back of it, every cent by the transactions the fact carries. */
function moveMoney(
  projection: WorldProjection,
  transactions: readonly AccountingTransaction[] | undefined,
  eventType: string,
): WorldProjection {
  if (transactions === undefined) fail(`money-without-books:${eventType}`);
  return transactions!.reduce(
    (next, transaction) =>
      applyCityTransaction(next, createAccountingTransaction(transaction), eventType, 'purchase'),
    projection,
  );
}

/** In the buying firm's books it is bought as it is paid for, wherever it still is. */
const ordered = (
  projection: WorldProjection,
  order: Pick<
    InterTownOrderRecord,
    'buyerEnterpriseId' | 'commodity' | 'quantity' | 'goodsCents' | 'freightCents'
  >,
  sign: 1 | -1,
): WorldProjection =>
  order.buyerEnterpriseId === undefined
    ? projection
    : withGoodsBought(
        projection,
        order.buyerEnterpriseId,
        order.commodity,
        sign * order.quantity,
        sign * (order.goodsCents + order.freightCents),
      );

function moveAccountGoods(
  projection: WorldProjection,
  account: InterTownParty,
  commodity: string,
  delta: number,
): WorldProjection {
  if (account.kind === 'enterprise') {
    const enterprise =
      projection.enterprises[account.id] ?? fail(`unknown-enterprise:${account.id}`);
    const rawQuantity = (enterprise.inventory[commodity] ?? 0) + delta;
    if (rawQuantity < -1e-9) fail(`negative-enterprise-stock:${account.id}:${commodity}`);
    const quantity = normalizeInventoryQuantity(rawQuantity);
    const inventory = { ...enterprise.inventory };
    if (quantity === 0) delete inventory[commodity];
    else inventory[commodity] = quantity;
    return {
      ...projection,
      enterprises: cowSet('enterprises', projection.enterprises, account.id, {
        ...enterprise,
        inventory,
      }),
    };
  }
  const agent = projection.agents[account.id] ?? fail(`unknown-agent:${account.id}`);
  const rawQuantity = (agent.inventory[commodity] ?? 0) + delta;
  if (rawQuantity < -1e-9) fail(`negative-stock:${account.id}:${commodity}`);
  const quantity = normalizeInventoryQuantity(rawQuantity);
  const inventory = { ...agent.inventory };
  if (quantity === 0) delete inventory[commodity];
  else inventory[commodity] = quantity;
  return {
    ...projection,
    agents: cowSet('agents', projection.agents, account.id, { ...agent, inventory }),
  };
}

const addQty = (record: Readonly<Record<string, number>>, key: string, delta: number) => ({
  ...record,
  [key]: (record[key] ?? 0) + delta,
});

function withFlows(
  state: InterTownTradeState,
  town: string,
  change: (flows: InterTownFlows) => InterTownFlows,
): InterTownTradeState {
  return {
    ...state,
    flows: { ...state.flows, [town]: change(state.flows[town] ?? EMPTY_INTER_TOWN_FLOWS) },
  };
}

const withOrder = (state: InterTownTradeState, order: InterTownOrderRecord) => ({
  ...state,
  orders: { ...state.orders, [order.orderId]: order },
});

function closed(
  state: InterTownTradeState,
  orderId: string,
  status: InterTownOrderStatus,
): InterTownTradeState {
  const order = state.orders[orderId] ?? fail(`unknown-order:${orderId}`);
  assertInterTownTransition(order.status, status);
  return withOrder(state, { ...order, status });
}

/** So much of an order comes to nothing: all of it closes the order, a part is no longer in it. */
function given(
  state: InterTownTradeState,
  orderId: string,
  part: Pick<InterTownOrder, 'quantity' | 'goodsCents' | 'freightCents'>,
): InterTownTradeState {
  const order = state.orders[orderId] ?? fail(`unknown-order:${orderId}`);
  if (part.quantity === order.quantity) return closed(state, orderId, 'refunded');
  if (!(part.quantity > 0 && part.quantity < order.quantity)) fail('part-of-order');
  return withOrder(state, interTownOrderLess(order, part));
}

function received(state: InterTownTradeState, envelopeId: string | undefined): InterTownTradeState {
  if (envelopeId === undefined) fail('receipt-without-envelope');
  return { ...state, received: withInterTownReceipt(state.received, envelopeId!) };
}

const without = <T>(record: Readonly<Record<string, T>>, gone: readonly string[]) =>
  Object.fromEntries(Object.entries(record).filter(([id]) => !gone.includes(id)));
const byId = <T>(rows: readonly T[], idOf: (row: T) => string) =>
  Object.fromEntries(rows.map((row) => [idOf(row), row]));

export function applyInterTownTradeEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (!TYPES.has(event.type)) return undefined;
  const state = readInterTownTradeState(projection);
  if (state === undefined) return undefined;
  const type = event.type as InterTownTradeEventType;
  const raw = event.payload as unknown;
  switch (type) {
    case 'TownPublicSent': {
      const p = raw as Payload<'TownPublicSent'>;
      const { counters, posts } = state.told;
      return writeInterTownTradeState(projection, {
        ...state,
        told: {
          at: p.at,
          counters: {
            ...without(counters, p.countersGone),
            ...byId(p.counters, ({ offerId }) => offerId),
          },
          posts: { ...without(posts, p.postsGone), ...byId(p.posts, ({ postId }) => postId) },
          roadUsedKg: p.roadUsedKg,
        },
      });
    }
    case 'TownPublicCame': {
      const p = raw as Payload<'TownPublicCame'>;
      const next = (p.onLorry ?? []).reduce(
        (after, { orderId, departsAt, arrivesAt }) => {
          const sent = closed(after, orderId, 'sent');
          return withOrder(sent, { ...sent.orders[orderId]!, departsAt, arrivesAt });
        },
        received(state, p.envelopeId),
      );
      const { counters, posts } = next.elsewhere[p.fromTown] ?? NOTHING_HEARD;
      return writeInterTownTradeState(withGoodsFromElsewhere(projection, p.made), {
        ...next,
        elsewhere: {
          ...next.elsewhere,
          [p.fromTown]: {
            counters: {
              ...without(counters, p.countersGone),
              ...byId(
                p.counters.map((one) => ({ ...one, saidAt: p.saidAt })),
                ({ offerId }) => offerId,
              ),
            },
            posts: { ...without(posts, p.postsGone), ...byId(p.posts, ({ postId }) => postId) },
            roadUsedKg: p.roadUsedKg,
          },
        },
      });
    }
    case 'InterTownOrderPlaced': {
      const { order, transactions } = raw as Payload<'InterTownOrderPlaced'>;
      if (state.orders[order.orderId] !== undefined) fail(`duplicate-order:${order.orderId}`);
      if (order.status !== 'ordered') fail('order-not-open');
      const next = withFlows(
        withOrder(state, { ...order, side: 'buyer' }),
        order.sellerTown,
        (flows) => ({
          ...flows,
          escrowPaidCents: flows.escrowPaidCents + order.goodsCents,
        }),
      );
      return writeInterTownTradeState(
        ordered(moveMoney(projection, transactions, type), order, 1),
        next,
      );
    }
    case 'InterTownOrderTaken': {
      const { order, weightKg, capacityKey, envelopeId, at } =
        raw as Payload<'InterTownOrderTaken'>;
      const heard = received(state, envelopeId);
      if (heard.orders[order.orderId] !== undefined) fail(`duplicate-order:${order.orderId}`);
      return writeInterTownTradeState(projection, {
        ...withOrder(heard, {
          ...order,
          status: 'ordered',
          side: 'seller',
          takenAt: at,
          weightKg,
          capacityKey,
        }),
        freightUsedKg: addQty(heard.freightUsedKg, capacityKey, weightKg),
      });
    }
    case 'InterTownOrderSent': {
      const p = raw as Payload<'InterTownOrderSent'>;
      const { order } = p;
      const taken = state.orders[order.orderId];
      if (taken?.quantity !== order.quantity || taken.goodsCents !== order.goodsCents)
        fail(`order-not-taken:${order.orderId}`);
      const [serving] = p.servings;
      if (p.settled !== undefined) {
        const [goods] = p.settled.goods ?? [];
        const paid = p.settled.transfers.reduce((sum, { amount }) => sum + amount, 0);
        if (goods?.quantity !== order.quantity || paid !== order.goodsCents)
          fail('settlement-mismatch');
      } else if (
        p.servings.length !== 1 ||
        serving!.offerId !== order.offerId ||
        serving!.quantity !== order.quantity ||
        serving!.amount !== order.goodsCents
      )
        fail('serving-mismatch');
      const sent = closed(state, order.orderId, 'sent');
      const { sellerId, sellerEnterpriseId } = order;
      const next = withFlows(
        withOrder(sent, {
          ...sent.orders[order.orderId]!,
          sellerId,
          ...(sellerEnterpriseId === undefined ? {} : { sellerEnterpriseId }),
          sentAt: p.at,
        }),
        order.buyerTown,
        (flows) => ({
          ...flows,
          dispatched: addQty(flows.dispatched, order.commodity, order.quantity),
          settlementsCents: flows.settlementsCents + order.goodsCents,
        }),
      );
      return writeInterTownTradeState(
        withLoad(
          p.settled === undefined
            ? soldToOutsiders(projection, p.servings)
            : agreementSettled(projection, p.settled),
          {
            ...(order.offerId === undefined ? {} : soldAt(projection, order.offerId)),
            to: state.federation.freightStationId,
            goods: order.commodity,
          },
        ),
        next,
      );
    }
    case 'InterTownOrderRefused': {
      const { orderId, quantity, envelopeId } = raw as Payload<'InterTownOrderRefused'>;
      if (envelopeId !== undefined)
        return writeInterTownTradeState(projection, received(state, envelopeId));
      const order = state.orders[orderId] ?? fail(`unknown-order:${orderId}`);
      const { weightKg = 0, capacityKey = '' } = order;
      const emptyKg = (weightKg * quantity) / order.quantity;
      const next = given(state, orderId, interTownShareOf(order, quantity));
      return writeInterTownTradeState(projection, {
        ...withOrder(next, { ...next.orders[orderId]!, weightKg: weightKg - emptyKg }),
        freightUsedKg: addQty(next.freightUsedKg, capacityKey, -emptyKg),
      });
    }
    case 'InterTownOrderArrived': {
      const p = raw as Payload<'InterTownOrderArrived'>;
      const next = withFlows(
        closed(received(state, p.envelopeId), p.orderId, 'arrived'),
        p.fromTown,
        (flows) => ({ ...flows, arrived: addQty(flows.arrived, p.commodity, p.quantity) }),
      );
      // From the freight station it goes on through town like anything else.
      const { buyerId, buyerEnterpriseId, buyerWorksId, orderedAt } = state.orders[p.orderId]!;
      const site = buyerWorksId === undefined ? undefined : worksPlace(projection, buyerWorksId);
      return writeInterTownTradeState(
        withFreight(projection, {
          id: p.orderId,
          goods: p.commodity,
          quantity: p.quantity,
          for:
            buyerWorksId !== undefined
              ? { kind: 'works', id: buyerWorksId }
              : buyerEnterpriseId === undefined
                ? { kind: 'agent', id: buyerId }
                : { kind: 'enterprise', id: buyerEnterpriseId, buyerId },
          from: p.stationId,
          ...(site === undefined ? {} : { to: site }),
          orderedAt,
          readyAt: p.at,
        }),
        next,
      );
    }
    case 'InterTownOrderRefunded': {
      const p = raw as Payload<'InterTownOrderRefunded'>;
      const heard = received(state, p.envelopeId);
      const order = heard.orders[p.orderId] ?? fail(`unknown-order:${p.orderId}`);
      const { buyerWorksId, commodity } = order;
      const { quantity, goodsCents, freightCents, why, at } = p;
      const left = given(heard, p.orderId, p);
      const next = withFlows(
        withOrder(left, {
          ...left.orders[p.orderId]!,
          paidBack: { quantity, cents: goodsCents + freightCents, why, at },
        }),
        p.fromTown,
        (flows) => ({ ...flows, refundsCents: flows.refundsCents + goodsCents }),
      );
      const refunded = ordered(moveMoney(projection, p.transactions, type), { ...order, ...p }, -1);
      return writeInterTownTradeState(
        buyerWorksId === undefined
          ? refunded
          : withWorksShort(refunded, buyerWorksId, commodity, quantity),
        next,
      );
    }
  }
}

registerWorldEventApplier(applyInterTownTradeEvent);
