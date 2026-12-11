/**
 * The block Ⅱ clauses of a town's `civ` part (W5 Wave 0, RFC W5 §6 S2): inter-town migration and
 * the town gazette. Block Ⅱ owns this file after Wave 0 and only appends optional fields.
 *
 * The immigration limit itself is not here: it is the town's publicly voted `set-immigration`
 * setting (`ResidentImmigrationLimits`), the same one that governs arrivals from the world.
 */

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

export type InterTownMigrationTerms = {
  readonly migration?: InterTownMigrationClause;
  readonly gazette?: TownGazetteClause;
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
