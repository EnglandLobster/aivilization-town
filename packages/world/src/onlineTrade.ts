/**
 * `online-trade-v1` (gen2): online shopping, online selling and the parcel station business.
 *
 * Facts only, decisions stay with residents:
 * - A resident buys a port-traded good on the phone: item price comes from the town's existing
 *   outside-port-v3 landed import price and the purchase counts against the same daily import
 *   depth. Item money and the delivery fee leave the town to separate outside accounts
 *   (`external:online-shop`, `external:online-delivery`) with reason `online-purchase`, so the
 *   balance of payments records online flows beside (never merged into) physical port imports.
 * - Goods arrive after the delivery days. If an active, configured parcel station exists the parcel
 *   waits there and the recipient pays the station's per-piece pickup fee (or pays the station's
 *   per-piece delivery fee for a courier delivery). With no station the parcel waits at the county
 *   pickup place and the recipient must go there (walking time is the real street map).
 * - A resident or enterprise lists own goods online at their own price: the goods move into the
 *   listing's custody. At the daily sale time the outside's existing export willingness
 *   (`portUnitPrice(..., 'export', referencePrice)`) and the same daily export depth decide how many
 *   units sell (never more than the port would take). Platform commission, packaging and shipping
 *   are deducted; the net proceeds enter the seller's account and the town's money supply, with a
 *   balanced external transaction reason `online-sale`.
 * - A parcel station is an ordinary enterprise (`express-station` trade) opened through the existing
 *   enterprise path. Its owner sets per-piece pickup/delivery fees, posts a per-piece courier job,
 *   and hires or dismisses couriers; a courier earns the per-piece wage on each completed delivery
 *   paid from the station enterprise.
 */
import { enterpriseWorkRoom } from './townFacilities';
import {
  calculateCirculatingMoneyDelta,
  createAccountingTransaction,
  createMoneyTransfer,
  economicAccount,
  portGoodOf,
  portQuote,
  roundCents,
  withPortTrade,
  type AccountingTransaction,
  type OutsidePort,
  type PortGoodTerms,
} from '@aivilization/economy';
import {
  applyEnterpriseCommerceCash,
  enterpriseMayOperate,
  isEnterpriseOperational,
} from '@aivilization/enterprise';
import {
  asLocationId,
  createEventEnvelope,
  isCents,
  type CommandEnvelope,
  refusal,
  type RefusalReason,
  reasonOfError,
} from '@aivilization/sim-core';
import { normalizeInventoryQuantity, type Inventory } from '@aivilization/economy';
import { type WorldEvent } from './events';
import type { WorldProjection } from './projection';
import type { WorldEnterpriseState } from './enterprise';
import { rejectCommand } from './handlers/shared';
import { isAgentOnOutwork } from './outwork';
import { withFreight } from './freight';
import { secondsOnFoot, trafficOf, withLoad } from './traffic';
import {
  parcelDeliveryArrivalAt,
  parcelPickupTerms,
  quoteParcelShipping,
  type ParcelDeliveryTask,
  type ParcelHubTerms,
} from './logistics';

export const ONLINE_TRADE_VERSION = 'online-trade-v1' as const;

const DAY_MS = 86_400_000;

export type OnlineTradeTerms = {
  readonly version: typeof ONLINE_TRADE_VERSION;
  readonly platformName: string;
  /** Platform commission in basis points of the sale total (500 = 5%). */
  readonly platformFeeBps: number;
  /** Packaging cost of one online parcel, paid by the seller on a sale. */
  readonly packagingFeeCents: number;
  /** Delivery fee base of one online parcel (plus the per-kilogram part). */
  readonly deliveryBaseFeeCents: number;
  readonly deliveryPerKgFeeCents: number;
  /** Days from purchase to the edge of the town; a lorry takes it on to where it is picked up. */
  readonly deliveryDays: number;
  /** Return window after pickup or delivery. */
  readonly returnWindowMs: number;
  /** Return shipping the buyer bears on a return. */
  readonly returnShippingFeeCents: number;
  /** Daily time, HH:MM, at which outside buyers settle this day's online listings. */
  readonly saleAt: string;
  /** Where parcels wait when no parcel station is open. */
  readonly countyPickupLocationId: string;
  readonly stationIndustryTag: string;
  readonly stationBusinessName: string;
  readonly stationOccupationName: string;
  readonly courierOccupationName: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 120;
/** `HH:MM` parsed to minutes of day. */
export function onlineSaleMinuteOfDay(terms: Pick<OnlineTradeTerms, 'saleAt'>): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/u.exec(terms.saleAt);
  if (match === null) throw new Error('online-trade:sale-at');
  return Number(match[1]) * 60 + Number(match[2]);
}

export function assertOnlineTradeTerms(terms: OnlineTradeTerms): OnlineTradeTerms {
  if (!isRecord(terms) || terms.version !== ONLINE_TRADE_VERSION)
    throw new Error('online-trade:version');
  for (const field of [
    'platformName',
    'countyPickupLocationId',
    'stationIndustryTag',
    'stationBusinessName',
    'stationOccupationName',
    'courierOccupationName',
  ] as const)
    if (!isName(terms[field])) throw new Error(`online-trade:${field}`);
  if (
    !Number.isSafeInteger(terms.platformFeeBps) ||
    terms.platformFeeBps < 0 ||
    terms.platformFeeBps > 10_000
  )
    throw new Error('online-trade:platform-fee-bps');
  for (const field of [
    'packagingFeeCents',
    'deliveryBaseFeeCents',
    'deliveryPerKgFeeCents',
    'returnShippingFeeCents',
  ] as const)
    if (!isCents(terms[field]) || terms[field] < 0) throw new Error(`online-trade:${field}`);
  if (!Number.isSafeInteger(terms.deliveryDays) || terms.deliveryDays < 1)
    throw new Error('online-trade:delivery-days');
  if (!Number.isSafeInteger(terms.returnWindowMs) || terms.returnWindowMs < 1)
    throw new Error('online-trade:return-window');
  if (typeof terms.saleAt !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/u.test(terms.saleAt))
    throw new Error('online-trade:sale-at');
  return terms;
}

/** `ready`: it is there to be picked up. */
export type OnlineOrderStatus = 'in-transit' | 'ready' | 'picked-up' | 'delivered' | 'returned';

export type OnlineDelivery = ParcelDeliveryTask;

export type OnlineOrder = {
  readonly id: string;
  readonly buyerId: string;
  /** The firm it was ordered for: its money pays, and the goods go to its store. */
  readonly asEnterpriseId?: string;
  readonly commodity: string;
  readonly quantity: number;
  /** Unit price of the goods at purchase (cents, outside-port import price). */
  readonly unitPrice: number;
  readonly itemTotal: number;
  readonly shippingFee: number;
  readonly totalPaid: number;
  readonly orderedAt: number;
  /** When it is at the edge of the town, and when it was where it is picked up. */
  readonly gateAt: number;
  readonly readyAt?: number;
  readonly returnWindowMs: number;
  readonly returnShippingFeeCents: number;
  /** Where the parcel waits when it arrives. */
  readonly pickupLocationId: string;
  readonly stationEnterpriseId?: string;
  readonly stationPlaceId?: string;
  readonly pickupFeeCents: number;
  readonly deliveryFeeCents: number;
  readonly status: OnlineOrderStatus;
  readonly pickedUpAt?: number;
  readonly returnUntil?: number;
  readonly deliveredAt?: number;
  readonly returnedAt?: number;
  readonly delivery?: OnlineDelivery;
};

/** The parcel is where it is picked up. */
export function withParcelReady(w: WorldProjection, orderId: string, at: number): WorldProjection {
  const state = w.onlineTrade;
  const order = state?.orders[orderId];
  if (state === undefined || order === undefined) throw new Error('online-parcel-unknown');
  return {
    ...w,
    onlineTrade: {
      ...state,
      orders: { ...state.orders, [orderId]: { ...order, status: 'ready', readyAt: at } },
    },
  };
}

export type OnlineListing = {
  readonly id: string;
  readonly sellerId: string;
  readonly asEnterpriseId?: string;
  readonly commodity: string;
  readonly quantity: number;
  readonly remaining: number;
  /** Seller's asking price per unit (cents). */
  readonly unitPrice: number;
  readonly createdAt: number;
  readonly status: 'active' | 'sold-out' | 'withdrawn';
  readonly withdrawnAt?: number;
};

export type OnlineStation = ParcelHubTerms;

export type OnlineTradeState = {
  readonly orderCount: number;
  readonly listingCount: number;
  readonly orders: Readonly<Record<string, OnlineOrder>>;
  readonly listings: Readonly<Record<string, OnlineListing>>;
  readonly stations: Readonly<Record<string, OnlineStation>>;
  readonly couriers: Readonly<Record<string, readonly string[]>>;
  /** The last daily sale instant settled; listing creation advances it to the creation instant. */
  readonly lastSalesSettledAt: number;
  readonly totals: {
    readonly orders: number;
    readonly pickedUp: number;
    readonly delivered: number;
    readonly returned: number;
    readonly salesQuantity: number;
    readonly salesTotal: number;
    readonly platformFees: number;
    readonly shippingFees: number;
    readonly packagingFees: number;
    readonly stationPickupFees: number;
    readonly stationDeliveryFees: number;
    readonly courierWages: number;
  };
};

