/**
 * The `attestations-v1` aggregate: issue, revoke, reply and read (RFC W2b §4 D9).
 *
 * A statement is a signal, never a score. A negative statement cites at least one committed fact or
 * adjudication id and every cited fact must resolve when it is issued. Revocation keeps the original
 * in place with `revokedAt` set; a subject may reply to the statement. A query returns the raw
 * statements ordered by time: no count, total, rank or derived score is ever produced here.
 *
 * Pure decisions only. The worker folds the committed world events with these appliers; the
 * information package owns the invariants, `world` only carries the payload (RFC §4 D2).
 */
import {
  ATTESTATIONS_VERSION,
  assertAttestation,
  assertAttestationsTerms,
  type Attestation,
  type AttestationPolarity,
  type AttestationReply,
  type AttestationsTerms,
} from '../attestations';

/** The two records a fold keeps; both are immutable maps. */
export type AttestationLedger = {
  readonly attestations: Readonly<Record<string, Attestation>>;
  readonly replies: Readonly<Record<string, readonly AttestationReply[]>>;
};

export const EMPTY_ATTESTATION_LEDGER: AttestationLedger = { attestations: {}, replies: {} };

export type AttestationDecision<T> =
  | { readonly accepted: true; readonly value: T }
  | { readonly accepted: false; readonly reason: string };

const accepted = <T>(value: T): AttestationDecision<T> => ({ accepted: true, value });
const refused = <T>(reason: string): AttestationDecision<T> => ({ accepted: false, reason });

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

export type IssueAttestationInput = {
  readonly attestationId: string;
  readonly issuerId: string;
  readonly subjectId: string;
  readonly polarity: AttestationPolarity;
  readonly factRefs?: readonly string[];
  readonly adjudicationIds?: readonly string[];
  readonly text?: string;
  readonly issuedAt: number;
  readonly terms: AttestationsTerms;
  /** Resolves a committed fact or adjudication id at the moment the statement is issued. */
  readonly resolveReference?: (ref: string) => boolean;
};

/**
 * Decide one issuance. A negative statement without a fact or adjudication is refused; any cited
 * reference the issuer cannot resolve is refused; text and reference counts stay inside the clause.
 */
export function issueAttestation(
  ledger: AttestationLedger,
  input: IssueAttestationInput,
): AttestationDecision<{ readonly ledger: AttestationLedger; readonly attestation: Attestation }> {
  try {
    assertAttestationsTerms(input.terms);
  } catch (error) {
    return refused(error instanceof Error ? error.message : 'invalid-terms');
  }
  if (!isName(input.attestationId)) return refused('invalid-attestation-id');
  if (!isName(input.issuerId)) return refused('invalid-issuer');
  if (!isName(input.subjectId)) return refused('invalid-subject');
  if (!isTime(input.issuedAt)) return refused('invalid-issued-at');
  if (ledger.attestations[input.attestationId] !== undefined)
    return refused('duplicate-attestation');
  const factRefs = input.factRefs ?? [];
  const adjudicationIds = input.adjudicationIds ?? [];
  if (factRefs.length + adjudicationIds.length > input.terms.maxFactRefs)
    return refused('too-many-facts');
  if (input.text !== undefined && input.text.length > input.terms.maxTextChars)
    return refused('text-too-long');
  if (input.polarity === 'negative' && factRefs.length + adjudicationIds.length === 0)
    return refused('negative-without-fact');
  if (input.resolveReference !== undefined) {
    for (const ref of factRefs)
      if (!input.resolveReference(ref)) return refused(`unresolvable-fact:${ref}`);
    for (const ref of adjudicationIds)
      if (!input.resolveReference(ref)) return refused(`unresolvable-adjudication:${ref}`);
  }
  const attestation: Attestation = {
    version: ATTESTATIONS_VERSION,
    attestationId: input.attestationId,
    issuerId: input.issuerId,
    subjectId: input.subjectId,
    polarity: input.polarity,
    factRefs: [...factRefs],
    adjudicationIds: [...adjudicationIds],
    issuedAt: input.issuedAt,
    ...(input.text === undefined ? {} : { text: input.text }),
  };
  try {
    assertAttestation(attestation);
  } catch (error) {
    return refused(error instanceof Error ? error.message : 'invalid-attestation');
  }
  return accepted({
    ledger: {
      ...ledger,
      attestations: { ...ledger.attestations, [attestation.attestationId]: attestation },
    },
    attestation,
  });
}

/** Fold a committed issuance; a duplicate id is ignored so a replayed journal stays idempotent. */
export function applyAttestationIssued(
  ledger: AttestationLedger,
  attestation: Attestation,
): AttestationLedger {
  if (ledger.attestations[attestation.attestationId] !== undefined) return ledger;
  return {
    ...ledger,
    attestations: { ...ledger.attestations, [attestation.attestationId]: attestation },
  };
}

