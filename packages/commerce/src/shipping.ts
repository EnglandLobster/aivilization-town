import type { CommerceState, Order } from './model';

/**
 * town-logistics-v1: a shipped order. The seller fulfils it by sending the goods the order holds in
 * a parcel to the pickup point the buyer named; the payment stays in escrow. When the buyer collects
 * the parcel the order is delivered and the existing confirm, dispute, refund and settlement rules
 * apply. If the parcel goes back uncollected, either party may cancel the order (`orders.cancel`):
 * the payment returns to the buyer and the goods return to the seller in the parcel.
 */
export function decideOrderShipment(
  s: CommerceState,
  actorId: string,
  at: number,
  input: {
    readonly id: string;
    readonly expectedRevision: number;
    readonly parcelId: string;
    /** Current enterprise authorization for an enterprise order's seller party. */
    readonly enterpriseMayAct?: (actorId: string, enterpriseId: string) => boolean;
    /** Old personal shipment records: the signing seller acted personally, before senderAccount. */
    readonly legacySellerIdOnly?: boolean;
  },
):
  | {
      readonly accepted: true;
      readonly order: Order;
      readonly commodity: string;
      readonly quantity: number;
      readonly destinationId: string;
    }
  | { readonly accepted: false; readonly reason: string } {
  const no = (reason: string) => ({ accepted: false as const, reason });
  const o = Object.hasOwn(s.orders, input.id) ? s.orders[input.id] : undefined;
  if (!o) return no('order-not-found');
  // The current seller party ships: a departing signature-only publisher cannot move an
  // enterprise's goods, and the current manager can.
  const sellerParty =
    actorId !== o.buyerId &&
    (o.sellerAccount === undefined || input.legacySellerIdOnly === true
      ? o.sellerId === actorId
      : !!input.enterpriseMayAct?.(actorId, o.sellerAccount.id));
  if (o.buyerId !== actorId && o.sellerAccount !== undefined && !sellerParty)
    return no('not-authorized-for-enterprise');
  if (o.buyerId !== actorId && !sellerParty) return no('order-not-found');
  if (!sellerParty) return no('only-the-seller-ships');
  if (o.revision !== input.expectedRevision) return no('revision-conflict');
  if (o.deliveryMode !== 'shipped' || o.pickupPointId === undefined)
    return no('order-is-not-shipped-delivery');
  if (o.status !== 'paid') return no('seller-paid-required');
  if (o.kind !== 'goods' || !(o.stockHeld > 0)) return no('order-holds-no-goods');
  return {
    accepted: true,
    commodity: o.commodity,
    quantity: o.stockHeld,
    destinationId: o.pickupPointId,
    order: {
      ...o,
      revision: o.revision + 1,
      status: 'shipped',
      stockHeld: 0,
      parcelId: input.parcelId,
      statements: [
        ...o.statements,
        { authorId: actorId, kind: 'shipped', content: `parcel ${input.parcelId}`, at },
      ],
    },
  };
}

/** The buyer collected the order's parcel: delivered. Undefined when the order no longer waits on it. */
export function shippedOrderCollected(
  o: Order,
  input: { readonly parcelId: string; readonly by: string; readonly at: number },
): Order | undefined {
  if (o.status !== 'shipped' || o.parcelId !== input.parcelId || o.buyerId !== input.by)
    return undefined;
  return {
    ...o,
    revision: o.revision + 1,
    status: 'delivered',
    delivered: true,
    // order-settlement-v2: the confirmation window runs from collection.
    ...(o.confirmationTimeoutMs === undefined ? {} : { deliveredAt: input.at }),
    statements: [
      ...o.statements,
      {
        authorId: input.by,
        kind: 'parcel-collected',
        content: `parcel ${input.parcelId}`,
        at: input.at,
      },
    ],
  };
}