export function emptyOnlineTradeState(): OnlineTradeState {
  return {
    orderCount: 0,
    listingCount: 0,
    orders: {},
    listings: {},
    stations: {},
    couriers: {},
    lastSalesSettledAt: -1,
    totals: {
      orders: 0,
      pickedUp: 0,
      delivered: 0,
      returned: 0,
      salesQuantity: 0,
      salesTotal: 0,
      platformFees: 0,
      shippingFees: 0,
      packagingFees: 0,
      stationPickupFees: 0,
      stationDeliveryFees: 0,
      courierWages: 0,
    },
  };
}

export function readOnlineTrade(projection: WorldProjection): OnlineTradeState | undefined {
  return projection.onlineTrade;
}

export type OnlineSaleRecord = {
  readonly listingId: string;
  readonly sellerId: string;
  readonly asEnterpriseId?: string;
  readonly commodity: string;
  readonly quantity: number;
  readonly unitPrice: number;
  readonly total: number;
  readonly commission: number;
  readonly packagingFee: number;
  readonly shippingFee: number;
  readonly netProceeds: number;
  readonly transaction: AccountingTransaction;
};

export type OnlineOrderPlacedPayload = {
  readonly order: OnlineOrder;
  readonly transaction: AccountingTransaction;
};
export type OnlineOrderPickedUpPayload = {
  readonly orderId: string;
  readonly buyerId: string;
  readonly asEnterpriseId?: string;
  readonly commodity: string;
  readonly quantity: number;
  readonly at: number;
  readonly feeCents: number;
  readonly stationEnterpriseId?: string;
  readonly transaction?: AccountingTransaction;
};
export type OnlineDeliveryRequestedPayload = {
  readonly orderId: string;
  readonly buyerId: string;
  readonly asEnterpriseId?: string;
  readonly at: number;
  readonly destinationLocationId: string;
  readonly feeCents: number;
  readonly stationEnterpriseId: string;
  readonly transaction: AccountingTransaction;
};
export type OnlineDeliveryStartedPayload = {
  readonly orderId: string;
  readonly courierId: string;
  readonly at: number;
  readonly arrivesAt: number;
  readonly wageCents: number;
  readonly stationEnterpriseId: string;
};
export type OnlineDeliveryCompletedPayload = {
  readonly orderId: string;
  readonly buyerId: string;
  readonly asEnterpriseId?: string;
  readonly commodity: string;
  readonly quantity: number;
  readonly courierId: string;
  readonly at: number;
  readonly wageCents: number;
  readonly stationEnterpriseId?: string;
  readonly transaction?: AccountingTransaction;
  /** True when completed by a crowdsourced gig courier without pre-hiring at a station. */
  readonly gig?: true;
  readonly destinationLocationId?: string;
  readonly durationSeconds?: number;
  readonly energyCost?: number;
};
export type OnlineOrderReturnedPayload = {
  readonly orderId: string;
  readonly buyerId: string;
  readonly asEnterpriseId?: string;
  readonly commodity: string;
  readonly quantity: number;
  readonly at: number;
  readonly itemTotal: number;
  readonly returnShippingFee: number;
  readonly netRefund: number;
  readonly transaction: AccountingTransaction;
};
export type OnlineListingCreatedPayload = {
  readonly listing: OnlineListing;
};
export type OnlineListingWithdrawnPayload = {
  readonly listingId: string;
  readonly at: number;
  readonly returnedQuantity: number;
};
export type OnlineSalesSettledPayload = {
  readonly at: number;
  readonly sales: readonly OnlineSaleRecord[];
};
export type OnlineStationConfiguredPayload = {
  readonly station: OnlineStation;
};
export type OnlineCourierJoinedPayload = {
  readonly enterpriseId: string;
  readonly agentId: string;
  readonly at: number;
};
export type OnlineCourierDismissedPayload = {
  readonly enterpriseId: string;
  readonly agentId: string;
  readonly at: number;
};

export type OnlineTradeEventPayloadByType = {
  readonly OnlineOrderPlaced: OnlineOrderPlacedPayload;
  readonly OnlineOrderPickedUp: OnlineOrderPickedUpPayload;
  readonly OnlineDeliveryRequested: OnlineDeliveryRequestedPayload;
  readonly OnlineDeliveryStarted: OnlineDeliveryStartedPayload;
  readonly OnlineDeliveryCompleted: OnlineDeliveryCompletedPayload;
  readonly OnlineOrderReturned: OnlineOrderReturnedPayload;
  readonly OnlineListingCreated: OnlineListingCreatedPayload;
  readonly OnlineListingWithdrawn: OnlineListingWithdrawnPayload;
  readonly OnlineSalesSettled: OnlineSalesSettledPayload;
  readonly OnlineStationConfigured: OnlineStationConfiguredPayload;
  readonly OnlineCourierJoined: OnlineCourierJoinedPayload;
  readonly OnlineCourierDismissed: OnlineCourierDismissedPayload;
};

export type AgentOnlineTradePayload =
  | {
      readonly action: 'buy';
      readonly commodity: string;
      readonly quantity: number;
      readonly asEnterpriseId?: string;
    }
  | { readonly action: 'pickup'; readonly orderId: string }
  | { readonly action: 'request_delivery'; readonly orderId: string }
  | { readonly action: 'start_delivery'; readonly orderId: string }
  | { readonly action: 'complete_delivery'; readonly orderId: string }
  | { readonly action: 'gig_deliver'; readonly orderId: string }
  | { readonly action: 'return'; readonly orderId: string }
  | {
      readonly action: 'list';
      readonly commodity: string;
      readonly quantity: number;
      readonly unitPrice: number;
      readonly asEnterpriseId?: string;
    }
  | { readonly action: 'withdraw_listing'; readonly listingId: string }
  | {
      readonly action: 'set_pickup_fee' | 'set_delivery_fee' | 'post_courier_job';
      readonly enterpriseId: string;
      readonly amount: number;
    }
  | { readonly action: 'join_courier'; readonly enterpriseId: string }
  | {
      readonly action: 'dismiss_courier';
      readonly enterpriseId: string;
      readonly courierId: string;
    };

const positiveQuantity = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

export function assertAgentOnlineTradePayload(payload: unknown): AgentOnlineTradePayload {
  if (!isRecord(payload)) throw new Error('AgentOnlineTrade payload must be an object');
  const action = payload.action;
  const name = (key: string) => {
    const value = payload[key];
    if (typeof value !== 'string' || value.trim() === '')
      throw new Error(`AgentOnlineTrade ${String(action)} requires ${key}`);
    return value.trim();
  };
  if (action === 'buy') {
    if (!positiveQuantity(payload.quantity)) throw new Error('AgentOnlineTrade buy quantity');
    return {
      action,
      commodity: name('commodity'),
      quantity: payload.quantity,
      ...(payload.asEnterpriseId === undefined ? {} : { asEnterpriseId: name('asEnterpriseId') }),
    };
  }
  if (
    action === 'pickup' ||
    action === 'request_delivery' ||
    action === 'start_delivery' ||
    action === 'complete_delivery' ||
    action === 'gig_deliver' ||
    action === 'return'
  )
    return { action, orderId: name('orderId') };
  if (action === 'list') {
    if (!positiveQuantity(payload.quantity)) throw new Error('AgentOnlineTrade list quantity');
    if (!isCents(payload.unitPrice) || payload.unitPrice <= 0)
      throw new Error('AgentOnlineTrade list unitPrice must be positive cents');
    const asEnterpriseId =
      payload.asEnterpriseId === undefined ? undefined : name('asEnterpriseId');
    return {
      action,
      commodity: name('commodity'),
      quantity: payload.quantity,
      unitPrice: payload.unitPrice,
      ...(asEnterpriseId === undefined ? {} : { asEnterpriseId }),
    };
  }
  if (action === 'withdraw_listing') return { action, listingId: name('listingId') };
  if (
    action === 'set_pickup_fee' ||
    action === 'set_delivery_fee' ||
    action === 'post_courier_job'
  ) {
    if (!isCents(payload.amount) || payload.amount < 0)
      throw new Error(`AgentOnlineTrade ${action} amount must be non-negative cents`);
    if (action === 'post_courier_job' && payload.amount === 0)
      throw new Error('AgentOnlineTrade post_courier_job amount must be positive cents');
    return { action, enterpriseId: name('enterpriseId'), amount: payload.amount };
  }
  if (action === 'join_courier') return { action, enterpriseId: name('enterpriseId') };
  if (action === 'dismiss_courier')
    return {
      action,
      enterpriseId: name('enterpriseId'),
      courierId: name('courierId'),
    };
  throw new Error('AgentOnlineTrade action is unknown');
}

