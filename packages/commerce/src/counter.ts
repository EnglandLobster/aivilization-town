import { refusal, type RefusalReason } from '@aivilization/sim-core';
import { createMoneyTransfer, economicAccount, roundCents } from '@aivilization/economy';
import {
  actsForSeller,
  buyerBalance,
  buyerParty,
  enterpriseBuyerRefusal,
  enterpriseSellerRefusal,
  escrowToBuyerStock,
  escrowToSellerStock,
  sellerParty,
  sellerStock,
  sellerToEscrowStock,
  type CommerceCommand,
  type CommerceDecision,
  type CommercePorts,
  type CommerceState,
  type Offer,
  type Order,
  type StockTransfer,
} from './model';

type Publish = Extract<CommerceCommand, { type: 'offers.publish' }>;

/**
 * commerce-counter-v1, publishing: a counter offer sells goods from a shelf, here and now. It
 * requires the counter policy, a market street, a goods offer at a place, no on-site service, an
 * in-person hand-over, the publisher standing at that place, and a shelf within `maxShelf` and the
 * seller's real stock. It decides admissibility only; the caller records the offer.
 */
export function counterPublishRefusal(
  s: CommerceState,
  ports: CommercePorts,
  actorId: string,
  c: Publish,
  seller: Pick<Offer, 'sellerId' | 'sellerAccount'>,
): string | undefined {
  if (c.counter !== true) return undefined;
  if (!s.counter) return 'counter-not-enabled';
  if (!s.market) return 'counter-requires-market-street';
  if (c.kind !== 'goods' || c.placeId === undefined || c.servedOnSite === true)
    return 'counter-needs-place-and-goods';
  if (c.deliveryMode !== undefined && c.deliveryMode !== 'in-person')
    return 'counter-needs-place-and-goods';
  if (ports.isAt?.(actorId, c.placeId) !== true) return `counter-publisher-must-be-at:${c.placeId}`;
  if (!Number.isSafeInteger(c.shelf) || c.shelf === undefined || c.shelf < 1)
    return 'counter-shelf-invalid';
  if (c.shelf > s.counter.maxShelf) return 'counter-shelf-invalid';
  if (sellerStock(ports, seller, c.commodity) < c.shelf) return refusal('insufficient-stock');
  return undefined;
}

/**
 * commerce-counter-v1, `offers.restock`: the operator (current authorization, not the signature)
 * adds real stock to an active counter shelf. The offer's revision does not change: it names the
 * terms, and a restock is not new terms. Refusals are `counter-restock-*`.
 */
export function decideCounterRestock(
  s: CommerceState,
  actorId: string,
  c: Extract<CommerceCommand, { type: 'offers.restock' }>,
  ports: CommercePorts,
): CommerceDecision {
  const no = (reason: RefusalReason): CommerceDecision => ({ accepted: false, reason });
  const offer = s.offers[c.id];
  if (!offer) return no('counter-restock-not-found');
  if (!actsForSeller(ports, actorId, offer)) return no('counter-restock-not-yours');
  if (!s.counter) return no('counter-not-enabled');
  if (!offer.active || offer.counter !== true) return no('counter-restock-not-counter');
  if (offer.placeId === undefined || ports.isAt?.(actorId, offer.placeId) !== true)
    return no(`counter-restock-at-place:${offer.placeId ?? ''}`);
  if (!Number.isSafeInteger(c.quantity) || c.quantity < 1)
    return no('counter-restock-invalid-quantity');
  if ((offer.shelf ?? 0) + c.quantity > s.counter.maxShelf)
    return no('counter-restock-above-max-shelf');
  if (sellerStock(ports, offer, offer.commodity) < c.quantity)
    return no(refusal('insufficient-stock'));
  const next: Offer = { ...offer, shelf: (offer.shelf ?? 0) + c.quantity };
  return {
    accepted: true,
    events: [{ type: 'OfferChanged', offer: next }],
    transactions: [],
    stockTransfers: [sellerToEscrowStock(offer, offer.commodity, c.quantity)],
  };
}

