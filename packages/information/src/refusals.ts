/** The refusals of this package that a person may meet, each with its facts. */
import type {} from '@aivilization/sim-core';

declare module '@aivilization/sim-core' {
  interface RefusalCatalog {
    'group-not-found': null;
    'group-needs-others': null;
    'no-contact': { readonly residentId: string };
    'not-found': null;
    'not-present': null;
    'review-fact-not-reviewable': null;
    'permission-denied': null;
    'path-unavailable': null;
    'invalid-content-length': null;
    'review-already-attached': null;
    'invalid-title': null;
    'document-limit': null;
  }
}
