/** The refusals of this package, each with its facts. */
import type {} from '@aivilization/sim-core';

declare module '@aivilization/sim-core' {
  interface RefusalCatalog {
    'road:shape': null;
    'road:exists': { readonly roadId: string };
    /** So far from the nearest street does it begin. */
    'road:not-joined': { readonly metres: number };
    'road:too-short': { readonly metres: number };
    'road:in-water': { readonly water: string };
    /** What it would run over, so many metres from its start. */
    'road:on-ground': { readonly what: string; readonly metres: number };
    'road:along-a-street': { readonly metres: number };
  }
}
