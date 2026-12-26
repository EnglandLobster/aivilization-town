/**
 * An order from one town at a counter of another. The buyer's town: ordered → arrived, or refunded
 * when the counter could not serve it. The seller's town knows an order only once it has sent it.
 */
export const INTER_TOWN_ORDER_STATUSES = ['ordered', 'sent', 'arrived', 'refunded'] as const;
export type InterTownOrderStatus = (typeof INTER_TOWN_ORDER_STATUSES)[number];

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
  readonly offerId: string;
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
  /** The price on the counter when they ordered; the goods cost `quantity × unitPriceCents`. */
  readonly unitPriceCents: number;
  readonly goodsCents: number;
  readonly freightCents: number;
  readonly orderedAt: number;
  readonly status: InterTownOrderStatus;
};

// The state machine lives beside this contract.
export * from './order';