/** Shipping fee of one online parcel (cents) from the terms and the good's unit weight. */
export function onlineShippingFee(
  terms: OnlineTradeTerms,
  good: Pick<PortGoodTerms, 'unitWeightKg'>,
  quantity: number,
): number {
  return quoteParcelShipping({
    baseFeeCents: terms.deliveryBaseFeeCents,
    perKgFeeCents: terms.deliveryPerKgFeeCents,
    unitWeightKg: good.unitWeightKg,
    quantity,
  });
}

const travelSeconds = (projection: WorldProjection, from: string, to: string): number | undefined =>
  secondsOnFoot(projection, from)(to);

export type ActiveOnlineStation = {
  readonly enterprise: WorldEnterpriseState;
  readonly station: OnlineStation;
};

/** Active, configured parcel stations in stable enterprise-id order. */
export function activeOnlineStations(
  projection: WorldProjection,
  terms: OnlineTradeTerms,
): readonly ActiveOnlineStation[] {
  const state = projection.onlineTrade;
  if (state === undefined) return [];
  const out: ActiveOnlineStation[] = [];
  for (const enterpriseId of Object.keys(state.stations).sort()) {
    const enterprise = projection.enterprises[enterpriseId];
    const station = state.stations[enterpriseId];
    if (
      enterprise !== undefined &&
      station !== undefined &&
      enterprise.status === 'active' &&
      enterprise.industryTag === terms.stationIndustryTag
    )
      out.push({ enterprise, station });
  }
  return out;
}

export function nearestOnlineStation(
  projection: WorldProjection,
  terms: OnlineTradeTerms,
  fromLocationId: string | undefined,
): ActiveOnlineStation | undefined {
  const stations = activeOnlineStations(projection, terms);
  if (stations.length === 0) return undefined;
  let best: { station: ActiveOnlineStation; seconds: number } | undefined;
  for (const candidate of stations) {
    const place = candidate.enterprise.placeId;
    const seconds =
      fromLocationId === undefined || place === undefined
        ? Number.MAX_SAFE_INTEGER
        : (travelSeconds(projection, fromLocationId, place) ?? Number.MAX_SAFE_INTEGER);
    if (
      best === undefined ||
      seconds < best.seconds ||
      (seconds === best.seconds &&
        candidate.enterprise.enterpriseId < best.station.enterprise.enterpriseId)
    )
      best = { station: candidate, seconds };
  }
  return best?.station;
}

export type OnlineOrderPickupTerms = {
  readonly locationId: string;
  readonly feeCents: number;
  readonly stationEnterpriseId?: string;
};

/** Where and for how much this order can be picked up now (station fallback to county if closed). */
export function onlineOrderPickupTerms(
  projection: WorldProjection,
  terms: OnlineTradeTerms,
  order: OnlineOrder,
): OnlineOrderPickupTerms {
  const stationId = order.stationEnterpriseId;
  if (stationId !== undefined && order.stationPlaceId !== undefined) {
    const enterprise = projection.enterprises[stationId];
    const configured = projection.onlineTrade?.stations[stationId] !== undefined;
    const active =
      enterprise !== undefined &&
      enterprise.status === 'active' &&
      enterprise.industryTag === terms.stationIndustryTag &&
      configured;
    return parcelPickupTerms({
      countyPickupLocationId: terms.countyPickupLocationId,
      pickupFeeCents: order.pickupFeeCents,
      hub: {
        locationId: order.stationPlaceId,
        enterpriseId: stationId,
        active,
      },
    });
  }
  return parcelPickupTerms({
    countyPickupLocationId: terms.countyPickupLocationId,
    pickupFeeCents: order.pickupFeeCents,
  });
}

/** Active listings in stable listing-id order. */
export function activeOnlineListings(
  state: OnlineTradeState | undefined,
): readonly OnlineListing[] {
  if (state === undefined) return [];
  return Object.values(state.listings)
    .filter((listing) => listing.status === 'active' && listing.remaining > 0)
    .sort((a, b) => a.id.localeCompare(b.id, 'en'));
}

function addInventory(inventory: Inventory, commodity: string, quantity: number): Inventory {
  const nextQty = normalizeInventoryQuantity((inventory[commodity] ?? 0) + quantity);
  if (nextQty === 0) {
    if (!Object.hasOwn(inventory, commodity)) return inventory;
    const next = { ...inventory };
    delete next[commodity];
    return next;
  }
  return { ...inventory, [commodity]: nextQty };
}

function removeInventory(inventory: Inventory, commodity: string, quantity: number): Inventory {
  const held = inventory[commodity] ?? 0;
  if (held - quantity < -1e-9) throw new Error(`online-trade-insufficient-inventory:${commodity}`);
  const nextQty = normalizeInventoryQuantity(held - quantity);
  if (nextQty === 0) {
    const next = { ...inventory };
    delete next[commodity];
    return next;
  }
  return { ...inventory, [commodity]: nextQty };
}

function agentPartyAccount(agentId: string) {
  return economicAccount('agent', agentId);
}

function partyAccount(agentId: string, asEnterpriseId: string | undefined) {
  return asEnterpriseId === undefined
    ? agentPartyAccount(agentId)
    : economicAccount('enterprise', asEnterpriseId);
}

function enterpriseStation(
  projection: WorldProjection,
  terms: OnlineTradeTerms,
  enterpriseId: string,
  actorId: string,
): { readonly enterprise: WorldEnterpriseState; readonly error?: string } {
  const enterprise = projection.enterprises[enterpriseId];
  if (enterprise === undefined || !isEnterpriseOperational(enterprise))
    return { enterprise: enterprise as never, error: 'station enterprise is missing or closed' };
  if (enterprise.industryTag !== terms.stationIndustryTag)
    return { enterprise, error: 'enterprise is not a parcel station' };
  if (!enterpriseMayOperate(enterprise, actorId, 'trade'))
    return { enterprise, error: refusal('enterprise-not-yours-to-trade') };
  return { enterprise };
}

/**
 * The firm an order is for, while it is open: what comes of the order is its own. Once it has closed
 * the parcel is its buyer's.
 */
const firmOfOrder = (projection: WorldProjection, order: OnlineOrder) => {
  const firm =
    order.asEnterpriseId === undefined ? undefined : projection.enterprises[order.asEnterpriseId];
  return firm !== undefined && isEnterpriseOperational(firm) ? firm : undefined;
};
const forFirm = (firm: WorldEnterpriseState | undefined) =>
  firm === undefined ? {} : { asEnterpriseId: String(firm.enterpriseId) };

/** Whoever ordered it, and for a firm's order whoever may buy for the firm. */
const isTheirOrder = (projection: WorldProjection, order: OnlineOrder, actorId: string) => {
  const firm = firmOfOrder(projection, order);
  return (
    order.buyerId === actorId ||
    (firm !== undefined && enterpriseMayOperate(firm, actorId, 'import'))
  );
};

/** The projection with money and goods moved for whom an order is: a firm, else the buyer. */
function withOrderParty(
  projection: WorldProjection,
  party: { readonly buyerId: string; readonly asEnterpriseId?: string },
  change: { readonly cents: number; readonly commodity?: string; readonly quantity?: number },
): WorldProjection {
  const { cents, commodity, quantity = 0 } = change;
  const moved = <T extends { readonly balance: number; readonly inventory: Inventory }>(
    one: T,
  ) => ({
    ...one,
    balance: one.balance + cents,
    ...(commodity === undefined
      ? {}
      : {
          inventory:
            quantity < 0
              ? removeInventory(one.inventory, commodity, -quantity)
              : addInventory(one.inventory, commodity, quantity),
        }),
  });
  if (party.asEnterpriseId === undefined) {
    const buyer = projection.agents[party.buyerId];
    if (buyer === undefined) throw new Error('online-order-buyer-missing');
    return { ...projection, agents: { ...projection.agents, [party.buyerId]: moved(buyer) } };
  }
  const firm = projection.enterprises[party.asEnterpriseId];
  if (firm === undefined) throw new Error('online-order-firm-missing');
  return {
    ...projection,
    enterprises: {
      ...projection.enterprises,
      [party.asEnterpriseId]: {
        ...applyEnterpriseCommerceCash(firm, cents, 'purchase'),
        inventory: moved(firm).inventory,
      },
    },
  };
}

/** The station's till after a fee it took, or a wage it paid. */
function withFee(
  enterprises: WorldProjection['enterprises'],
  stationId: string | undefined,
  cents: number,
): WorldProjection['enterprises'] {
  const station = stationId === undefined ? undefined : enterprises[stationId];
  return stationId === undefined || station === undefined || cents === 0
    ? enterprises
    : {
        ...enterprises,
        [stationId]: applyEnterpriseCommerceCash(station, cents, cents > 0 ? 'sale' : 'running'),
      };
}

