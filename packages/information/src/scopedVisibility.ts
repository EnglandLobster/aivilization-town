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
