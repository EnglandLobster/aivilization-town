/** The refusals of this package that a person may meet, each with its facts. */
import type {} from '@aivilization/sim-core';

declare module '@aivilization/sim-core' {
  interface RefusalCatalog {
    'bank has insufficient liquidity': null;
    'defaulted-debt-outstanding': null;
    'loan-limit': { readonly open: number };
    'loan-not-defaulted': null;
    'loan-not-found': null;
    'withdrawal-exceeds-deposit': {
      readonly requestedCents: number;
      readonly availableCents: number;
    };
    'credit-limit': { readonly limitCents: number };
  }
}
