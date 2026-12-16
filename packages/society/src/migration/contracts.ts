/**
 * Inter-town migration contracts (W5 Wave 0, RFC W5 D6, D9, D10). Types and frozen constants only;
 * block Ⅱ owns this directory and adds departure eligibility, the portable bundle and the quota
 * ruling beside it.
 *
 * Migration is a real journey: a resident leaves from their town's passenger station, carries cash
 * in civilization custody (`civ:travel:<journeyId>`) and pays the fare to the outside carrier. On
 * arrival the destination's publicly voted immigration limit decides; a full quota sends them back
 * with every cent. Only objective qualifications and their own memory summary travel; property,
 * deposits, debts and shares stay at home and stay theirs.
 */

export const INTER_TOWN_MIGRATION_VERSION = 'inter-town-migration-v1' as const;

/**
 * Appended optional journey marker: the traveller's simulated body travels with the journey.
 * A town that still keeps an older record replaces its physiology from `person` on arrival;
 * journeys committed before this marker keep their historical projection unchanged.
 */
export const INTER_TOWN_BODY_TRANSFER_VERSION = 'inter-town-body-v1' as const;

/** `settle` moves registration; `sojourn` keeps it and works away, free to return. */
export const MIGRATION_MODES = ['settle', 'sojourn'] as const;
export type MigrationMode = (typeof MIGRATION_MODES)[number];

/** Named refusals (append-only). */
export const MIGRATION_REFUSAL_REASONS = [
  'migration:dependents',
  'migration:office-held',
  'migration:legal-hold',
  'migration:not-at-station',
  'migration:no-route',
  'migration:fare-short',
  'migration:quota-full',
  'migration:not-away',
  'migration:in-journey',
  // Block Ⅱ appends (append-only):
  'migration:sojourning',
  'migration:no-dwelling',
  'migration:invalid-request',
] as const;
export type MigrationRefusalReason = (typeof MIGRATION_REFUSAL_REASONS)[number];

/** The objective qualifications a resident carries (the vocabularies are equal across towns, CF4). */
export type PortableQualifications = {
  readonly education?: { readonly level: string; readonly source: string };
  readonly licenses: readonly string[];
  readonly skillTiers: Readonly<Record<string, string>>;
};

export type MigrationJourney = {
  readonly journeyId: string;
  readonly actorId: string;
  readonly fromTown: string;
  readonly toTown: string;
  readonly mode: MigrationMode;
  readonly returning: boolean;
  readonly cashCents: number;
  readonly fareCents: number;
  readonly departsAt: number;
  readonly arrivesAt: number;
  readonly portable: PortableQualifications;
  /** Digest of `portable`; equal at departure and arrival (CV4). */
  readonly portableDigest: string;
  readonly memorySummary: string;
  /**
   * Block Ⅱ (optional, appended): the person a newcomer town founds a record from (D5: the
   * receiving town replays alone). Absent only on a journey whose traveller already has a record
   * at the destination.
   */
  readonly person?: MigrantPerson;
  /**
   * W5.F (optional, appended): the traveller's own notebook as it stood at departure (their active
   * notes, beliefs, goals and person pages), so the person keeps it in the town they reach. Absent
   * on journeys committed before it existed and when the notebook is empty.
   */
  readonly notebook?: readonly MigrantNotebookPage[];
  /**
   * Appended optional marker (inter-town-body-v1): the town they leave has settled their body up
   * to departure (any local rest ended there), and the town they reach restores `person.physiology`
   * when it already has a record for them. Absent on older journeys, whose replay stays unchanged.
   */
  readonly bodyTransfer?: typeof INTER_TOWN_BODY_TRANSFER_VERSION;
};

/** One notebook page a traveller carries: the resident's own words, never a town fact. */
export type MigrantNotebookPage = {
  readonly key: string;
  readonly kind: 'belief' | 'goal' | 'note' | 'self';
  readonly statement: string;
  readonly confidence: number;
  readonly evidenceIds: readonly string[];
  readonly revision: number;
  readonly pinned?: boolean;
  readonly people?: readonly string[];
};

/** The body and public identity a traveller brings; never property, deposits or debts. */
export type MigrantPerson = {
  readonly displayName: string;
  readonly background: string;
  readonly physiology: {
    readonly energy: number;
    readonly satiety: number;
    readonly health: number;
  };
  readonly educationScore: number;
  readonly educationLevel?: number;
  readonly residentialTier: number;
};

// Block Ⅱ's pure rules (eligibility, the portable bundle, the quota ruling, CV4) live beside this file.
export * from './rules';
