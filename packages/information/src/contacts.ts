/**
 * `contact-book-v1`: a direct message needs a known contact (RFC W2b §4 D14).
 *
 * Contacts enter only through a closed set of sources: family, opening relations, working for
 * somebody, an agreement with something still to be done, a tenancy, a face-to-face exchange, an inbound-message reply right, an introduction, or a notice that carries contact
 * details. Public counters (a business, organisation, office, job or listing) stay reachable by
 * anyone, and posts, reviews, follows, votes, naming and in-person speech need no contact at all.
 *
 * Types, version constants and structural validators only.
 */

export const CONTACT_BOOK_VERSION = 'contact-book-v1' as const;
export type ContactBookVersion = typeof CONTACT_BOOK_VERSION;

/** The closed set of ways a person or a counter becomes reachable. */
export const CONTACT_SOURCES = [
  'family',
  'opening-relation',
  'employment',
  'agreement',
  'tenancy',
  'face-to-face-exchange',
  'inbound-reply-right',
  'introduction',
  'notice-contact',
] as const;
export type ContactSource = (typeof CONTACT_SOURCES)[number];

export type ContactEntry = {
  readonly version: typeof CONTACT_BOOK_VERSION;
  readonly ownerId: string;
  readonly contactId: string;
  readonly source: ContactSource;
  readonly sourceFactId: string;
  readonly addedAt: number;
};

/** A public counter never needs a contact: it is delivered to the role its charter names. */
export type CounterEntry = {
  readonly version: typeof CONTACT_BOOK_VERSION;
  readonly counterId: string;
  readonly subjectId: string;
  readonly deliveredToRole: string;
};

export type ContactBookTerms = {
  readonly version: typeof CONTACT_BOOK_VERSION;
  readonly counters: readonly CounterEntry[];
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !isArrayOf(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Throws `invalid-contact-entry:<detail>`. */
export function assertContactEntry(entry: ContactEntry): void {
  if (!isRecord(entry)) throw new Error('invalid-contact-entry:shape');
  if (entry.version !== CONTACT_BOOK_VERSION) throw new Error('invalid-contact-entry:version');
  if (!isName(entry.ownerId) || !isName(entry.contactId))
    throw new Error('invalid-contact-entry:identity');
  if (entry.ownerId === entry.contactId) throw new Error('invalid-contact-entry:self');
  if (!(CONTACT_SOURCES as readonly string[]).includes(entry.source))
    throw new Error('invalid-contact-entry:source');
  if (!isName(entry.sourceFactId)) throw new Error('invalid-contact-entry:source-fact');
  if (!isTime(entry.addedAt)) throw new Error('invalid-contact-entry:added-at');
}

/** Throws `invalid-contact-book-terms:<detail>`. */
export function assertContactBookTerms(terms: ContactBookTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-contact-book-terms:shape');
  if (terms.version !== CONTACT_BOOK_VERSION) throw new Error('invalid-contact-book-terms:version');
  if (!isArrayOf(terms.counters)) throw new Error('invalid-contact-book-terms:counters');
  const ids = new Set<string>();
  for (const counter of terms.counters) {
    if (counter.version !== CONTACT_BOOK_VERSION)
      throw new Error('invalid-contact-book-terms:counter-version');
    if (
      !isName(counter.counterId) ||
      !isName(counter.subjectId) ||
      !isName(counter.deliveredToRole)
    )
      throw new Error('invalid-contact-book-terms:counter');
    if (ids.has(counter.counterId))
      throw new Error(`invalid-contact-book-terms:duplicate:${counter.counterId}`);
    ids.add(counter.counterId);
  }
}

/** Runtime defence keeps a typed array typed: `Array.isArray` alone widens to `any[]`. */
function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}