export function handleAgentOnlineTradeCommand(input: {
  readonly command: CommandEnvelope<'AgentOnlineTrade', unknown>;
  readonly projection: WorldProjection;
  readonly terms?: OnlineTradeTerms;
  readonly port?: OutsidePort;
  readonly nextSequence: number;
}): WorldEvent[] {
  const reject = (reason: RefusalReason) => rejectCommand(input, 'AgentOnlineTrade', reason);
  if (input.terms === undefined) return reject('online trade is not enabled in this town');
  const terms = input.terms;
  const port = input.port;
  if (port === undefined) return reject('online trade requires outside-port terms');
  const actorId = input.command.actorId;
  if (actorId === undefined) return reject('AgentOnlineTrade requires an actorId');
  const agent = input.projection.agents[actorId];
  if (agent === undefined) return reject(`unknown agent: ${actorId}`);

  let parsed: AgentOnlineTradePayload;
  try {
    parsed = assertAgentOnlineTradePayload(input.command.payload);
  } catch (error) {
    return reject(reasonOfError(error));
  }
  const now = input.projection.clock.now;
  const state = input.projection.onlineTrade ?? emptyOnlineTradeState();
  const event = <T extends keyof OnlineTradeEventPayloadByType>(
    type: T,
    payload: OnlineTradeEventPayloadByType[T],
  ): WorldEvent =>
    createEventEnvelope({
      id: `${input.command.id}:event:0`,
      simulationId: input.command.simulationId,
      commandId: input.command.id,
      type: type as never,
      occurredAt: now,
      sequence: input.nextSequence,
      payload: payload as never,
    });

  if (parsed.action === 'buy') {
    const good = portGoodOf(port.terms, parsed.commodity);
    const quote = portQuote(port, parsed.commodity, 'import', now);
    if (good === undefined || quote === undefined)
      return reject(refusal('port-does-not-trade', { commodity: parsed.commodity }));
    if (parsed.quantity > quote.remaining + 1e-9)
      return reject(
        refusal('port-depth', { commodity: parsed.commodity, remaining: quote.remaining }),
      );
    const { unitPrice } = quote;
    if (!(unitPrice > 0)) return reject(`no price for ${parsed.commodity}`);
    const itemTotal = roundCents(unitPrice * parsed.quantity);
    const shippingFee = onlineShippingFee(terms, good, parsed.quantity);
    const totalPaid = roundCents(itemTotal + shippingFee);
    const firm =
      parsed.asEnterpriseId === undefined
        ? undefined
        : input.projection.enterprises[parsed.asEnterpriseId];
    if (parsed.asEnterpriseId !== undefined) {
      if (firm === undefined || !isEnterpriseOperational(firm))
        return reject(refusal('enterprise-closed'));
      if (!enterpriseMayOperate(firm, actorId, 'import'))
        return reject(refusal('enterprise-not-yours-to-trade'));
    }
    const { balance } = firm ?? agent;
    if (balance < totalPaid)
      return reject(
        refusal('balance-short', { requiredCents: totalPaid, availableCents: balance }),
      );
    const orderId = `online-order-${state.orderCount + 1}`;
    const fromLocation = agent.locationId ?? agent.residenceLocationId ?? undefined;
    const nearest = nearestOnlineStation(input.projection, terms, fromLocation ?? undefined);
    const stationPlace = nearest?.enterprise.placeId;
    const station =
      nearest !== undefined && stationPlace !== undefined
        ? { station: nearest, stationPlace }
        : undefined;
    const order: OnlineOrder = {
      id: orderId,
      buyerId: actorId,
      ...forFirm(firm),
      commodity: parsed.commodity,
      quantity: parsed.quantity,
      unitPrice,
      itemTotal,
      shippingFee,
      totalPaid,
      orderedAt: now,
      gateAt: now + terms.deliveryDays * DAY_MS,
      returnWindowMs: terms.returnWindowMs,
      returnShippingFeeCents: terms.returnShippingFeeCents,
      pickupLocationId: station === undefined ? terms.countyPickupLocationId : station.stationPlace,
      ...(station === undefined
        ? {}
        : {
            stationEnterpriseId: station.station.enterprise.enterpriseId,
            stationPlaceId: station.stationPlace,
          }),
      pickupFeeCents: station === undefined ? 0 : station.station.station.pickupFeeCents,
      deliveryFeeCents: station === undefined ? 0 : station.station.station.deliveryFeeCents,
      status: 'in-transit',
    };
    const entries = [
      { account: partyAccount(actorId, parsed.asEnterpriseId), amount: -totalPaid },
      { account: economicAccount('external', 'online-shop'), amount: itemTotal },
      ...(shippingFee > 0
        ? [{ account: economicAccount('external', 'online-delivery'), amount: shippingFee }]
        : []),
    ];
    const transaction = createAccountingTransaction({
      transactionId: `${input.command.id}:online-purchase`,
      reason: 'online-purchase',
      entries,
    });
    return [event('OnlineOrderPlaced', { order, transaction })];
  }

  if (parsed.action === 'pickup') {
    const order = state.orders[parsed.orderId];
    if (order === undefined) return reject(refusal('unknown-online-order'));
    if (!isTheirOrder(input.projection, order, actorId))
      return reject(refusal('only the buyer may pick up this order'));
    const firm = firmOfOrder(input.projection, order);
    if (order.status !== 'ready') return reject(refusal('online-order-not-ready'));
    if (order.delivery !== undefined) return reject('order already has a delivery request');
    const pickup = onlineOrderPickupTerms(input.projection, terms, order);
    if (agent.locationId !== pickup.locationId)
      return reject(refusal('online-order-waits-at', { placeId: pickup.locationId }));
    const busy = projectionBusyReason(input.projection, actorId, pickup.locationId, now);
    if (busy !== undefined) return reject(busy);
    const { balance } = firm ?? agent;
    if (balance < pickup.feeCents)
      return reject(
        refusal('balance-short', { requiredCents: pickup.feeCents, availableCents: balance }),
      );
    const transaction =
      pickup.feeCents > 0 && pickup.stationEnterpriseId !== undefined
        ? createMoneyTransfer({
            transactionId: `${input.command.id}:online-pickup-fee`,
            reason: 'online-station-pickup-fee',
            from: partyAccount(actorId, firm?.enterpriseId),
            to: economicAccount('enterprise', pickup.stationEnterpriseId),
            amount: pickup.feeCents,
          })
        : undefined;
    return [
      event('OnlineOrderPickedUp', {
        orderId: order.id,
        buyerId: firm === undefined ? actorId : order.buyerId,
        ...forFirm(firm),
        commodity: order.commodity,
        quantity: order.quantity,
        at: now,
        feeCents: pickup.feeCents,
        ...(pickup.stationEnterpriseId === undefined
          ? {}
          : { stationEnterpriseId: pickup.stationEnterpriseId }),
        ...(transaction === undefined ? {} : { transaction }),
      }),
    ];
  }

  if (parsed.action === 'request_delivery') {
    const order = state.orders[parsed.orderId];
    if (order === undefined) return reject(refusal('unknown-online-order'));
    if (order.buyerId !== actorId) return reject(refusal('only the buyer may request delivery'));
    const firm = firmOfOrder(input.projection, order);
    if (order.stationEnterpriseId === undefined || order.stationPlaceId === undefined)
      return reject('this order has no parcel station; pick it up at the county pickup place');
    if (order.status !== 'ready') return reject(refusal('online-order-not-ready'));
    if (order.delivery !== undefined) return reject('delivery already requested for this order');
    const stationEnterprise = input.projection.enterprises[order.stationEnterpriseId];
    if (
      stationEnterprise === undefined ||
      stationEnterprise.status !== 'active' ||
      stationEnterprise.industryTag !== terms.stationIndustryTag ||
      state.stations[order.stationEnterpriseId] === undefined
    )
      return reject('parcel station is not active');
    const { balance } = firm ?? agent;
    if (balance < order.deliveryFeeCents)
      return reject(
        refusal('balance-short', {
          requiredCents: order.deliveryFeeCents,
          availableCents: balance,
        }),
      );
    const destinationLocationId = agent.locationId ?? agent.residenceLocationId;
    if (destinationLocationId === null || destinationLocationId === undefined)
      return reject('buyer has no delivery location');
    const transaction =
      order.deliveryFeeCents > 0
        ? createMoneyTransfer({
            transactionId: `${input.command.id}:online-delivery-fee`,
            reason: 'online-station-delivery-fee',
            from: partyAccount(actorId, firm?.enterpriseId),
            to: economicAccount('enterprise', order.stationEnterpriseId),
            amount: order.deliveryFeeCents,
          })
        : undefined;
    if (transaction === undefined) return reject('delivery fee is zero; pick it up at the station');
    return [
      event('OnlineDeliveryRequested', {
        orderId: order.id,
        buyerId: actorId,
        ...forFirm(firm),
        at: now,
        destinationLocationId,
        feeCents: order.deliveryFeeCents,
        stationEnterpriseId: order.stationEnterpriseId,
        transaction,
      }),
    ];
  }

  if (parsed.action === 'start_delivery') {
    const order = state.orders[parsed.orderId];
    if (order === undefined) return reject(refusal('unknown-online-order'));
    const delivery = order.delivery;
    if (delivery === undefined) return reject(refusal('no delivery requested for this order'));
    if (delivery.status !== 'requested') return reject(`delivery is already ${delivery.status}`);
    if (order.status !== 'ready') return reject(refusal('online-order-not-ready'));
    if (order.stationEnterpriseId === undefined || order.stationPlaceId === undefined)
      return reject('order has no station');
    const stationEnterprise = input.projection.enterprises[order.stationEnterpriseId];
    if (
      stationEnterprise === undefined ||
      !isEnterpriseOperational(stationEnterprise) ||
      stationEnterprise.industryTag !== terms.stationIndustryTag
    )
      return reject('station enterprise is missing or closed');
    const station = state.stations[order.stationEnterpriseId];
    if (station === undefined) return reject('parcel station is not configured');
    const isOwner = stationEnterprise.ownerAgentId === actorId;
    const couriers = state.couriers[order.stationEnterpriseId] ?? [];
    if (!isOwner && !couriers.includes(actorId))
      return reject(refusal('only the station owner or one of its couriers may deliver'));
    const busy = projectionBusyReason(input.projection, actorId, order.stationPlaceId, now);
    if (busy !== undefined) return reject(busy);
    const seconds = travelSeconds(
      input.projection,
      order.stationPlaceId,
      delivery.destinationLocationId,
    );
    if (seconds === undefined) return reject(refusal('no route to delivery destination'));
    const wageCents = isOwner ? 0 : station.courierPieceWageCents;
    if (wageCents > 0 && stationEnterprise.balance < wageCents)
      return reject(
        refusal('balance-short', {
          requiredCents: wageCents,
          availableCents: stationEnterprise.balance,
        }),
      );
    return [
      event('OnlineDeliveryStarted', {
        orderId: order.id,
        courierId: actorId,
        at: now,
        arrivesAt: parcelDeliveryArrivalAt(now, seconds),
        wageCents,
        stationEnterpriseId: order.stationEnterpriseId,
      }),
    ];
  }

  if (parsed.action === 'complete_delivery') {
    const order = state.orders[parsed.orderId];
    if (order === undefined) return reject(refusal('unknown-online-order'));
    const delivery = order.delivery;
    if (delivery === undefined || delivery.status !== 'in-transit')
      return reject(refusal('delivery is not in transit'));
    if (delivery.courierId !== actorId)
      return reject(refusal('only the assigned courier may complete it'));
    if (delivery.arrivesAt !== undefined && now < delivery.arrivesAt)
      return reject(refusal('delivery-not-arrived', { arrivesAt: delivery.arrivesAt }));
    if (order.stationEnterpriseId === undefined) return reject('order has no station');
    const stationEnterprise = input.projection.enterprises[order.stationEnterpriseId];
    if (stationEnterprise === undefined || stationEnterprise.status !== 'active')
      return reject(refusal('parcel station is closed'));
    const busy = projectionBusyReason(
      input.projection,
      actorId,
      delivery.destinationLocationId,
      now,
    );
    if (busy !== undefined) return reject(busy);
    const wageCents = delivery.wageCents ?? 0;
    if (wageCents > 0 && stationEnterprise.balance < wageCents)
      return reject(
        refusal('balance-short', {
          requiredCents: wageCents,
          availableCents: stationEnterprise.balance,
        }),
      );
    const transaction =
      wageCents > 0
        ? createMoneyTransfer({
            transactionId: `${input.command.id}:online-courier-wage`,
            reason: 'online-courier-wage',
            from: economicAccount('enterprise', order.stationEnterpriseId),
            to: agentPartyAccount(actorId),
            amount: wageCents,
          })
        : undefined;
    return [
      event('OnlineDeliveryCompleted', {
        orderId: order.id,
        buyerId: order.buyerId,
        ...forFirm(firmOfOrder(input.projection, order)),
        commodity: order.commodity,
        quantity: order.quantity,
        courierId: actorId,
        at: now,
        wageCents,
        stationEnterpriseId: order.stationEnterpriseId,
        ...(transaction === undefined ? {} : { transaction }),
      }),
    ];
  }

  if (parsed.action === 'gig_deliver') {
    const order = state.orders[parsed.orderId];
    if (order === undefined) return reject(refusal('unknown-online-order'));
    if (order.buyerId === actorId)
      return reject(
        refusal('only another resident may gig-deliver; buyer should call online_pickup'),
      );
    if (order.status !== 'ready') return reject(refusal('online-order-not-ready'));
    if (order.delivery?.status === 'delivered') return reject('delivery is already delivered');
    if (input.projection.transitByAgent?.[actorId] !== undefined)
      return reject(refusal('resident is in transit'));
    const busy = input.projection.activityTimeByAgent[actorId];
    if (busy !== undefined && busy.availableAt > now)
      return reject(refusal('resident is busy with an activity'));
    if (isAgentOnOutwork(input.projection, actorId))
      return reject(refusal('resident is on outwork'));
    if (agent.locationId === null) return reject('courier has no location in town');
    const buyer = input.projection.agents[order.buyerId];
    if (buyer === undefined) return reject(refusal('order buyer is not in town'));
    const pickup = onlineOrderPickupTerms(input.projection, terms, order);
    const destinationLocationId =
      order.delivery?.destinationLocationId ??
      buyer.locationId ??
      buyer.residenceLocationId ??
      pickup.locationId;
    const leg1 =
      agent.locationId === pickup.locationId
        ? 0
        : travelSeconds(input.projection, agent.locationId, pickup.locationId);
    const leg2 =
      pickup.locationId === destinationLocationId
        ? 0
        : travelSeconds(input.projection, pickup.locationId, destinationLocationId);
    if (leg1 === undefined || leg2 === undefined)
      return reject(refusal('no route to delivery destination'));
    const totalSeconds = leg1 + leg2;
    const durationSeconds = Math.max(60, Math.round(totalSeconds));
    const energyCost = Math.min(12, Math.max(1, Math.round(totalSeconds / 180)));
    const stationEnterprise =
      pickup.stationEnterpriseId === undefined
        ? undefined
        : input.projection.enterprises[pickup.stationEnterpriseId];
    const station =
      pickup.stationEnterpriseId === undefined
        ? undefined
        : state.stations[pickup.stationEnterpriseId];
    const activeStation =
      stationEnterprise !== undefined &&
      station !== undefined &&
      stationEnterprise.status === 'active' &&
      stationEnterprise.industryTag === terms.stationIndustryTag;
    const preferredWage = !activeStation
      ? 0
      : station.courierPieceWageCents > 0
        ? station.courierPieceWageCents
        : (order.delivery?.feeCents ?? 0);
    const wageCents =
      activeStation && preferredWage > 0
        ? Math.max(0, Math.min(preferredWage, stationEnterprise.balance))
        : 0;
    const transaction =
      wageCents > 0 && pickup.stationEnterpriseId !== undefined
        ? createMoneyTransfer({
            transactionId: `${input.command.id}:online-gig-courier-wage`,
            reason: 'online-courier-wage',
            from: economicAccount('enterprise', pickup.stationEnterpriseId),
            to: agentPartyAccount(actorId),
            amount: wageCents,
          })
        : undefined;
    return [
      event('OnlineDeliveryCompleted', {
        orderId: order.id,
        buyerId: order.buyerId,
        ...forFirm(firmOfOrder(input.projection, order)),
        commodity: order.commodity,
        quantity: order.quantity,
        courierId: actorId,
        at: now,
        wageCents,
        ...(pickup.stationEnterpriseId === undefined
          ? {}
          : { stationEnterpriseId: pickup.stationEnterpriseId }),
        ...(transaction === undefined ? {} : { transaction }),
        gig: true,
        destinationLocationId,
        durationSeconds,
        energyCost,
      }),
    ];
  }

  if (parsed.action === 'return') {
    const order = state.orders[parsed.orderId];
    if (order === undefined) return reject(refusal('unknown-online-order'));
    if (order.buyerId !== actorId) return reject(refusal('only the buyer may return this order'));
    const phase = order.status;
    if (phase !== 'picked-up' && phase !== 'delivered')
      return reject(refusal('online-order-not-returnable'));
    if (order.returnUntil === undefined || now > order.returnUntil)
      return reject(refusal('return window has passed'));
    const firm = firmOfOrder(input.projection, order);
    if (((firm ?? agent).inventory[order.commodity] ?? 0) + 1e-9 < order.quantity)
      return reject(refusal('online-order-not-returnable'));
    if (order.itemTotal <= order.returnShippingFeeCents)
      return reject(refusal('return shipping fee is not less than the item refund'));
    const netRefund = roundCents(order.itemTotal - order.returnShippingFeeCents);
    const entries = [
      { account: economicAccount('external', 'online-shop'), amount: -order.itemTotal },
      { account: partyAccount(actorId, firm?.enterpriseId), amount: netRefund },
      ...(order.returnShippingFeeCents > 0
        ? [
            {
              account: economicAccount('external', 'online-delivery'),
              amount: order.returnShippingFeeCents,
            },
          ]
        : []),
    ];
    const transaction = createAccountingTransaction({
      transactionId: `${input.command.id}:online-return`,
      reason: 'online-return',
      entries,
    });
    return [
      event('OnlineOrderReturned', {
        orderId: order.id,
        buyerId: actorId,
        ...forFirm(firm),
        commodity: order.commodity,
        quantity: order.quantity,
        at: now,
        itemTotal: order.itemTotal,
        returnShippingFee: order.returnShippingFeeCents,
        netRefund,
        transaction,
      }),
    ];
  }

  if (parsed.action === 'list' || parsed.action === 'withdraw_listing') {
    const listingState = state;
    if (parsed.action === 'list') {
      const sellerEnterprise =
        parsed.asEnterpriseId === undefined
          ? undefined
          : input.projection.enterprises[parsed.asEnterpriseId];
      if (parsed.asEnterpriseId !== undefined) {
        if (sellerEnterprise === undefined || !isEnterpriseOperational(sellerEnterprise))
          return reject(refusal('enterprise-closed'));
        if (!enterpriseMayOperate(sellerEnterprise, actorId, 'trade'))
          return reject(refusal('enterprise-not-yours-to-trade'));
      }
      if (portGoodOf(port.terms, parsed.commodity) === undefined)
        return reject(refusal('port-does-not-trade', { commodity: parsed.commodity }));
      const inventory = sellerEnterprise?.inventory ?? agent.inventory;
      if ((inventory[parsed.commodity] ?? 0) + 1e-9 < parsed.quantity)
        return reject(refusal('stock-short', { commodity: parsed.commodity }));
      const listing: OnlineListing = {
        id: `online-listing-${listingState.listingCount + 1}`,
        sellerId: actorId,
        ...(parsed.asEnterpriseId === undefined ? {} : { asEnterpriseId: parsed.asEnterpriseId }),
        commodity: parsed.commodity,
        quantity: parsed.quantity,
        remaining: parsed.quantity,
        unitPrice: parsed.unitPrice,
        createdAt: now,
        status: 'active',
      };
      return [event('OnlineListingCreated', { listing })];
    }
    const listing = listingState.listings[parsed.listingId];
    if (listing === undefined) return reject(refusal('unknown-online-listing'));
    if (listing.sellerId !== actorId) return reject('only the seller may withdraw this listing');
    if (listing.asEnterpriseId !== undefined) {
      const enterprise = input.projection.enterprises[listing.asEnterpriseId];
      if (
        enterprise === undefined ||
        enterprise.status !== 'active' ||
        enterprise.ownerAgentId !== actorId
      )
        return reject('only the seller enterprise may withdraw this listing');
    }
    if (listing.status !== 'active' || listing.remaining <= 0)
      return reject(`listing is not active: ${listing.status}`);
    return [
      event('OnlineListingWithdrawn', {
        listingId: listing.id,
        at: now,
        returnedQuantity: listing.remaining,
      }),
    ];
  }

  if (
    parsed.action === 'set_pickup_fee' ||
    parsed.action === 'set_delivery_fee' ||
    parsed.action === 'post_courier_job'
  ) {
    const checked = enterpriseStation(input.projection, terms, parsed.enterpriseId, actorId);
    if (checked.error !== undefined) return reject(checked.error);
    const existing = state.stations[parsed.enterpriseId];
    const base: OnlineStation = existing ?? {
      enterpriseId: parsed.enterpriseId,
      pickupFeeCents: 0,
      deliveryFeeCents: 0,
      courierPieceWageCents: 0,
      courierOpenSlots: 0,
      updatedAt: now,
    };
    const couriers = state.couriers[parsed.enterpriseId] ?? [];
    const next: OnlineStation =
      parsed.action === 'set_pickup_fee'
        ? { ...base, pickupFeeCents: parsed.amount, updatedAt: now }
        : parsed.action === 'set_delivery_fee'
          ? { ...base, deliveryFeeCents: parsed.amount, updatedAt: now }
          : {
              ...base,
              courierPieceWageCents: parsed.amount,
              courierOpenSlots: Math.max(
                1,
                (enterpriseWorkRoom(input.projection, checked.enterprise) ?? Infinity) -
                  couriers.length,
              ),
              updatedAt: now,
            };
    return [event('OnlineStationConfigured', { station: next })];
  }

  if (parsed.action === 'join_courier') {
    const enterprise = input.projection.enterprises[parsed.enterpriseId];
    if (enterprise === undefined || !isEnterpriseOperational(enterprise))
      return reject('station enterprise is missing or closed');
    if (enterprise.industryTag !== terms.stationIndustryTag)
      return reject('enterprise is not a parcel station');
    if (enterprise.ownerAgentId === actorId) return reject('station owner cannot be courier');
    const station = state.stations[parsed.enterpriseId];
    if (station === undefined || station.courierOpenSlots <= 0)
      return reject('station is not hiring couriers');
    const couriers = state.couriers[parsed.enterpriseId] ?? [];
    if (couriers.includes(actorId)) return reject('already a courier at this station');
    if (couriers.length >= station.courierOpenSlots) return reject('courier slots are full');
    return [
      event('OnlineCourierJoined', {
        enterpriseId: parsed.enterpriseId,
        agentId: actorId,
        at: now,
      }),
    ];
  }

  if (parsed.action === 'dismiss_courier') {
    const checked = enterpriseStation(input.projection, terms, parsed.enterpriseId, actorId);
    if (checked.error !== undefined) return reject(checked.error);
    if (checked.enterprise.ownerAgentId !== actorId)
      return reject('only the station owner may dismiss a courier');
    const couriers = state.couriers[parsed.enterpriseId] ?? [];
    if (!couriers.includes(parsed.courierId)) return reject('not a courier at this station');
    return [
      event('OnlineCourierDismissed', {
        enterpriseId: parsed.enterpriseId,
        agentId: parsed.courierId,
        at: now,
      }),
    ];
  }

  return reject('unknown online trade action');
}