/** What of a shelf is still for sale: the rest is paid for and waits to be fetched. */
const freeOnShelf = (offer: Offer, ports: CommercePorts): number =>
  Math.max(0, (offer.shelf ?? 0) - (ports.spokenFor?.(offer.id) ?? 0));

/** The shelf a firm sells a good from, and what one unit costs there (else by its shop policy). */
export function ownGoodsTerms(
  s: CommerceState,
  enterpriseId: string,
  commodity: string,
  policyPrice?: number,
): { readonly counter?: Offer; readonly unitPrice?: number } {
  const offers = Object.values(s.offers)
    .filter(
      (o) =>
        o.active &&
        o.kind === 'goods' &&
        o.sellerAccount?.id === enterpriseId &&
        o.commodity === commodity,
    )
    .sort((a, b) => a.id.localeCompare(b.id, 'en'));
  const counter = offers.find((o) => o.counter === true);
  const unitPrice = (counter ?? offers[0])?.unitPrice ?? policyPrice;
  return {
    ...(counter === undefined ? {} : { counter }),
    ...(unitPrice === undefined ? {} : { unitPrice }),
  };
}

/**
 * `offers.take-own`: the owner of a shop needs something it sells. They are not a customer (an
 * order between the two would count as a sale the owner can make up at will), and the goods are the
 * firm's, not theirs. So they take the goods at the shop, from the back first and then the shelf,
 * and pay the firm its own posted price: a receipt, never an order.
 */
export function decideTakeOwnGoods(
  s: CommerceState,
  actorId: string,
  at: number,
  c: Extract<CommerceCommand, { type: 'offers.take-own' }>,
  ports: CommercePorts,
  transactionId: string,
): CommerceDecision {
  const no = (reason: RefusalReason): CommerceDecision => ({ accepted: false, reason });
  const refused = enterpriseSellerRefusal(s, ports, actorId, c.enterpriseId);
  if (refused) return no(refused);
  const firm = ports.enterprise!;
  if (!firm.insider(actorId, c.enterpriseId)) return no(refusal('own-goods-not-an-owner'));
  const shop = firm.shop?.(c.enterpriseId, c.commodity) ?? {};
  const { counter, unitPrice } = ownGoodsTerms(s, c.enterpriseId, c.commodity, shop.unitPrice);
  const placeId = counter?.placeId ?? shop.placeId;
  if (placeId === undefined || ports.isAt?.(actorId, placeId) !== true)
    return no(refusal('own-goods-at-place', { placeId: placeId ?? '' }));
  if (!Number.isSafeInteger(c.quantity) || c.quantity < 1)
    return no('invalid-order-quantity-or-id');
  if (unitPrice === undefined) return no(refusal('own-goods-without-price'));
  const stored = Math.floor(firm.stock(c.enterpriseId, c.commodity));
  const shelf = counter?.shelf ?? 0;
  const held = stored + (counter === undefined ? 0 : freeOnShelf(counter, ports));
  if (held < c.quantity) return no(refusal('own-goods-short', { held }));
  const total = roundCents(unitPrice * c.quantity);
  if (!Number.isFinite(total) || total > s.policy.maxAmount)
    return no(refusal('order-total-limit'));
  if (ports.balance(actorId) < total) return no(refusal('insufficient-balance'));
  const fromStore = Math.min(stored, c.quantity);
  const fromShelf = c.quantity - fromStore;
  return {
    accepted: true,
    events: [
      ...(counter === undefined || fromShelf === 0
        ? []
        : [
            {
              type: 'OfferChanged' as const,
              offer: { ...counter, shelf: shelf - fromShelf },
            },
          ]),
      {
        type: 'PaymentReceiptRecorded',
        receipt: {
          id: `${transactionId}:receipt`,
          fromId: actorId,
          toId: `enterprise:${c.enterpriseId}`,
          amount: total,
          note: `自家取货 ${c.commodity} ×${c.quantity}`,
          purpose: 'goods',
          at,
        },
      },
    ],
    transactions: [
      createMoneyTransfer({
        transactionId,
        reason: c.type,
        from: economicAccount('agent', actorId),
        to: economicAccount('enterprise', c.enterpriseId),
        amount: total,
      }),
    ],
    stockTransfers: [
      ...(fromStore === 0
        ? []
        : [
            {
              from: c.enterpriseId,
              fromKind: 'enterprise' as const,
              to: actorId,
              commodity: c.commodity,
              quantity: fromStore,
            },
          ]),
      ...(fromShelf === 0 ? [] : [escrowToBuyerStock(actorId, c.commodity, fromShelf)]),
    ],
  };
}

