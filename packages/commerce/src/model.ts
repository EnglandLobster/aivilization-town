import { refusal, type RefusalReason } from '@aivilization/sim-core';
import type { AccountingTransaction, EconomicAccount } from '@aivilization/economy';
import { economicAccount } from '@aivilization/economy';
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
  maxAmount: 100_000_000,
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
/**
 * commerce-enterprise-sellers-v1: an enterprise may be the seller of an offer. The person who
 * published it stays `sellerId` (a signature only); the money and stock belong to the enterprise.
 * What an enterprise itself may do is decided by the injected `CommercePorts.enterprise` port, so
 * this package never imports the enterprise aggregate.
 */
export const ENTERPRISE_SELLERS_POLICY = {
  version: 'commerce-enterprise-sellers-v1',
} as const;
export type EnterpriseSellersPolicy = typeof ENTERPRISE_SELLERS_POLICY;
/**
 * commerce-counter-v1: goods sold at once from a counter's shelf. The shelf is stock already in
 * commerce escrow; a buyer who is at the place takes the goods and pays the seller in one step.
 */
export const COUNTER_POLICY = { version: 'commerce-counter-v1', maxShelf: 10_000 } as const;
export type CounterPolicy = { readonly version: 'commerce-counter-v1'; readonly maxShelf: number };
export function assertEnterpriseSellersPolicy(p: EnterpriseSellersPolicy): void {
  if (
    !p ||
    typeof p !== 'object' ||
    Object.keys(p).length !== 1 ||
    p.version !== ENTERPRISE_SELLERS_POLICY.version
  )
    throw new Error('invalid-enterprise-sellers-policy');
}
export function assertCounterPolicy(p: CounterPolicy): void {
  if (
    !p ||
    typeof p !== 'object' ||
    Object.keys(p).length !== 2 ||
    p.version !== COUNTER_POLICY.version ||
    !Number.isSafeInteger(p.maxShelf) ||
    p.maxShelf < 1
  )
    throw new Error('invalid-counter-policy');
}
/** Whose money and stock a seller side of an offer uses; absent: the resident `sellerId`. */
export type SellerAccount = { readonly kind: 'enterprise'; readonly id: string };
function assertSellerAccount(a: SellerAccount | undefined): void {
  if (
    a !== undefined &&
    (!a ||
      typeof a !== 'object' ||
      Object.keys(a).length !== 2 ||
      a.kind !== 'enterprise' ||
      typeof a.id !== 'string' ||
      a.id.trim().length === 0)
  )
    throw new Error('invalid-seller-account');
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
  /** commerce-enterprise-sellers-v1: the enterprise whose money and stock this sale uses. */
  sellerAccount?: SellerAccount;
  /** commerce-counter-v1: goods sold from a shelf at the place of sale, in one step. */
  counter?: true;
  /** commerce-counter-v1: stock on the counter shelf, held in commerce escrow. */
  shelf?: number;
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
  /** commerce-enterprise-sellers-v1: the enterprise the seller side of this order belongs to. */
  sellerAccount?: SellerAccount;
  /** commerce-counter-v1: the enterprise a counter purchase was made for (its cash, its stock). */
  buyerAccount?: SellerAccount;
  /** commerce-counter-v1: bought at once from the counter shelf. */
  counter?: true;
  /** order-settlement-v2: when it was delivered (handed over, or its parcel collected). */
  deliveredAt?: number;
  settlement?: {
    version: 'order-settlement-v1';
    authorId: string;
    /** The side that proposed; absent on old records, then derived from `authorId`. */
    proposedByRole?: 'buyer' | 'seller';
    refundAmount: number;
    terms: string;
    orderRevision: number;
    status: 'proposed' | 'accepted' | 'declined';
    at: number;
    /** Who answered and on which side; absent on old records. */
    respondedBy?: string;
    respondedByRole?: 'buyer' | 'seller';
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
  /** Direct resident payments and payment-request shares, readable by both parties. */
  receipts?: Readonly<Record<string, PaymentReceipt>>;
  /** market-street-v1: places of sale, on-site service and reviews. */
  market?: MarketStreetState;
  /** order-settlement-v2; absent: delivered orders wait for the buyer (v1). */
  orderSettlement?: OrderSettlementPolicy;
  /** commerce-enterprise-sellers-v1; absent: only residents sell. */
  enterpriseSellers?: EnterpriseSellersPolicy;
  /** commerce-counter-v1; absent: no counter shelves. */
  counter?: CounterPolicy;
  /** passers-by-v1: the last meal time passers-by were served at; absent: never. */
  passersByServedAt?: number;
  /** perishable-loss-v1: the last midnight spoilage was taken at; absent: never. */
  spoiledAt?: number;
  /** passers-by-v1: what they bought in the last seven days, by meal time (counter sales facts). */
  passersByRecent?: readonly {
    readonly at: number;
    readonly offerId: string;
    readonly quantity: number;
  }[];
};
/** The closed purpose categories a payment can carry, for statements and receipts. */
export const PAYMENT_PURPOSES = [
  'family',
  'gift',
  'debt',
  'goods',
  'wages',
  'remittance',
  'rent',
  'medical',
  'tuition',
  'fee',
  'other',
] as const;
export type PaymentPurpose = (typeof PAYMENT_PURPOSES)[number];

export const PAYMENT_PURPOSE_LABELS: Readonly<Record<PaymentPurpose, string>> = {
  family: '家用',
  gift: '随礼',
  debt: '还债',
  goods: '货款',
  wages: '工钱',
  remittance: '寄钱',
  rent: '房租',
  medical: '看病',
  tuition: '学费',
  fee: '费用',
  other: '其他',
};

/**
 * A receipt both the payer and the payee can read: a direct payment from a resident (or an
 * enterprise they act for) to a resident, an enterprise (`enterprise:<id>`) or the town public
 * account (`public`). The accounting transaction is the proof; the receipt carries what a person
 * wrote about it (note, purpose, optional external ref).
 */
export type PaymentReceipt = {
  readonly id: string;
  readonly fromId: string;
  readonly toId: string;
  readonly amount: number;
  readonly note: string;
  readonly at: number;
  /** Optional for old records; new transfers carry one of PAYMENT_PURPOSES. */
  readonly purpose?: PaymentPurpose;
  /** Optional reference to the activity/agreement/service order this payment belongs to. */
  readonly ref?: string;
  /** When a resident pays as an enterprise, who pressed send. */
  readonly actorId?: string;
};

/** The payment-party port: residents, enterprises (`enterprise:<id>`) and the public account. */
export type PaymentPartyPort = {
  exists(partyId: string): boolean;
  canonicalId(partyId: string): string;
  balance(partyId: string): number;
  accountOf(partyId: string): EconomicAccount;
  canActAsEnterprise(actorId: string, enterpriseId: string): boolean;
};
export type CommerceEvent =
  | {
      type: 'CommerceEnabled';
      policy: CommercePolicy;
      /** market-street-v1; only when it is part of this enablement. */
      marketStreet?: MarketStreetPolicy;
      /** order-settlement-v2; only when it is part of this enablement. */
      orderSettlement?: OrderSettlementPolicy;
      /** commerce-enterprise-sellers-v1; absent on old events and towns that do not opt in. */
      enterpriseSellers?: EnterpriseSellersPolicy;
      /** commerce-counter-v1; absent on old events and towns that do not opt in. */
      counter?: CounterPolicy;
    }
  | { type: 'OfferChanged'; offer: Offer }
  | { type: 'OrderChanged'; order: Order }
  | { type: 'PaymentRequestChanged'; request: PaymentRequest }
  | { type: 'PaymentReceiptRecorded'; receipt: PaymentReceipt }
  | { type: 'DepositChanged'; deposit: Deposit }
  | { type: 'MarketReviewPosted'; review: MarketReview }
  | { type: 'MarketReviewReplied'; review: MarketReview };
export type StockTransfer = {
  from: string;
  to: string;
  commodity: string;
  quantity: number;
  /** commerce-enterprise-sellers-v1: this endpoint is an enterprise, not a resident. */
  fromKind?: 'enterprise';
  toKind?: 'enterprise';
};
export type CommerceDecision =
  | {
      accepted: true;
      events: readonly CommerceEvent[];
      transactions: readonly AccountingTransaction[];
      stockTransfers: readonly StockTransfer[];
    }
  | { accepted: false; reason: RefusalReason; guidance?: CommerceGuidance };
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
      /** commerce-enterprise-sellers-v1: publish on behalf of this enterprise. */
      asEnterpriseId?: string;
      /** commerce-counter-v1: sell goods from a shelf at `placeId`. */
      counter?: boolean;
      /** commerce-counter-v1: units put on the shelf (1..counter.maxShelf). */
      shelf?: number;
    }
  | { type: 'offers.withdraw'; id: string; expectedRevision: number }
  | { type: 'offers.restock'; id: string; quantity: number }
  /** Whoever runs and owns a firm takes its goods for themselves, at its own posted price. */
  | { type: 'offers.take-own'; enterpriseId: string; commodity: string; quantity: number }
  /** A new unit price on an active offer: new terms, so a new revision. */
  | { type: 'offers.reprice'; id: string; expectedRevision: number; unitPrice: number }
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
      type: 'orders.buy-now';
      id: string;
      offerId: string;
      offerRevision: number;
      quantity: number;
      /** commerce-counter-v1: buy for this enterprise, from its cash into its stock. */
      asEnterpriseId?: string;
      /** town-logistics-v1: pickup point where a shipped offer's parcel should be delivered. */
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
  | {
      type: 'payments.transfer';
      targetId: string;
      amount: number;
      note: string;
      purpose?: PaymentPurpose;
      ref?: string;
      /** Pay from this enterprise's account instead of the actor's personal account. */
      asEnterpriseId?: string;
    }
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
  /**
   * commerce-enterprise-sellers-v1: the enterprise facts the rules need, supplied by the
   * application. Absent: every command that names an enterprise is refused.
   */
  enterprise?: EnterpriseSellerPort;
  /**
   * The generic payment-party port: residents, enterprises and the town public account. Absent
   * keeps the legacy resident-to-resident payment only.
   */
  paymentParty?: PaymentPartyPort;
};
/** The enterprise decisions commerce asks the application to make (`enterpriseMayOperate`, ...). */
export type EnterpriseSellerPort = {
  readonly exists: (id: string) => boolean;
  readonly operational: (id: string) => boolean;
  /** The actor may trade for the enterprise now (current control or legacy owner/employee). */
  readonly mayAct: (actorId: string, enterpriseId: string) => boolean;
  /** The actor is an insider (owner, shareholder, employee, controller or their collective). */
  readonly insider: (actorId: string, enterpriseId: string) => boolean;
  readonly balance: (id: string) => number;
  readonly stock: (id: string, commodity: string) => number;
  /** Where the firm trades, and the price its shop policy sets for a good. */
  readonly shop?: (
    id: string,
    commodity: string,
  ) => { readonly placeId?: string; readonly unitPrice?: number };
};
export function emptyCommerceState(
  policy: CommercePolicy = COMMERCE_POLICY,
  marketStreet?: MarketStreetPolicy,
  /** order-settlement-v2; absent: v1. */
  orderSettlement?: OrderSettlementPolicy,
  /** commerce-enterprise-sellers-v1 / commerce-counter-v1; each key appears only when enabled. */
  extras?: {
    readonly enterpriseSellers?: EnterpriseSellersPolicy;
    readonly counter?: CounterPolicy;
  },
): CommerceState {
  assertCommercePolicy(policy);
  if (orderSettlement) assertOrderSettlementPolicy(orderSettlement);
  if (extras?.enterpriseSellers) assertEnterpriseSellersPolicy(extras.enterpriseSellers);
  if (extras?.counter) {
    if (!marketStreet) throw new Error('counter-requires-market-street');
    assertCounterPolicy(extras.counter);
  }
  return {
    policy,
    offers: {},
    orders: {},
    requests: {},
    deposits: {},
    ...(marketStreet ? { market: emptyMarketStreet(marketStreet) } : {}),
    ...(orderSettlement ? { orderSettlement: { ...orderSettlement } } : {}),
    ...(extras?.enterpriseSellers ? { enterpriseSellers: { ...extras.enterpriseSellers } } : {}),
    ...(extras?.counter ? { counter: { ...extras.counter } } : {}),
  };
}
/** Trusted opt-in for an existing town: enterprises may be sellers from now on. */
export function enableEnterpriseSellers(
  s: CommerceState,
  policy: EnterpriseSellersPolicy = ENTERPRISE_SELLERS_POLICY,
): CommerceState {
  if (s.enterpriseSellers) throw new Error('enterprise-sellers-already-enabled');
  assertEnterpriseSellersPolicy(policy);
  return { ...s, enterpriseSellers: { ...policy } };
}
/** Trusted opt-in for an existing town with a market street: counters from now on. */
export function enableCounter(
  s: CommerceState,
  policy: CounterPolicy = COUNTER_POLICY,
): CommerceState {
  if (s.counter) throw new Error('counter-already-enabled');
  if (!s.market) throw new Error('counter-requires-market-street');
  assertCounterPolicy(policy);
  return { ...s, counter: { ...policy } };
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
/**
 * commerce-counter-v1: goods held in commerce custody, by commodity and key order: the goods
 * orders still hold (their `stockHeld`) plus what offers keep on their counter shelves. It decides
 * nothing; the projection reconciles movements against it.
 */
export function commerceEscrowStock(s: CommerceState | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  const add = (commodity: string, quantity: number) => {
    if (quantity !== 0) out[commodity] = (out[commodity] ?? 0) + quantity;
  };
  for (const o of Object.values(s?.orders ?? {})) add(o.commodity, o.stockHeld);
  for (const o of Object.values(s?.offers ?? {})) add(o.commodity, o.shelf ?? 0);
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}
/**
 * commerce-enterprise-sellers-v1: whether `actorId` may act for the seller side of this record.
 * An enterprise record names the enterprise and only its current authorization counts; the
 * publisher's `sellerId` is a signature and grants nothing after they leave. A resident record is
 * the seller themself. It decides authority only, never whether an action is valid.
 */
export function actsForSeller(
  ports: CommercePorts,
  actorId: string,
  rec: Pick<Offer, 'sellerId' | 'sellerAccount'>,
): boolean {
  if (rec.sellerAccount) return ports.enterprise?.mayAct(actorId, rec.sellerAccount.id) === true;
  return actorId === rec.sellerId;
}
/**
 * commerce-enterprise-sellers-v1: the cash account and the stock holder of the seller side. An
 * enterprise seller's money and goods are the enterprise's; a resident seller's are their own.
 */
export function sellerParty(rec: Pick<Offer, 'sellerId' | 'sellerAccount'>): {
  account: EconomicAccount;
  stock: { id: string; kind?: 'enterprise' };
} {
  return rec.sellerAccount
    ? {
        account: economicAccount('enterprise', rec.sellerAccount.id),
        stock: { id: rec.sellerAccount.id, kind: 'enterprise' },
      }
    : { account: economicAccount('agent', rec.sellerId), stock: { id: rec.sellerId } };
}
/** The balance the seller side spends from. */
export function sellerBalance(
  ports: CommercePorts,
  rec: Pick<Offer, 'sellerId' | 'sellerAccount'>,
): number {
  return rec.sellerAccount
    ? (ports.enterprise?.balance(rec.sellerAccount.id) ?? 0)
    : ports.balance(rec.sellerId);
}
/** The stock the seller side holds. */
export function sellerStock(
  ports: CommercePorts,
  rec: Pick<Offer, 'sellerId' | 'sellerAccount'>,
  commodity: string,
): number {
  return rec.sellerAccount
    ? (ports.enterprise?.stock(rec.sellerAccount.id, commodity) ?? 0)
    : ports.stock(rec.sellerId, commodity);
}
/**
 * Goods paid for and set aside where they are sold: whoever bought them comes and takes them, and
 * nobody has to be there to hand them over. A bowl of noodles paid from afar could not be had in the
 * shop itself until its owner thought of delivering it (town-1).
 */
export const keptAtShop = (o: Order): boolean =>
  o.status === 'paid' &&
  o.kind === 'goods' &&
  o.stockHeld > 0 &&
  o.placeId !== undefined &&
  o.servedOnSite !== true &&
  (o.deliveryMode ?? 'in-person') === 'in-person';
/** Whether the enterprise behind a seller record may take new sales now. */
export function sellerOperational(
  ports: CommercePorts,
  rec: Pick<Offer, 'sellerAccount'>,
): boolean {
  return rec.sellerAccount ? ports.enterprise?.operational(rec.sellerAccount.id) === true : true;
}
/**
 * commerce-enterprise-sellers-v1, publishing on behalf of an enterprise: enabled, the enterprise
 * exists and is operational, and this actor may trade for it now. Undefined when permitted.
 */
export function enterpriseSellerRefusal(
  s: CommerceState,
  ports: CommercePorts,
  actorId: string,
  enterpriseId: string,
): RefusalReason | undefined {
  if (!s.enterpriseSellers || !ports.enterprise) return 'enterprise-sellers-not-enabled';
  if (!ports.enterprise.exists(enterpriseId) || !ports.enterprise.operational(enterpriseId))
    return refusal('enterprise-closed');
  if (!ports.enterprise.mayAct(actorId, enterpriseId))
    return refusal('enterprise-not-yours-to-trade');
  return undefined;
}
/**
 * commerce-enterprise-sellers-v1: why a buyer may not buy an enterprise offer (not operational,
 * or an insider of it). Undefined when permitted. The caller checks `sellerId` separately.
 */
export function enterpriseBuyerRefusal(
  s: CommerceState,
  ports: CommercePorts,
  buyerId: string,
  rec: Pick<Offer, 'sellerAccount'>,
): RefusalReason | undefined {
  if (!rec.sellerAccount) return undefined;
  if (!s.enterpriseSellers || !ports.enterprise) return 'enterprise-sellers-not-enabled';
  const id = rec.sellerAccount.id;
  if (!ports.enterprise.exists(id) || !ports.enterprise.operational(id))
    return refusal('enterprise-closed');
  if (ports.enterprise.insider(buyerId, id)) return `enterprise-insider-cannot-buy:${id}`;
  return undefined;
}
/** commerce-enterprise-sellers-v1: goods leaving the seller side into commerce escrow. */
export function sellerToEscrowStock(
  rec: Pick<Offer, 'sellerId' | 'sellerAccount'>,
  commodity: string,
  quantity: number,
): StockTransfer {
  const stock = sellerParty(rec).stock;
  return {
    from: stock.id,
    to: 'escrow',
    commodity,
    quantity,
    ...(stock.kind ? { fromKind: stock.kind } : {}),
  };
}
/** commerce-enterprise-sellers-v1: goods returning from commerce escrow to the seller side. */
export function escrowToSellerStock(
  rec: Pick<Offer, 'sellerId' | 'sellerAccount'>,
  commodity: string,
  quantity: number,
): StockTransfer {
  const stock = sellerParty(rec).stock;
  return {
    from: 'escrow',
    to: stock.id,
    commodity,
    quantity,
    ...(stock.kind ? { toKind: stock.kind } : {}),
  };
}
/**
 * Whether `actorId` may act for the buyer side of an order. An enterprise buyer allows both the
 * signing resident and the enterprise's current authorized trade operator.
 */
export function actsForBuyer(
  ports: CommercePorts,
  actorId: string,
  rec: Pick<Order, 'buyerId' | 'buyerAccount'>,
): boolean {
  if (actorId === rec.buyerId) return true;
  return rec.buyerAccount ? ports.enterprise?.mayAct(actorId, rec.buyerAccount.id) === true : false;
}
/**
 * The cash account and stock holder of the buyer side; absent `buyerAccount` keeps the legacy
 * personal agent account byte-for-byte.
 */
export function buyerParty(rec: Pick<Order, 'buyerId' | 'buyerAccount'>): {
  account: EconomicAccount;
  stock: { id: string; kind?: 'enterprise' };
} {
  return rec.buyerAccount
    ? {
        account: economicAccount('enterprise', rec.buyerAccount.id),
        stock: { id: rec.buyerAccount.id, kind: 'enterprise' },
      }
    : { account: economicAccount('agent', rec.buyerId), stock: { id: rec.buyerId } };
}
/** The balance the buyer side spends from. */
export function buyerBalance(
  ports: CommercePorts,
  rec: Pick<Order, 'buyerId' | 'buyerAccount'>,
): number {
  return rec.buyerAccount
    ? (ports.enterprise?.balance(rec.buyerAccount.id) ?? 0)
    : ports.balance(rec.buyerId);
}
/** commerce-counter-v1: goods leaving commerce escrow to the buyer. */
export function escrowToBuyerStock(
  buyerId: string,
  commodity: string,
  quantity: number,
): StockTransfer {
  return { from: 'escrow', to: buyerId, commodity, quantity };
}
/** Goods leaving commerce escrow to the buyer side (personal agent or buyer enterprise). */
export function escrowToBuyerAccountStock(
  rec: Pick<Order, 'buyerId' | 'buyerAccount'>,
  commodity: string,
  quantity: number,
): StockTransfer {
  const stock = buyerParty(rec).stock;
  return {
    from: 'escrow',
    to: stock.id,
    commodity,
    quantity,
    ...(stock.kind ? { toKind: stock.kind } : {}),
  };
}
/** Structural checks for the optional seller/counter fields of an offer event. */
function assertOfferShape(o: Offer): void {
  assertSellerAccount(o.sellerAccount);
  if (o.counter !== undefined && o.counter !== true) throw new Error('invalid-offer-counter');
  if (o.shelf !== undefined) {
    if (!Number.isSafeInteger(o.shelf) || o.shelf < 0) throw new Error('invalid-offer-shelf');
    if (o.counter !== true) throw new Error('invalid-offer-shelf');
  }
}
/** Structural checks for the optional seller/counter fields of an order event. */
function assertOrderShape(o: Order): void {
  assertSellerAccount(o.sellerAccount);
  assertSellerAccount(o.buyerAccount);
  if (o.counter !== undefined && o.counter !== true) throw new Error('invalid-order-counter');
}
/** Commerce terms other than the shelf (commerce-counter-v1 keeps the revision through restocks). */
export function sameOfferTerms(a: Offer, b: Offer): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  keys.delete('shelf');
  for (const key of keys) {
    const x = (a as Readonly<Record<string, unknown>>)[key];
    const y = (b as Readonly<Record<string, unknown>>)[key];
    if ((typeof x === 'object' && x !== null) || (typeof y === 'object' && y !== null)) {
      if (!sameJson(x, y)) return false;
    } else if (x !== y) return false;
  }
  return true;
}
/** Partial update to an existing Offer's fields; `id` and `revision` are owned by the aggregate. */
export type OfferTermsPatch = Partial<Omit<Offer, 'id' | 'revision'>>;
/**
 * Single source of truth for constructing an updated Offer snapshot from `previous` and `patch`.
 * Computes `revision` via the exact same `sameOfferTerms` predicate enforced by `applyCommerceEvent`:
 * shelf-only or no-op updates keep `previous.revision`, while any other term change (price,
 * `maxQuantity`, active flag, description, etc.) advances `revision` by 1.
 */