function projectionBusyReason(
  projection: WorldProjection,
  actorId: string,
  locationId: string,
  at: number,
): string | undefined {
  if (projection.transitByAgent?.[actorId] !== undefined) return refusal('resident is in transit');
  const busy = projection.activityTimeByAgent[actorId];
  if (busy !== undefined && busy.availableAt > at)
    return refusal('resident is busy with an activity');
  const agent = projection.agents[actorId];
  if (agent === undefined) return `unknown agent: ${actorId}`;
  if (agent.locationId !== locationId) return `must be at ${locationId}`;
  return undefined;
}

/**
 * One daily sale settlement at `at`: active listings whose asking price is no higher than the
 * outside's export willingness sell up to the remaining daily export depth, in listing-id order.
 * Listings whose proceeds after commission, packaging and shipping are not positive do not sell.
 */
export function decideOnlineSalesAt(input: {
  readonly state: OnlineTradeState;
  readonly terms: OnlineTradeTerms;
  readonly port: OutsidePort;
  readonly at: number;
}): readonly OnlineSaleRecord[] {
  let { port } = input;
  const sales: OnlineSaleRecord[] = [];
  for (const listing of activeOnlineListings(input.state)) {
    const good = portGoodOf(port.terms, listing.commodity);
    const quote = portQuote(port, listing.commodity, 'export', input.at);
    if (good === undefined || quote === undefined) continue;
    if (listing.unitPrice > quote.unitPrice + 1e-9) continue;
    const quantity = Math.min(listing.remaining, quote.remaining);
    if (!(quantity > 1e-9)) continue;
    const total = roundCents(listing.unitPrice * quantity);
    const commission = roundCents((total * input.terms.platformFeeBps) / 10_000);
    const packagingFee = input.terms.packagingFeeCents;
    const shippingFee = onlineShippingFee(input.terms, good, quantity);
    const netProceeds = roundCents(total - commission - packagingFee - shippingFee);
    if (netProceeds <= 0) continue;
    const seller = partyAccount(listing.sellerId, listing.asEnterpriseId);
    const entries = [
      { account: seller, amount: netProceeds },
      { account: economicAccount('external', 'online-buyers'), amount: -total },
      ...(commission > 0
        ? [{ account: economicAccount('external', 'online-platform'), amount: commission }]
        : []),
      ...(shippingFee > 0
        ? [{ account: economicAccount('external', 'online-delivery'), amount: shippingFee }]
        : []),
      ...(packagingFee > 0
        ? [{ account: economicAccount('external', 'online-packaging'), amount: packagingFee }]
        : []),
    ];
    const transaction = createAccountingTransaction({
      transactionId: `online-sale:${listing.id}:${input.at}`,
      reason: 'online-sale',
      entries,
    });
    sales.push({
      listingId: listing.id,
      sellerId: listing.sellerId,
      ...(listing.asEnterpriseId === undefined ? {} : { asEnterpriseId: listing.asEnterpriseId }),
      commodity: listing.commodity,
      quantity,
      unitPrice: listing.unitPrice,
      total,
      commission,
      packagingFee,
      shippingFee,
      netProceeds,
      transaction,
    });
    const trade = {
      commodity: listing.commodity,
      direction: 'export' as const,
      quantity,
      at: input.at,
    };
    port = { ...port, book: withPortTrade(port.book, trade) };
  }
  return sales;
}

