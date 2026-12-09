import { describe, expect, test } from 'vitest';
import {
  applySkillTierEvent,
  assertSkillTierEvidence,
  assertSkillTierPolicy,
  createSkillTierLedger,
  decideEducation,
  decideExam,
  decideRecordPractice,
  decideRevokeQualification,
  decideTraining,
  effectiveHeldTier,
  isSkillTierEvent,
  practiceHoursOf,
  tierSatisfies,
  type SkillTierLedger,
  type SkillTierPolicy,
} from '../index';
import type { SkillTierQualificationFact } from '../skillTiers';

const policy: SkillTierPolicy = {
  version: 'skill-tiers-v1',
  industryTags: ['tag-a', 'tag-b'],
  practiceHoursToTier: [100, 300],
};

const founding = (
  residentId: string,
  industryTag: string,
  tier: 'general' | 'skilled' | 'professional',
  earnedAt = 0,
): SkillTierQualificationFact => ({
  version: 'skill-tiers-v1',
  residentId,
  industryTag,
  tier,
  origin: 'founding',
  earnedAt,
});

function ledgerWith(...facts: SkillTierQualificationFact[]): SkillTierLedger {
  return createSkillTierLedger(policy, facts);
}

describe('skill-tiers-v1 policy and evidence validation', () => {
  test('accepts a well formed policy and refuses every malformed part', () => {
    expect(() => assertSkillTierPolicy(policy)).not.toThrow();
    expect(() => assertSkillTierPolicy({ ...policy, version: 'v0' as never })).toThrow(
      'invalid-skill-tier-policy:version',
    );
    expect(() => assertSkillTierPolicy({ ...policy, industryTags: [] })).toThrow(
      'invalid-skill-tier-policy:tags',
    );
    expect(() => assertSkillTierPolicy({ ...policy, industryTags: ['a', ''] })).toThrow(
      'invalid-skill-tier-policy:tag',
    );
    expect(() => assertSkillTierPolicy({ ...policy, industryTags: ['a', 'a'] })).toThrow(
      'invalid-skill-tier-policy:duplicate-tag',
    );
    expect(() => assertSkillTierPolicy({ ...policy, practiceHoursToTier: [1] })).toThrow(
      'invalid-skill-tier-policy:practice-hours',
    );
    expect(() => assertSkillTierPolicy({ ...policy, practiceHoursToTier: [-1, 2] })).toThrow(
      'invalid-skill-tier-policy:practice-hours',
    );
    expect(() => assertSkillTierPolicy({ ...policy, practiceHoursToTier: [3, 2] })).toThrow(
      'invalid-skill-tier-policy:practice-hours-order',
    );
    expect(() => assertSkillTierPolicy(null as never)).toThrow('invalid-skill-tier-policy:shape');
  });

  test('every evidence kind validates its own fields', () => {
    expect(() => assertSkillTierEvidence({ kind: 'practice', hours: 1 })).not.toThrow();
    expect(() =>
      assertSkillTierEvidence({ kind: 'training', trainerId: 't', sessionId: 's' }),
    ).not.toThrow();
    expect(() => assertSkillTierEvidence({ kind: 'exam', examId: 'e', score: 90 })).not.toThrow();
    expect(() =>
      assertSkillTierEvidence({
        kind: 'education',
        credentialId: 'c',
        institutionId: 'i',
      }),
    ).not.toThrow();
    expect(() => assertSkillTierEvidence({ kind: 'founding', note: 'opening' })).not.toThrow();
    expect(() => assertSkillTierEvidence(null as never)).toThrow(
      'invalid-skill-tier-evidence:shape',
    );
    expect(() => assertSkillTierEvidence({ kind: 'practice', hours: 0 })).toThrow(
      'invalid-skill-tier-evidence:hours',
    );
    expect(() => assertSkillTierEvidence({ kind: 'training', trainerId: '' })).toThrow(
      'invalid-skill-tier-evidence:trainer',
    );
    expect(() =>
      assertSkillTierEvidence({ kind: 'training', trainerId: 't', sessionId: '' }),
    ).toThrow('invalid-skill-tier-evidence:session');
    expect(() => assertSkillTierEvidence({ kind: 'exam', examId: '' })).toThrow(
      'invalid-skill-tier-evidence:exam',
    );
    expect(() => assertSkillTierEvidence({ kind: 'exam', examId: 'e', score: 101 })).toThrow(
      'invalid-skill-tier-evidence:score',
    );
    expect(() => assertSkillTierEvidence({ kind: 'education', credentialId: '' })).toThrow(
      'invalid-skill-tier-evidence:credential',
    );
    expect(() =>
      assertSkillTierEvidence({ kind: 'education', credentialId: 'c', institutionId: '' }),
    ).toThrow('invalid-skill-tier-evidence:institution');
    expect(() => assertSkillTierEvidence({ kind: 'founding', note: '' })).toThrow(
      'invalid-skill-tier-evidence:note',
    );
    expect(() => assertSkillTierEvidence({ kind: 'other' } as never)).toThrow(
      'invalid-skill-tier-evidence:kind',
    );
  });
});

