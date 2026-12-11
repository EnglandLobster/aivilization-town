/**
 * The W4 observation translator index (W4 Wave 0, RFC W4 §6 S12).
 *
 * `translate.ts` dispatches a v6 stream's W4 events here, and this index dispatches by event type
 * to the two block translators (`w4Banking.ts`, `w4Metro.ts`). Block Ⅲ has no world family. This
 * file does not change during W4.
 */
export * from './w4Types';
export * from './w4Banking';
export * from './w4Metro';

import { isW4BankingObservedType, translateW4BankingFact } from './w4Banking';
import { isW4MetroObservedType, translateW4MetroFact } from './w4Metro';
import type { W4TranslateInput, W4TranslateResult } from './w4Types';

/** Every W4 event type one of the two blocks translates. */
export function isW4ObservedType(type: string): boolean {
  return isW4BankingObservedType(type) || isW4MetroObservedType(type);
}

/** Dispatch one W4 event to its block translator; `undefined` when no block observes it. */
export function translateW4Fact(input: W4TranslateInput): W4TranslateResult | undefined {
  if (isW4BankingObservedType(input.type)) return translateW4BankingFact(input);
  if (isW4MetroObservedType(input.type)) return translateW4MetroFact(input);
  return undefined;
}