/** Apply one committed online-trade event; undefined for every other event type. */
export function applyOnlineTradeEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  switch (event.type) {
    case 'OnlineOrderPlaced': {
      const { order, transaction } = event.payload;
      const state = projection.onlineTrade ?? emptyOnlineTradeState();
      const delta = calculateCirculatingMoneyDelta(transaction);
      if (delta !== -order.totalPaid) throw new Error('online-order-money');
      const paid = withFreight(withOrderParty(projection, order, { cents: -order.totalPaid }), {
        id: order.id,
        goods: order.commodity,
        quantity: order.quantity,
        for: { kind: 'online-order', id: order.id },
        from: trafficOf(projection)?.terms.gate ?? '',
        to: order.pickupLocationId,
        orderedAt: order.orderedAt,
        readyAt: order.gateAt,
      });
      return {
        ...paid,
        moneySupply: projection.moneySupply + delta,
        onlineTrade: {
          ...state,
          orderCount: state.orderCount + 1,
          orders: { ...state.orders, [order.id]: order },
          totals: { ...state.totals, orders: state.totals.orders + 1 },
        },
      };
    }
    case 'OnlineOrderPickedUp': {
      const p = event.payload;
      const state = projection.onlineTrade;
      const order = state?.orders[p.orderId];
      if (state === undefined || order === undefined) throw new Error('online-pickup-missing');
      const enterprise =
        p.stationEnterpriseId === undefined
          ? undefined
          : projection.enterprises[p.stationEnterpriseId];
      if (p.feeCents > 0 && (p.transaction === undefined || enterprise === undefined))
        throw new Error('online-pickup-fee-missing');
      if (p.transaction !== undefined) {
        if (calculateCirculatingMoneyDelta(p.transaction) !== 0)
          throw new Error('online-pickup-transfer');
      }
      const received = withOrderParty(projection, p, {
        cents: -p.feeCents,
        commodity: p.commodity,
        quantity: p.quantity,
      });
      return {
        ...received,
        enterprises: withFee(received.enterprises, p.stationEnterpriseId, p.feeCents),
        moneySupply: projection.moneySupply,
        onlineTrade: {
          ...state,
          orders: {
            ...state.orders,
            [order.id]: {
              ...order,
              status: 'picked-up',
              pickedUpAt: p.at,
              returnUntil: p.at + order.returnWindowMs,
            },
          },
          totals: {
            ...state.totals,
            pickedUp: state.totals.pickedUp + 1,
            stationPickupFees: state.totals.stationPickupFees + p.feeCents,
          },
        },
      };
    }
    case 'OnlineDeliveryRequested': {
      const p = event.payload;
      const state = projection.onlineTrade;
      const order = state?.orders[p.orderId];
      const enterprise = projection.enterprises[p.stationEnterpriseId];
      if (state === undefined || order === undefined || enterprise === undefined)
        throw new Error('online-delivery-request-missing');
      if (calculateCirculatingMoneyDelta(p.transaction) !== 0)
        throw new Error('online-delivery-fee-transfer');
      const paid = withOrderParty(projection, p, { cents: -p.feeCents });
      return {
        ...paid,
        enterprises: withFee(paid.enterprises, p.stationEnterpriseId, p.feeCents),
        moneySupply: projection.moneySupply,
        onlineTrade: {
          ...state,
          orders: {
            ...state.orders,
            [order.id]: {
              ...order,
              delivery: {
                requestedAt: p.at,
                destinationLocationId: p.destinationLocationId,
                feeCents: p.feeCents,
                status: 'requested',
              },
            },
          },
          totals: {
            ...state.totals,
            stationDeliveryFees: state.totals.stationDeliveryFees + p.feeCents,
          },
        },
      };
    }
    case 'OnlineDeliveryStarted': {
      const p = event.payload;
      const state = projection.onlineTrade;
      const order = state?.orders[p.orderId];
      if (state === undefined || order === undefined || order.delivery === undefined)
        throw new Error('online-delivery-start-missing');
      return withLoad(
        {
          ...projection,
          onlineTrade: {
            ...state,
            orders: {
              ...state.orders,
              [order.id]: {
                ...order,
                delivery: {
                  ...order.delivery,
                  status: 'in-transit',
                  courierId: p.courierId,
                  startedAt: p.at,
                  arrivesAt: p.arrivesAt,
                  wageCents: p.wageCents,
                },
              },
            },
          },
        },
        {
          from: order.pickupLocationId,
          to: order.delivery.destinationLocationId,
          goods: order.commodity,
          of: p.courierId,
          courier: true,
        },
      );
    }
    case 'OnlineDeliveryCompleted': {
      const p = event.payload;
      const state = projection.onlineTrade;
      const order = state?.orders[p.orderId];
      const courier = projection.agents[p.courierId];
      const enterprise =
        p.stationEnterpriseId === undefined
          ? undefined
          : projection.enterprises[p.stationEnterpriseId];
      if (state === undefined || order === undefined || courier === undefined)
        throw new Error('online-delivery-complete-missing');
      if (p.gig !== true && (order.delivery === undefined || enterprise === undefined))
        throw new Error('online-delivery-complete-missing');
      if (p.wageCents > 0 && (enterprise === undefined || p.transaction === undefined))
        throw new Error('online-delivery-complete-missing');
      if (p.transaction !== undefined) {
        if (calculateCirculatingMoneyDelta(p.transaction) !== 0)
          throw new Error('online-courier-wage-transfer');
      }
      const nextDelivery: ParcelDeliveryTask =
        order.delivery !== undefined
          ? {
              ...order.delivery,
              status: 'delivered',
              courierId: p.courierId,
              wageCents: p.wageCents,
              completedAt: p.at,
            }
          : {
              requestedAt: p.at,
              destinationLocationId: p.destinationLocationId ?? order.pickupLocationId,
              feeCents: p.wageCents,
              status: 'delivered',
              courierId: p.courierId,
              startedAt: p.at,
              arrivesAt: p.at,
              completedAt: p.at,
              wageCents: p.wageCents,
            };
      const activityTimeByAgent =
        p.gig === true && p.durationSeconds !== undefined
          ? {
              ...projection.activityTimeByAgent,
              [p.courierId]: {
                agentId: p.courierId as never,
                activity: 'travel' as const,
                commandType: 'AgentOnlineTrade' as const,
                policyVersion: 'exclusive-agent-activity-time-v2' as const,
                settlementTiming: 'effects-at-commit' as const,
                startedAt: p.at,
                durationSeconds: p.durationSeconds,
                availableAt: p.at + p.durationSeconds * 1000,
                committedAt: p.at,
              },
            }
          : projection.activityTimeByAgent;
      const nextCourier = {
        ...courier,
        balance: courier.balance + p.wageCents,
        ...(p.gig === true && p.destinationLocationId !== undefined
          ? { locationId: asLocationId(p.destinationLocationId) }
          : {}),
        ...(p.gig === true && p.energyCost !== undefined
          ? {
              physiology: {
                ...courier.physiology,
                energy: Math.max(0, courier.physiology.energy - p.energyCost),
              },
            }
          : {}),
      };
      const received = withOrderParty(
        withLoad(
          { ...projection, agents: { ...projection.agents, [p.courierId]: nextCourier } },
          // Whoever is hired by the piece takes it there on the spot.
          p.gig === true
            ? {
                from: order.pickupLocationId,
                to: nextDelivery.destinationLocationId,
                goods: p.commodity,
                of: p.courierId,
                courier: true,
              }
            : {},
        ),
        p,
        { cents: 0, commodity: p.commodity, quantity: p.quantity },
      );
      return {
        ...received,
        enterprises: withFee(received.enterprises, p.stationEnterpriseId, -p.wageCents),
        activityTimeByAgent,
        moneySupply: projection.moneySupply,
        onlineTrade: {
          ...state,
          orders: {
            ...state.orders,
            [order.id]: {
              ...order,
              status: 'delivered',
              deliveredAt: p.at,
              returnUntil: p.at + order.returnWindowMs,
              delivery: nextDelivery,
            },
          },
          totals: {
            ...state.totals,
            delivered: state.totals.delivered + 1,
            courierWages: state.totals.courierWages + p.wageCents,
          },
        },
      };
    }
    case 'OnlineOrderReturned': {
      const p = event.payload;
      const state = projection.onlineTrade;
      const order = state?.orders[p.orderId];
      if (state === undefined || order === undefined) throw new Error('online-return-missing');
      const delta = calculateCirculatingMoneyDelta(p.transaction);
      if (delta !== p.netRefund) throw new Error('online-return-money');
      return {
        ...withOrderParty(projection, p, {
          cents: p.netRefund,
          commodity: p.commodity,
          quantity: -p.quantity,
        }),
        moneySupply: projection.moneySupply + delta,
        onlineTrade: {
          ...state,
          orders: {
            ...state.orders,
            [order.id]: { ...order, status: 'returned', returnedAt: p.at },
          },
          totals: {
            ...state.totals,
            returned: state.totals.returned + 1,
          },
        },
      };
    }
    case 'OnlineListingCreated': {
      const { listing } = event.payload;
      const state = projection.onlineTrade ?? emptyOnlineTradeState();
      const seller =
        listing.asEnterpriseId === undefined
          ? projection.agents[listing.sellerId]
          : projection.enterprises[listing.asEnterpriseId];
      if (seller === undefined) throw new Error('online-listing-seller-missing');
      const agents =
        listing.asEnterpriseId === undefined
          ? {
              ...projection.agents,
              [listing.sellerId]: {
                ...projection.agents[listing.sellerId]!,
                inventory: removeInventory(
                  projection.agents[listing.sellerId]!.inventory,
                  listing.commodity,
                  listing.quantity,
                ),
              },
            }
          : projection.agents;
      const enterprises =
        listing.asEnterpriseId === undefined
          ? projection.enterprises
          : {
              ...projection.enterprises,
              [listing.asEnterpriseId]: {
                ...projection.enterprises[listing.asEnterpriseId]!,
                inventory: removeInventory(
                  projection.enterprises[listing.asEnterpriseId]!.inventory,
                  listing.commodity,
                  listing.quantity,
                ),
              } satisfies WorldEnterpriseState,
            };
      return {
        ...projection,
        agents,
        enterprises,
        onlineTrade: {
          ...state,
          listingCount: state.listingCount + 1,
          listings: { ...state.listings, [listing.id]: listing },
          lastSalesSettledAt: Math.max(state.lastSalesSettledAt, listing.createdAt),
        },
      };
    }
    case 'OnlineListingWithdrawn': {
      const p = event.payload;
      const state = projection.onlineTrade;
      const listing = state?.listings[p.listingId];
      if (state === undefined || listing === undefined)
        throw new Error('online-listing-withdraw-missing');
      if (p.returnedQuantity !== listing.remaining)
        throw new Error('online-listing-withdraw-quantity');
      if (listing.asEnterpriseId === undefined) {
        const seller = projection.agents[listing.sellerId];
        if (seller === undefined) throw new Error('online-listing-seller-missing');
        return {
          ...projection,
          agents: {
            ...projection.agents,
            [listing.sellerId]: {
              ...seller,
              inventory: addInventory(seller.inventory, listing.commodity, p.returnedQuantity),
            },
          },
          onlineTrade: {
            ...state,
            listings: {
              ...state.listings,
              [listing.id]: { ...listing, remaining: 0, status: 'withdrawn', withdrawnAt: p.at },
            },
          },
        };
      }
      const enterprise = projection.enterprises[listing.asEnterpriseId];
      if (enterprise === undefined) throw new Error('online-listing-enterprise-missing');
      return {
        ...projection,
        enterprises: {
          ...projection.enterprises,
          [listing.asEnterpriseId]: {
            ...enterprise,
            inventory: addInventory(enterprise.inventory, listing.commodity, p.returnedQuantity),
          } satisfies WorldEnterpriseState,
        },
        onlineTrade: {
          ...state,
          listings: {
            ...state.listings,
            [listing.id]: { ...listing, remaining: 0, status: 'withdrawn', withdrawnAt: p.at },
          },
        },
      };
    }
    case 'OnlineSalesSettled': {
      const p = event.payload;
      const state = projection.onlineTrade;
      if (state === undefined) throw new Error('online-sales-state-missing');
      let agents = projection.agents;
      let enterprises = projection.enterprises;
      let moneySupply = projection.moneySupply;
      let listings = state.listings;
      let totals = state.totals;
      for (const sale of p.sales) {
        const listing = listings[sale.listingId];
        if (listing === undefined) throw new Error('online-sale-listing-missing');
        const delta = calculateCirculatingMoneyDelta(sale.transaction);
        if (delta !== sale.netProceeds) throw new Error('online-sale-money');
        if (sale.asEnterpriseId === undefined) {
          const seller = agents[sale.sellerId];
          if (seller === undefined) throw new Error('online-sale-seller-missing');
          agents = {
            ...agents,
            [sale.sellerId]: { ...seller, balance: seller.balance + sale.netProceeds },
          };
        } else {
          const enterprise = enterprises[sale.asEnterpriseId];
          if (enterprise === undefined) throw new Error('online-sale-enterprise-missing');
          enterprises = {
            ...enterprises,
            [sale.asEnterpriseId]: applyEnterpriseCommerceCash(
              enterprise,
              sale.netProceeds,
              'sale',
            ),
          };
        }
        moneySupply += delta;
        const remaining = listing.remaining - sale.quantity;
        listings = {
          ...listings,
          [listing.id]: {
            ...listing,
            remaining: remaining <= 1e-9 ? 0 : remaining,
            status: remaining <= 1e-9 ? 'sold-out' : 'active',
          },
        };
        totals = {
          ...totals,
          salesQuantity: totals.salesQuantity + sale.quantity,
          salesTotal: totals.salesTotal + sale.total,
          platformFees: totals.platformFees + sale.commission,
          shippingFees: totals.shippingFees + sale.shippingFee,
          packagingFees: totals.packagingFees + sale.packagingFee,
        };
      }
      return {
        ...projection,
        agents,
        enterprises,
        moneySupply,
        onlineTrade: {
          ...state,
          listings,
          totals,
          lastSalesSettledAt: Math.max(state.lastSalesSettledAt, p.at),
        },
      };
    }
    case 'OnlineStationConfigured': {
      const { station } = event.payload;
      const state = projection.onlineTrade ?? emptyOnlineTradeState();
      return {
        ...projection,
        onlineTrade: {
          ...state,
          stations: { ...state.stations, [station.enterpriseId]: station },
        },
      };
    }
    case 'OnlineCourierJoined': {
      const p = event.payload;
      const state = projection.onlineTrade ?? emptyOnlineTradeState();
      const current = state.couriers[p.enterpriseId] ?? [];
      if (!current.includes(p.agentId))
        return {
          ...projection,
          onlineTrade: {
            ...state,
            couriers: {
              ...state.couriers,
              [p.enterpriseId]: [...current, p.agentId].sort((a, b) => a.localeCompare(b, 'en')),
            },
          },
        };
      return projection;
    }
    case 'OnlineCourierDismissed': {
      const p = event.payload;
      const state = projection.onlineTrade ?? emptyOnlineTradeState();
      const current = state.couriers[p.enterpriseId] ?? [];
      return {
        ...projection,
        onlineTrade: {
          ...state,
          couriers: {
            ...state.couriers,
            [p.enterpriseId]: current.filter((id) => id !== p.agentId),
          },
        },
      };
    }
    default:
      return undefined;
  }
}

