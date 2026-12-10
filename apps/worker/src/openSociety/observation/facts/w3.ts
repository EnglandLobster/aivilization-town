/**
 * The W3 observation translator index (W3.2 seam).
 *
 * One index over the three block translators. Each block owns its own file; this index only
 * dispatches by event type. Wave 0 is not wired into `translate.ts`, so the v4 stream and every
 * existing town's facts are unchanged.
 */
export * from './w3Institution';
export * from './w3Property';
export * from './w3City';

import { isW3CityObservedType, translateW3CityFact } from './w3City';
import {
  isW3InstitutionObservedType,
  translateW3InstitutionFact,
  type W3TranslateInput,
  type W3TranslateResult,
} from './w3Institution';
import { isW3PropertyObservedType, translateW3PropertyFact } from './w3Property';

/** Every W3 event type one of the three blocks will translate. */
export function isW3ObservedType(type: string): boolean {
  return (
    isW3InstitutionObservedType(type) ||
    isW3PropertyObservedType(type) ||
    isW3CityObservedType(type)
  );
}

/** Dispatch one W3 event to its block translator; `undefined` when no block owns it. */
export function translateW3Fact(input: W3TranslateInput): W3TranslateResult | undefined {
  if (isW3InstitutionObservedType(input.type)) return translateW3InstitutionFact(input);
  if (isW3PropertyObservedType(input.type)) return translateW3PropertyFact(input);
  if (isW3CityObservedType(input.type)) return translateW3CityFact(input);
  return undefined;
}
