import { refusal, type RefusalReason } from '@aivilization/sim-core';
import {
  createMoneyTransfer,
  economicAccount,
  roundCents,
  type EconomicAccount,
} from '@aivilization/economy';
import {
  actsForBuyer,
  actsForSeller,
  buyerParty,
  enterpriseBuyerRefusal,
  escrowToBuyerAccountStock,
  keptAtShop,
  escrowToSellerStock,
  notToHandOver,
  sellerBalance,
  sellerOperational,
  sellerParty,
  sellerStock,
  sellerToEscrowStock,
  type CommerceGuidance,
  type CommerceCommand,
  type CommerceDecision,
  type CommercePorts,
  type CommerceState,
  type Order,
  type StockTransfer,
} from './model';
export function decideOrder(
  s: CommerceState,
  a: string,
  at: number,
  c: Extract<CommerceCommand, { type: `orders.${string}` }>,
  ports: CommercePorts,
  transactionId: string,
): CommerceDecision {
  const no = (reason: RefusalReason): CommerceDecision => ({ accepted: false, reason });
  const escrow = economicAccount('public-service', 'resident-commerce');
  if (c.type === 'orders.buy-now') return no('counter-offer-needs-buy-now');
  const cash = (from: EconomicAccount | 'escrow', to: EconomicAccount | 'escrow', amount: number) =>
    createMoneyTransfer({
      transactionId,
      reason: c.type,
      from: from === 'escrow' ? escrow : from,
      to: to === 'escrow' ? escrow : to,
      amount,
    });
  if (c.type === 'orders.create') {
    const offer = s.offers[c.offerId];
    if (!offer?.active || offer.revision !== c.offerRevision)
      return no(refusal('offer-unavailable-or-revised'));
    if (offer.counter === true) return no('counter-offer-needs-buy-now');
    if (offer.sellerId === a) return no(refusal('cannot-buy-own-offer'));
    const enterpriseRefusal = enterpriseBuyerRefusal(s, ports, a, offer);
    if (enterpriseRefusal) return no(enterpriseRefusal);
    if (Object.hasOwn(s.orders, c.id) || !Number.isSafeInteger(c.quantity) || c.quantity < 1)
      return no('invalid-order-quantity-or-id');
    if (c.quantity > offer.maxQuantity)
      return no(refusal('stock-short', { commodity: offer.commodity }));
    // market-street-v1: a meal (or any service) served on site is ordered by someone who is there.
    if (offer.servedOnSite && !ports.isAt?.(a, offer.placeId!))
      return no(refusal('served-on-site-at', { placeId: offer.placeId! }));
    // town-logistics-v1: a shipped order names the pickup point it is to be sent to.
    if (offer.deliveryMode === 'shipped') {
      if (c.pickupPointId === undefined) return no('shipped-order-needs-pickup-point-id');
      if (!ports.pickupPoint?.(c.pickupPointId)) return no(`not-a-pickup-point:${c.pickupPointId}`);
    } else if (c.pickupPointId !== undefined)
      return no(refusal('pickup-point-only-for-shipped-offers'));
    const total = roundCents(offer.unitPrice * c.quantity);
    if (!Number.isFinite(total) || total > s.policy.maxAmount)
      return no(refusal('order-total-limit'));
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
      ...(offer.sellerAccount ? { sellerAccount: { ...offer.sellerAccount } } : {}),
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
  const buyer = old !== undefined && actsForBuyer(ports, a, old);
  // A buyer never acts as the seller of their own order, even after joining the seller firm.
  const seller = old !== undefined && !buyer && actsForSeller(ports, a, old);
  if (!old || (!buyer && !seller)) return no(refusal('order-not-found'));
  if (c.expectedRevision !== old.revision) return no(refusal('revision-conflict'));
  const o = { ...old, revision: old.revision + 1 };
  const transactions = [];
  const stockTransfers: StockTransfer[] = [];
  /** Money the seller side could not take because the enterprise no longer operates. */
  const sellerUnavailable = !sellerOperational(ports, o);
  const buyerAccount = buyerParty(o).account;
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
      proposedByRole: buyer ? 'buyer' : 'seller',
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
    const proposedBy =
      proposal.proposedByRole ?? (proposal.authorId === old.buyerId ? 'buyer' : 'seller');
    if (c.accept) {
      // The other side must answer: a seller proposal is the buyer's to accept, and a buyer
      // proposal is the current seller party's (never another manager on the proposer's side).
      if (proposedBy === 'seller' ? !buyer : !seller) return no('counterparty-consent-required');
      if (proposal.authorId === a) return no('counterparty-consent-required');
    }
    o.settlement = {
      ...proposal,
      status: c.accept ? 'accepted' : 'declined',
      respondedBy: a,
      respondedByRole: proposedBy === 'seller' ? 'buyer' : 'seller',
    };
    if (c.accept) {
      if (proposal.refundAmount > o.escrow) return no('settlement-escrow-changed');
      if (proposal.refundAmount > 0)
        transactions.push({
          ...cash('escrow', buyerAccount, proposal.refundAmount),
          transactionId: transactionId + '-refund',
        });
      const released = o.escrow - proposal.refundAmount;
      if (released > 0) {
        if (sellerUnavailable) {
          transactions.push({
            ...cash('escrow', buyerAccount, released),
            transactionId: transactionId + '-release',
          });
          o.refunded += released;
        } else
          transactions.push({
            ...cash('escrow', sellerParty(o).account, released),
            transactionId: transactionId + '-release',
          });
      }
      o.refunded += proposal.refundAmount;
      o.escrow = 0;
      if (o.stockHeld > 0) {
        stockTransfers.push(escrowToSellerStock(o, o.commodity, o.stockHeld));
        o.stockHeld = 0;
      }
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
    if (!seller || o.status !== 'pending') return no(refusal('seller-pending-required'));
    if (o.kind === 'goods') {
      if (sellerStock(ports, o, o.commodity) < o.quantity) return no(refusal('insufficient-stock'));
      stockTransfers.push(sellerToEscrowStock(o, o.commodity, o.quantity));
      o.stockHeld = o.quantity;
    }
    o.status = 'accepted';
  } else if (c.type === 'orders.pay') {
    if (!buyer || o.status !== 'accepted') return no('buyer-accepted-required');
    if (ports.balance(a) < o.total) return no(refusal('insufficient-balance'));
    transactions.push(cash(economicAccount('agent', a), 'escrow', o.total));
    o.escrow = o.total;
    o.paid = o.total;
    o.status = 'paid';
  } else if (c.type === 'orders.deliver') {
    if (!seller) return no(refusal('wait-for-seller-delivery'));
    if (o.status !== 'paid') return no(notToHandOver(o.status));
    if (o.deliveryMode === 'shipped') return no(refusal('shipped-order-requires-parcel'));
    const handoverWith = o.sellerAccount ? a : o.sellerId;
    if (o.deliveryMode !== 'remote' && !ports.coLocated(o.buyerId, handoverWith)) {
      if (!s.orderSettlement) return no(refusal('not-face-to-face'));
      return {
        accepted: false,
        reason: refusal('not-face-to-face'),
        guidance: inPersonDeliveryGuidance(o),
      };
    }
    if (o.servedOnSite && !ports.isAt?.(o.buyerId, o.placeId!))
      return no(refusal('served-on-site-at', { placeId: o.placeId! }));
    const deliveryText =
      c.content === undefined ? `delivered ${o.commodity} x${o.quantity}` : c.content;
    if (!deliveryText.trim() || deliveryText.length > s.policy.maxText)
      return no('delivery-statement-required');
    // Served on site, the goods stay held until the buyer, there, confirms and takes them.
    if (o.kind === 'goods' && !o.servedOnSite) {
      stockTransfers.push(escrowToBuyerAccountStock(o, o.commodity, o.stockHeld));
      o.stockHeld = 0;
    }
    o.statements = [...o.statements, { authorId: a, kind: 'delivery', content: deliveryText, at }];
    o.delivered = true;
    o.status = 'delivered';
    if (s.orderSettlement) o.deliveredAt = at;
  } else if (c.type === 'orders.confirm') {
    if (!buyer) return no('buyer-confirm-required');
    const toPickUp = keptAtShop(o) && !sellerUnavailable;
    if (o.status !== 'delivered' && !toPickUp)
      return no(o.status === 'shipped' ? 'order-parcel-in-transit' : 'order-not-delivered');
    if (toPickUp) {
      // As at the counter: whoever takes the goods is there.
      if (!ports.isAt?.(a, o.placeId!))
        return no(refusal('counter-buyer-must-be-at', { placeId: o.placeId! }));
      stockTransfers.push(escrowToBuyerAccountStock(o, o.commodity, o.stockHeld));
      o.stockHeld = 0;
      o.delivered = true;
      if (s.orderSettlement) o.deliveredAt = at;
    }
    if (o.servedOnSite) {
      if (!ports.isAt?.(a, o.placeId!))
        return no(refusal('served-on-site-at', { placeId: o.placeId! }));
      if (o.stockHeld > 0)
        stockTransfers.push(escrowToBuyerAccountStock(o, o.commodity, o.stockHeld));
      o.stockHeld = 0;
    }
    if (o.escrow > 0) {
      if (sellerUnavailable) {
        transactions.push(cash('escrow', buyerAccount, o.escrow));
        o.refunded += o.escrow;
        o.statements = [
          ...o.statements,
          {
            authorId: a,
            kind: 'seller-enterprise-not-operational',
            content:
              'The seller enterprise no longer operates: the payment was returned to the buyer.',
            at,
          },
        ];
        o.status = 'refunded';
      } else {
        transactions.push(cash('escrow', sellerParty(o).account, o.escrow));
        o.status = 'completed';
      }
    } else o.status = 'completed';
    o.escrow = 0;
  } else if (c.type === 'orders.cancel') {
    // town-logistics-v1: a shipped order is undone only once its parcel can no longer reach the
    // buyer; the goods go back to the seller in the parcel, the payment back to the buyer here.
    const returned = o.status === 'shipped' && ports.shipmentReturned?.(old) === true;
    if (!['pending', 'accepted', 'paid'].includes(o.status) && !returned)
      return no(
        o.status === 'shipped' ? 'shipped-order-parcel-still-on-its-way' : 'order-cannot-cancel',
      );
    if (o.escrow > 0) {
      transactions.push(cash('escrow', buyerAccount, o.escrow));
      o.refunded += o.escrow;
      o.escrow = 0;
    }
    if (o.stockHeld > 0) {
      stockTransfers.push(escrowToSellerStock(o, o.commodity, o.stockHeld));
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
    if (!seller) return no(refusal('only-the-seller-refunds'));
    if (!['paid', 'delivered', 'completed', 'disputed'].includes(o.status))
      return no(refusal('order-is-over'));
    if (amount > o.paid - o.refunded)
      return no(refusal('refund-above-paid', { leftCents: o.paid - o.refunded }));
    if (!Number.isFinite(amount) || amount <= 0) return no(refusal('invalid-refund'));
    const held = Math.min(o.escrow, amount),
      own = amount - held;
    if (own > 0 && sellerBalance(ports, o) < own) return no(refusal('insufficient-balance'));
    if (held > 0)
      transactions.push({
        ...cash('escrow', buyerAccount, held),
        transactionId: transactionId + '-escrow',
      });
    if (own > 0)
      transactions.push({
        ...cash(sellerParty(o).account, buyerAccount, own),
        transactionId: transactionId + '-seller',
      });
    o.escrow -= held;
    o.refunded += amount;
    if (o.refunded === o.paid) {
      o.status = 'refunded';
      if (o.stockHeld > 0) {
        stockTransfers.push(escrowToSellerStock(o, o.commodity, o.stockHeld));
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
function inPersonDeliveryGuidance(o: Pick<Order, 'id' | 'kind'>): CommerceGuidance {
  return o.kind === 'goods'
    ? {
        code: 'in-person-delivery-unavailable',
        suggestedDeliveryModes: ['shipped'],
        hint: `Meet the buyer at one place while both are idle to hand over order ${o.id}, or settle or cancel it; offer goods with deliveryMode shipped so later orders go by parcel.`,
      }
    : {
        code: 'in-person-delivery-unavailable',
        suggestedDeliveryModes: ['remote'],
        hint: `Meet the buyer at one place while both are idle to deliver order ${o.id}, or settle or cancel it; offer the service with deliveryMode remote so later orders need no meeting.`,
      };
}
