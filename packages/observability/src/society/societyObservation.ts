/**
 * `society-observation-v1`: what the observer's read side is allowed to hand to a viewer.
 *
 * This is a presentation contract, not a second world model. Everything in it is derived from the
 * neutral fact stream (`observation-facts-v1`), from the body's activity stages and from operations
 * metadata (wake and request records). It never holds a projection, never a decision and never a
 * "should". Two rules the shape itself enforces:
 *
 * - **Shown is a fact.** A person's place and activity stage come from committed facts and the
 *   body's own stages, never from a model's account of itself. Original words are quoted, tagged
 *   `resident-original-words`, and carry the fact id they belong to; they are never paraphrased
 *   into state.
 * - **Two sources, never one table.** World facts (facts, frames, places) and operations metadata
 *   (the `brains` layer) are separate branches of the document. A wake count is not a world fact;
 *   a trade is not a request.
 *
 * The document is a pure value: the same journal and the same frame interval produce the same
 * bytes. A live view and a replay frame are the same shape, so the front-end has one renderer.
 */
import type { ObservationActivityStage, ObservationParty } from './observationFacts';

/** Residents and the short-lived visitors of a later wave are never merged into one count. */
export const SOCIETY_RESIDENT_CATEGORIES = ['resident', 'visitor'] as const;
export type SocietyResidentCategory = (typeof SOCIETY_RESIDENT_CATEGORIES)[number];

/** The attribution a quote always carries, so a panel cannot present it as its own summary. */
export const SOCIETY_QUOTE_ATTRIBUTION = 'resident-original-words' as const;

export type SocietyBanquetKind =
  | 'wedding'
  | 'full-month'
  | 'school'
  | 'move'
  | 'birthday'
  | 'funeral';

/** One household banquet visible to the fishbowl (who is hosting, what for and when). */
export type SocietyBanquet = {
  readonly ceremonyId: string;
  readonly hostId: string;
  readonly hostName?: string;
  readonly kind: SocietyBanquetKind;
  readonly kindLabel?: string;
  readonly at: number;
  readonly status: 'planned' | 'held';
  readonly invited: number;
  readonly attending: number;
};

export type SocietyOverview = {
  readonly population: { readonly residents: number; readonly visitors: number };
  readonly enterprises: {
    readonly open: number;
    readonly founded: number;
    readonly closed: number;
    readonly bankrupt: number;
  };
  readonly moneySupply: number;
  readonly currency: string;
  readonly trades: { readonly total: number; readonly insideTown: number };
  readonly speech: { readonly inPerson: number; readonly directMessages: number };
  /** `renqing-customs-v1`: who is hosting a banquet, absent on towns without that clause. */
  readonly banquets?: readonly SocietyBanquet[];
};

/** One person on the map at one moment. */
export type SocietyPersonFrame = {
  readonly residentId: string;
  readonly displayName?: string;
  readonly category: SocietyResidentCategory;
  readonly locationId: string;
  readonly activity: {
    readonly stage: ObservationActivityStage;
    readonly since: number;
    readonly detail?: string;
  };
  /** Only from the body's recorded physiology; omitted when the town records none. */
  readonly physiology?: {
    readonly energy: number;
    readonly satiety: number;
    readonly health: number;
  };
  readonly mood?: { readonly mood: number; readonly stress: number };
};

export type SocietyTimelineEntry = {
  readonly at: number;
  readonly until?: number;
  readonly kind: 'activity' | 'fact';
  readonly label: string;
  readonly factId?: string;
  readonly locationId?: string;
};

export type SocietyLedgerLine = {
  readonly at: number;
  readonly direction: 'in' | 'out';
  readonly amount: number;
  readonly currency: string;
  readonly counterparty: ObservationParty;
  readonly description?: string;
  readonly factId?: string;
};

export type SocietyRelationshipKind =
  | 'partner'
  | 'kin'
  | 'employer'
  | 'employee'
  | 'customer'
  | 'counterparty'
  | 'message'
  | 'review'
  | 'other';

export type SocietyRelationship = {
  readonly otherId: string;
  readonly kind: SocietyRelationshipKind;
  readonly count: number;
  readonly factIds: readonly string[];
};

export type SocietyQuote = {
  readonly at: number;
  readonly authorId: string;
  readonly channel: 'in-person' | 'direct-message' | 'public-post' | 'review';
  /** The resident's own text, exactly as recorded. */
  readonly text: string;
  readonly factId: string;
  readonly attribution: typeof SOCIETY_QUOTE_ATTRIBUTION;
};

/** One resident, one day: what they did, what moved, who they dealt with, what they said. */
export type SocietyResidentCard = {
  readonly residentId: string;
  readonly displayName?: string;
  readonly category: SocietyResidentCategory;
  readonly day: {
    readonly from: number;
    readonly to: number;
    readonly timeline: readonly SocietyTimelineEntry[];
    readonly ledger: readonly SocietyLedgerLine[];
    readonly relationships: readonly SocietyRelationship[];
    readonly quotes: readonly SocietyQuote[];
  };
};
