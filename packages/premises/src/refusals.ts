/** The refusals of this package that a person may meet, each with its facts. */
import type {} from '@aivilization/sim-core';

declare module '@aivilization/sim-core' {
  interface RefusalCatalog {
    'construction-revision-conflict': null;
    'construction-site-revision-conflict': null;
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
    'premises-revision-conflict': null;
    'principal-premises-revision-conflict': null;
    'property:lien-blocks-transfer': null;
    'property:not-held-in-shares': null;
    'property:seller-not-holder': null;
    'property:unknown-property': null;
    'land-grant:below-ask': { readonly askCents: number };
  }
}
