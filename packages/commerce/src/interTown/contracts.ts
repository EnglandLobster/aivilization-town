/**
 * Inter-town trade contracts (W5 Wave 0, RFC W5 D7, §2 `commerce`). Types and frozen constants only;
 * block Ⅰ owns this directory and adds the state machine beside it.
 *
 * A seller posts an offer to neighbouring towns; a buyer accepts it from their own town and the
 * price enters civilization escrow (`civ:escrow:<contractId>`); the seller ships from their town's
 * freight station by the outside trunk carrier; on arrival the goods wait for pickup at the buyer's
 * station and the escrow settles to the seller. A shipment not dispatched by its deadline defaults
 * and the escrow returns. The code never matches, prices or whitelists goods.
 */

export const INTER_TOWN_TRADE_VERSION = 'inter-town-trade-v1' as const;

/** posted → accepted → dispatched → arrived → settled, or defaulted / refunded. */
export const INTER_TOWN_CONTRACT_STATUSES = [
  'posted',
  'accepted',
  'dispatched',
  'arrived',
  'settled',
  'defaulted',
  'refunded',
] as const;
export type InterTownContractStatus = (typeof INTER_TOWN_CONTRACT_STATUSES)[number];

/** Named refusals (append-only). */
export const INTER_TOWN_TRADE_REFUSAL_REASONS = [
  'trade:offer-unknown',
  'trade:offer-withdrawn',
  'trade:not-the-seller',
  'trade:not-the-buyer',
  'trade:escrow-insufficient',
  'trade:over-capacity',
  'trade:already-dispatched',
  'trade:not-at-freight-station',
  'trade:stock-short',
  'trade:deadline-passed',
  'trade:route-unknown',
  // Block Ⅰ (append-only).
  'trade:offer-taken',
  'trade:offer-expired',
  'trade:commodity-unweighable',
  'trade:freight-unaffordable',
  'trade:payload',
  // Trade v2 (append-only): the seller or buyer account is not an operating enterprise / resident.
  'trade:not-authorized',
  'trade:insufficient-stock',
  'trade:partial-offer-unsupported',
] as const;
export type InterTownTradeRefusalReason = (typeof INTER_TOWN_TRADE_REFUSAL_REASONS)[number];

export type InterTownOffer = {
  readonly offerId: string;
  readonly sellerId: string;
  readonly sellerTown: string;
  /** The towns the offer was sent to (one `trade.offer` envelope each). */
  readonly toTowns: readonly string[];
  readonly commodity: string;
  readonly quantity: number;
  readonly unitPriceCents: number;
  /** How long after acceptance the seller has to dispatch. */
  readonly shipWithinMs: number;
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
  readonly shipBy: number;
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