describe('earning a qualification through auditable facts', () => {
  test('practice earns general, skilled and professional at the thresholds and never regresses', () => {
    let ledger = ledgerWith();
    const first = decideRecordPractice({
      ledger,
      residentId: 'r1',
      industryTag: 'tag-a',
      hours: 10,
      at: 1,
    });
    expect(first.accepted).toBe(true);
    if (!first.accepted) return;
    expect(first.events.map((event) => event.type)).toEqual([
      'SkillTierPracticeRecorded',
      'SkillTierQualificationGranted',
    ]);
    expect(effectiveHeldTier(first.next, 'r1', 'tag-a')).toBe('general');
    ledger = first.next;

    const skilled = decideRecordPractice({
      ledger,
      residentId: 'r1',
      industryTag: 'tag-a',
      hours: 90,
      at: 2,
    });
    expect(skilled.accepted).toBe(true);
    if (!skilled.accepted) return;
    expect(effectiveHeldTier(skilled.next, 'r1', 'tag-a')).toBe('skilled');
    ledger = skilled.next;

    const professional = decideRecordPractice({
      ledger,
      residentId: 'r1',
      industryTag: 'tag-a',
      hours: 200,
      at: 3,
    });
    expect(professional.accepted).toBe(true);
    if (!professional.accepted) return;
    expect(effectiveHeldTier(professional.next, 'r1', 'tag-a')).toBe('professional');
    expect(practiceHoursOf(professional.next, 'r1', 'tag-a')).toBe(300);
    ledger = professional.next;

    const more = decideRecordPractice({
      ledger,
      residentId: 'r1',
      industryTag: 'tag-a',
      hours: 1,
      at: 4,
    });
    expect(more.accepted).toBe(true);
    if (more.accepted)
      expect(more.events.some((event) => event.type === 'SkillTierQualificationGranted')).toBe(
        false,
      );
  });

  test('practice refuses an unknown tag, a non-positive amount and bad time', () => {
    const ledger = ledgerWith();
    expect(
      decideRecordPractice({
        ledger,
        residentId: 'r1',
        industryTag: 'nope',
        hours: 1,
        at: 1,
      }),
    ).toEqual({ accepted: false, reason: 'skill-tier:unknown-industry:nope' });
    expect(
      decideRecordPractice({ ledger, residentId: '', industryTag: 'tag-a', hours: 1, at: 1 }),
    ).toEqual({ accepted: false, reason: 'skill-tier:invalid-resident' });
    expect(
      decideRecordPractice({ ledger, residentId: 'r1', industryTag: '', hours: 1, at: 1 }),
    ).toEqual({ accepted: false, reason: 'skill-tier:invalid-tag' });
    expect(
      decideRecordPractice({ ledger, residentId: 'r1', industryTag: 'tag-a', hours: 0, at: 1 }),
    ).toEqual({ accepted: false, reason: 'skill-tier:invalid-hours' });
    expect(
      decideRecordPractice({ ledger, residentId: 'r1', industryTag: 'tag-a', hours: 1, at: -1 }),
    ).toEqual({ accepted: false, reason: 'skill-tier:invalid-time' });
  });

  test('a higher-tier holder trains a lower-tier worker, but a lower tier cannot train up', () => {
    const ledger = ledgerWith(
      founding('trainer', 'tag-a', 'professional'),
      founding('peer', 'tag-a', 'general'),
    );
    const trained = decideTraining({
      ledger,
      trainerId: 'trainer',
      traineeId: 'novice',
      industryTag: 'tag-a',
      tier: 'skilled',
      at: 5,
      sessionId: 'session-1',
    });
    expect(trained.accepted).toBe(true);
    if (!trained.accepted) return;
    expect(trained.events[0]?.type).toBe('SkillTierQualificationGranted');
    if (trained.events[0]?.type === 'SkillTierQualificationGranted') {
      expect(trained.events[0].qualification.origin).toBe('training');
      expect(trained.events[0].evidence).toEqual({
        kind: 'training',
        trainerId: 'trainer',
        sessionId: 'session-1',
      });
    }
    expect(effectiveHeldTier(trained.next, 'novice', 'tag-a')).toBe('skilled');
    expect(
      decideTraining({
        ledger,
        trainerId: 'peer',
        traineeId: 'novice-2',
        industryTag: 'tag-a',
        tier: 'skilled',
        at: 5,
      }),
    ).toEqual({ accepted: false, reason: 'skill-tier:trainer-not-qualified' });
    expect(
      decideTraining({
        ledger,
        trainerId: 'trainer',
        traineeId: 'trainer',
        industryTag: 'tag-a',
        tier: 'skilled',
        at: 5,
      }),
    ).toEqual({ accepted: false, reason: 'skill-tier:trainer-is-trainee' });
    expect(
      decideTraining({
        ledger,
        trainerId: '',
        traineeId: 'novice',
        industryTag: 'tag-a',
        tier: 'skilled',
        at: 5,
      }),
    ).toEqual({ accepted: false, reason: 'skill-tier:invalid-trainer' });
    expect(
      decideTraining({
        ledger,
        trainerId: 'trainer',
        traineeId: '',
        industryTag: 'tag-a',
        tier: 'skilled',
        at: 5,
      }),
    ).toEqual({ accepted: false, reason: 'skill-tier:invalid-trainee' });
    expect(
      decideTraining({
        ledger,
        trainerId: 'trainer',
        traineeId: 'peer',
        industryTag: 'tag-a',
        tier: 'general',
        at: 5,
      }),
    ).toEqual({ accepted: false, reason: 'skill-tier:not-an-upgrade' });
  });

  test('a passed exam or an education credential grants a tier; a failed exam refuses', () => {
    const ledger = ledgerWith();
    const exam = decideExam({
      ledger,
      residentId: 'r1',
      industryTag: 'tag-a',
      tier: 'skilled',
      examId: 'exam-1',
      passed: true,
      score: 88,
      at: 2,
    });
    expect(exam.accepted).toBe(true);
    if (!exam.accepted) return;
    expect(effectiveHeldTier(exam.next, 'r1', 'tag-a')).toBe('skilled');
    expect(
      decideExam({
        ledger,
        residentId: 'r1',
        industryTag: 'tag-a',
        tier: 'professional',
        examId: 'exam-2',
        passed: false,
        at: 3,
      }),
    ).toEqual({ accepted: false, reason: 'skill-tier:exam-not-passed' });

    const education = decideEducation({
      ledger,
      residentId: 'r2',
      industryTag: 'tag-b',
      tier: 'professional',
      credentialId: 'cred-1',
      institutionId: 'school-1',
      at: 3,
    });
    expect(education.accepted).toBe(true);
    if (!education.accepted) return;
    expect(effectiveHeldTier(education.next, 'r2', 'tag-b')).toBe('professional');

    expect(
      decideEducation({
        ledger,
        residentId: 'r2',
        industryTag: 'unknown',
        tier: 'professional',
        credentialId: 'cred-2',
        at: 3,
      }),
    ).toEqual({ accepted: false, reason: 'skill-tier:unknown-industry:unknown' });
    expect(
      decideExam({
        ledger,
        residentId: 'r2',
        industryTag: 'tag-b',
        tier: 'nope' as never,
        examId: 'exam-3',
        passed: true,
        at: 3,
      }),
    ).toEqual({ accepted: false, reason: 'skill-tier:invalid-tier:nope' });
  });

  test('a higher tier covers lower-tier work and a lower tier never covers a higher one', () => {
    const ledger = ledgerWith(
      founding('pro', 'tag-a', 'professional'),
      founding('gen', 'tag-a', 'general'),
    );
    expect(tierSatisfies(ledger, 'pro', 'tag-a', 'general')).toBe(true);
    expect(tierSatisfies(ledger, 'pro', 'tag-a', 'skilled')).toBe(true);
    expect(tierSatisfies(ledger, 'gen', 'tag-a', 'general')).toBe(true);
    expect(tierSatisfies(ledger, 'gen', 'tag-a', 'skilled')).toBe(false);
    expect(tierSatisfies(ledger, 'unknown', 'tag-a', 'general')).toBe(false);
  });
});

