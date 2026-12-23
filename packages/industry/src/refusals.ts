/** The refusals of this package that a person may meet, each with its facts. */
import type {} from '@aivilization/sim-core';

declare module '@aivilization/sim-core' {
  interface RefusalCatalog {
    /** Some of what goes in is food and these are not: the whole could not be eaten. */
    'recipe:inedible': { readonly commodities: readonly string[] };
    'recipe:ingredient-unfit': { readonly commodity: string };
    'recipe:ingredient-twice': { readonly commodity: string };
    'recipe:too-little': { readonly given: number; readonly required: number };
    'recipe:method-takes-no-mixture': { readonly method: string };
    'recipe:fuel-needed': { readonly method: string };
    'recipe:no-fuel-needed': { readonly method: string };
    'recipe:not-a-fuel': { readonly commodity: string };
  }
}
