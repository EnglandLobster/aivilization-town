/**
 * `court-custody-v1`: the judicial custody account and the judicial auction ladder (RFC W3 §4 D4).
 *
 * A custody account belongs to a case or a procedure, not to a person. It is an ordinary domestic
 * circulating account: money enters and leaves as balanced domestic transfers, so "money held =
 * money supply" holds at every step while the case is open. The auction ladder is the only way the
 * custody account turns property into money: every step is a public listing and the sale price is
 * a committed fact.
 *
 * Wave 0 freezes types, closed sets, version constants and structural validators only. The
 * account fold, the ladder decision and the transfer into and out of custody arrive with block Ⅰ.
 */

export const COURT_CUSTODY_VERSION = 'court-custody-v1' as const;

/** The states a judicial auction listing moves through. */
export const JUDICIAL_AUCTION_STATUSES = ['listed', 'lowered', 'sold', 'withdrawn'] as const;
export type JudicialAuctionStatus = (typeof JUDICIAL_AUCTION_STATUSES)[number];

/** One price step of a judicial auction; a lower step is a new public listing. */
export type JudicialAuctionTerms = {
  readonly version: typeof COURT_CUSTODY_VERSION;
  readonly auctionId: string;
  readonly custodyId: string;
  readonly assetKind: 'goods' | 'property' | 'right';
  readonly assetId: string;
  readonly startingPrice: number;
  /** The auction may not go below this price; reaching it ends the ladder. */
  readonly floorPrice: number;
  /** Each step lowers the asking price by this many basis points of the current ask. */
  readonly stepBps: number;
  readonly listingWindowMs: number;
};

/** The reading a later block folds: the current ask and the settled sale, if any. */
export type JudicialAuctionReading = {
  readonly auctionId: string;
  readonly status: JudicialAuctionStatus;
  readonly askPrice: number;
  readonly listedAt: number;
  readonly soldPrice?: number;
  readonly soldAt?: number;
};