describe('revocation is the only way down', () => {
  test('revoking the top tier falls back to the highest surviving fact', () => {
    let ledger = ledgerWith(
      founding('r1', 'tag-a', 'general', 1),
      founding('r1', 'tag-a', 'skilled', 2),
      founding('r1', 'tag-a', 'professional', 3),
    );
    expect(effectiveHeldTier(ledger, 'r1', 'tag-a')).toBe('professional');

    const revokeProfessional = decideRevokeQualification({
      ledger,
      residentId: 'r1',
      industryTag: 'tag-a',
      tier: 'professional',
      reason: 'misconduct',
      at: 4,
    });
    expect(revokeProfessional.accepted).toBe(true);
    if (!revokeProfessional.accepted) return;
    expect(effectiveHeldTier(revokeProfessional.next, 'r1', 'tag-a')).toBe('skilled');
    ledger = revokeProfessional.next;

    const revokeSkilled = decideRevokeQualification({
      ledger,
      residentId: 'r1',
      industryTag: 'tag-a',
      tier: 'skilled',
      reason: 'misconduct',
      at: 5,
    });
    expect(revokeSkilled.accepted).toBe(true);
    if (!revokeSkilled.accepted) return;
    expect(effectiveHeldTier(revokeSkilled.next, 'r1', 'tag-a')).toBe('general');
    ledger = revokeSkilled.next;

    const revokeGeneral = decideRevokeQualification({
      ledger,
      residentId: 'r1',
      industryTag: 'tag-a',
      tier: 'general',
      reason: 'misconduct',
      at: 6,
    });
    expect(revokeGeneral.accepted).toBe(true);
    if (!revokeGeneral.accepted) return;
    expect(effectiveHeldTier(revokeGeneral.next, 'r1', 'tag-a')).toBeUndefined();
    ledger = revokeGeneral.next;

    const reearned = decideExam({
      ledger,
      residentId: 'r1',
      industryTag: 'tag-a',
      tier: 'skilled',
      examId: 'exam-retake',
      passed: true,
      at: 7,
    });
    expect(reearned.accepted).toBe(true);
    if (!reearned.accepted) return;
    expect(effectiveHeldTier(reearned.next, 'r1', 'tag-a')).toBe('skilled');
  });

  test('an earlier revocation does not cancel a later fact earned after it', () => {
    let ledger = ledgerWith(founding('r1', 'tag-a', 'skilled', 1));
    const revoked = decideRevokeQualification({
      ledger,
      residentId: 'r1',
      industryTag: 'tag-a',
      tier: 'skilled',
      reason: 'lapsed',
      at: 2,
    });
    expect(revoked.accepted).toBe(true);
    if (!revoked.accepted) return;
    ledger = revoked.next;
    const regranted = decideExam({
      ledger,
      residentId: 'r1',
      industryTag: 'tag-a',
      tier: 'skilled',
      examId: 'exam-new',
      passed: true,
      at: 3,
    });
    expect(regranted.accepted).toBe(true);
    if (!regranted.accepted) return;
    expect(effectiveHeldTier(regranted.next, 'r1', 'tag-a', 3)).toBe('skilled');
    expect(effectiveHeldTier(regranted.next, 'r1', 'tag-a', 2)).toBeUndefined();
  });

  test('refuses a revocation with no matching fact and validates its arguments', () => {
    const ledger = ledgerWith(founding('r1', 'tag-a', 'general', 1));
    expect(
      decideRevokeQualification({
        ledger,
        residentId: 'r1',
        industryTag: 'tag-a',
        tier: 'professional',
        reason: 'never held',
        at: 2,
      }),
    ).toEqual({ accepted: false, reason: 'skill-tier:no-such-qualification' });
    expect(
      decideRevokeQualification({
        ledger,
        residentId: '',
        industryTag: 'tag-a',
        tier: 'general',
        reason: 'x',
        at: 2,
      }),
    ).toEqual({ accepted: false, reason: 'skill-tier:invalid-resident' });
    expect(
      decideRevokeQualification({
        ledger,
        residentId: 'r1',
        industryTag: '',
        tier: 'general',
        reason: 'x',
        at: 2,
      }),
    ).toEqual({ accepted: false, reason: 'skill-tier:invalid-tag' });
    expect(
      decideRevokeQualification({
        ledger,
        residentId: 'r1',
        industryTag: 'nope',
        tier: 'general',
        reason: 'x',
        at: 2,
      }),
    ).toEqual({ accepted: false, reason: 'skill-tier:unknown-industry:nope' });
    expect(
      decideRevokeQualification({
        ledger,
        residentId: 'r1',
        industryTag: 'tag-a',
        tier: 'nope' as never,
        reason: 'x',
        at: 2,
      }),
    ).toEqual({ accepted: false, reason: 'skill-tier:invalid-tier:nope' });
    expect(
      decideRevokeQualification({
        ledger,
        residentId: 'r1',
        industryTag: 'tag-a',
        tier: 'general',
        reason: '',
        at: 2,
      }),
    ).toEqual({ accepted: false, reason: 'skill-tier:invalid-reason' });
    expect(
      decideRevokeQualification({
        ledger,
        residentId: 'r1',
        industryTag: 'tag-a',
        tier: 'general',
        reason: 'x',
        at: -1,
      }),
    ).toEqual({ accepted: false, reason: 'skill-tier:invalid-time' });
  });
});

