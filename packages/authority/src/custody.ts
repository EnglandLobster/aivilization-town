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
export type CourtCustodyVersion = typeof COURT_CUSTODY_VERSION;

/** What a custody account is opened for. */
export const CUSTODY_SUBJECT_KINDS = ['case', 'procedure', 'adjudication'] as const;
export type CustodySubjectKind = (typeof CUSTODY_SUBJECT_KINDS)[number];

/** The states a judicial auction listing moves through. */
export const JUDICIAL_AUCTION_STATUSES = ['listed', 'lowered', 'sold', 'withdrawn'] as const;
export type JudicialAuctionStatus = (typeof JUDICIAL_AUCTION_STATUSES)[number];

/**
 * A custody account. `inCirculation` is fixed to `true`: the account is part of the domestic money
 * supply, never an off-ledger pocket. The balance is a projection of committed transfers.
 */
export type CourtCustodyAccount = {
  readonly version: typeof COURT_CUSTODY_VERSION;
  readonly custodyId: string;
  readonly subjectKind: CustodySubjectKind;
  readonly subjectId: string;
  readonly currencyUnit?: string;
  readonly inCirculation: true;
  readonly openedAt: number;
};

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

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Throws `invalid-court-custody-account:<detail>`. */
export function assertCourtCustodyAccount(account: CourtCustodyAccount): void {
  if (!isRecord(account)) throw new Error('invalid-court-custody-account:shape');
  if (account.version !== COURT_CUSTODY_VERSION)
    throw new Error('invalid-court-custody-account:version');
  if (!isName(account.custodyId) || !isName(account.subjectId))
    throw new Error('invalid-court-custody-account:identity');
  if (!(CUSTODY_SUBJECT_KINDS as readonly string[]).includes(account.subjectKind))
    throw new Error('invalid-court-custody-account:subject-kind');
  if (account.inCirculation !== true) throw new Error('invalid-court-custody-account:circulation');
  if (!isTime(account.openedAt)) throw new Error('invalid-court-custody-account:opened-at');
  if (account.currencyUnit !== undefined && !isName(account.currencyUnit))
    throw new Error('invalid-court-custody-account:currency-unit');
}

/** Throws `invalid-judicial-auction-terms:<detail>`. */
export function assertJudicialAuctionTerms(terms: JudicialAuctionTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-judicial-auction-terms:shape');
  if (terms.version !== COURT_CUSTODY_VERSION)
    throw new Error('invalid-judicial-auction-terms:version');
  if (!isName(terms.auctionId) || !isName(terms.custodyId) || !isName(terms.assetId))
    throw new Error('invalid-judicial-auction-terms:identity');
  if (!['goods', 'property', 'right'].includes(terms.assetKind))
    throw new Error('invalid-judicial-auction-terms:asset-kind');
  if (!isAmount(terms.startingPrice) || terms.startingPrice <= 0)
    throw new Error('invalid-judicial-auction-terms:starting-price');
  if (!isAmount(terms.floorPrice) || terms.floorPrice <= 0)
    throw new Error('invalid-judicial-auction-terms:floor-price');
  if (terms.floorPrice > terms.startingPrice)
    throw new Error('invalid-judicial-auction-terms:floor-above-start');
  if (!Number.isSafeInteger(terms.stepBps) || terms.stepBps <= 0 || terms.stepBps >= 10_000)
    throw new Error('invalid-judicial-auction-terms:step');
  if (!Number.isSafeInteger(terms.listingWindowMs) || terms.listingWindowMs <= 0)
    throw new Error('invalid-judicial-auction-terms:window');
}
