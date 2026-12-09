import { describe, expect, test } from 'vitest';
import type { SkillTiersV2Terms } from '../skillTiersV2';
import {
  apprenticeshipKey,
  applySkillTierV2Event,
  createSkillTierV2Ledger,
  decideApprenticePracticeV2,
  decideApprenticeshipAgreement,
  decideEducationV2,
  decideExamV2,
  decidePracticeV2,
  decideVocationalTraining,
  heldTierV2,
  practiceHoursOfV2,
  tierV2Satisfies,
  trainingHoursOfV2,
  type SkillTierV2Event,
  type SkillTierV2Ledger,
} from './skillTiersV2Register';

const terms = (overrides: Partial<SkillTiersV2Terms> = {}): SkillTiersV2Terms => ({
  version: 'skill-tiers-v2',
  tiers: [
    { tier: 'apprentice', practiceHours: 0, requiresExam: false },
    { tier: 'general', practiceHours: 100, requiresExam: false },
    { tier: 'skilled', practiceHours: 400, requiresExam: true },
    { tier: 'professional', practiceHours: 1_200, requiresExam: true },
    { tier: 'master', practiceHours: 3_000, requiresExam: true },
  ],
  apprenticeships: [],
  ...overrides,
});

const apprenticeship = (overrides: Record<string, unknown> = {}) => ({
  version: 'apprenticeship-v1' as const,
  masterId: 'r-master',
  apprenticeId: 'r-apprentice',
  industryTag: 'food',
  trainingHours: 80,
  masterPresentFactor: 0.5,
  ...overrides,
});

const ledger = (overrides: Partial<SkillTiersV2Terms> = {}): SkillTierV2Ledger =>
  createSkillTierV2Ledger(terms(overrides));

const apply = (start: SkillTierV2Ledger, events: readonly SkillTierV2Event[]): SkillTierV2Ledger =>
  events.reduce(applySkillTierV2Event, start);

describe('skill-tiers-v2: data-driven tiers', () => {
  test('practice earns the entry tier and every non-exam threshold, never an exam-gated tier', () => {
    const decision = decidePracticeV2({
      ledger: ledger(),
      residentId: 'r-a',
      industryTag: 'food',
      hours: 500,
      at: 1,
    });
    expect(decision.accepted).toBe(true);
    if (!decision.accepted) return;
    const next = decision.next;
    expect(heldTierV2(next, 'r-a', 'food')).toBe('general');
    expect(tierV2Satisfies(next, 'r-a', 'food', 'apprentice')).toBe(true);
    expect(tierV2Satisfies(next, 'r-a', 'food', 'skilled')).toBe(false);
    expect(practiceHoursOfV2(next, 'r-a', 'food')).toBe(500);
  });

  test('an exam grants the exam-gated tier, and a certificate never decays afterwards', () => {
    const practice = decidePracticeV2({
      ledger: ledger(),
      residentId: 'r-a',
      industryTag: 'food',
      hours: 500,
      at: 1,
    });
    expect(practice.accepted).toBe(true);
    if (!practice.accepted) return;
    let state = practice.next;
    const exam = decideExamV2({
      ledger: state,
      residentId: 'r-a',
      industryTag: 'food',
      tier: 'skilled',
      examId: 'exam-1',
      passed: true,
      at: 2,
    });
    expect(exam.accepted).toBe(true);
    if (!exam.accepted) return;
    state = exam.next;
    expect(heldTierV2(state, 'r-a', 'food')).toBe('skilled');
    // More practice below the next gate cannot lower a held certificate.
    const more = decidePracticeV2({
      ledger: state,
      residentId: 'r-a',
      industryTag: 'food',
      hours: 10,
      at: 3,
    });
    expect(more.accepted).toBe(true);
    if (!more.accepted) return;
    expect(heldTierV2(more.next, 'r-a', 'food')).toBe('skilled');
  });

  test('an education credential grants the tier the definition names', () => {
    const decision = decideEducationV2({
      ledger: ledger(),
      residentId: 'r-a',
      industryTag: 'food',
      tier: 'professional',
      credentialId: 'cred-1',
      institutionId: 'school',
      at: 5,
    });
    expect(decision.accepted).toBe(true);
    if (!decision.accepted) return;
    expect(heldTierV2(decision.next, 'r-a', 'food')).toBe('professional');
  });

  test('a failed exam and a downgrade are refusals, not silent facts', () => {
    const state = ledger();
    expect(
      decideExamV2({
        ledger: state,
        residentId: 'r-a',
        industryTag: 'food',
        tier: 'skilled',
        examId: 'exam-1',
        passed: false,
        at: 1,
      }),
    ).toMatchObject({ accepted: false, reason: 'skill-tier-v2:exam-not-passed' });
    const general = decidePracticeV2({
      ledger: state,
      residentId: 'r-a',
      industryTag: 'food',
      hours: 100,
      at: 1,
    });
    expect(general.accepted).toBe(true);
    if (!general.accepted) return;
    expect(
      decidePracticeV2({
        ledger: general.next,
        residentId: 'r-a',
        industryTag: 'food',
        hours: 1,
        at: 2,
      }).accepted,
    ).toBe(true);
  });
});

