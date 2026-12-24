/** The refusals of this package that a person may meet, each with its facts. */
import type {} from '@aivilization/sim-core';

declare module '@aivilization/sim-core' {
  interface RefusalCatalog {
    'land-grant:already-granted': null;
    'land-grant:unknown-parcel': null;
    'permit:floor-area-above-ratio': { readonly ceilingSqm: number };
    'permit:industrial-outside-industrial-district': null;
    /** Whoever answers does not hold the office that decides. */
    'permit:authority-not-competent': null;
    'permit:not-pending': null;
    'permit:parcel-has-open-permit': null;
    'permit:parcel-not-held': null;
    'permit:refusal-needs-reason': null;
    'permit:self-decision': null;
    'permit:unknown-permit': null;
    'property:lien-blocks-transfer': null;
    'property:not-held-in-shares': null;
    'property:pledged-already': null;
    'property:seller-not-holder': null;
    'property:unknown-property': null;
    'land-grant:below-ask': { readonly askCents: number };
    'land-grant:not-listed-yet': null;
    'land-grant:method-not-allowed': null;
    'property:buyer-is-holder': null;
    'property:lien-to-self': null;
    'property:other-lien-outstanding': null;
    'property:pledged-share-not-held': null;
    'property:co-owned-pledge-names-a-share': null;
  }
}
