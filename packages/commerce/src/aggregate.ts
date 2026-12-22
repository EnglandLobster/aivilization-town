import { refusal, type RefusalReason } from '@aivilization/sim-core';
import { createMoneyTransfer, economicAccount } from '@aivilization/economy';
import {
  actsForSeller,
  assertCommercePolicy,
  enterpriseSellerRefusal,
  escrowToSellerStock,
  sellerToEscrowStock,
  PAYMENT_PURPOSES,
  type CommerceCommand,
  type CommerceDecision,
  type CommercePorts,
  type CommerceState,
  type CommerceEvent,
  type Offer,
} from './model';
import { decideOrder } from './orders';
import {
  decideOfferBuyNow,
  decideCounterRestock,
  decideTakeOwnGoods,
  counterPublishRefusal,
} from './counter';
import { decideMarketReview } from './reviews';
export function decideCommerce(
  s: CommerceState,
  a: string,
  at: number,
  c: CommerceCommand,
  p: CommercePorts,
  transactionId: string,
): CommerceDecision {
  assertCommercePolicy(s.policy);
  const no = (reason: RefusalReason): CommerceDecision => ({ accepted: false, reason });
  const yes = (...events: CommerceEvent[]): CommerceDecision => ({
    accepted: true,
    events,
    transactions: [],
    stockTransfers: [],
  });
  const positive = (n: number) => Number.isFinite(n) && n > 0 && n <= s.policy.maxAmount;
  const text = (v: string) => v.trim().length > 0 && v.length <= s.policy.maxText;
  const transfer = (from: string, to: string, amount: number) =>
    createMoneyTransfer({
      transactionId,
      reason: c.type,
      from: economicAccount(
        from === 'escrow' ? 'public-service' : 'agent',
        from === 'escrow' ? 'resident-commerce' : from,
      ),
      to: economicAccount(
        to === 'escrow' ? 'public-service' : 'agent',
        to === 'escrow' ? 'resident-commerce' : to,
      ),
      amount,
    });
  if (!p.exists(a) || !Number.isSafeInteger(at) || at < 0) return no('invalid-actor-or-time');
  const isExistingOfferMutation =
    (c.type === 'offers.reprice' || c.type === 'offers.withdraw' || c.type === 'offers.restock') &&
    Object.hasOwn(s.offers, c.id);
  const isExistingOrderMutation =
    c.type.startsWith('orders.') &&
    c.type !== 'orders.create' &&
    c.type !== 'orders.buy-now' &&
    'id' in c &&
    Object.hasOwn(s.orders, c.id);
  if (
    'id' in c &&
    !isExistingOfferMutation &&
    !isExistingOrderMutation &&
    (!/^[a-zA-Z0-9][a-zA-Z0-9_:-]{0,95}$/.test(c.id) || c.id === 'constructor')
  )
    return no('invalid-id');
  if (c.type === 'reviews.post' || c.type === 'reviews.reply')
    return decideMarketReview(s, a, at, c, p);
  if (c.type === 'orders.buy-now') return decideOfferBuyNow(s, a, at, c, p, transactionId);
  if (c.type === 'offers.take-own') return decideTakeOwnGoods(s, a, at, c, p, transactionId);
  if (c.type.startsWith('orders.'))
    return decideOrder(
      s,
      a,
      at,
      c as Extract<CommerceCommand, { type: `orders.${string}` }>,
      p,
      transactionId,
    );
  if (c.type === 'offers.publish') {
    const settlement = s.orderSettlement;
    if (c.confirmationTimeoutMs !== undefined) {
      if (!settlement) return no('order-settlement-v2-not-enabled');
      if (
        !Number.isSafeInteger(c.confirmationTimeoutMs) ||
        c.confirmationTimeoutMs < settlement.minConfirmationTimeoutMs ||
        c.confirmationTimeoutMs > settlement.maxConfirmationTimeoutMs
      )
        return no(
          `invalid-confirmation-timeout:${settlement.minConfirmationTimeoutMs}-${settlement.maxConfirmationTimeoutMs}`,
        );
    }
    // commerce-enterprise-sellers-v1: the seller side of the record may be an enterprise. The
    // publisher stays the signature; only current enterprise authorization decides who may act.
    const seller: Pick<Offer, 'sellerId' | 'sellerAccount'> = c.asEnterpriseId
      ? { sellerId: a, sellerAccount: { kind: 'enterprise', id: c.asEnterpriseId } }
      : { sellerId: a };
    if (c.asEnterpriseId !== undefined) {
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_:-]{0,95}$/.test(c.asEnterpriseId)) return no('invalid-id');
      const refused = enterpriseSellerRefusal(s, p, a, c.asEnterpriseId);
      if (refused) return no(refused);
    }
    // order-settlement-v2: goods with no delivery mode go by parcel where the network runs.
    const pc =
      settlement &&
      c.deliveryMode === undefined &&
      c.kind === 'goods' &&
      c.servedOnSite !== true &&
      c.placeId === undefined &&
      p.pickupPoint &&
      settlement.goodsDefaultDeliveryMode === 'shipped'
        ? { ...c, deliveryMode: 'shipped' as const }
        : c;
    // commerce-counter-v1: a shelf exists only on a counter offer; never drop it silently.
    if (c.shelf !== undefined && c.counter !== true) return no('counter-required-for-shelf');
    if (c.counter === true) {
      const refused = counterPublishRefusal(s, p, a, pc, seller);
      if (refused) return no(refused);
    }
    if (
      Object.hasOwn(s.offers, pc.id) ||
      !text(pc.description) ||
      !positive(pc.unitPrice) ||
      !Number.isSafeInteger(pc.maxQuantity) ||
      pc.maxQuantity < 1 ||
      pc.maxQuantity > 1000000
    )
      return no('invalid-offer');
    if (pc.kind === 'goods' && !p.commodityExists(pc.commodity))
      return no(refusal('unknown-commodity'));
    if (pc.kind !== 'goods' && pc.kind !== 'service') return no('invalid-offer-kind');
    if (
      pc.deliveryMode !== undefined &&
      (!['in-person', 'remote', 'shipped'].includes(pc.deliveryMode) ||
        (pc.kind === 'goods' && pc.deliveryMode === 'remote') ||
        (pc.kind !== 'goods' && pc.deliveryMode === 'shipped'))
    )
      return no('invalid-delivery-mode');
    // town-logistics-v1: shipped goods go by parcel, so only where the parcel network runs.
    if (pc.deliveryMode === 'shipped' && !p.pickupPoint) return no('logistics-not-enabled');
    // market-street-v1: the place of sale, and service there.
    if ((pc.placeId !== undefined || pc.servedOnSite !== undefined) && !s.market)
      return no('market-street-not-enabled');
    if (pc.servedOnSite !== undefined && typeof pc.servedOnSite !== 'boolean')
      return no('invalid-served-on-site');
    if (pc.servedOnSite === true) {
      if (pc.placeId === undefined) return no('served-on-site-needs-place-id');
      if (pc.deliveryMode === 'remote' || pc.deliveryMode === 'shipped')
        return no('served-on-site-is-in-person');
      if (pc.kind === 'goods' && p.edible?.(pc.commodity) !== true)
        return no('served-on-site-goods-must-be-food');
    }
    if (pc.placeId !== undefined) {
      const refused = p.placeOfSale ? p.placeOfSale(a, pc.placeId) : 'unknown-place';
      if (refused) return no(`${refused}:${pc.placeId}`);
    }
    const offer: Offer = {
      id: pc.id,
      sellerId: a,
      kind: pc.kind,
      ...(pc.counter === true
        ? { deliveryMode: 'in-person' as const }
        : pc.deliveryMode === undefined
          ? {}
          : { deliveryMode: pc.deliveryMode }),
      commodity: pc.commodity,
      description: pc.description,
      unitPrice: pc.unitPrice,
      maxQuantity: pc.maxQuantity,
      revision: 1,
      active: true,
      at,
      ...(pc.placeId === undefined ? {} : { placeId: pc.placeId }),
      ...(pc.servedOnSite === true ? { servedOnSite: true as const } : {}),
      ...(settlement
        ? {
            confirmationTimeoutMs:
              pc.confirmationTimeoutMs ?? settlement.defaultConfirmationTimeoutMs,
          }
        : {}),
      ...(seller.sellerAccount ? { sellerAccount: { ...seller.sellerAccount } } : {}),
      ...(pc.counter === true ? { counter: true as const, shelf: pc.shelf } : {}),
    };
    return {
      accepted: true,
      events: [{ type: 'OfferChanged', offer }],
      transactions: [],
      stockTransfers:
        pc.counter === true && pc.shelf !== undefined
          ? [sellerToEscrowStock(seller, pc.commodity, pc.shelf)]
          : [],
    };
  }
  if (c.type === 'offers.withdraw') {
    const o = s.offers[c.id];
    if (!o || !actsForSeller(p, a, o)) return no(refusal('offer-not-yours'));
    if (o.revision !== c.expectedRevision) return no(refusal('revision-conflict'));
    const shelf = o.shelf ?? 0;
    if (shelf > 0 && (o.placeId === undefined || p.isAt?.(a, o.placeId) !== true))
      return no(refusal('counter-withdraw-at-place', { placeId: o.placeId ?? '' }));
    return {
      accepted: true,
      events: [
        {
          type: 'OfferChanged',
          offer: {
            ...o,
            active: false,
            revision: o.revision + 1,
            ...(shelf > 0 ? { shelf: 0 } : {}),
          },
        },
      ],
      transactions: [],
      stockTransfers: shelf > 0 ? [escrowToSellerStock(o, o.commodity, shelf)] : [],
    };
  }
  if (c.type === 'offers.restock') return decideCounterRestock(s, a, c, p);
  if (c.type === 'offers.reprice') {
    const o = s.offers[c.id];
    if (!o || !actsForSeller(p, a, o)) return no(refusal('offer-not-yours'));
    if (!o.active) return no(refusal('offer-unavailable-or-revised'));
    if (o.revision !== c.expectedRevision) return no(refusal('revision-conflict'));
    if (!positive(c.unitPrice)) return no('invalid-offer');
    return yes({
      type: 'OfferChanged',
      offer: { ...o, unitPrice: c.unitPrice, revision: o.revision + 1 },
    });
  }
  if (c.type === 'payments.transfer') {
    if (!positive(c.amount) || !Number.isSafeInteger(c.amount) || !text(c.note))
      return no('invalid-transfer');
    if (c.purpose !== undefined && !(PAYMENT_PURPOSES as readonly string[]).includes(c.purpose))
      return no('invalid-purpose');
    if (c.ref !== undefined && (typeof c.ref !== 'string' || c.ref.trim() === ''))
      return no('invalid-ref');
    const party = p.paymentParty;
    const targetExists = party ? party.exists(c.targetId) : p.exists(c.targetId);
    if (!targetExists) return no(refusal('payee-not-found'));
    const fromParty = c.asEnterpriseId === undefined ? a : `enterprise:${c.asEnterpriseId}`;
    if (
      c.asEnterpriseId !== undefined &&
      !(
        party?.canActAsEnterprise(a, c.asEnterpriseId) ??
        (p.enterprise?.operational(c.asEnterpriseId) === true &&
          p.enterprise.mayAct(a, c.asEnterpriseId))
      )
    )
      return no(refusal('enterprise-not-yours-to-trade'));
    const canonicalFrom = party ? party.canonicalId(fromParty) : fromParty;
    const canonicalTo = party ? party.canonicalId(c.targetId) : c.targetId;
    if (canonicalFrom === canonicalTo) return no(refusal('payment-to-self'));
    const available = party ? party.balance(fromParty) : p.balance(a);
    if (available < c.amount) return no(refusal('insufficient-balance'));
    const transaction = party
      ? createMoneyTransfer({
          transactionId,
          reason: c.type,
          from: party.accountOf(fromParty),
          to: party.accountOf(c.targetId),
          amount: c.amount,
        })
      : transfer(a, c.targetId, c.amount);
    return {
      accepted: true,
      events: [
        {
          type: 'PaymentReceiptRecorded',
          receipt: {
            id: `${transactionId}:receipt`,
            fromId: canonicalFrom,
            toId: canonicalTo,
            amount: c.amount,
            note: c.note,
            at,
            ...(c.purpose === undefined ? {} : { purpose: c.purpose }),
            ...(c.ref === undefined ? {} : { ref: c.ref }),
            ...(c.asEnterpriseId === undefined ? {} : { actorId: a }),
          },
        },
      ],
      transactions: [transaction],
      stockTransfers: [],
    };
  }
  if (c.type === 'payments.request') {
    if (
      Object.hasOwn(s.requests, c.id) ||
      !positive(c.amountEach) ||
      !text(c.description) ||
      c.payers.length < 1 ||
      c.payers.length > s.policy.maxParticipants ||
      new Set(c.payers).size !== c.payers.length ||
      c.payers.some((id) => id === a || !p.exists(id))
    )
      return no('invalid-payment-request');
    return yes({
      type: 'PaymentRequestChanged',
      request: {
        id: c.id,
        requesterId: a,
        payers: c.payers,
        amountEach: c.amountEach,
        paidBy: [],
        description: c.description,
        closed: false,
        revision: 1,
        at,
      },
    });
  }
  if (c.type === 'payments.pay' || c.type === 'payments.cancel') {
    const r = s.requests[c.id];
    if (!r) return no('payment-request-not-found');
    if (r.revision !== c.expectedRevision) return no(refusal('revision-conflict'));
    if (r.closed) return no('request-closed');
    if (c.type === 'payments.cancel') {
      if (a !== r.requesterId) return no('requester-required');
      return yes({
        type: 'PaymentRequestChanged',
        request: { ...r, closed: true, revision: r.revision + 1 },
      });
    }
    if (!r.payers.includes(a) || r.paidBy.includes(a)) return no('not-a-pending-payer');
    if (p.balance(a) < r.amountEach) return no(refusal('insufficient-balance'));
    const paidBy = [...r.paidBy, a];
    return {
      accepted: true,
      events: [
        {
          type: 'PaymentRequestChanged',
          request: {
            ...r,
            paidBy,
            closed: paidBy.length === r.payers.length,
            revision: r.revision + 1,
          },
        },
        {
          type: 'PaymentReceiptRecorded',
          receipt: {
            id: `${transactionId}:receipt`,
            fromId: a,
            toId: r.requesterId,
            amount: r.amountEach,
            note: r.description,
            at,
          },
        },
      ],
      transactions: [transfer(a, r.requesterId, r.amountEach)],
      stockTransfers: [],
    };
  }
  if (c.type === 'deposits.lock') {
    if (
      Object.hasOwn(s.deposits, c.id) ||
      !p.exists(c.beneficiaryId) ||
      c.beneficiaryId === a ||
      !positive(c.amount) ||
      !text(c.purpose)
    )
      return no(refusal('invalid-deposit'));
    if (p.balance(a) < c.amount) return no(refusal('insufficient-balance'));
    return {
      accepted: true,
      events: [
        {
          type: 'DepositChanged',
          deposit: {
            id: c.id,
            payerId: a,
            beneficiaryId: c.beneficiaryId,
            amount: c.amount,
            held: c.amount,
            purpose: c.purpose,
            status: 'held',
            revision: 1,
            at,
          },
        },
      ],
      transactions: [transfer(a, 'escrow', c.amount)],
      stockTransfers: [],
    };
  }
  if (c.type === 'deposits.release' || c.type === 'deposits.settle') {
    const d = s.deposits[c.id];
    if (!d || d.status !== 'held') return no('deposit-not-held');
    if (d.revision !== c.expectedRevision) return no(refusal('revision-conflict'));
    if (a !== (c.type === 'deposits.release' ? d.beneficiaryId : d.payerId))
      return no('deposit-authorization-required');
    return {
      accepted: true,
      events: [
        {
          type: 'DepositChanged',
          deposit: {
            ...d,
            held: 0,
            status: c.type === 'deposits.release' ? 'returned' : 'settled',
            revision: d.revision + 1,
          },
        },
      ],
      transactions: [
        transfer('escrow', c.type === 'deposits.release' ? d.payerId : d.beneficiaryId, d.held),
      ],
      stockTransfers: [],
    };
  }
  return no('unknown-commerce-command');
}
