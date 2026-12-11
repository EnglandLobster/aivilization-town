/**
 * The W5 observation translator index (W5 Wave 0, RFC W5 §5, §6 S14).
 *
 * `translate.ts` dispatches a v7 stream's W5 events here, and this index dispatches by event family
 * to the two block translators (`interTownTrade.ts`, `interTownMigration.ts`). Each block owns its
 * file; until it observes a type, that type stays counted as untranslated (the Wave 0 pin). This
 * file does not change during W5.
 */
export * from './interTownTypes';

import { isInterTownTradeObservedType, translateInterTownTradeFact } from './interTownTrade';
import {
  isInterTownMigrationObservedType,
  translateInterTownMigrationFact,
} from './interTownMigration';
import type { InterTownTranslateInput, InterTownTranslateResult } from './interTownTypes';

/** Every W5 event type one of the two blocks recognises. */
export function isInterTownObservedType(type: string): boolean {
  return isInterTownTradeObservedType(type) || isInterTownMigrationObservedType(type);
}

/** Dispatch one W5 event to its block translator; `undefined` when no block recognises it. */
export function translateInterTownFact(
  input: InterTownTranslateInput,
): InterTownTranslateResult | undefined {
  if (isInterTownTradeObservedType(input.type)) return translateInterTownTradeFact(input);
  if (isInterTownMigrationObservedType(input.type)) return translateInterTownMigrationFact(input);
  return undefined;
}
