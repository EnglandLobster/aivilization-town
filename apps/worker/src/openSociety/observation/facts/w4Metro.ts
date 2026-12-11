/**
 * W4 block Ⅱ's `observation-facts-v6` translator (W4 Wave 0 double, RFC W4 §6 S12).
 *
 * Wave 0 observes no type: every metro event stays counted under `untranslated` in a v6
 * stream (pinned by `w4Metro.test.ts`). Block Ⅱ adds its types to the observed set and their facts
 * here; it never observes a type outside `W4_METRO_EVENT_TYPES`.
 */
import type { W4TranslateInput, W4TranslateResult } from './w4Types';

export const W4_METRO_OBSERVED_EVENT_TYPES: ReadonlySet<string> = new Set<string>();

export function isW4MetroObservedType(type: string): boolean {
  return W4_METRO_OBSERVED_EVENT_TYPES.has(type);
}

export function translateW4MetroFact(input: W4TranslateInput): W4TranslateResult | undefined {
  if (!isW4MetroObservedType(input.type)) return undefined;
  return { recognized: true, facts: [], untranslated: true };
}
