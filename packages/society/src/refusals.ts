/** The refusals of this package that a person may meet, each with its facts. */
import type {} from '@aivilization/sim-core';

declare module '@aivilization/sim-core' {
  interface RefusalCatalog {
    'already-resident': null;
    /** Whoever moves has to say whether the children in their care come along. */
    'migration:children': { readonly wardIds: readonly string[] };
    'migration:dependents': null;
    'migration:fare-short': { readonly fareCents: number };
    'migration:in-journey': null;
    'migration:invalid-request': null;
    'migration:no-route': null;
    'migration:not-at-station': { readonly placeId: string };
    'migration:not-away': null;
    'migration:office-held': null;
    'migration:sojourning': null;
    'parcel-already-collected': null;
    'parcel-not-found': null;
    'residence-full': null;
    'gathering:cancelled': null;
    'gathering:full': null;
    'gathering:not-attending': null;
    'gathering:not-here': null;
    'housing-choice-revision-conflict': null;
    'housing-occupancy-revision-conflict': null;
    'insufficient-balance': null;
    'labor-revision-conflict': null;
    'public-labor-revision-conflict': null;
    'rest-revision-conflict': null;
    'service:cannot-pay': null;
    'service:patient-not-present': null;
    'study-revision-conflict': null;
    'transit-riding': null;
    'exam-level-unsupported': null;
    'exam-level-mismatch': { readonly exam: number; readonly current: number };
    'exam-score-short': {
      readonly exam: number;
      readonly required: number;
      readonly score: number;
    };
    'exam-track-ineligible': null;
    'exam-attempts-spent': { readonly limit: number };
    'education-short': { readonly required: number; readonly score: number };
    'job-applications-spent': { readonly allowed: number };
    'unknown-occupation': null;
    'transit-ride-already-booked': null;
    'transit-service-suspended': null;
    'transit-no-route': null;
    'transit-unknown-stop': null;
    'transit-not-at-a-stop': null;
    'transit-already-at-this-stop': null;
    'transit-departures-full': null;
    'transit-fare-unaffordable': null;
    'transit:rider-not-at-line-end': null;
    'transit:departure-full': null;
    'transit:fare-unaffordable': null;
    'parcel-arrives-at': { readonly arrivesAt: number };
    'parcel-waits-at': { readonly placeId: string };
  }
}