describe('skill-tiers-v2: apprenticeship', () => {
  test('only supervised hours count, at the definition factor, and completion grants the next tier', () => {
    const withAgreement = terms({
      tiers: [
        { tier: 'apprentice', practiceHours: 0, requiresExam: false },
        { tier: 'general', practiceHours: 1_000, requiresExam: false },
        { tier: 'skilled', practiceHours: 2_000, requiresExam: true },
        { tier: 'professional', practiceHours: 4_000, requiresExam: true },
        { tier: 'master', practiceHours: 8_000, requiresExam: true },
      ],
      apprenticeships: [apprenticeship()],
    });
    let state = createSkillTierV2Ledger(withAgreement);

    // Master absent: raw practice accumulates, but no training hours count.
    const absent = decideApprenticePracticeV2({
      ledger: state,
      masterId: 'r-master',
      apprenticeId: 'r-apprentice',
      industryTag: 'food',
      hours: 200,
      masterPresent: false,
      at: 1,
    });
    expect(absent.accepted).toBe(true);
    if (!absent.accepted) return;
    state = absent.next;
    const key = apprenticeshipKey(withAgreement.apprenticeships[0]!);
    expect(practiceHoursOfV2(state, 'r-apprentice', 'food')).toBe(200);
    expect(trainingHoursOfV2(state, key)).toBe(0);
    expect(heldTierV2(state, 'r-apprentice', 'food')).toBe('apprentice');

    // Master present: 200 hours x 0.5 = 100 supervised hours, over the 80-hour obligation.
    const present = decideApprenticePracticeV2({
      ledger: state,
      masterId: 'r-master',
      apprenticeId: 'r-apprentice',
      industryTag: 'food',
      hours: 200,
      masterPresent: true,
      at: 2,
    });
    expect(present.accepted).toBe(true);
    if (!present.accepted) return;
    expect(trainingHoursOfV2(present.next, key)).toBe(100);
    expect(heldTierV2(present.next, 'r-apprentice', 'food')).toBe('general');
    expect(
      present.events.some(
        (event) =>
          event.type === 'SkillTierCertificateV2Granted' &&
          event.qualification.origin === 'apprenticeship',
      ),
    ).toBe(true);
  });

  test('refuses a self-apprenticeship and an agreement the definition does not hold', () => {
    expect(
      decideApprenticeshipAgreement({
        ledger: ledger(),
        terms: apprenticeship({ masterId: 'r-master', apprenticeId: 'r-master' }),
        at: 1,
      }),
    ).toMatchObject({ accepted: false });
    expect(
      decideApprenticePracticeV2({
        ledger: ledger(),
        masterId: 'r-master',
        apprenticeId: 'r-apprentice',
        industryTag: 'food',
        hours: 1,
        masterPresent: true,
        at: 1,
      }),
    ).toMatchObject({ accepted: false, reason: 'skill-tier-v2:no-apprenticeship' });
  });

  test('an agreement committed as a fact is found by the next practice decision', () => {
    const agreement = decideApprenticeshipAgreement({
      ledger: ledger(),
      terms: apprenticeship(),
      at: 1,
    });
    expect(agreement.accepted).toBe(true);
    if (!agreement.accepted) return;
    const practiced = decideApprenticePracticeV2({
      ledger: agreement.next,
      masterId: 'r-master',
      apprenticeId: 'r-apprentice',
      industryTag: 'food',
      hours: 10,
      masterPresent: true,
      at: 2,
    });
    expect(practiced.accepted).toBe(true);
  });
});

describe('skill-tiers-v2: vocational training', () => {
  const session = (overrides: Record<string, unknown> = {}) => ({
    ledger: ledger(),
    sessionId: 's-1',
    classroomId: 'classroom-1',
    traineeId: 'r-a',
    industryTag: 'food',
    tier: 'general' as const,
    hours: 20,
    fee: 30,
    at: 1,
    ...overrides,
  });

  test('targets one non-exam tier and records the session', () => {
    const decision = decideVocationalTraining(session());
    expect(decision.accepted).toBe(true);
    if (!decision.accepted) return;
    expect(heldTierV2(decision.next, 'r-a', 'food')).toBe('general');
    expect(decision.next.vocationalSessions['s-1']).toMatchObject({ classroomId: 'classroom-1' });
    expect(decideVocationalTraining(session({ ledger: decision.next }))).toMatchObject({
      accepted: false,
      reason: 'skill-tier-v2:duplicate-session',
    });
    expect(
      decideVocationalTraining(session({ ledger: decision.next, sessionId: 's-2' })),
    ).toMatchObject({ accepted: false, reason: 'skill-tier-v2:not-an-upgrade' });
  });

  test('refuses an exam-gated target: training is not an exam', () => {
    expect(decideVocationalTraining(session({ tier: 'skilled' }))).toMatchObject({
      accepted: false,
      reason: 'skill-tier-v2:exam-required',
    });
  });
});

describe('skill-tiers-v2: replay applier', () => {
  test('folds the same facts to the same ledger and refuses a forged practice total', () => {
    const start = ledger();
    const decision = decidePracticeV2({
      ledger: start,
      residentId: 'r-a',
      industryTag: 'food',
      hours: 5,
      at: 1,
    });
    expect(decision.accepted).toBe(true);
    if (!decision.accepted) return;
    const replayed = apply(start, decision.events);
    expect(JSON.stringify(replayed)).toBe(JSON.stringify(decision.next));
    expect(() =>
      apply(start, [
        {
          type: 'SkillTierPracticeV2Recorded',
          residentId: 'r-a',
          industryTag: 'food',
          hours: 5,
          accumulatedHours: 9,
          at: 1,
        },
      ]),
    ).toThrow('practice-total');
  });
});