/**
 * commerce-counter-v1, `orders.buy-now`: one step at the counter. The buyer, standing there, takes
 * `quantity` from the shelf and pays the seller's account directly; the order is recorded already
 * completed, delivered and paid. It checks the enterprise rules for an enterprise seller and never
 * ranks or prices anything.
 */
export function decideCounterBuyNow(
  s: CommerceState,
  actorId: string,
  at: number,
  c: Extract<CommerceCommand, { type: 'orders.buy-now' }>,
  ports: CommercePorts,
  transactionId: string,
): CommerceDecision {
  const no = (reason: RefusalReason): CommerceDecision => ({ accepted: false, reason });
  if (!s.counter) return no('counter-not-enabled');
  const offer = s.offers[c.offerId];
  if (!offer?.active || offer.counter !== true || offer.revision !== c.offerRevision)
    return no(refusal('offer-unavailable-or-revised'));
  if (offer.sellerId === actorId) return no(refusal('cannot-buy-own-offer'));
  if (Object.hasOwn(s.orders, c.id)) return no('invalid-order-quantity-or-id');
  const shelf = offer.shelf ?? 0;
  const left = freeOnShelf(offer, ports);
  if (left < 1) return no(refusal('counter-shelf-empty', { left }));
  if (!Number.isSafeInteger(c.quantity) || c.quantity < 1)
    return no('invalid-order-quantity-or-id');
  // Counter stock is the live shelf: old restock facts may still carry a smaller opening-stock
  // maxQuantity, but the buyer may take any whole quantity the shelf has for them.
  if (c.quantity > left) return no(refusal('counter-shelf-empty', { left }));
  if (offer.placeId === undefined || ports.isAt?.(actorId, offer.placeId) !== true)
    return no(refusal('counter-buyer-must-be-at', { placeId: offer.placeId ?? '' }));
  const enterpriseRefusal = enterpriseBuyerRefusal(s, ports, actorId, offer);
  if (enterpriseRefusal) return no(enterpriseRefusal);
  // Buying for an enterprise the actor runs: its cash pays and the goods go into its stock (a
  // shop restocking from a farm's counter). The same authority as selling for it.
  const buyerAccount =
    c.asEnterpriseId === undefined
      ? undefined
      : { kind: 'enterprise' as const, id: c.asEnterpriseId };
  if (buyerAccount !== undefined) {
    const refused = enterpriseSellerRefusal(s, ports, actorId, buyerAccount.id);
    if (refused) return no(refused);
    if (offer.sellerAccount?.id === buyerAccount.id) return no(refusal('cannot-buy-own-offer'));
  }
  const total = roundCents(offer.unitPrice * c.quantity);
  if (!Number.isFinite(total) || total > s.policy.maxAmount)
    return no(refusal('order-total-limit'));
  const funds =
    buyerAccount === undefined
      ? ports.balance(actorId)
      : (ports.enterprise?.balance(buyerAccount.id) ?? 0);
  if (funds < total) return no(refusal('insufficient-balance'));
  const nextOffer: Offer = { ...offer, shelf: shelf - c.quantity };
  const order: Order = {
    id: c.id,
    offerId: offer.id,
    offerRevision: offer.revision,
    sellerId: offer.sellerId,
    buyerId: actorId,
    kind: offer.kind,
    deliveryMode: 'in-person',
    placeId: offer.placeId,
    commodity: offer.commodity,
    terms: offer.description,
    quantity: c.quantity,
    total,
    revision: 1,
    status: 'completed',
    escrow: 0,
    stockHeld: 0,
    paid: total,
    refunded: 0,
    delivered: true,
    deliveredAt: at,
    at,
    statements: [],
    counter: true,
    ...(offer.sellerAccount ? { sellerAccount: { ...offer.sellerAccount } } : {}),
    ...(buyerAccount ? { buyerAccount } : {}),
  };
  const stockTransfers: StockTransfer[] = [
    buyerAccount === undefined
      ? escrowToBuyerStock(actorId, offer.commodity, c.quantity)
      : {
          from: 'escrow',
          to: buyerAccount.id,
          commodity: offer.commodity,
          quantity: c.quantity,
          toKind: 'enterprise',
        },
  ];
  const transactions = [
    createMoneyTransfer({
      transactionId,
      reason: 'orders.buy-now',
      from:
        buyerAccount === undefined
          ? economicAccount('agent', actorId)
          : economicAccount('enterprise', buyerAccount.id),
      to: sellerParty(offer).account,
      amount: total,
    }),
  ];
  return {
    accepted: true,
    events: [
      { type: 'OfferChanged', offer: nextOffer },
      { type: 'OrderChanged', order },
    ],
    transactions,
    stockTransfers,
  };
}

