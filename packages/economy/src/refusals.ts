/** The refusals of this package that a person may meet, each with its facts. */
import type {} from '@aivilization/sim-core';

declare module '@aivilization/sim-core' {
  interface RefusalCatalog {
    'balance-short': { readonly requiredCents: number; readonly availableCents: number };
    'goods-short': {
      readonly commodity: string;
      readonly required: number;
      readonly available: number;
    };
    'insufficient-common-account-balance': null;
    'insufficient-personal-balance': null;
    'port-depth': { readonly commodity: string; readonly remaining: number };
    'port-does-not-trade': { readonly commodity: string };
    'revision-conflict': null;
  }
}