export function nextOfferWithRevision(previous: Offer, patch: OfferTermsPatch): Offer {
  const candidate: Offer = {
    ...previous,
    ...patch,
    id: previous.id,
    revision: previous.revision,
  };
  const next: Offer = sameOfferTerms(previous, candidate)
    ? candidate
    : { ...candidate, revision: previous.revision + 1 };
  assertOfferShape(next);
  return next;
}
/**
 * Canonical equality of two JSON records: object keys in sorted order, arrays in order. A record a
 * commit built and the same record read back from the journal carry the same values in different
 * insertion orders; live execution and replay must judge them equal (RFC W2a D15(b)).
 */
function sameJson(a: unknown, b: unknown): boolean {
  const canonical = (value: unknown) =>
    JSON.stringify(value, (_key, entry: unknown) =>
      entry !== null && typeof entry === 'object' && !Array.isArray(entry)
        ? Object.fromEntries(
            Object.entries(entry as Record<string, unknown>).sort(([x], [y]) =>
              x < y ? -1 : x > y ? 1 : 0,
            ),
          )
        : entry,
    );
  return canonical(a) === canonical(b);
}

export function applyCommerceEvent(s: CommerceState | undefined, e: CommerceEvent): CommerceState {
  if (e.type === 'CommerceEnabled') {
    if (s) throw new Error('commerce-already-enabled');
    return emptyCommerceState(e.policy, e.marketStreet, e.orderSettlement, {
      ...(e.enterpriseSellers ? { enterpriseSellers: e.enterpriseSellers } : {}),
      ...(e.counter ? { counter: e.counter } : {}),
    });
  }
  if (!s) throw new Error('commerce-not-enabled');
  const check = (previous: number | undefined, next: number) => {
    if ((previous ?? 0) + 1 !== next) throw new Error('commerce-revision-gap');
  };
  switch (e.type) {
    case 'OfferChanged': {
      const previous = s.offers[e.offer.id];
      assertOfferShape(e.offer);
      if (previous) {
        if (e.offer.revision === previous.revision) {
          // commerce-counter-v1: restocking or a shelf sale changes only the shelf; the revision
          // names the offer's terms and stays put.
          if (!sameOfferTerms(previous, e.offer)) throw new Error('commerce-revision-gap');
        } else check(previous.revision, e.offer.revision);
      } else check(undefined, e.offer.revision);
      return {
        ...s,
        offers: { ...s.offers, [e.offer.id]: e.offer },
        ...(s.market
          ? { market: indexMarketOffer(s.market, e.offer, previous?.active === true) }
          : {}),
      };
    }
    case 'OrderChanged': {
      assertOrderShape(e.order);
      const previous = s.orders[e.order.id];
      check(previous?.revision, e.order.revision);
      const before = previous?.settlement;
      const after = e.order.settlement;
      if (before && after?.status === 'accepted') {
        const proposedBy =
          before.proposedByRole ?? (before.authorId === e.order.buyerId ? 'buyer' : 'seller');
        if (
          (after.respondedByRole !== undefined && after.respondedByRole === proposedBy) ||
          (after.respondedBy !== undefined && after.respondedBy === before.authorId)
        )
          throw new Error('commerce-settlement-counterparty-required');
      }
      return { ...s, orders: { ...s.orders, [e.order.id]: e.order } };
    }
    case 'PaymentRequestChanged':
      check(s.requests[e.request.id]?.revision, e.request.revision);
      return { ...s, requests: { ...s.requests, [e.request.id]: e.request } };
    case 'PaymentReceiptRecorded': {
      const r = e.receipt;
      if (
        !r ||
        typeof r.id !== 'string' ||
        r.id.length === 0 ||
        typeof r.fromId !== 'string' ||
        typeof r.toId !== 'string' ||
        !Number.isFinite(r.amount) ||
        r.amount <= 0 ||
        typeof r.note !== 'string' ||
        !Number.isFinite(r.at) ||
        r.at < 0
      )
        throw new Error('invalid-payment-receipt');
      if (r.purpose !== undefined && !(PAYMENT_PURPOSES as readonly string[]).includes(r.purpose))
        throw new Error('invalid-payment-receipt-purpose');
      if (r.ref !== undefined && (typeof r.ref !== 'string' || r.ref.trim() === ''))
        throw new Error('invalid-payment-receipt-ref');
      if (r.actorId !== undefined && (typeof r.actorId !== 'string' || r.actorId.trim() === ''))
        throw new Error('invalid-payment-receipt-actor');
      if (s.receipts?.[r.id] !== undefined) throw new Error('payment-receipt-duplicate');
      return { ...s, receipts: { ...(s.receipts ?? {}), [r.id]: r } };
    }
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

/** Why the goods of an order that is not `paid` cannot be handed over now. */
export const notToHandOver = (status: Order['status']) =>
  status === 'pending' || status === 'accepted'
    ? refusal('seller-paid-required')
    : status === 'cancelled' || status === 'refunded'
      ? refusal('order-is-over')
      : refusal('goods-already-handed-over');
