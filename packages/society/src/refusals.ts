/** The refusals of this package that a person may meet, each with its facts. */
import type {} from '@aivilization/sim-core';

declare module '@aivilization/sim-core' {
  interface RefusalCatalog {
    'already-resident': null;
    /** Whoever moves has to say whether the children in their care come along. */
    'migration:children': { readonly wardIds: readonly string[] };
    'migration:dependents': { readonly wardIds: readonly string[] };
    'migration:fare-short': { readonly fareCents: number; readonly cashCents: number };
    'migration:in-journey': null;
    'migration:invalid-request': null;
    'migration:no-route': null;
    'migration:not-at-station': { readonly placeId: string };
    'migration:office-held': null;
    'migration:sojourning': { readonly homeTown: string };
    'parcel-already-collected': null;
    'parcel-not-found': null;
    'residence-full': null;
    'housing-occupancy-revision-conflict': null;
    'insufficient-balance': null;
    'labor-revision-conflict': null;
    'public-labor-revision-conflict': null;
    'rest-revision-conflict': null;
    'study-revision-conflict': null;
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
    'transit-departures-full': null;
    'transit-fare-unaffordable': null;
    'transit:rider-not-at-line-end': null;
    'transit:departure-full': null;
    'transit:fare-unaffordable': null;
    'parcel-arrives-at': { readonly arrivesAt: number };
    'parcel-waits-at': { readonly placeId: string };
    'logistics-unknown-tier': null;
    'recipient-should-pickup-own-parcel': null;
    'logistics-destination-unreachable': null;
    'housing-residence-not-registered': null;
    'policy-unchanged': null;
    'petition-already-consumed': null;
    'logistics-tier-closed': null;
    'logistics-capacity-full': { readonly left: number; readonly resetsAt: number };
    'parcel-going-back': { readonly placeId: string; readonly at: number };
  }
}
