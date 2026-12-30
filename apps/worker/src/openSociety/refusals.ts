/** The refusals of this package that a person may meet, each with its facts. */
import type { RefusalReason } from '@aivilization/sim-core';

declare module '@aivilization/sim-core' {
  interface RefusalCatalog {
    'with-yourself': null;
    /** The county's hard conditions of an office. */
    'public-office-hard-condition': { readonly why: string };
    /** childhood-v1: more hours or a heavier trade than a minor of working age may do. */
    'statement-too-long': { readonly chars: number; readonly most: number };
    'minor-pays-in-hand': { readonly belowCents: number };
    'light-work-only': { readonly maxHoursPerDay: number; readonly heavy: readonly string[] };
    'agreement:apply-at-a-firm-they-run': null;
    /** `forWork`: it would have them work for pay. */
    'agreement:their-light-work-only': {
      readonly personId: string;
      readonly maxHoursPerDay: number;
      readonly heavy: readonly string[];
    };
    'agreement:counterparty-cannot-sign': { readonly personId: string; readonly forWork: boolean };
    /** Paid work a grown-up would sign for that a child of their family is to do. */
    'agreement:work-of-a-minor': {
      readonly personId: string;
      readonly name: string;
      readonly mayBeHired: boolean;
    };
    'agreement:employ-at-a-firm-you-run': null;
    'agreement:expires-unreadable': null;
    'agreement:unknown-arbitrator': null;
    'agreement:unknown-place': null;
    'agreement:unknown-resident': null;
    'agreement:unknown-template': null;
    'agreement:not-their-firm': {
      readonly whose: 'mine' | 'theirs';
      readonly firms: readonly string[];
    };
    'buyer-short-of-money': { readonly cents: number };
    'cannot-speak-to-self': null;
    'party-not-there': { readonly partyId: string };
    'collateral-already-mortgaged': null;
    'case:loan-is-paid': null;
    'collateral-not-held': null;
    'construction:advance-below-price': null;
    'construction:own-firm': null;
    'construction:town-money-short': {
      readonly treasuryCents: number;
      readonly advanceCents: number;
    };
    'construction:unknown-parcel': null;
    'contacts:not-face-to-face': { readonly residentId: string };
    'contacts:self': null;
    'contacts:unknown-person': null;
    'child:already-expecting': null;
    'child:no-mother': null;
    'couple:adults-only': null;
    'couple:already': { readonly personId: string };
    'couple:not-one': null;
    'couple:relatives': null;
    'custom-venue:venue-full': null;
    'due-unreadable': null;
    'exceeds-mortgage-ltv': null;
    'filing-fee': null;
    'goods-not-handed-over': { readonly cause: RefusalReason };
    'habit-buy-needs-a-counter': null;
    'habit-limit': null;
    'habit-supplier-ambiguous': null;
    'habit-supplier-mismatch': null;
    'habit-supplier-unknown': null;
    'hire-refused': { readonly cause: RefusalReason };
    /** One payment out of a firm held by several, above what whoever runs it may pay alone. */
    'above-solo-limit': { readonly limitCents: number; readonly outCents: number };
    /** What was signed was for other holders, or another firm, than there are now. */
    'firm-changed-since': null;
    'firm-profit-goes-by-dividend': null;
    'firm-owes-first': { readonly owedCents: number; readonly cashCents: number };
    'insufficient-down-payment': null;
    'insufficient-funds': null;
    'invalid-routine-id': null;
    'invalid-time': null;
    /** A wait until an instant that is here or gone. */
    'wait:time-passed': { readonly at: number };
    'land-grant:grantee-must-be-caller': null;
    'land-grant:office-holder-cannot-grant-to-self': null;
    'loan-already-repaid': null;
    'leave-town:debt-due': { readonly obligationId: string };
    'recipient-gone': null;
    'resident-gone': null;
    'no-active-intent': null;
    'no-legal-capacity': null;
    'too-young-to-work': null;
    'too-young-to-vote': null;
    'no-contact-from-away': null;
    'no-one-nearby': null;
    'notice:no-contact-on-it': null;
    'notice:not-present': null;
    'notice:unknown': null;
    'obligation:due-unreadable': null;
    'obligation:unknown-resident': null;
    'obligation:wages-are-settled-on-payday': null;
    'permit:unknown-parcel': null;
    'pledged-goods-gone': null;
    'property:holder-not-a-party': null;
    'property:seller-not-a-party': null;
    'property:unknown-counterparty': null;
    'recipient-in-transit': null;
    'recipient-not-here': null;
    'remedies-required': null;
    'routine-already-cancelled': null;
    'routine-cancelled': null;
    'routine-limit': null;
    'routine-overlap': null;
    'routine-revision-conflict': null;
    /** `beds`: how many of them somebody has; 0: they have the whole place. */
    'service:already-let': {
      readonly until: number;
      readonly beds: number;
      readonly tenant: string;
    };
    'rent:no-lease-between-you': null;
    /** A lease in force is not swapped for another deal: it ends by itself, with its deposit. */
    'rent:ends-by-itself': null;
    'agreement:no-hand-over-between-towns': null;
    /** What the offer would do when signed, that this one in its place would not. */
    'agreement:that-offer-does-more': {
      readonly id: string;
      readonly what: string;
      readonly firm: boolean;
    };
    'agreement:goods-not-in-hand': {
      readonly commodity: string;
      readonly held: number;
      /** The firm whose stock it is; null: their own hands. */
      readonly whose: string | null;
    };
    /** They have said what they say to it; it is on its way to that town. */
    'affair:answered': { readonly ref: string };
    /** A job, a place or what changes hands on the spot in another town. */
    'affair:signed-there': { readonly townId: string };
    'rent:deposit-above-held': { readonly heldCents: number };
    /** Several families have homes in the yard: how many, and the beds free then. */
    'rent:yard-is-shared': { readonly homes: number; readonly free: number };
    /** Whose the place is, and who signs for them; the one asked, or who asks, is not. */
    'rent:held-by': {
      readonly holders: readonly string[];
      readonly signs: string | null;
      readonly byYou: boolean;
    };
    /** A place of the public's, or none: nobody lets it. */
    'rent:not-to-let': { readonly place: string };
    /** An inn: its keeper has the house, and lets its beds. */
    'rent:by-the-bed': { readonly place: string };
    'service:beds-short': { readonly free: number; readonly wanted: number };
    'service:beds-whole-number': null;
    'service:not-let-by-bed': null;
    'service:use-right-window-past': null;
    'spouse-insufficient-balance': null;
    'template-value-unreadable': null;
    'utility:connection-not-yours': null;
    'ward-cannot-spend-money': null;

    'in-transit': null;
    'routine-spec-incomplete': null;
    'habit-tolerance-above-cap': null;
    'feature-not-enabled': null;
    'utility:already-open': null;
    'not-yours-to-change': null;
    'no-stock-here-holds-these': null;
    'pledged-goods-not-held': null;
    'pledged-property-unknown': null;
    'pledged-property-not-the-grantors': null;
    'routine-not-active': null;
    'routine-not-paused': null;
    /** One the town wrote down for them, which they have not taken on yet. */
    'routine-not-confirmed': null;
    'routine-not-draft': null;
    'land-grant:no-competent-office': null;
    'not-at-a-place': null;
    'empty-statement': null;
  }
}
