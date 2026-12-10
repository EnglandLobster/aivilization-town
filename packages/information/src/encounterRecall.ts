/**
 * `encounter-recall-v1`: the bounded self-only encounter fragment (RFC W2b §4 D14).
 *
 * When two residents are near each other, the runtime may show one of them "met this person n
 * times, last on a given day". The fragment counts only the already-bounded `nearby` sightings; it
 * never counts every pair in a large crowd, never shows a score, and is visible only to the
 * resident it belongs to.
 *
 * Contract only: the L2 track fills the fragment and its context hook. The definition clause is
 * owned here so `world` can compose it without depending on the worker.
 */

export const ENCOUNTER_RECALL_VERSION = 'encounter-recall-v1' as const;
export type EncounterRecallVersion = typeof ENCOUNTER_RECALL_VERSION;

export type EncounterRecallFragment = {
  readonly version: typeof ENCOUNTER_RECALL_VERSION;
  readonly residentId: string;
  readonly otherId: string;
  /** At most the number of bounded `nearby` sightings; no town-wide pair counting. */
  readonly metCount: number;
  readonly lastSeenAt: number;
  readonly lastPlaceId?: string;
};

export type EncounterRecallTerms = {
  readonly version: typeof ENCOUNTER_RECALL_VERSION;
  /** How many fragments a resident's self context may show. */
  readonly maxFragments: number;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

/** Throws `invalid-encounter-recall:<detail>`. */
export function assertEncounterRecallFragment(fragment: EncounterRecallFragment): void {
  if (!isRecord(fragment)) throw new Error('invalid-encounter-recall:shape');
  if (fragment.version !== ENCOUNTER_RECALL_VERSION)
    throw new Error('invalid-encounter-recall:version');
  if (!isName(fragment.residentId) || !isName(fragment.otherId))
    throw new Error('invalid-encounter-recall:identity');
  if (fragment.residentId === fragment.otherId) throw new Error('invalid-encounter-recall:self');
  if (!Number.isSafeInteger(fragment.metCount) || fragment.metCount < 1)
    throw new Error('invalid-encounter-recall:count');
  if (!Number.isSafeInteger(fragment.lastSeenAt) || fragment.lastSeenAt < 0)
    throw new Error('invalid-encounter-recall:last-seen');
  if (fragment.lastPlaceId !== undefined && !isName(fragment.lastPlaceId))
    throw new Error('invalid-encounter-recall:place');
}

/** Throws `invalid-encounter-recall-terms:<detail>`. */
export function assertEncounterRecallTerms(terms: EncounterRecallTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-encounter-recall-terms:shape');
  if (terms.version !== ENCOUNTER_RECALL_VERSION)
    throw new Error('invalid-encounter-recall-terms:version');
  if (!Number.isSafeInteger(terms.maxFragments) || terms.maxFragments < 1)
    throw new Error('invalid-encounter-recall-terms:max');
}
