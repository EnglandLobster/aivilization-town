import type { AccountingTransaction } from '@aivilization/economy';
import {
  applyMarketReviewPosted,
  applyMarketReviewReplied,
  emptyMarketStreet,
  indexMarketOffer,
  type MarketReview,
  type MarketStreetPolicy,
  type MarketStreetState,
} from './marketStreet';
export const COMMERCE_POLICY = {
  version: 'resident-commerce-v1',
  maxText: 8000,
  maxParticipants: 20,
  maxAmount: 1000000,
} as const;
export type CommercePolicy = {
  version: 'resident-commerce-v1';
  maxText: number;
  maxParticipants: number;
  maxAmount: number;
};
export function assertCommercePolicy(p: CommercePolicy) {
  if (
    p.version !== 'resident-commerce-v1' ||
    [p.maxText, p.maxParticipants, p.maxAmount].some((n) => !Number.isSafeInteger(n) || n < 1)
  )
    throw new Error('invalid-commerce-policy');
}
/** town-logistics-v1 adds `shipped`: goods the seller sends by parcel to the buyer's pickup point. */
export type DeliveryMode = 'in-person' | 'remote' | 'shipped';
const HOUR = 3_600_000;
/**
 * order-settlement-v2: a delivered order whose buyer neither confirms nor disputes it, and that no
 * court case is open on, is confirmed by the code once its confirmation window has passed since
 * delivery: the escrow goes to the seller as a confirmation would send it. The seller names the
 * window on the offer within the bounds (the default otherwise); an order keeps the window of the
 * offer version it was made from. Goods offered with no delivery mode, where the parcel network
 * runs and not at a place of sale, are shipped by default; a seller may still name `in-person`.
 */
export const ORDER_SETTLEMENT_POLICY = {
  version: 'order-settlement-v2',
  defaultConfirmationTimeoutMs: 24 * HOUR,
  minConfirmationTimeoutMs: HOUR,
  maxConfirmationTimeoutMs: 7 * 24 * HOUR,
  goodsDefaultDeliveryMode: 'shipped',
} as const;
export type OrderSettlementPolicy = {
  readonly version: 'order-settlement-v2';
  readonly defaultConfirmationTimeoutMs: number;
  readonly minConfirmationTimeoutMs: number;
  readonly maxConfirmationTimeoutMs: number;
  readonly goodsDefaultDeliveryMode: 'shipped' | 'in-person';
};
/** Throws `invalid-order-settlement-policy`. */
export function assertOrderSettlementPolicy(p: OrderSettlementPolicy): void {
  const whole = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n);
  if (
    !p ||
    typeof p !== 'object' ||
    Object.keys(p).length !== 5 ||
    p.version !== 'order-settlement-v2' ||
    !whole(p.minConfirmationTimeoutMs) ||
    !whole(p.maxConfirmationTimeoutMs) ||
    !whole(p.defaultConfirmationTimeoutMs) ||
    p.minConfirmationTimeoutMs < 1 ||
    p.defaultConfirmationTimeoutMs < p.minConfirmationTimeoutMs ||
    p.maxConfirmationTimeoutMs < p.defaultConfirmationTimeoutMs ||
    (p.goodsDefaultDeliveryMode !== 'shipped' && p.goodsDefaultDeliveryMode !== 'in-person')
  )
    throw new Error('invalid-order-settlement-policy');
}
/**
 * Structured advice on a refusal, for the resident to act on (order-settlement-v2): which delivery
 * modes would have worked and the command that does it. It decides nothing.
 */
