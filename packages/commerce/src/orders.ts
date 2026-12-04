import { createMoneyTransfer, economicAccount } from '@aivilization/economy';
import type {
  CommerceGuidance,
  CommerceCommand,
  CommerceDecision,
  CommercePorts,
  CommerceState,
  Order,
  StockTransfer,
} from './model';
export function decideOrder(
  s: CommerceState,
  a: string,
  at: number,
  c: Extract<CommerceCommand, { type: `orders.${string}` }>,
  ports: CommercePorts,
  transactionId: string,
): CommerceDecision {
  const no = (reason: string): CommerceDecision => ({ accepted: false, reason });
  const escrow = economicAccount('public-service', 'resident-commerce');
  const cash = (from: string, to: string, amount: number) =>
    createMoneyTransfer({
      transactionId,
      reason: c.type,
      from: from === 'escrow' ? escrow : economicAccount('agent', from),
      to: to === 'escrow' ? escrow : economicAccount('agent', to),
      amount,
    });
  if (c.type === 'orders.create') {
    const offer = s.offers[c.offerId];
    if (!offer?.active || offer.revision !== c.offerRevision)
      return no('offer-unavailable-or-revised');
    if (offer.sellerId === a) return no('cannot-buy-own-offer');
    if (
      Object.hasOwn(s.orders, c.id) ||
      !Number.isSafeInteger(c.quantity) ||
      c.quantity < 1 ||
      c.quantity > offer.maxQuantity
    )
      return no('invalid-order-quantity-or-id');
    // market-street-v1: a meal (or any service) served on site is ordered by someone who is there.
    if (offer.servedOnSite && !ports.isAt?.(a, offer.placeId!))
      return no(`served-on-site:buyer-must-be-at:${offer.placeId}`);
    // town-logistics-v1: a shipped order names the pickup point it is to be sent to.
    if (offer.deliveryMode === 'shipped') {
      if (c.pickupPointId === undefined) return no('shipped-order-needs-pickup-point-id');
      if (!ports.pickupPoint?.(c.pickupPointId)) return no(`not-a-pickup-point:${c.pickupPointId}`);
    } else if (c.pickupPointId !== undefined) return no('pickup-point-only-for-shipped-offers');
    const total = offer.unitPrice * c.quantity;
    if (!Number.isFinite(total) || total > s.policy.maxAmount) return no('order-total-limit');
    const order: Order = {
      id: c.id,
      offerId: offer.id,
      offerRevision: offer.revision,
      sellerId: offer.sellerId,
      buyerId: a,
      kind: offer.kind,
      ...(offer.deliveryMode === undefined ? {} : { deliveryMode: offer.deliveryMode }),
      ...(c.pickupPointId === undefined ? {} : { pickupPointId: c.pickupPointId }),
      ...(offer.placeId === undefined ? {} : { placeId: offer.placeId }),
      ...(offer.servedOnSite ? { servedOnSite: true as const } : {}),
      ...(offer.confirmationTimeoutMs === undefined
        ? {}
        : { confirmationTimeoutMs: offer.confirmationTimeoutMs }),
      commodity: offer.commodity,
      terms: offer.description,
      quantity: c.quantity,
      total,
      revision: 1,
      status: 'pending',
      escrow: 0,
      stockHeld: 0,
      paid: 0,
      refunded: 0,
      delivered: false,
      at,
      statements: [],
    };
    return {
      accepted: true,
      events: [{ type: 'OrderChanged', order }],
      transactions: [],
      stockTransfers: [],
    };
  }
  const old = s.orders[c.id];
  if (!old || ![old.buyerId, old.sellerId].includes(a)) return no('order-not-found');
  if (c.expectedRevision !== old.revision) return no('revision-conflict');
  const o = { ...old, revision: old.revision + 1 };
  const transactions = [];
  const stockTransfers: StockTransfer[] = [];
  const seller = a === o.sellerId,
    buyer = a === o.buyerId;
  if (c.type === 'orders.propose-settlement') {
    if (
      !['paid', 'delivered', 'disputed'].includes(o.status) ||
      o.escrow <= 0 ||
      !Number.isFinite(c.amount) ||
      c.amount! < 0 ||
      c.amount! > o.escrow ||
      !c.content?.trim() ||
      c.content.length > s.policy.maxText
    )
      return no('invalid-settlement');
    o.settlement = {
      version: 'order-settlement-v1',
      authorId: a,
      refundAmount: c.amount!,
      terms: c.content,
      orderRevision: o.revision,
      status: 'proposed',
      at,
    };
    o.statements = [
      ...o.statements,
      { authorId: a, kind: 'settlement-proposed', content: c.content, at },
    ];
  } else if (c.type === 'orders.respond-settlement') {
    const proposal = old.settlement;
    if (
      !proposal ||
      proposal.status !== 'proposed' ||
      proposal.orderRevision !== old.revision ||
      typeof c.accept !== 'boolean'
    )
      return no('settlement-missing-or-stale');
    if (c.accept && proposal.authorId === a) return no('counterparty-consent-required');
    o.settlement = { ...proposal, status: c.accept ? 'accepted' : 'declined' };
    if (c.accept) {
      if (proposal.refundAmount > o.escrow) return no('settlement-escrow-changed');
      if (proposal.refundAmount > 0)
        transactions.push({
          ...cash('escrow', o.buyerId, proposal.refundAmount),
          transactionId: transactionId + '-refund',
        });
      const released = o.escrow - proposal.refundAmount;
      if (released > 0)
        transactions.push({
          ...cash('escrow', o.sellerId, released),
          transactionId: transactionId + '-release',
        });
      o.refunded += proposal.refundAmount;
      o.escrow = 0;
      if (o.stockHeld > 0)
        stockTransfers.push({
          from: 'escrow',
          to: o.sellerId,
          commodity: o.commodity,
          quantity: o.stockHeld,
        });
      o.stockHeld = 0;
      o.status = 'settled';
    }
    o.statements = [
      ...o.statements,
      {
        authorId: a,
        kind: c.accept ? 'settlement-accepted' : 'settlement-declined',
        content: proposal.terms,
        at,
      },
    ];
  } else if (c.type === 'orders.accept') {
    if (!seller || o.status !== 'pending') return no('seller-pending-required');
    if (o.kind === 'goods') {
      if (ports.stock(a, o.commodity) < o.quantity) return no('insufficient-stock');
      stockTransfers.push({ from: a, to: 'escrow', commodity: o.commodity, quantity: o.quantity });
      o.stockHeld = o.quantity;
    }
    o.status = 'accepted';
  } else if (c.type === 'orders.pay') {
    if (!buyer || o.status !== 'accepted') return no('buyer-accepted-required');
    if (ports.balance(a) < o.total) return no('insufficient-balance');
    transactions.push(cash(a, 'escrow', o.total));
    o.escrow = o.total;
    o.paid = o.total;
    o.status = 'paid';
  } else if (c.type === 'orders.deliver') {
    if (!seller || o.status !== 'paid') return no('seller-paid-required');
    if (o.deliveryMode === 'shipped')
      return no(`shipped-order-goes-by-parcel:town parcels send --order-id ${o.id}`);
    if (o.deliveryMode !== 'remote' && !ports.coLocated(o.buyerId, o.sellerId)) {
      if (!s.orderSettlement) return no('participants-must-be-idle-and-colocated');
      return {
        accepted: false,
        reason: 'participants-must-be-idle-and-colocated',
        guidance: inPersonDeliveryGuidance(o),
      };
    }
    if (o.servedOnSite && !ports.isAt?.(o.buyerId, o.placeId!))
      return no(`served-on-site:buyer-must-be-at:${o.placeId}`);
    if (!c.content?.trim() || c.content.length > s.policy.maxText)
      return no('delivery-statement-required');
    // Served on site, the goods stay held until the buyer, there, confirms and takes them.
    if (o.kind === 'goods' && !o.servedOnSite) {
      stockTransfers.push({
        from: 'escrow',
        to: o.buyerId,
        commodity: o.commodity,
        quantity: o.stockHeld,
      });
      o.stockHeld = 0;
    }
    o.statements = [...o.statements, { authorId: a, kind: 'delivery', content: c.content, at }];
    o.delivered = true;
    o.status = 'delivered';
    if (s.orderSettlement) o.deliveredAt = at;
  } else if (c.type === 'orders.confirm') {
    if (!buyer || o.status !== 'delivered') return no('buyer-delivered-required');
    if (o.servedOnSite) {
      if (!ports.isAt?.(a, o.placeId!)) return no(`served-on-site:confirm-at:${o.placeId}`);
      if (o.stockHeld > 0)
        stockTransfers.push({
          from: 'escrow',
          to: o.buyerId,
          commodity: o.commodity,
          quantity: o.stockHeld,
        });
      o.stockHeld = 0;
    }
    if (o.escrow > 0) transactions.push(cash('escrow', o.sellerId, o.escrow));
    o.escrow = 0;
    o.status = 'completed';
  } else if (c.type === 'orders.cancel') {
    // town-logistics-v1: a shipped order is undone only once its parcel can no longer reach the
    // buyer; the goods go back to the seller in the parcel, the payment back to the buyer here.
    const returned = o.status === 'shipped' && ports.shipmentReturned?.(old) === true;
    if (!['pending', 'accepted', 'paid'].includes(o.status) && !returned)
      return no(
        o.status === 'shipped' ? 'shipped-order-parcel-still-on-its-way' : 'order-cannot-cancel',
      );
    if (o.escrow > 0) {
      transactions.push(cash('escrow', o.buyerId, o.escrow));
      o.refunded += o.escrow;
      o.escrow = 0;
    }
    if (o.stockHeld > 0) {
      stockTransfers.push({
        from: 'escrow',
        to: o.sellerId,
        commodity: o.commodity,
        quantity: o.stockHeld,
      });
      o.stockHeld = 0;
    }
    o.status = 'cancelled';
  } else if (c.type === 'orders.dispute') {
    if (
      !['paid', 'delivered', 'completed', 'disputed'].includes(o.status) ||
      !c.content?.trim() ||
      c.content.length > s.policy.maxText
    )
      return no('invalid-dispute');
    o.status = 'disputed';
    o.statements = [...o.statements, { authorId: a, kind: 'dispute', content: c.content, at }];
  } else if (c.type === 'orders.refund') {
    const amount = c.amount ?? 0;
    if (
      !seller ||
      !['paid', 'delivered', 'completed', 'disputed'].includes(o.status) ||
      !Number.isFinite(amount) ||
      amount <= 0 ||
      amount > o.paid - o.refunded
    )
      return no('invalid-refund');
    const held = Math.min(o.escrow, amount),
      own = amount - held;
    if (ports.balance(a) < own) return no('insufficient-balance');
    if (held > 0)
      transactions.push({
        ...cash('escrow', o.buyerId, held),
        transactionId: transactionId + '-escrow',
      });
    if (own > 0)
      transactions.push({ ...cash(a, o.buyerId, own), transactionId: transactionId + '-seller' });
    o.escrow -= held;
    o.refunded += amount;
    if (o.refunded === o.paid) {
      o.status = 'refunded';
      if (o.stockHeld > 0) {
        stockTransfers.push({
          from: 'escrow',
          to: o.sellerId,
          commodity: o.commodity,
          quantity: o.stockHeld,
        });
        o.stockHeld = 0;
      }
    }
  }
  return {
    accepted: true,
    events: [{ type: 'OrderChanged', order: o }],
    transactions,
    stockTransfers,
  };
}

/**
 * order-settlement-v2: what to do when an in-person hand-over cannot happen now (the two are not
 * at one place, both idle). Goods can go by parcel on a shipped offer; a service can be remote.
 */
export function inPersonDeliveryGuidance(o: Pick<Order, 'id' | 'kind'>): CommerceGuidance {
  return o.kind === 'goods'
    ? {
        code: 'in-person-delivery-unavailable',
        suggestedDeliveryModes: ['shipped'],
        hint: `Meet the buyer at one place while both are idle to hand over order ${o.id}, or settle or cancel it; offer goods with deliveryMode shipped so later orders go by parcel (parcels send --order-id).`,
      }
    : {
        code: 'in-person-delivery-unavailable',
        suggestedDeliveryModes: ['remote'],
        hint: `Meet the buyer at one place while both are idle to deliver order ${o.id}, or settle or cancel it; offer the service with deliveryMode remote so later orders need no meeting.`,
      };
}
