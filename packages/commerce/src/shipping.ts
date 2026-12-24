import { refusal } from '@aivilization/sim-core';
import { notToHandOver, type CommerceState, type Order } from './model';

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
    /** Allows dispatching a paid in-person goods order into local gig parcel delivery. */
    readonly allowGigDispatch?: boolean;
    /** Destination pickup point when upgrading an in-person order to gig parcel delivery. */
    readonly pickupPointId?: string;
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
  if (!o) return no(refusal('order-not-found'));
  // The current seller party ships: a departing signature-only publisher cannot move an
  // enterprise's goods, and the current manager can.
  const sellerParty =
    actorId !== o.buyerId &&
    (o.sellerAccount === undefined || input.legacySellerIdOnly === true
      ? o.sellerId === actorId
      : !!input.enterpriseMayAct?.(actorId, o.sellerAccount.id));
  if (o.buyerId !== actorId && o.sellerAccount !== undefined && !sellerParty)
    return no(refusal('enterprise-not-yours-to-trade'));
  if (o.buyerId !== actorId && !sellerParty) return no(refusal('order-not-found'));
  if (!sellerParty) return no(refusal('only-the-seller-ships'));
  if (o.revision !== input.expectedRevision) return no(refusal('revision-conflict'));
  const destinationId =
    input.allowGigDispatch === true ? (o.pickupPointId ?? input.pickupPointId) : o.pickupPointId;
  if (
    destinationId === undefined ||
    (input.allowGigDispatch !== true && o.deliveryMode !== 'shipped')
  )
    return no(refusal('order-is-not-shipped-delivery'));
  if (o.status !== 'paid') return no(notToHandOver(o.status));
  if (o.kind !== 'goods' || !(o.stockHeld > 0)) return no(refusal('order-holds-no-goods'));
  return {
    accepted: true,
    commodity: o.commodity,
    quantity: o.stockHeld,
    destinationId,
    order: {
      ...o,
      revision: o.revision + 1,
      status: 'shipped',
      ...(input.allowGigDispatch === true
        ? { deliveryMode: 'shipped' as const, pickupPointId: destinationId }
        : {}),
      stockHeld: 0,
      parcelId: input.parcelId,
      statements: [
        ...o.statements,
        { authorId: actorId, kind: 'shipped', content: `parcel ${input.parcelId}`, at },
      ],
    },
  };
}

/** The buyer collected the order's parcel (or a gig courier delivered it): delivered. */
export function shippedOrderCollected(
  o: Order,
  input: {
    readonly parcelId: string;
    readonly by: string;
    readonly at: number;
    readonly deliveredByCourier?: true;
  },
): Order | undefined {
  const validParty =
    input.deliveredByCourier === true ? input.by !== o.buyerId : o.buyerId === input.by;
  if (o.status !== 'shipped' || o.parcelId !== input.parcelId || !validParty) return undefined;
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
        kind: input.deliveredByCourier === true ? 'parcel-delivered' : 'parcel-collected',
        content: `parcel ${input.parcelId}`,
        at: input.at,
      },
    ],
  };
}
