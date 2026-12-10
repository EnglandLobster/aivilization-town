/**
 * `attestations-v1`: a signed statement is a signal, never a score (RFC W2b §4 D9).
 *
 * An issuer signs a statement about a subject with one polarity. A negative statement must cite at
 * least one resolvable fact or adjudication id; without one it is rejected. An issuer may revoke
 * (the original stays, marked revoked) and a subject may reply. A query returns statements by
 * issuer or subject, ordered by time, with no count, total, rank or derived score.
 *
 * Types, version constants and structural validators only.
 */

export const ATTESTATIONS_VERSION = 'attestations-v1' as const;
export type AttestationsVersion = typeof ATTESTATIONS_VERSION;

export const ATTESTATION_POLARITIES = ['positive', 'negative', 'neutral'] as const;
export type AttestationPolarity = (typeof ATTESTATION_POLARITIES)[number];

export type Attestation = {
  readonly version: typeof ATTESTATIONS_VERSION;
  readonly attestationId: string;
  readonly issuerId: string;
  readonly subjectId: string;
  readonly polarity: AttestationPolarity;
  /** Resolvable committed-fact ids; a negative statement needs at least one of these or an adjudication. */
  readonly factRefs: readonly string[];
  readonly adjudicationIds: readonly string[];
  readonly issuedAt: number;
  readonly revokedAt?: number;
  readonly replyTo?: string;
  readonly text?: string;
};

export type AttestationReply = {
  readonly version: typeof ATTESTATIONS_VERSION;
  readonly replyId: string;
  readonly attestationId: string;
  readonly authorId: string;
  readonly text: string;
  readonly repliedAt: number;
};

/** The definition clause: bounds only, never a rating scale or a derived score. */
export type AttestationsTerms = {
  readonly version: typeof ATTESTATIONS_VERSION;
  readonly maxTextChars: number;
  readonly maxFactRefs: number;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isNameList = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every(isName);

/** Throws `invalid-attestation:<detail>`. */
export function assertAttestation(attestation: Attestation): void {
  if (!isRecord(attestation)) throw new Error('invalid-attestation:shape');
  if (attestation.version !== ATTESTATIONS_VERSION) throw new Error('invalid-attestation:version');
  for (const [field, value] of [
    ['attestation', attestation.attestationId],
    ['issuer', attestation.issuerId],
    ['subject', attestation.subjectId],
  ] as const)
    if (!isName(value)) throw new Error(`invalid-attestation:${field}`);
  if (!(ATTESTATION_POLARITIES as readonly string[]).includes(attestation.polarity))
    throw new Error('invalid-attestation:polarity');
  if (!isNameList(attestation.factRefs) || !isNameList(attestation.adjudicationIds))
    throw new Error('invalid-attestation:references');
  if (attestation.polarity === 'negative') {
    const refs = attestation.factRefs.length + attestation.adjudicationIds.length;
    if (refs === 0) throw new Error('invalid-attestation:negative-without-fact');
  }
  if (!isTime(attestation.issuedAt)) throw new Error('invalid-attestation:issued-at');
  if (attestation.revokedAt !== undefined && !isTime(attestation.revokedAt))
    throw new Error('invalid-attestation:revoked-at');
  if (attestation.replyTo !== undefined && !isName(attestation.replyTo))
    throw new Error('invalid-attestation:reply-to');
  if (attestation.text !== undefined && typeof attestation.text !== 'string')
    throw new Error('invalid-attestation:text');
}

/** Throws `invalid-attestations-terms:<detail>`. */
export function assertAttestationsTerms(terms: AttestationsTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-attestations-terms:shape');
  if (terms.version !== ATTESTATIONS_VERSION) throw new Error('invalid-attestations-terms:version');
  if (!Number.isSafeInteger(terms.maxTextChars) || terms.maxTextChars <= 0)
    throw new Error('invalid-attestations-terms:text-cap');
  if (!Number.isSafeInteger(terms.maxFactRefs) || terms.maxFactRefs < 1)
    throw new Error('invalid-attestations-terms:fact-cap');
}

/** Throws `invalid-attestation-reply:<detail>`. */
export function assertAttestationReply(reply: AttestationReply): void {
  if (!isRecord(reply)) throw new Error('invalid-attestation-reply:shape');
  if (reply.version !== ATTESTATIONS_VERSION) throw new Error('invalid-attestation-reply:version');
  for (const [field, value] of [
    ['reply', reply.replyId],
    ['attestation', reply.attestationId],
    ['author', reply.authorId],
  ] as const)
    if (!isName(value)) throw new Error(`invalid-attestation-reply:${field}`);
  if (typeof reply.text !== 'string' || reply.text.trim() === '')
    throw new Error('invalid-attestation-reply:text');
  if (!isTime(reply.repliedAt)) throw new Error('invalid-attestation-reply:replied-at');
}