/** Only the issuer may revoke; the original stays, marked revoked, and the revocation is permanent. */
export function revokeAttestation(
  ledger: AttestationLedger,
  input: {
    readonly attestationId: string;
    readonly by: string;
    readonly at: number;
  },
): AttestationDecision<{ readonly ledger: AttestationLedger; readonly attestation: Attestation }> {
  const current = ledger.attestations[input.attestationId];
  if (current === undefined) return refused('unknown-attestation');
  if (!isName(input.by) || input.by !== current.issuerId) return refused('not-issuer');
  if (!isTime(input.at)) return refused('invalid-revoked-at');
  if (current.revokedAt !== undefined) return refused('already-revoked');
  const attestation: Attestation = { ...current, revokedAt: input.at };
  return accepted({
    ledger: {
      ...ledger,
      attestations: { ...ledger.attestations, [current.attestationId]: attestation },
    },
    attestation,
  });
}

/** Fold a committed revocation; an already revoked statement keeps its first revocation time. */
export function applyAttestationRevoked(
  ledger: AttestationLedger,
  input: { readonly attestationId: string; readonly revokedAt: number },
): AttestationLedger {
  const current = ledger.attestations[input.attestationId];
  if (current === undefined || current.revokedAt !== undefined) return ledger;
  return {
    ...ledger,
    attestations: {
      ...ledger.attestations,
      [input.attestationId]: { ...current, revokedAt: input.revokedAt },
    },
  };
}

/** Only the subject may reply; a reply never changes the original statement. */
export function replyToAttestation(
  ledger: AttestationLedger,
  input: {
    readonly replyId: string;
    readonly attestationId: string;
    readonly authorId: string;
    readonly text: string;
    readonly repliedAt: number;
  },
): AttestationDecision<{ readonly ledger: AttestationLedger; readonly reply: AttestationReply }> {
  const current = ledger.attestations[input.attestationId];
  if (current === undefined) return refused('unknown-attestation');
  if (!isName(input.replyId)) return refused('invalid-reply-id');
  if (input.authorId !== current.subjectId) return refused('not-subject');
  if (typeof input.text !== 'string' || input.text.trim() === '') return refused('empty-reply');
  if (!isTime(input.repliedAt)) return refused('invalid-replied-at');
  const existing = ledger.replies[input.attestationId] ?? [];
  if (existing.some((reply) => reply.replyId === input.replyId)) return refused('duplicate-reply');
  const reply: AttestationReply = {
    version: ATTESTATIONS_VERSION,
    replyId: input.replyId,
    attestationId: input.attestationId,
    authorId: input.authorId,
    text: input.text,
    repliedAt: input.repliedAt,
  };
  return accepted({
    ledger: {
      ...ledger,
      replies: { ...ledger.replies, [input.attestationId]: [...existing, reply] },
    },
    reply,
  });
}

/** Fold a committed reply; a duplicate id is ignored. */
export function applyAttestationReplied(
  ledger: AttestationLedger,
  reply: AttestationReply,
): AttestationLedger {
  const existing = ledger.replies[reply.attestationId] ?? [];
  if (existing.some((candidate) => candidate.replyId === reply.replyId)) return ledger;
  return {
    ...ledger,
    replies: { ...ledger.replies, [reply.attestationId]: [...existing, reply] },
  };
}

export type AttestationQuery =
  | { readonly by: 'issuer'; readonly id: string }
  | { readonly by: 'subject'; readonly id: string };

/**
 * The raw statements about one issuer or subject, ordered by time (then id for a stable tie). The
 * result is the statements themselves: no count, no total, no rank and no derived score.
 */
export function queryAttestations(
  ledger: AttestationLedger,
  query: AttestationQuery,
  options: { readonly from?: number; readonly to?: number; readonly limit?: number } = {},
): readonly Attestation[] {
  const matches = Object.values(ledger.attestations)
    .filter((attestation) =>
      query.by === 'issuer'
        ? attestation.issuerId === query.id
        : attestation.subjectId === query.id,
    )
    .filter((attestation) => options.from === undefined || attestation.issuedAt >= options.from)
    .filter((attestation) => options.to === undefined || attestation.issuedAt <= options.to)
    .sort((left, right) =>
      left.issuedAt === right.issuedAt
        ? left.attestationId.localeCompare(right.attestationId)
        : left.issuedAt - right.issuedAt,
    );
  return options.limit === undefined ? matches : matches.slice(0, Math.max(0, options.limit));
}

/** The replies attached to one statement, in the order they were given. */
export function repliesTo(
  ledger: AttestationLedger,
  attestationId: string,
): readonly AttestationReply[] {
  return ledger.replies[attestationId] ?? [];
}

/** True when the statement exists and has not been revoked. */
export function isAttestationLive(ledger: AttestationLedger, attestationId: string): boolean {
  const attestation = ledger.attestations[attestationId];
  return attestation !== undefined && attestation.revokedAt === undefined;
}
