import type { PregnancyRecord } from '../lifeCourse/birth';
import type { AffairElsewhere, KnownPerson } from './people';

/** `settle` moves their home; `sojourn` is a visit, however long: the home stays where it was. */
export const MIGRATION_MODES = ['settle', 'sojourn'] as const;
export type MigrationMode = (typeof MIGRATION_MODES)[number];

/** Named refusals. */
export const MIGRATION_REFUSAL_REASONS = [
  'migration:dependents',
  'migration:office-held',
  'migration:not-at-station',
  'migration:no-route',
  'migration:fare-short',
  'migration:in-journey',
  'migration:sojourning',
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
  /** What a settler carries besides money: everything they had in hand. */
  readonly goods?: Readonly<Record<string, number>>;
  readonly fareCents: number;
  readonly departsAt: number;
  readonly arrivesAt: number;
  readonly portable: PortableQualifications;
  /** Digest of `portable`; equal at departure and arrival (CV4). */
  readonly portableDigest: string;
  readonly memorySummary: string;
  /** Who they are: the town they reach reads nothing of the town they leave. */
  readonly person: MigrantPerson;
  /**
   * W5.F (optional, appended): the traveller's own notebook as it stood at departure (their active
   * notes, beliefs, goals and person pages), so the person keeps it in the town they reach. Absent
   * on journeys committed before it existed and when the notebook is empty.
   */
  readonly notebook?: readonly MigrantNotebookPage[];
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

/**
 * Who a traveller is, wherever they live: body, name, sex and family, what they have practised, who
 * they know, and what they have not settled in the towns they come from.
 */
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
  /** Their age on the day they leave; absent: the town they leave keeps none for them. */
  readonly ageDays?: number;
  /** They have retired: the town they retired in pays their pension, and the money follows them. */
  readonly retired?: true;
  readonly gender?: 'female' | 'male';
  readonly parentIds?: readonly string[];
  /** Milliseconds worked, by trade. */
  readonly practiceMs?: Readonly<Record<string, number>>;
  readonly partnership?: {
    readonly id: string;
    readonly memberIds: readonly [string, string];
    readonly since: number;
  };
  readonly kin?: readonly {
    readonly id: string;
    readonly memberIds: readonly string[];
    readonly registeredAt: number;
  }[];
  /** Family, contacts and those they still have something open with. */
  readonly knows?: readonly KnownPerson[];
  /** Whom they can write to. */
  readonly contactIds?: readonly string[];
  /** Unsettled in other towns than the one they go to, by town. */
  readonly affairs?: Readonly<Record<string, readonly AffairElsewhere[]>>;
  /** The child she carries, who is born where she lives by then. */
  readonly expecting?: Expecting;
  /** A child: who takes care of them and travels with them. */
  readonly guardianId?: string;
  /** A visitor: what goes on being theirs at home. */
  readonly atHome?: AtHome;
};

/** A pregnancy as the town she goes to writes it down. */
export type Expecting = Omit<PregnancyRecord, 'version' | 'status' | 'startedAt'>;

/** What a visitor has at home, in the words of their town: it is all there while they are out. */
export type AtHome = {
  readonly residence?: string;
  readonly job?: string;
  readonly roles: readonly string[];
};

// Block Ⅱ's pure rules (eligibility, the portable bundle, the quota ruling, CV4) live beside this file.
export * from './rules';
export * from './people';
