/**
 * W4 block Ⅰ's `observation-facts-v6` translator (W4 Wave 0 double, RFC W4 §6 S12).
 *
 * Wave 0 observes no type: every banking event stays counted under `untranslated` in a v6
 * stream (pinned by `w4Banking.test.ts`). Block Ⅰ adds its types to the observed set and their facts
 * here; it never observes a type outside `W4_BANKING_EVENT_TYPES`.
 */
import type { W4TranslateInput, W4TranslateResult } from './w4Types';

export const W4_BANKING_OBSERVED_EVENT_TYPES: ReadonlySet<string> = new Set<string>();

export function isW4BankingObservedType(type: string): boolean {
  return W4_BANKING_OBSERVED_EVENT_TYPES.has(type);
}

export function translateW4BankingFact(input: W4TranslateInput): W4TranslateResult | undefined {
  if (!isW4BankingObservedType(input.type)) return undefined;
  return { recognized: true, facts: [], untranslated: true };
}