export type CommerceGuidance = {
  readonly code: 'in-person-delivery-unavailable';
  readonly suggestedDeliveryModes: readonly DeliveryMode[];
  readonly hint: string;
};
export type Offer = {
  id: string;
  sellerId: string;
  kind: 'goods' | 'service';
  deliveryMode?: DeliveryMode;
  commodity: string;
  description: string;
  unitPrice: number;
  maxQuantity: number;
  revision: number;
  active: boolean;
  at: number;
  /** market-street-v1: where it is sold, a place the seller may sell at. */
  placeId?: string;
  /** market-street-v1: served at `placeId`; the buyer is there to order, be served and confirm. */
  servedOnSite?: true;
  /** order-settlement-v2: how long after delivery an unconfirmed, undisputed order confirms. */
  confirmationTimeoutMs?: number;
};
export type Order = {
  id: string;
  offerId: string;
  offerRevision: number;
  sellerId: string;
  buyerId: string;
  kind: Offer['kind'];
  deliveryMode?: DeliveryMode;
  /** town-logistics-v1, a shipped order: the pickup point the buyer named. */
  pickupPointId?: string;
  /** town-logistics-v1: the parcel the seller shipped the goods in. */
  parcelId?: string;
  /** Copied from the offer version ordered (market-street-v1). */
  placeId?: string;
  servedOnSite?: true;
  /** order-settlement-v2: copied from the offer version ordered. */
  confirmationTimeoutMs?: number;
  /** order-settlement-v2: when it was delivered (handed over, or its parcel collected). */
  deliveredAt?: number;
  settlement?: {
    version: 'order-settlement-v1';
    authorId: string;
    refundAmount: number;
    terms: string;
    orderRevision: number;
    status: 'proposed' | 'accepted' | 'declined';
    at: number;
  };
  commodity: string;
  terms: string;
  quantity: number;
  total: number;
  revision: number;
  status:
    | 'pending'
    | 'accepted'
    | 'paid'
    /** town-logistics-v1: the goods are in a parcel on their way to the buyer's pickup point. */
    | 'shipped'
    | 'delivered'
    | 'completed'
    | 'cancelled'
    | 'disputed'
    | 'refunded'
    | 'settled';
  escrow: number;
  stockHeld: number;
  paid: number;
  refunded: number;
  delivered: boolean;
  at: number;
  /** town-courts-v1: the case whose ruling divided this order's escrow. */
  ruledBy?: string;
  statements: readonly { authorId: string; kind: string; content: string; at: number }[];
};
export type PaymentRequest = {
  id: string;
  requesterId: string;
  payers: readonly string[];
  amountEach: number;
  paidBy: readonly string[];
  description: string;
  closed: boolean;
  revision: number;
  at: number;
};
export type Deposit = {
  id: string;
  payerId: string;
  beneficiaryId: string;
  amount: number;
  held: number;
  purpose: string;
  status: 'held' | 'returned' | 'settled';
  revision: number;
  at: number;
  /** town-courts-v1: the case whose ruling divided this deposit. */
  ruledBy?: string;
};
export type CommerceState = {
  policy: CommercePolicy;
  offers: Readonly<Record<string, Offer>>;
  orders: Readonly<Record<string, Order>>;
  requests: Readonly<Record<string, PaymentRequest>>;
  deposits: Readonly<Record<string, Deposit>>;
  /** market-street-v1: places of sale, on-site service and reviews. */
  market?: MarketStreetState;
  /** order-settlement-v2; absent: delivered orders wait for the buyer (v1). */
  orderSettlement?: OrderSettlementPolicy;
};
export type CommerceEvent =
  | { type: 'CommerceEnabled'; policy: CommercePolicy }
  | { type: 'OfferChanged'; offer: Offer }
  | { type: 'OrderChanged'; order: Order }
  | { type: 'PaymentRequestChanged'; request: PaymentRequest }
  | { type: 'DepositChanged'; deposit: Deposit }
  | { type: 'MarketReviewPosted'; review: MarketReview }
  | { type: 'MarketReviewReplied'; review: MarketReview };
export type StockTransfer = { from: string; to: string; commodity: string; quantity: number };
export type CommerceDecision =
  | {
      accepted: true;
      events: readonly CommerceEvent[];
      transactions: readonly AccountingTransaction[];
      stockTransfers: readonly StockTransfer[];
    }
  | { accepted: false; reason: string; guidance?: CommerceGuidance };
export type CommerceCommand =
  | {
      type: 'offers.publish';
      id: string;
      kind: Offer['kind'];
      deliveryMode?: DeliveryMode;
      commodity: string;
      description: string;
      unitPrice: number;
      maxQuantity: number;
      placeId?: string;
      servedOnSite?: boolean;
      /** order-settlement-v2: the confirmation window of orders on this offer. */
      confirmationTimeoutMs?: number;
    }
  | { type: 'offers.withdraw'; id: string; expectedRevision: number }
  | {
      type: 'orders.create';
      id: string;
      offerId: string;
      offerRevision: number;
      quantity: number;
      /** town-logistics-v1: where a shipped order is to be sent. */
      pickupPointId?: string;
    }
  | {
      type:
        | 'orders.accept'
        | 'orders.pay'
        | 'orders.deliver'
        | 'orders.confirm'
        | 'orders.cancel'
        | 'orders.dispute'
        | 'orders.refund'
        | 'orders.propose-settlement'
        | 'orders.respond-settlement';
      id: string;
      expectedRevision: number;
      content?: string;
      amount?: number;
      accept?: boolean;
    }
  | { type: 'payments.transfer'; targetId: string; amount: number; note: string }
  | {
      type: 'payments.request';
      id: string;
      payers: readonly string[];
      amountEach: number;
      description: string;
    }
  | { type: 'payments.pay' | 'payments.cancel'; id: string; expectedRevision: number }
  | { type: 'deposits.lock'; id: string; beneficiaryId: string; amount: number; purpose: string }
  | { type: 'deposits.release' | 'deposits.settle'; id: string; expectedRevision: number }
  | {
      type: 'reviews.post';
      orderId: string;
      registerLineId: string;
      stars?: number;
      content: string;
    }
  | { type: 'reviews.reply'; reviewId: string; content: string };
