/**
 * `scoped-visibility-v1` reading rules (RFC W2b §4 D9).
 *
 * The third visibility is member scope: a viewer may read an item only while they are a member of
 * the named subject, and membership is asked at the moment of reading. Leaving loses later reads.
 * Public eligibility rules accept objective qualifications only: a member scope and an attestation
 * are never a qualification, so a public rule that cites one is refused outright.
 */
import type { ScopedVisibility, VisibilityScope } from './scopedVisibility';

export type ScopedReadRequest = {
  readonly viewerId: string;
  /** The subject an item belongs to; `subject-only` compares against this. */
  readonly subjectId: string;
  readonly at: number;
  /** Membership at the moment of reading, never cached. */
  readonly isMember: (subjectId: string, viewerId: string, at: number) => boolean;
};

/** True when the viewer may read the item under its scope, now. */
export function canReadScopedItem(
  visibility: ScopedVisibility,
  request: ScopedReadRequest,
): boolean {
  if (visibility.scope === 'public') return true;
  if (visibility.scope === 'subject-only') return request.viewerId === request.subjectId;
  const subject = visibility.memberSubjectId;
  if (subject === undefined) return false;
  return request.isMember(subject, request.viewerId, request.at);
}

/** The reason a public eligibility rule refuses these references, or undefined when it accepts. */
export function publicEligibilityRefusal(input: {
  readonly visibility?: VisibilityScope;
  readonly attestationIds?: readonly string[];
  readonly scopedItems?: readonly ScopedVisibility[];
}): string | undefined {
  if (input.visibility === 'member-scope') return 'public-eligibility-rejects-member-scope';
  if ((input.attestationIds ?? []).length > 0) return 'public-eligibility-rejects-attestation';
  for (const item of input.scopedItems ?? [])
    if (item.scope === 'member-scope') return 'public-eligibility-rejects-member-scope';
  return undefined;
}

/** Throws `public-eligibility:<reason>`; public rules call this before reading a qualification. */
export function assertPublicEligibility(input: {
  readonly visibility?: VisibilityScope;
  readonly attestationIds?: readonly string[];
  readonly scopedItems?: readonly ScopedVisibility[];
}): void {
  const reason = publicEligibilityRefusal(input);
  if (reason !== undefined) throw new Error(`public-eligibility:${reason}`);
}
