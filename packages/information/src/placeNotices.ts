/**
 * `place-notices-v1`: a notice board belongs to a place (RFC W2b §4 D14).
 *
 * A resident must be present to post or read; a notice expires after a definition period and may
 * carry contact details; the place controller may withdraw it, leaving a trace. Types and
 * structural validation only.
 */

export const PLACE_NOTICES_VERSION = 'place-notices-v1' as const;
export type PlaceNoticesVersion = typeof PLACE_NOTICES_VERSION;

export type PlaceNotice = {
  readonly version: typeof PLACE_NOTICES_VERSION;
  readonly noticeId: string;
  readonly placeId: string;
  readonly authorId: string;
  readonly postedAt: number;
  readonly expiresAt: number;
  readonly body: string;
  /** When present, reading the notice grants a reply right to the author. */
  readonly contactId?: string;
  readonly withdrawnAt?: number;
  readonly withdrawnBy?: string;
};

export type PlaceNoticesTerms = {
  readonly version: typeof PLACE_NOTICES_VERSION;
  readonly defaultDurationMs: number;
  readonly maxBodyChars: number;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !isArrayOf(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Throws `invalid-place-notice:<detail>`. */
export function assertPlaceNotice(notice: PlaceNotice): void {
  if (!isRecord(notice)) throw new Error('invalid-place-notice:shape');
  if (notice.version !== PLACE_NOTICES_VERSION) throw new Error('invalid-place-notice:version');
  for (const [field, value] of [
    ['notice', notice.noticeId],
    ['place', notice.placeId],
    ['author', notice.authorId],
  ] as const)
    if (!isName(value)) throw new Error(`invalid-place-notice:${field}`);
  if (!isTime(notice.postedAt) || !isTime(notice.expiresAt))
    throw new Error('invalid-place-notice:times');
  if (notice.expiresAt <= notice.postedAt) throw new Error('invalid-place-notice:expiry');
  if (typeof notice.body !== 'string' || notice.body.trim() === '')
    throw new Error('invalid-place-notice:body');
  if (notice.contactId !== undefined && !isName(notice.contactId))
    throw new Error('invalid-place-notice:contact');
  if (notice.withdrawnAt !== undefined && !isTime(notice.withdrawnAt))
    throw new Error('invalid-place-notice:withdrawn-at');
  if (notice.withdrawnBy !== undefined && !isName(notice.withdrawnBy))
    throw new Error('invalid-place-notice:withdrawn-by');
  if ((notice.withdrawnAt === undefined) !== (notice.withdrawnBy === undefined))
    throw new Error('invalid-place-notice:withdrawal');
}

/** Throws `invalid-place-notices-terms:<detail>`. */
export function assertPlaceNoticesTerms(terms: PlaceNoticesTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-place-notices-terms:shape');
  if (terms.version !== PLACE_NOTICES_VERSION)
    throw new Error('invalid-place-notices-terms:version');
  if (!Number.isSafeInteger(terms.defaultDurationMs) || terms.defaultDurationMs <= 0)
    throw new Error('invalid-place-notices-terms:duration');
  if (!Number.isSafeInteger(terms.maxBodyChars) || terms.maxBodyChars <= 0)
    throw new Error('invalid-place-notices-terms:body-cap');
}

/** Runtime defence keeps a typed array typed: `Array.isArray` alone widens to `any[]`. */
function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}