/** A public commerce register line, as the application reads it (public-registries-v1). */
export type CommerceRegisterLine = {
  readonly id: string;
  readonly kind: string;
  readonly orderId?: string;
  readonly buyerId?: string;
  readonly sellerId?: string;
};
export type CommercePorts = {
  exists: (id: string) => boolean;
  balance: (id: string) => number;
  stock: (id: string, commodity: string) => number;
  coLocated: (a: string, b: string) => boolean;
  commodityExists: (name: string) => boolean;
  /** market-street-v1 ports; absent, the commands that need them are refused. */
  /** Why the actor may not name this place as where they sell, or undefined when they may. */
  placeOfSale?: (
    actorId: string,
    placeId: string,
  ) => 'unknown-place' | 'may-not-sell-here' | undefined;
  /** The person is at this place, not travelling. */
  isAt?: (id: string, placeId: string) => boolean;
  /** Eating one unit restores satiety. */
  edible?: (commodity: string) => boolean;
  registerLine?: (id: string) => CommerceRegisterLine | undefined;
  /** town-logistics-v1 ports; absent, shipped delivery is refused. Is this a pickup point? */
  pickupPoint?: (placeId: string) => boolean;
  /** The shipped order's parcel can no longer reach the buyer (its holding period ended). */
  shipmentReturned?: (order: Order) => boolean;
};
export function emptyCommerceState(
  policy: CommercePolicy = COMMERCE_POLICY,
  marketStreet?: MarketStreetPolicy,
  /** order-settlement-v2; absent: v1. */
  orderSettlement?: OrderSettlementPolicy,
): CommerceState {
  assertCommercePolicy(policy);
  if (orderSettlement) assertOrderSettlementPolicy(orderSettlement);
  return {
    policy,
    offers: {},
    orders: {},
    requests: {},
    deposits: {},
    ...(marketStreet ? { market: emptyMarketStreet(marketStreet) } : {}),
    ...(orderSettlement ? { orderSettlement: { ...orderSettlement } } : {}),
  };
}
/** Trusted opt-in for an existing town: order-settlement-v2 from now on. */
export function enableOrderSettlement(
  s: CommerceState,
  policy: OrderSettlementPolicy = ORDER_SETTLEMENT_POLICY,
): CommerceState {
  if (s.orderSettlement) throw new Error('order-settlement-already-enabled');
  assertOrderSettlementPolicy(policy);
  return { ...s, orderSettlement: { ...policy } };
}
export function commerceEscrowBalance(s: CommerceState) {
  return (
    Object.values(s.orders).reduce((n, o) => n + o.escrow, 0) +
    Object.values(s.deposits).reduce((n, d) => n + d.held, 0)
  );
}
export function applyCommerceEvent(s: CommerceState | undefined, e: CommerceEvent): CommerceState {
  if (e.type === 'CommerceEnabled') {
    if (s) throw new Error('commerce-already-enabled');
    return emptyCommerceState(e.policy);
  }
  if (!s) throw new Error('commerce-not-enabled');
  const check = (previous: number | undefined, next: number) => {
    if ((previous ?? 0) + 1 !== next) throw new Error('commerce-revision-gap');
  };
  switch (e.type) {
    case 'OfferChanged': {
      const previous = s.offers[e.offer.id];
      check(previous?.revision, e.offer.revision);
      return {
        ...s,
        offers: { ...s.offers, [e.offer.id]: e.offer },
        ...(s.market
          ? { market: indexMarketOffer(s.market, e.offer, previous?.active === true) }
          : {}),
      };
    }
    case 'OrderChanged':
      check(s.orders[e.order.id]?.revision, e.order.revision);
      return { ...s, orders: { ...s.orders, [e.order.id]: e.order } };
    case 'PaymentRequestChanged':
      check(s.requests[e.request.id]?.revision, e.request.revision);
      return { ...s, requests: { ...s.requests, [e.request.id]: e.request } };
    case 'DepositChanged':
      check(s.deposits[e.deposit.id]?.revision, e.deposit.revision);
      return { ...s, deposits: { ...s.deposits, [e.deposit.id]: e.deposit } };
    case 'MarketReviewPosted':
      if (!s.market) throw new Error('market-street-not-enabled');
      return { ...s, market: applyMarketReviewPosted(s.market, e.review) };
    case 'MarketReviewReplied':
      if (!s.market) throw new Error('market-street-not-enabled');
      return { ...s, market: applyMarketReviewReplied(s.market, e.review) };
  }
}
