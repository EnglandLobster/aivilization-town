/** The refusals of this package that a person may meet, each with its facts. */
import type {} from '@aivilization/sim-core';

declare module '@aivilization/sim-core' {
  interface RefusalCatalog {
    'agreement:already-answered': null;
    /** No offer or deal of theirs has the ID they gave. */
    'agreement:replaces-nothing-of-yours': null;
    'agreement:replaced-by-its-own-signers': { readonly personIds: readonly string[] };
    'agreement:what-stays-yours-has-no-price': null;
    'agreement:already-over': { readonly id: string };
    /** Somebody's job is over when they leave or are let go, not by a deal beside it. */
    'agreement:a-job-ends-by-leaving': null;
    'agreement:expired': null;
    'agreement:not-addressed-to-you': null;
    'agreement:not-yours': null;
    'agreement:same-account': null;
    'agreement:payment-between-others': { readonly personId: string };
    'agreement:date-passed': { readonly at: number };
    'agreement:payment-needs-a-date': null;
    'agreement:payments-too-many': { readonly max: number };
    'agreement:person-named-twice': { readonly personId: string };
    'agreement:how-often': null;
    'agreement:how-many-times': null;
    'agreement:repeat-shape': null;
    'agreement:same-payment-twice': {
      readonly from: string;
      readonly to: string;
      readonly at: number;
    };
    'agreement:signer-without-payment': { readonly personId: string };
    'agreement:already-signed': { readonly waitingFor: readonly string[] };
    'agreement:too-many-open-proposals': null;
    'agreement:too-many-people': { readonly max: number };
    /** Money went this way before, and the offer does not say whether it was for this. */
    'agreement:paid-before': {
      readonly payments: readonly {
        readonly no: number;
        readonly from: string;
        readonly to: string;
        readonly cents: number;
        readonly at: number;
        readonly note: string;
      }[];
    };
    'agreement:no-such-payment': null;
    'agreement:payment-counted-already': { readonly no: number };
    /** The deal has nobody pay that way, or all of it is paid by the others named. */
    'agreement:payment-not-for-this': {
      readonly no: number;
      readonly from: string;
      readonly to: string;
    };
    'obligation:part-too-large': { readonly id: string; readonly leftCents: number };
    'obligation:paid-whole-only': { readonly id: string; readonly leftCents: number };
    'agreement:unknown': null;
    'agreement:with-yourself': null;
    'case:against-yourself': null;
    /** An offer of the other side's they may answer themselves, or one no court signs. */
    'case:nothing-to-judge': null;
    /** Nobody has to pay it before then, whatever case it comes up in. */
    'case:not-due-yet': { readonly id: string; readonly dueAt: number };
    'case:answer-first': { readonly answerBy: number };
    'case:order-text': null;
    'case:paid-since': { readonly id: string };
    'case:no-offer-to-sign': null;
    'case:already-closed': null;
    'case:already-open-on-this-subject': null;
    'case:amount': null;
    'case:discharge-already-closed': null;
    'case:discharge-subject': null;
    'case:dismiss-stands-alone': null;
    'case:fine-party': null;
    'case:foreclose-is-for-bank-loans': null;
    'case:judgment-due': null;
    'case:judgment-parties': null;
    'case:name-one-payment': null;
    'case:not-a-party': null;
    'case:not-the-filer': null;
    'case:not-the-judge': null;
    'case:not-the-respondent': null;
    'case:remedies': null;
    'case:remedy-not-allowed': null;
    'case:transfer-parties': null;
    'case:unknown': null;
    'case:unknown-agreement': null;
    'case:unknown-obligation': null;
    'obligation:a-deed-is-confirmed-by-the-creditor': null;
    'obligation:already-closed': null;
    'obligation:extension-must-be-later': null;
    'obligation:money-and-goods-are-settled-not-confirmed': null;
    'obligation:not-your-claim': null;
    'obligation:not-your-debt': null;
    'obligation:its-price-is-theirs': null;
    'obligation:paid-work-stays-between-you': null;
    'obligation:unknown': null;
    'security:no-default-fact': null;
    'security:none-on-this-obligation': null;
    'security:not-the-holder': null;
    'agreement:expiry': null;
    'obligation:assign-to-a-third-party': null;
    'cert:cover-active': null;
    'cert:unknown': null;
    'cert:bad-terms': { readonly field: string };
    'cert:offer-closed': { readonly offerUntil: number };
    'cert:units-short': { readonly left: number; readonly asked: number };
    'cert:own-offer': null;
    'cert:price-above-cap': { readonly priceCents: number; readonly maxCents: number };
    'cert:collateral-short': { readonly needCents: number; readonly freeCents: number };
    'cert:not-seller': null;
    'cert:ask-closed': null;
    'cert:share-pool-short': { readonly needBps: number; readonly haveBps: number };
    'cert:not-holder': null;
    'cert:already-compensated': null;
    'cert:loss-not-covered': null;
    'cert:loss-not-verifiable': { readonly issuerId: string; readonly amountCents: number };
  }
}
