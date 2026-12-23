/** The refusals of this package that a person may meet, each with its facts. */
import type {} from '@aivilization/sim-core';

declare module '@aivilization/sim-core' {
  interface RefusalCatalog {
    'agreement:already-answered': null;
    'agreement:counter-needs-an-open-offer-to-you': null;
    'agreement:expired': null;
    'agreement:not-addressed-to-you': null;
    'agreement:not-yours': null;
    'agreement:same-account': null;
    'agreement:repeat-shape': null;
    'agreement:too-many-open-proposals': null;
    'agreement:unknown': null;
    'agreement:with-yourself': null;
    'case:against-yourself': null;
    'case:agreement-not-in-force': null;
    'case:already-closed': null;
    'case:already-open-on-this-subject': null;
    'case:amount': null;
    'case:discharge-already-closed': null;
    'case:discharge-subject': null;
    'case:dismiss-stands-alone': null;
    'case:fine-party': null;
    'case:judgment-due': null;
    'case:judgment-parties': null;
    'case:not-a-party': null;
    'case:not-the-filer': null;
    'case:not-the-judge': null;
    'case:not-the-respondent': null;
    'case:remedies': null;
    'case:remedy-not-allowed': null;
    'case:share-buyer-cannot-pay': null;
    'case:share-parties': null;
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
    'pay-every-needs-an-end': null;
  }
}
