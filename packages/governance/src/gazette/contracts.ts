/**
 * `town-gazette-v1`: a town's daily public bulletin to its neighbours (W5 Wave 0, RFC W5 D11).
 * Types and the frozen field set only; block Ⅱ owns this directory and adds the pure builder.
 *
 * The fields are a closed set and carry only already-published statistics, stamped with the instant
 * they are true as of. The same inputs give the same gazette. Delivered one day later; a resident
 * elsewhere reads only what has arrived.
 */

export const TOWN_GAZETTE_VERSION = 'town-gazette-v1' as const;

export const GAZETTE_FIELDS = [
  'population',
  'medianWageCents',
  'medianRentCents',
  'cpiIndex',
  'personalTaxScale',
  'businessTaxScale',
  'postedDepositRateBps',
  'postedLoanRateBps',
  'immigrationVacancies',
  'openJobs',
] as const;
export type GazetteField = (typeof GAZETTE_FIELDS)[number];

export type TownGazette = {
  readonly version: typeof TOWN_GAZETTE_VERSION;
  readonly gazetteId: string;
  readonly townId: string;
  /** Day index since the civilization started. */
  readonly day: number;
  readonly asOf: number;
  /** Only fields with a published value; absence is `no-data`, never zero. */
  readonly values: Readonly<Partial<Record<GazetteField, number>>>;
};

// Block Ⅱ's pure builder lives beside this file.
export * from './builder';
