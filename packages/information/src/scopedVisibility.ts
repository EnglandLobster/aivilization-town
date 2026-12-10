/**
 * `scoped-visibility-v1`: the third visibility beside public and private (RFC W2b §4 D9).
 *
 * A member-scoped item is readable by the members of one subject at the moment of reading. A
 * resident who leaves loses later reads; public eligibility rules never accept a member scope or
 * an attestation as a qualification.
 *
 * Types, version constants and structural validators only.
 */

export const SCOPED_VISIBILITY_VERSION = 'scoped-visibility-v1' as const;
export type ScopedVisibilityVersion = typeof SCOPED_VISIBILITY_VERSION;

export const VISIBILITY_SCOPES = [
  'public',
  'subject-only',
  'member-scope',
  'agreed-counterparty',
] as const;
export type VisibilityScope = (typeof VISIBILITY_SCOPES)[number];

export type ScopedVisibility = {
  readonly version: typeof SCOPED_VISIBILITY_VERSION;
  readonly scope: VisibilityScope;
  /** The subject whose members may read; required exactly for `member-scope`. */
  readonly memberSubjectId?: string;
  /** The subscription whose counterparty may read; required exactly for `agreed-counterparty`. */
  readonly counterpartySubscriptionId?: string;
};

/** The default clause a town may carry; the item itself decides its scope. */
export type ScopedVisibilityTerms = {
  readonly version: typeof SCOPED_VISIBILITY_VERSION;
  readonly defaultScope: VisibilityScope;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

/** Throws `invalid-scoped-visibility-terms:<detail>`. */
export function assertScopedVisibilityTerms(terms: ScopedVisibilityTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-scoped-visibility-terms:shape');
  if (terms.version !== SCOPED_VISIBILITY_VERSION)
    throw new Error('invalid-scoped-visibility-terms:version');
  if (!(VISIBILITY_SCOPES as readonly string[]).includes(terms.defaultScope))
    throw new Error('invalid-scoped-visibility-terms:scope');
}

/** Throws `invalid-scoped-visibility:<detail>`. */
export function assertScopedVisibility(visibility: ScopedVisibility): void {
  if (!isRecord(visibility)) throw new Error('invalid-scoped-visibility:shape');
  if (visibility.version !== SCOPED_VISIBILITY_VERSION)
    throw new Error('invalid-scoped-visibility:version');
  if (!(VISIBILITY_SCOPES as readonly string[]).includes(visibility.scope))
    throw new Error('invalid-scoped-visibility:scope');
  if (visibility.scope === 'member-scope') {
    if (!isName(visibility.memberSubjectId))
      throw new Error('invalid-scoped-visibility:member-subject');
  } else if (visibility.scope === 'agreed-counterparty') {
    if (!isName(visibility.counterpartySubscriptionId))
      throw new Error('invalid-scoped-visibility:counterparty-subscription');
    if (visibility.memberSubjectId !== undefined)
      throw new Error('invalid-scoped-visibility:unexpected-member-subject');
  } else {
    if (visibility.memberSubjectId !== undefined)
      throw new Error('invalid-scoped-visibility:unexpected-member-subject');
    if (visibility.counterpartySubscriptionId !== undefined)
      throw new Error('invalid-scoped-visibility:unexpected-counterparty-subscription');
  }
}