/** Next daily online-sale boundary strictly after `now`; undefined with no active listing. */
export function nextOnlineSaleBoundary(
  state: OnlineTradeState | undefined,
  terms: OnlineTradeTerms,
  now: number,
  dayMs: number = DAY_MS,
): number | undefined {
  if (activeOnlineListings(state).length === 0) return undefined;
  const minute = onlineSaleMinuteOfDay(terms);
  const dayStart = Math.floor(now / dayMs) * dayMs;
  const today = dayStart + Math.round((minute / 1440) * dayMs);
  if (today > now) return today;
  return today + dayMs;
}

/** The first due sale instant in `(from, now]`, if any. */
export function dueOnlineSaleAt(
  state: OnlineTradeState | undefined,
  terms: OnlineTradeTerms,
  from: number,
  now: number,
  dayMs: number = DAY_MS,
): number | undefined {
  if (activeOnlineListings(state).length === 0 || now <= from) return undefined;
  const minute = onlineSaleMinuteOfDay(terms);
  const firstDay = Math.floor(Math.max(0, from) / dayMs);
  const lastDay = Math.floor(now / dayMs);
  for (let day = firstDay; day <= lastDay; day += 1) {
    const at = day * dayMs + Math.round((minute / 1440) * dayMs);
    if (at > from && at <= now) return at;
  }
  return undefined;
}

/** Daily online sale settlement event for `at` (may carry no sales when no listing qualifies). */
export function onlineSalesSettledEvent(input: {
  readonly state: OnlineTradeState;
  readonly terms: OnlineTradeTerms;
  readonly port: OutsidePort;
  readonly at: number;
  readonly requestId: string;
  readonly simulationId: string;
  readonly nextSequence: number;
}): WorldEvent {
  const sales = decideOnlineSalesAt(input);
  return createEventEnvelope({
    id: `${input.requestId}:event`,
    simulationId: input.simulationId,
    type: 'OnlineSalesSettled',
    occurredAt: input.at,
    sequence: input.nextSequence,
    payload: { at: input.at, sales },
  });
}
