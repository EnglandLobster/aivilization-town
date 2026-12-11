/**
 * The W5 part of a town definition (W5 Wave 0, RFC W5 §6 S1–S2).
 *
 * One optional `civ` key beside `w1`…`w4`; every earlier definition serializes byte for byte because
 * the key is absent. The part aggregates the two block clause files: `civ.trade`
 * (`interTownTradeTerms.ts`, block Ⅰ: federation, trunk lines, trade) and `civ.migration`
 * (`interTownMigrationTerms.ts`, block Ⅱ: migration, gazette). Block Ⅲ's keys are founding-time
 * policies (`policy.*`), not definition data. This aggregator does not change again during W5.
 */
import { assertInterTownTradeTerms, type InterTownTradeTerms } from './interTownTradeTerms';
import {
  assertInterTownMigrationTerms,
  type InterTownMigrationTerms,
} from './interTownMigrationTerms';

export * from './interTownTradeTerms';
export * from './interTownMigrationTerms';

export type CivTownTerms = {
  readonly trade?: InterTownTradeTerms;
  readonly migration?: InterTownMigrationTerms;
};

export const CIV_TERM_BLOCKS = [
  'trade',
  'migration',
] as const satisfies readonly (keyof CivTownTerms)[];

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** Throws `invalid-civ-terms:<block>:<detail>` (the definition adds `invalid-town-definition:civ:`). */
export function assertCivTownTerms(terms: CivTownTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-civ-terms:shape');
  for (const key of Object.keys(terms))
    if (!(CIV_TERM_BLOCKS as readonly string[]).includes(key))
      throw new Error(`invalid-civ-terms:unknown-block:${key}`);
  const at = (block: string, assert: () => void) => {
    try {
      assert();
    } catch (error) {
      throw new Error(
        `invalid-civ-terms:${block}:${error instanceof Error ? error.message : String(error)}`,
      );
    }
  };
  if (terms.trade !== undefined) {
    const trade = terms.trade;
    at('trade', () => assertInterTownTradeTerms(trade));
  }
  if (terms.migration !== undefined) {
    const migration = terms.migration;
    at('migration', () => assertInterTownMigrationTerms(migration));
  }
}

/**
 * The cross-part checks the definition runs once (S1): every block Ⅱ mechanism needs federation
 * membership, and a gazette reads published statistics only. Returns failure details, never throws.
 */
export function civCrossPartFailures(civ: CivTownTerms): string[] {
  const failures: string[] = [];
  const federated = civ.trade?.federation !== undefined;
  if (civ.migration?.migration !== undefined && !federated)
    failures.push('migration:federation-required');
  if (civ.migration?.gazette !== undefined && !federated)
    failures.push('gazette:federation-required');
  return failures;
}
