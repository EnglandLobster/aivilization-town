import { describe, expect, test } from 'vitest';
import {
  EMPTY_ATTESTATION_LEDGER,
  issueAttestation,
  queryAttestations,
  repliesTo,
  replyToAttestation,
  revokeAttestation,
} from './attestations/aggregate';
import {
  assertPublicEligibility,
  canReadScopedItem,
  publicEligibilityRefusal,
} from './scopedVisibilityAccess';
import type { AttestationsTerms } from './attestations';

const terms: AttestationsTerms = { version: 'attestations-v1', maxTextChars: 200, maxFactRefs: 3 };

describe('attestations-v1', () => {
  test('a negative statement without a fact or adjudication is refused', () => {
    const result = issueAttestation(EMPTY_ATTESTATION_LEDGER, {
      attestationId: 'a-1',
      issuerId: 'r-a',
      subjectId: 'r-b',
      polarity: 'negative',
      issuedAt: 1,
      terms,
    });
    expect(result).toEqual({ accepted: false, reason: 'negative-without-fact' });
  });

  test('a cited fact must resolve when the statement is issued', () => {
    const unresolved = issueAttestation(EMPTY_ATTESTATION_LEDGER, {
      attestationId: 'a-1',
      issuerId: 'r-a',
      subjectId: 'r-b',
      polarity: 'negative',
      factRefs: ['loss-9'],
      issuedAt: 1,
      terms,
      resolveReference: () => false,
    });
    expect(unresolved).toEqual({ accepted: false, reason: 'unresolvable-fact:loss-9' });
    const accepted = issueAttestation(EMPTY_ATTESTATION_LEDGER, {
      attestationId: 'a-1',
      issuerId: 'r-a',
      subjectId: 'r-b',
      polarity: 'negative',
      factRefs: ['loss-9'],
      issuedAt: 1,
      terms,
      resolveReference: (ref) => ref === 'loss-9',
    });
    expect(accepted.accepted).toBe(true);
  });

  test('revocation is permanent and only the issuer may revoke; the subject may reply', () => {
    const issued = issueAttestation(EMPTY_ATTESTATION_LEDGER, {
      attestationId: 'a-1',
      issuerId: 'r-a',
      subjectId: 'r-b',
      polarity: 'positive',
      issuedAt: 1,
      terms,
    });
    if (!issued.accepted) throw new Error(issued.reason);
    const notIssuer = revokeAttestation(issued.value.ledger, {
      attestationId: 'a-1',
      by: 'r-c',
      at: 2,
    });
    expect(notIssuer).toEqual({ accepted: false, reason: 'not-issuer' });
    const revoked = revokeAttestation(issued.value.ledger, {
      attestationId: 'a-1',
      by: 'r-a',
      at: 2,
    });
    if (!revoked.accepted) throw new Error(revoked.reason);
    expect(revoked.value.attestation.revokedAt).toBe(2);
    expect(
      revokeAttestation(revoked.value.ledger, { attestationId: 'a-1', by: 'r-a', at: 3 }),
    ).toEqual({ accepted: false, reason: 'already-revoked' });
    const reply = replyToAttestation(revoked.value.ledger, {
      replyId: 'reply-1',
      attestationId: 'a-1',
      authorId: 'r-b',
      text: '这是回复',
      repliedAt: 4,
    });
    if (!reply.accepted) throw new Error(reply.reason);
    expect(repliesTo(reply.value.ledger, 'a-1')).toHaveLength(1);
    expect(revoked.value.ledger.attestations['a-1']?.revokedAt).toBe(2);
  });

  test('a query returns raw statements in time order and derives no count or score', () => {
    let ledger = EMPTY_ATTESTATION_LEDGER;
    for (const [index, polarity] of (['positive', 'neutral', 'positive'] as const).entries()) {
      const issued = issueAttestation(ledger, {
        attestationId: `a-${index}`,
        issuerId: 'r-a',
        subjectId: 'r-b',
        polarity,
        issuedAt: 10 - index,
        terms,
      });
      if (!issued.accepted) throw new Error(issued.reason);
      ledger = issued.value.ledger;
    }
    const rows = queryAttestations(ledger, { by: 'subject', id: 'r-b' });
    expect(rows.map((row) => row.attestationId)).toEqual(['a-2', 'a-1', 'a-0']);
    expect(Object.keys(rows[0] ?? {}).sort()).toEqual([
      'adjudicationIds',
      'attestationId',
      'factRefs',
      'issuedAt',
      'issuerId',
      'polarity',
      'subjectId',
      'version',
    ]);
  });
});

describe('scoped-visibility-v1', () => {
  test('member scope is read at the moment of reading and leaving loses later reads', () => {
    const visibility = {
      version: 'scoped-visibility-v1' as const,
      scope: 'member-scope' as const,
      memberSubjectId: 'org-1',
    };
    let member = true;
    const read = () =>
      canReadScopedItem(visibility, {
        viewerId: 'r-a',
        subjectId: 'org-1',
        at: 10,
        isMember: () => member,
      });
    expect(read()).toBe(true);
    member = false;
    expect(read()).toBe(false);
    expect(
      canReadScopedItem(
        { version: 'scoped-visibility-v1', scope: 'subject-only' },
        { viewerId: 'r-b', subjectId: 'org-1', at: 10, isMember: () => true },
      ),
    ).toBe(false);
  });

  test('public eligibility refuses a member scope and an attestation', () => {
    expect(publicEligibilityRefusal({ visibility: 'member-scope' })).toBe(
      'public-eligibility-rejects-member-scope',
    );
    expect(publicEligibilityRefusal({ attestationIds: ['a-1'] })).toBe(
      'public-eligibility-rejects-attestation',
    );
    expect(() => assertPublicEligibility({ visibility: 'member-scope' })).toThrow(
      'public-eligibility:public-eligibility-rejects-member-scope',
    );
    expect(() => assertPublicEligibility({ visibility: 'public' })).not.toThrow();
  });
});
