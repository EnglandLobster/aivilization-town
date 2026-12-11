/**
 * W5 block Ⅱ's v7 translator (RFC W5 §5, §6 S14). Block Ⅱ owns this file. Wave 0 recognises
 * every type of the family and translates none, so each stays counted as untranslated until the
 * block maps it to its `observation-facts-v7` kinds.
 */
import { INTER_TOWN_MIGRATION_EVENT_TYPES } from '@aivilization/world';
import type { InterTownTranslateInput, InterTownTranslateResult } from './interTownTypes';

const TYPES: ReadonlySet<string> = new Set(INTER_TOWN_MIGRATION_EVENT_TYPES);

export function isInterTownMigrationObservedType(type: string): boolean {
  return TYPES.has(type);
}

export function translateInterTownMigrationFact(
  input: InterTownTranslateInput,
): InterTownTranslateResult {
  void input;
  return { recognized: true, facts: [], untranslated: true };
}
