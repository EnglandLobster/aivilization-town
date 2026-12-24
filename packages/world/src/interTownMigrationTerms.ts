/**
 * The block Ⅱ clauses of a town's `civ` part (W5 Wave 0, RFC W5 §6 S2): inter-town migration and
 * the town gazette. Block Ⅱ owns this file after Wave 0 and only appends optional fields.
 */

import type { KnownPerson } from '@aivilization/society';

export const INTER_TOWN_MIGRATION_TERMS_VERSION = 'inter-town-migration-v1' as const;
export const TOWN_GAZETTE_TERMS_VERSION = 'town-gazette-v1' as const;

/** `civ.migration.migration`: residents may leave for and arrive from member towns. */
export type InterTownMigrationClause = {
  readonly version: typeof INTER_TOWN_MIGRATION_TERMS_VERSION;
};

/** `civ.migration.gazette`: the daily bulletin, published at a minute of the day. */
export type TownGazetteClause = {
  readonly version: typeof TOWN_GAZETTE_TERMS_VERSION;
  readonly publishMinute: number;
};

/**
 * `civ.migration.relatives`: close relatives of the town's people who live in other towns when it
 * opens. Each town has both ends of a tie in its own terms, so it opens and replays alone.
 */
export type RelativesElsewhereTerms = {
  readonly people: readonly KnownPerson[];
  /** The town's own people whose parents live elsewhere, with those parents. */
  readonly parentsOf: Readonly<Record<string, readonly string[]>>;
};

export type InterTownMigrationTerms = {
  readonly migration?: InterTownMigrationClause;
  readonly gazette?: TownGazetteClause;
  readonly relatives?: RelativesElsewhereTerms;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** Throws `invalid-inter-town-migration-terms:<detail>`. */
export function assertInterTownMigrationTerms(terms: InterTownMigrationTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-inter-town-migration-terms:shape');
  if (
    terms.migration !== undefined &&
    (!isRecord(terms.migration) || terms.migration.version !== INTER_TOWN_MIGRATION_TERMS_VERSION)
  )
    throw new Error('invalid-inter-town-migration-terms:migration:version');
  const { relatives } = terms;
  if (relatives !== undefined) {
    const known = new Set(relatives.people.map(({ id }) => id));
    if (
      known.size !== relatives.people.length ||
      Object.entries(relatives.parentsOf).some(
        ([id, parents]) => known.has(id) || !parents.every((parent) => known.has(parent)),
      )
    )
      throw new Error('invalid-inter-town-migration-terms:relatives');
  }
  const gazette = terms.gazette;
  if (gazette !== undefined) {
    if (!isRecord(gazette) || gazette.version !== TOWN_GAZETTE_TERMS_VERSION)
      throw new Error('invalid-inter-town-migration-terms:gazette:version');
    if (
      !Number.isSafeInteger(gazette.publishMinute) ||
      gazette.publishMinute < 0 ||
      gazette.publishMinute >= 1440
    )
      throw new Error('invalid-inter-town-migration-terms:gazette:publishMinute');
  }
}
