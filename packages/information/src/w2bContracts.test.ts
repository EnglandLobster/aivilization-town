import { describe, expect, test } from 'vitest';
import { assertAttestation, assertAttestationsTerms } from './attestations';
import { assertContactBookTerms, assertContactEntry } from './contacts';
import { assertEncounterRecallFragment, assertEncounterRecallTerms } from './encounterRecall';
import { assertIntroduction } from './introductions';
import { assertPlaceNotice, assertPlaceNoticesTerms } from './placeNotices';
import { assertScopedVisibility, assertScopedVisibilityTerms } from './scopedVisibility';

describe('information-side W2b contracts', () => {
  test('a negative attestation needs a fact or an adjudication; a positive one does not', () => {
    const base = {
      version: 'attestations-v1' as const,
      attestationId: 'a-1',
      issuerId: 'r-a',
      subjectId: 'r-b',
      polarity: 'positive' as const,
      factRefs: [],
      adjudicationIds: [],
      issuedAt: 0,
    };
    expect(() => assertAttestation(base)).not.toThrow();
    expect(() => assertAttestation({ ...base, polarity: 'negative' })).toThrow(
      'negative-without-fact',
    );
    expect(() =>
      assertAttestation({ ...base, polarity: 'negative', factRefs: ['loss-1'] }),
    ).not.toThrow();
    expect(() =>
      assertAttestationsTerms({ version: 'attestations-v1', maxTextChars: 1_000, maxFactRefs: 5 }),
    ).not.toThrow();
  });

  test('member scope names a subject; public scope must not', () => {
    expect(() =>
      assertScopedVisibility({ version: 'scoped-visibility-v1', scope: 'member-scope' }),
    ).toThrow('member-subject');
    expect(() =>
      assertScopedVisibility({
        version: 'scoped-visibility-v1',
        scope: 'member-scope',
        memberSubjectId: 'org-1',
      }),
    ).not.toThrow();
    expect(() =>
      assertScopedVisibility({
        version: 'scoped-visibility-v1',
        scope: 'public',
        memberSubjectId: 'org-1',
      }),
    ).toThrow('unexpected-member-subject');
    expect(() =>
      assertScopedVisibilityTerms({ version: 'scoped-visibility-v1', defaultScope: 'public' }),
    ).not.toThrow();
  });

  test('contacts reject self, introductions reject the introducer as a party', () => {
    expect(() =>
      assertContactEntry({
        version: 'contact-book-v1',
        ownerId: 'r-a',
        contactId: 'r-a',
        source: 'family',
        sourceFactId: 'f-1',
        addedAt: 0,
      }),
    ).toThrow('self');
    expect(() =>
      assertContactBookTerms({
        version: 'contact-book-v1',
        counters: [
          {
            version: 'contact-book-v1',
            counterId: 'counter-1',
            subjectId: 'e-shop',
            deliveredToRole: 'clerk',
          },
        ],
      }),
    ).not.toThrow();
    expect(() =>
      assertIntroduction({
        version: 'introductions-v1',
        introductionId: 'i-1',
        introducerId: 'r-a',
        partyIds: ['r-a', 'r-b'],
        factRefs: ['contact-1'],
        status: 'proposed',
        proposedAt: 0,
      }),
    ).toThrow('introducer-is-party');
  });

  test('a notice expires after it is posted and its withdrawal leaves both fields', () => {
    const notice = {
      version: 'place-notices-v1' as const,
      noticeId: 'n-1',
      placeId: 'market',
      authorId: 'r-a',
      postedAt: 0,
      expiresAt: 10,
      body: '见字如面',
      contactId: 'r-a',
    };
    expect(() => assertPlaceNotice(notice)).not.toThrow();
    expect(() => assertPlaceNotice({ ...notice, expiresAt: 0 })).toThrow('expiry');
    expect(() => assertPlaceNotice({ ...notice, withdrawnAt: 5 })).toThrow('withdrawal');
    expect(() =>
      assertPlaceNoticesTerms({
        version: 'place-notices-v1',
        defaultDurationMs: 86_400_000,
        maxBodyChars: 500,
      }),
    ).not.toThrow();
  });

  test('encounter recall is self-only and counts at least one bounded sighting', () => {
    expect(() =>
      assertEncounterRecallFragment({
        version: 'encounter-recall-v1',
        residentId: 'r-a',
        otherId: 'r-b',
        metCount: 2,
        lastSeenAt: 3,
      }),
    ).not.toThrow();
    expect(() =>
      assertEncounterRecallFragment({
        version: 'encounter-recall-v1',
        residentId: 'r-a',
        otherId: 'r-a',
        metCount: 1,
        lastSeenAt: 3,
      }),
    ).toThrow('self');
    expect(() =>
      assertEncounterRecallTerms({ version: 'encounter-recall-v1', maxFragments: 5 }),
    ).not.toThrow();
  });
});
