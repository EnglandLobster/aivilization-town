/**
 * Stage 2 presence and face-to-face talk (`resident-nearby-v1`). Presence is a pure derivation over
 * committed facts (location, journeys, activity sessions, counters, public posts); the only new
 * persisted fact is when the resident's current stay at a place began. Everything is bounded and
 * sorted by arrival time, then ID, so a look at one place touches only the people there.
 *
 * Track T1 fills the index and tools. Evidence level: `脚本`.
 */

/** The persisted arrival fact of one resident's current stay. */
export type NearbyPresence = {
  readonly locationId: string;
  /** Simulation instant this stay began; ties are broken by resident ID. */
  readonly arrivedAt: number;
};

/**
 * The per-location index for O(K) looks. It is derived from the residents' own presence records,
 * so it never becomes a second source of truth; a rebuild from committed facts must reproduce it
 * byte for byte.
 */
export type NearbyPresenceIndex = {
  readonly version: 'resident-nearby-v1';
  readonly byLocation: Readonly<Record<string, readonly string[]>>;
};

/** One person shown at a place. Their activity stage is derived, never stored here. */
export type NearbyPerson = {
  readonly residentId: string;
  readonly arrivedAt: number;
  /** Pure-derived stage (`working`, `sleeping`, `travelling`...), for display only. */
  readonly activityStage?: string;
  /** Present only when this resident is speaking face to face with someone here. */
  readonly speakingWith?: readonly string[];
};

/** One bounded public item at the place (a cash counter or a public post), with its total. */
export type NearbyItem = {
  readonly id: string;
  readonly at: number;
  readonly summary: string;
};

/**
 * One look at one place. `total*` always reports the real total even when the list is capped; a
 * total is a count of public things at that place, not a signal about private state.
 */
export type NearbyView = {
  readonly locationId: string;
  readonly people: readonly NearbyPerson[];
  readonly totalPeople: number;
  readonly counters: readonly NearbyItem[];
  readonly totalCounters: number;
  readonly publicPosts: readonly NearbyItem[];
  readonly totalPublicPosts: number;
};

/** Stable order: arrival time ascending, then resident ID ascending (D1). */
export function compareNearbyPresence(
  a: { readonly residentId: string; readonly arrivedAt: number },
  b: { readonly residentId: string; readonly arrivedAt: number },
): number {
  if (a.arrivedAt !== b.arrivedAt) return a.arrivedAt < b.arrivedAt ? -1 : 1;
  return a.residentId.localeCompare(b.residentId, 'en');
}

/**
 * What a face-to-face statement records: both sides must be at one place and not travelling
 * (checked by the application layer), the recipients are at most the policy's `maxSpeakingTo`, and
 * bystanders see only that two people are speaking, never the text.
 */
export type InPersonStatement = {
  readonly id: string;
  readonly speakerId: string;
  readonly recipientIds: readonly string[];
  readonly locationId: string;
  readonly at: number;
  readonly chars: number;
  /**
   * The speaker's own words. Only the speaker and the recipients may read this; every public
   * projection (the nearby view, another resident's tools) omits it.
   */
  readonly content: string;
  /** overhearing-v1: said low; the bystanders know only that it was said. */
  readonly whisper?: true;
  /**
   * overhearing-v1: the bystanders who heard it (or, for a whisper, saw it said), fixed when it was
   * said: awake, not travelling, at the place, in arrival order up to the policy's cap.
   */
  readonly overheardBy?: readonly string[];
};

/** The durable face-to-face statements of a town with `resident-nearby-v1`. */
export type InPersonState = {
  readonly version: 'resident-in-person-v1';
  /** Newest statements are found by `at`, then ID; this table is never ordered for display. */
  readonly statements: Readonly<Record<string, InPersonStatement>>;
};

export const emptyInPersonState = (): InPersonState => ({
  version: 'resident-in-person-v1',
  statements: {},
});

/** How long after a statement a bystander still sees the pair as speaking (display only). */
export const IN_PERSON_VISIBLE_MS = 5 * 60_000;
