/**
 * The commercial-freedom clause of a town definition (owner decision, W2b integration): a venue of
 * any free-text kind whose capacity and recovery follow physical terms, and freely composed bundles
 * with optional prepaid use-cards. The labels are data the residents write; these terms bound only
 * what the physics and the money allow.
 */
import { assertCustomVenueTerms, type CustomVenueTerms } from '@aivilization/commerce';

export const BUNDLE_TERMS_VERSION = 'bundles-v1' as const;
export const VENUE_TABLES_TERMS_VERSION = 'venue-tables-v1' as const;

/** Physical table layout bounds for a standing per-hour venue offer (prices stay resident-set). */
export type VenueTablesTerms = {
  readonly version: typeof VENUE_TABLES_TERMS_VERSION;
  readonly areaPerTable: number;
  readonly maxTables: number;
  readonly maxHours: number;
};

export type BundleTerms = {
  readonly version: typeof BUNDLE_TERMS_VERSION;
  /** Distinct goods one bundle may combine. */
  readonly maxItems: number;
  /** Uses one prepaid card may carry. */
  readonly maxCardUses: number;
  /** The longest a prepaid card may stay valid. */
  readonly maxCardValidityMs: number;
};

export type CommerceFreedomTerms = {
  readonly customVenue?: CustomVenueTerms;
  readonly venueTables?: VenueTablesTerms;
  readonly bundles?: BundleTerms;
};

const positiveInteger = (value: unknown): boolean =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;

/** Throws `invalid-commerce-freedom-terms:<detail>`. */
export function assertCommerceFreedomTerms(terms: CommerceFreedomTerms): void {
  if (terms === null || typeof terms !== 'object' || Array.isArray(terms))
    throw new Error('invalid-commerce-freedom-terms:shape');
  for (const key of Object.keys(terms))
    if (key !== 'customVenue' && key !== 'venueTables' && key !== 'bundles')
      throw new Error(`invalid-commerce-freedom-terms:unknown:${key}`);
  if (terms.customVenue !== undefined) assertCustomVenueTerms(terms.customVenue);
  const tables = terms.venueTables;
  if (tables !== undefined) {
    if (
      tables === null ||
      typeof tables !== 'object' ||
      Array.isArray(tables) ||
      tables.version !== VENUE_TABLES_TERMS_VERSION ||
      typeof tables.areaPerTable !== 'number' ||
      !(tables.areaPerTable > 0) ||
      !positiveInteger(tables.maxTables) ||
      !positiveInteger(tables.maxHours)
    )
      throw new Error('invalid-commerce-freedom-terms:venue-tables');
  }
  const bundles = terms.bundles;
  if (bundles !== undefined) {
    if (bundles.version !== BUNDLE_TERMS_VERSION)
      throw new Error('invalid-commerce-freedom-terms:bundles-version');
    if (
      !positiveInteger(bundles.maxItems) ||
      !positiveInteger(bundles.maxCardUses) ||
      !positiveInteger(bundles.maxCardValidityMs)
    )
      throw new Error('invalid-commerce-freedom-terms:bundles-bounds');
  }
}
