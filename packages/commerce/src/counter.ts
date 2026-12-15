import { createMoneyTransfer, economicAccount, roundCents } from '@aivilization/economy';
import {
  actsForSeller,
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
  if (sellerStock(ports, seller, c.commodity) < c.shelf) return 'insufficient-stock';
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
  const no = (reason: string): CommerceDecision => ({ accepted: false, reason });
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
  if (sellerStock(ports, offer, offer.commodity) < c.quantity) return no('insufficient-stock');
  const next: Offer = { ...offer, shelf: (offer.shelf ?? 0) + c.quantity };
  return {
    accepted: true,
    events: [{ type: 'OfferChanged', offer: next }],
    transactions: [],
    stockTransfers: [sellerToEscrowStock(offer, offer.commodity, c.quantity)],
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
  const no = (reason: string): CommerceDecision => ({ accepted: false, reason });
  if (!s.counter) return no('counter-not-enabled');
  const offer = s.offers[c.offerId];
  if (!offer?.active || offer.counter !== true || offer.revision !== c.offerRevision)
    return no('offer-unavailable-or-revised');
  if (offer.sellerId === actorId) return no('cannot-buy-own-offer');
  if (Object.hasOwn(s.orders, c.id)) return no('invalid-order-quantity-or-id');
  const shelf = offer.shelf ?? 0;
  if (shelf < 1) return no('counter-shelf-empty');
  if (!Number.isSafeInteger(c.quantity) || c.quantity < 1)
    return no('invalid-order-quantity-or-id');
  // Counter stock is the live shelf: old restock facts may still carry a smaller opening-stock
  // maxQuantity, but the buyer may take any whole quantity the shelf actually holds.
  if (c.quantity > shelf) return no('counter-shelf-empty');
  if (offer.placeId === undefined || ports.isAt?.(actorId, offer.placeId) !== true)
    return no(`counter-buyer-must-be-at:${offer.placeId ?? ''}`);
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
    if (offer.sellerAccount?.id === buyerAccount.id) return no('cannot-buy-own-offer');
  }
  const total = roundCents(offer.unitPrice * c.quantity);
  if (!Number.isFinite(total) || total > s.policy.maxAmount) return no('order-total-limit');
  const funds =
    buyerAccount === undefined
      ? ports.balance(actorId)
      : (ports.enterprise?.balance(buyerAccount.id) ?? 0);
  if (funds < total) return no('insufficient-balance');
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

/** Kept for callers that need to know a counter stock move returns to an enterprise seller. */
export function counterEscrowToSeller(offer: Offer, quantity: number): StockTransfer {
  return escrowToSellerStock(offer, offer.commodity, quantity);
}
