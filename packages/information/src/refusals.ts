/** The refusals of this package that a person may meet, each with its facts. */
import type {} from '@aivilization/sim-core';

declare module '@aivilization/sim-core' {
  interface RefusalCatalog {
    'communication-blocked': null;
    'already-in-the-group': null;
    'group-not-found': null;
    'no-contact': { readonly residentId: string };
    'not-found': null;
    'not-present': null;
    'review-fact-not-reviewable': null;
  }
}