describe('the applier validates recorded facts', () => {
  test('rejects a practice total that does not equal the previous hours plus the increment', () => {
    const ledger = ledgerWith();
    expect(() =>
      applySkillTierEvent(ledger, {
        type: 'SkillTierPracticeRecorded',
        residentId: 'r1',
        industryTag: 'tag-a',
        hours: 2,
        accumulatedHours: 99,
        at: 1,
      }),
    ).toThrow('invalid-skill-tier-event:practice-total');
    expect(() =>
      applySkillTierEvent(ledger, {
        type: 'SkillTierPracticeRecorded',
        residentId: '',
        industryTag: 'tag-a',
        hours: 1,
        accumulatedHours: 1,
        at: 1,
      }),
    ).toThrow('invalid-skill-tier-event:practice-identity');
    expect(() =>
      applySkillTierEvent(ledger, {
        type: 'SkillTierPracticeRecorded',
        residentId: 'r1',
        industryTag: 'tag-a',
        hours: 0,
        accumulatedHours: 0,
        at: 1,
      }),
    ).toThrow('invalid-skill-tier-event:practice-hours');
    expect(() =>
      applySkillTierEvent(ledger, {
        type: 'SkillTierPracticeRecorded',
        residentId: 'r1',
        industryTag: 'tag-a',
        hours: 1,
        accumulatedHours: 1,
        at: -1,
      }),
    ).toThrow('invalid-skill-tier-event:practice-time');
  });

  test('rejects a duplicate grant, mismatched evidence and a revocation with no fact', () => {
    const ledger = ledgerWith(founding('r1', 'tag-a', 'general', 1));
    expect(() =>
      applySkillTierEvent(ledger, {
        type: 'SkillTierQualificationGranted',
        qualification: founding('r1', 'tag-a', 'general', 1),
        evidence: { kind: 'founding' },
      }),
    ).toThrow('invalid-skill-tier-event:duplicate-qualification');
    expect(() =>
      applySkillTierEvent(ledger, {
        type: 'SkillTierQualificationGranted',
        qualification: {
          version: 'skill-tiers-v1',
          residentId: 'r2',
          industryTag: 'tag-a',
          tier: 'skilled',
          origin: 'exam',
          earnedAt: 2,
        },
        evidence: { kind: 'education', credentialId: 'c' },
      }),
    ).toThrow('invalid-skill-tier-event:evidence-mismatch');
    expect(() =>
      applySkillTierEvent(ledger, {
        type: 'SkillTierQualificationRevoked',
        revocation: {
          version: 'skill-tiers-v1',
          residentId: 'r2',
          industryTag: 'tag-a',
          tier: 'general',
          revokedAt: 2,
          reason: 'x',
        },
      }),
    ).toThrow('invalid-skill-tier-event:revocation-without-qualification');
    expect(() => applySkillTierEvent(ledger, { type: 'Other' } as never)).toThrow(
      'invalid-skill-tier-event:type',
    );
    expect(() => applySkillTierEvent(ledger, null as never)).toThrow(
      'invalid-skill-tier-event:shape',
    );
  });

  test('createSkillTierLedger refuses an unknown founding tag and duplicate founding facts', () => {
    expect(() => createSkillTierLedger(policy, [founding('r1', 'unknown', 'general')])).toThrow(
      'unknown-skill-tier-tag:unknown',
    );
    expect(() =>
      createSkillTierLedger(policy, [
        founding('r1', 'tag-a', 'general', 1),
        founding('r1', 'tag-a', 'general', 1),
      ]),
    ).toThrow('invalid-skill-tier-event:duplicate-qualification');
  });

  test('isSkillTierEvent names exactly the three facts', () => {
    expect(isSkillTierEvent({ type: 'SkillTierPracticeRecorded' })).toBe(true);
    expect(isSkillTierEvent({ type: 'SkillTierQualificationGranted' })).toBe(true);
    expect(isSkillTierEvent({ type: 'SkillTierQualificationRevoked' })).toBe(true);
    expect(isSkillTierEvent({ type: 'Other' })).toBe(false);
  });
});
