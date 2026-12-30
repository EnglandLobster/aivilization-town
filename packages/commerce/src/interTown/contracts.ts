/**
 * An order from one town at a counter of another, or for goods two people agreed on. The buyer's
 * town: ordered → sent, once it hears which lorry has it → arrived; or refunded when none of it could
 * be served. The seller's town: ordered, while it waits at the counter for its lorry → sent, or
 * refunded. What part of it could not be served is paid back and is no longer part of it.
 */
export const INTER_TOWN_ORDER_STATUSES = ['ordered', 'sent', 'arrived', 'refunded'] as const;
export type InterTownOrderStatus = (typeof INTER_TOWN_ORDER_STATUSES)[number];

/** Paid for by whoever ordered it and not there yet. */
export const isUnderWay = ({ status }: { readonly status: InterTownOrderStatus }): boolean =>
  status === 'ordered' || status === 'sent';

/** One delivery of a deal: where the deal is written down, and which obligation it is there. */
export type DealDelivery = { readonly townId: string; readonly ref: string };

/** A counter of another town as that town last told of it. */
export type CounterElsewhere = {
  readonly offerId: string;
  readonly commodity: string;
  readonly unitPriceCents: number;
  /** On the shelf when they wrote. */
  readonly left: number;
  readonly sellerId: string;
  /** The firm whose counter it is; absent: the seller's own. */
  readonly enterpriseId?: string;
  readonly sellerName: string;
};

export type InterTownOrder = {
  readonly orderId: string;
  /** The counter it is ordered at; absent: it is for a deal. */
  readonly offerId?: string;
  readonly deal?: DealDelivery;
  readonly sellerTown: string;
  readonly sellerId: string;
  readonly sellerEnterpriseId?: string;
  readonly buyerTown: string;
  readonly buyerId: string;
  readonly buyerEnterpriseId?: string;
  /** For the town's own works, out of its treasury; `buyerId` is who ordered them. */
  readonly buyerWorksId?: string;
  readonly commodity: string;
  readonly quantity: number;
  /** The price they were told, and pay; the goods cost `quantity × unitPriceCents`. */
  readonly unitPriceCents: number;
  readonly goodsCents: number;
  readonly freightCents: number;
  readonly orderedAt: number;
  /** When it is there: by the timetable when it was ordered, then by the lorry that has it. */
  readonly arrivesAt: number;
  /** When that lorry leaves, once one has it. */
  readonly departsAt?: number;
  readonly status: InterTownOrderStatus;
};

// The state machine lives beside this contract.
export * from './order';

/** What `quantity` of an order costs, its share of the freight with it: the whole order, or a part. */
export function interTownShareOf(
  order: Pick<InterTownOrder, 'quantity' | 'unitPriceCents' | 'goodsCents' | 'freightCents'>,
  quantity: number,
): Pick<InterTownOrder, 'quantity' | 'goodsCents' | 'freightCents'> {
  return quantity === order.quantity
    ? { quantity, goodsCents: order.goodsCents, freightCents: order.freightCents }
    : {
        quantity,
        goodsCents: order.unitPriceCents * quantity,
        freightCents: Math.round((order.freightCents * quantity) / order.quantity),
      };
}

/** The order without so much of it. */
export function interTownOrderLess<T extends InterTownOrder>(
  order: T,
  part: Pick<InterTownOrder, 'quantity' | 'goodsCents' | 'freightCents'>,
): T {
  return {
    ...order,
    quantity: order.quantity - part.quantity,
    goodsCents: order.goodsCents - part.goodsCents,
    freightCents: order.freightCents - part.freightCents,
  };
}
