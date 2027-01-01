/**
 * Commercial-freedom facts (owner decision, W2b integration): a custom venue of any free-text kind
 * and freely composed bundles with prepaid use-cards, as committed world events.
 *
 * The commerce package owns the invariants (`customVenue.ts`, `bundles.ts`); these payloads carry
 * what a decision fixed, so a replay never decides again. Every money movement is one balanced
 * domestic transaction inside the payload; every good moves from a named holder to a named holder.
 */
import type { AccountingTransaction } from '@aivilization/economy';
import type {
  Bundle,
  BundleItem,
  BundleParty,
  CardRedemption,
  CustomVenue,
  PrepaidCard,
  VenueBooking,
  VenueRecovery,
  VenueTicket,
} from '@aivilization/commerce';

export type CustomVenueOpenedPayload = {
  readonly venue: CustomVenue;
  /** Who is paid for a session: the opener, or the enterprise that holds the premises. */
  readonly payee: BundleParty;
};

export type CustomVenueSessionBookedPayload = {
  readonly booking: VenueBooking;
  readonly recovery: VenueRecovery;
} & (
  | { readonly transaction: AccountingTransaction }
  /** Paid ahead: the ticket is gone. */
  | { readonly ticketId: string }
);

export type CustomVenueTicketSoldPayload = {
  readonly ticket: VenueTicket;
  readonly transaction: AccountingTransaction;
};

export type CustomVenueClosedPayload = {
  readonly venueId: string;
  readonly at: number;
  /** Whoever had paid ahead has their money back. */
  readonly refunds: readonly {
    readonly ticketId: string;
    readonly transaction: AccountingTransaction;
  }[];
};

/** Optional use-card terms a seller attaches to a bundle offer. */
export type BundleCardOffer = {
  readonly totalUses: number;
  readonly price: number;
  readonly validityMs: number;
};

export type BundlePublishedPayload = {
  readonly bundle: Bundle;
  readonly card?: BundleCardOffer;
};

export type BundleSoldPayload = {
  readonly saleId: string;
  readonly bundleId: string;
  readonly buyerId: string;
  readonly quantity: number;
  readonly deliveries: readonly BundleItem[];
  readonly serviceText: string;
  readonly transaction: AccountingTransaction;
  readonly at: number;
};

export type PrepaidCardIssuedPayload = {
  readonly card: PrepaidCard;
  readonly bundleId: string;
  readonly transaction: AccountingTransaction;
};

export type PrepaidCardRedeemedPayload = {
  readonly redemption: CardRedemption;
  readonly bundleId: string;
  /** The bundle's goods for the redeemed uses, moved from the seller to the card holder. */
  readonly deliveries: readonly BundleItem[];
};

export type PrepaidCardRefundedPayload = {
  readonly cardId: string;
  readonly at: number;
  /** Absent when nothing remained to refund. */
  readonly transaction?: AccountingTransaction;
};

/** A prepaid card passed its expiry instant; remaining unused value becomes recognised revenue. */
export type PrepaidCardExpiredPayload = {
  readonly cardId: string;
  readonly bundleId: string;
  readonly at: number;
  readonly recognisedRevenue: number;
};

/**
 * A service or a bundle at another price from now on, a service also with visits of another length;
 * a service closed before is open again, a bundle without a price is not sold any more.
 */
export type ShopOfferingChangedPayload =
  | {
      readonly kind: 'venue';
      readonly id: string;
      readonly unitPrice: number;
      readonly stayMs?: number;
    }
  | { readonly kind: 'bundle'; readonly id: string; readonly unitPrice?: number };

export type W2BCommerceEventPayloadByType = {
  readonly CustomVenueOpened: CustomVenueOpenedPayload;
  readonly ShopOfferingChanged: ShopOfferingChangedPayload;
  readonly CustomVenueSessionBooked: CustomVenueSessionBookedPayload;
  readonly CustomVenueTicketSold: CustomVenueTicketSoldPayload;
  readonly CustomVenueClosed: CustomVenueClosedPayload;
  readonly BundlePublished: BundlePublishedPayload;
  readonly BundleSold: BundleSoldPayload;
  readonly PrepaidCardIssued: PrepaidCardIssuedPayload;
  readonly PrepaidCardRedeemed: PrepaidCardRedeemedPayload;
  readonly PrepaidCardRefunded: PrepaidCardRefundedPayload;
  readonly PrepaidCardExpired: PrepaidCardExpiredPayload;
};
