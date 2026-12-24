/**
 * `town-gazette-v1`: a town's daily public bulletin to its neighbours (W5 Wave 0, RFC W5 D11).
 * Types and the frozen field set only; block Ⅱ owns this directory and adds the pure builder.
 *
 * The fields are a closed set and carry only what the town has made public: its statistics and who
 * takes people. Stamped with the instant they are true as of; the same inputs give the same gazette.
 * It takes the road's time for news; a resident elsewhere reads only what has arrived.
 */

export const TOWN_GAZETTE_VERSION = 'town-gazette-v1' as const;

export const GAZETTE_FIELDS = [
  'population',
  'medianWageCents',
  'cpiIndex',
  'personalTaxScale',
  'businessTaxScale',
  'postedDepositRateBps',
  'postedLoanRateBps',
  'immigrationVacancies',
] as const;
export type GazetteField = (typeof GAZETTE_FIELDS)[number];

/** A post or a firm in that town that takes people, as it is posted there. */
export type GazetteOpening = {
  /** The firm, or the public post. */
  readonly name: string;
  readonly open: number;
  readonly wageCents: number;
  /** The hours the pay is for; absent: a day. */
  readonly forHours?: number;
  /** What a public post asks of whoever applies. */
  readonly asks?: string;
};

export type TownGazette = {
  readonly version: typeof TOWN_GAZETTE_VERSION;
  readonly gazetteId: string;
  readonly townId: string;
  /** Day index since the civilization started. */
  readonly day: number;
  readonly asOf: number;
  /** Only fields with a published value; absence is `no-data`, never zero. */
  readonly values: Readonly<Partial<Record<GazetteField, number>>>;
  /** Who takes people there; empty: nobody. */
  readonly openings: readonly GazetteOpening[];
};

// Block Ⅱ's pure builder lives beside this file.
export * from './builder';
