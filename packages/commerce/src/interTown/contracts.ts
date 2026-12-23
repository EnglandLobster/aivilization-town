/** The seller's town: accepted → dispatched → settled; the buyer's: accepted → arrived or refunded. */
export const INTER_TOWN_CONTRACT_STATUSES = [
  'accepted',
  'dispatched',
  'arrived',
  'settled',
  'refunded',
] as const;
export type InterTownContractStatus = (typeof INTER_TOWN_CONTRACT_STATUSES)[number];

export type InterTownOffer = {
  readonly offerId: string;
  readonly sellerId: string;
  readonly sellerTown: string;
  /** The towns the offer was sent to (one `trade.offer` envelope each). */
  readonly toTowns: readonly string[];
  readonly commodity: string;
  readonly quantity: number;
  readonly unitPriceCents: number;
  readonly postedAt: number;
  readonly expiresAt?: number;
  /** Trade v2: the enterprise whose stock/money this offer represents; absent: the seller's own. */
  readonly sellerEnterpriseId?: string;
};

export type InterTownContract = {
  readonly contractId: string;
  readonly offerId: string;
  readonly sellerId: string;
  readonly sellerTown: string;
  readonly buyerId: string;
  readonly buyerTown: string;
  readonly commodity: string;
  readonly quantity: number;
  readonly unitPriceCents: number;
  /** `quantity × unitPriceCents`, exactly the escrow. */
  readonly escrowCents: number;
  readonly acceptedAt: number;
  readonly status: InterTownContractStatus;
  readonly shipmentId?: string;
  /** Trade v2: landed price (goods + freight) paid by the buyer, and the enterprise sides. */
  readonly freightCents?: number;
  readonly totalCents?: number;
  readonly buyerEnterpriseId?: string;
  readonly sellerEnterpriseId?: string;
};

// Block Ⅰ: the state machine and its pure decisions live beside this contract.
export * from './contract';