/**
 * Unified one-step purchase primitive for published offers (`orders.buy-now`):
 * - Counter offers (`offer.counter === true`) delegate strictly to `decideCounterBuyNow` so
 *   existing shelf-escrow semantics remain byte-for-byte identical.
 * - Non-counter goods offers where the buyer is present for immediate handover settle atomically
 *   in one step (`status: 'completed'`, direct cash & stock transfer, remaining quota reduced).
 * - Non-counter offers requiring later fulfilment (remote wholesale, `shipped`, `servedOnSite`,
 *   or `service`) lock payment (and goods stock when applicable) straight into escrow
 *   (`status: 'paid'`, never a deadlocked unaccepted/unpaid `pending` order).
 */
export function decideOfferBuyNow(
  s: CommerceState,
  actorId: string,
  at: number,
  c: Extract<CommerceCommand, { type: 'orders.buy-now' }>,
  ports: CommercePorts,
  transactionId: string,
): CommerceDecision {
  const offer = s.offers[c.offerId];
  if (offer?.counter === true) return decideCounterBuyNow(s, actorId, at, c, ports, transactionId);
  const no = (reason: RefusalReason): CommerceDecision => ({ accepted: false, reason });
  if (!offer?.active || offer.revision !== c.offerRevision)
    return no(refusal('offer-unavailable-or-revised'));
  if (offer.sellerId === actorId) return no(refusal('cannot-buy-own-offer'));
  const enterpriseRefusal = enterpriseBuyerRefusal(s, ports, actorId, offer);
  if (enterpriseRefusal) return no(enterpriseRefusal);
  if (Object.hasOwn(s.orders, c.id) || !Number.isSafeInteger(c.quantity) || c.quantity < 1)
    return no('invalid-order-quantity-or-id');
  if (c.quantity > offer.maxQuantity)
    return no(refusal('stock-short', { commodity: offer.commodity }));
  const buyerAccount =
    c.asEnterpriseId === undefined
      ? undefined
      : { kind: 'enterprise' as const, id: c.asEnterpriseId };
  if (buyerAccount !== undefined) {
    const refused = enterpriseSellerRefusal(s, ports, actorId, buyerAccount.id);
    if (refused) return no(refused);
    if (offer.sellerAccount?.id === buyerAccount.id) return no(refusal('cannot-buy-own-offer'));
  }
  if (offer.servedOnSite && !ports.isAt?.(actorId, offer.placeId!))
    return no(refusal('served-on-site-at', { placeId: offer.placeId! }));
  if (offer.deliveryMode === 'shipped') {
    if (c.pickupPointId === undefined) return no('shipped-order-needs-pickup-point-id');
    if (!ports.pickupPoint?.(c.pickupPointId)) return no(`not-a-pickup-point:${c.pickupPointId}`);
  } else if (c.pickupPointId !== undefined)
    return no(refusal('pickup-point-only-for-shipped-offers'));
  const total = roundCents(offer.unitPrice * c.quantity);
  if (!Number.isFinite(total) || total > s.policy.maxAmount)
    return no(refusal('order-total-limit'));
  const buyerSide =
    buyerAccount === undefined ? { buyerId: actorId } : { buyerId: actorId, buyerAccount };
  if (buyerBalance(ports, buyerSide) < total) return no(refusal('insufficient-balance'));
  if (offer.kind === 'goods' && sellerStock(ports, offer, offer.commodity) < c.quantity)
    return no(refusal('insufficient-stock'));

  const canSpotSettle =
    offer.kind === 'goods' &&
    offer.servedOnSite !== true &&
    offer.deliveryMode !== 'shipped' &&
    offer.deliveryMode !== 'remote' &&
    (offer.placeId !== undefined
      ? ports.isAt?.(actorId, offer.placeId) === true
      : ports.coLocated(actorId, offer.sellerId));
  const remaining = offer.maxQuantity - c.quantity;
  const nextOffer: Offer = {
    ...offer,
    maxQuantity: remaining,
    active: remaining > 0,
    revision: offer.revision + 1,
  };
  const baseOrder: Order = {
    id: c.id,
    offerId: offer.id,
    offerRevision: offer.revision,
    sellerId: offer.sellerId,
    buyerId: actorId,
    kind: offer.kind,
    ...(offer.deliveryMode === undefined ? {} : { deliveryMode: offer.deliveryMode }),
    ...(c.pickupPointId === undefined ? {} : { pickupPointId: c.pickupPointId }),
    ...(offer.placeId === undefined ? {} : { placeId: offer.placeId }),
    ...(offer.servedOnSite ? { servedOnSite: true as const } : {}),
    ...(offer.confirmationTimeoutMs === undefined
      ? {}
      : { confirmationTimeoutMs: offer.confirmationTimeoutMs }),
    ...(offer.sellerAccount ? { sellerAccount: { ...offer.sellerAccount } } : {}),
    ...(buyerAccount ? { buyerAccount } : {}),
    commodity: offer.commodity,
    terms: offer.description,
    quantity: c.quantity,
    total,
    revision: 1,
    status: canSpotSettle ? 'completed' : 'paid',
    escrow: canSpotSettle ? 0 : total,
    stockHeld: canSpotSettle || offer.kind !== 'goods' ? 0 : c.quantity,
    paid: total,
    refunded: 0,
    delivered: canSpotSettle,
    ...(canSpotSettle ? { deliveredAt: at } : {}),
    at,
    statements: [],
  };
  const buyer = buyerParty(buyerSide);
  const seller = sellerParty(offer);
  const escrow = economicAccount('public-service', 'resident-commerce');
  const transactions = [
    createMoneyTransfer({
      transactionId,
      reason: 'orders.buy-now',
      from: buyer.account,
      to: canSpotSettle ? seller.account : escrow,
      amount: total,
    }),
  ];
  const stockTransfers: StockTransfer[] =
    offer.kind !== 'goods'
      ? []
      : canSpotSettle
        ? [
            {
              from: seller.stock.id,
              to: buyer.stock.id,
              commodity: offer.commodity,
              quantity: c.quantity,
              ...(seller.stock.kind ? { fromKind: seller.stock.kind } : {}),
              ...(buyer.stock.kind ? { toKind: buyer.stock.kind } : {}),
            },
          ]
        : [sellerToEscrowStock(offer, offer.commodity, c.quantity)];
  return {
    accepted: true,
    events: [
      { type: 'OfferChanged', offer: nextOffer },
      { type: 'OrderChanged', order: baseOrder },
    ],
    transactions,
    stockTransfers,
  };
}

/** commerce-counter-v1: goods on a dead resident's own counter shelf go back through the estate. */
export function counterShelfReturn(offer: Offer):
  | {
      event: { type: 'OfferChanged'; offer: Offer };
      goods: { to: string; commodity: string; quantity: number };
    }
  | undefined {
  const shelf = offer.shelf ?? 0;
  if (shelf < 1) return undefined;
  return {
    event: {
      type: 'OfferChanged',
      offer: { ...offer, active: false, shelf: 0, revision: offer.revision + 1 },
    },
    goods: { to: offer.sellerId, commodity: offer.commodity, quantity: shelf },
  };
}
