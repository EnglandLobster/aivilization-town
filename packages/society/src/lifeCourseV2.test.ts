import { describe, expect, test } from 'vitest';
import {
  assertInterruptFilterPreferences,
  isEmergencyCategory,
  type InterruptFilterPreferences,
} from './interruptPreferences';
import {
  assertGuardianship,
  assertLifeCourseTerms,
  isLifeStage,
  type LifeCourseTerms,
} from './lifeCourse';
import {
  assertSkillTiersV2Terms,
  isSkillTierV2,
  tierCovers,
  type SkillTiersV2Terms,
} from './skillTiersV2';
import { assertVisitorIdentity, isVisitorReason, type VisitorIdentity } from './visitors';

const life = (): LifeCourseTerms => ({
  version: 'life-course-v2',
  stages: [
    { stage: 'infant', minAgeDays: 0, maxAgeDays: 730 },
    { stage: 'child', minAgeDays: 730, maxAgeDays: 3650 },
    { stage: 'adolescent', minAgeDays: 3650, maxAgeDays: 6570 },
    { stage: 'adult', minAgeDays: 6570, maxAgeDays: 21900 },
    { stage: 'elder', minAgeDays: 21900 },
  ],
  birth: {
    version: 'birth-procedure-v1',
    gestationDays: 280,
    requiresBothPartners: true,
    registersNewResident: true,
  },
  brainThreshold: { ageDays: 3650, profile: 'light' },
  retirement: { retirementAgeDays: 21900, pensionScheduleId: 'pension-v2' },
});

describe('life course contract', () => {
  test('accepts ordered stages, both-partner birth and a statutory wardship', () => {
    expect(() => assertLifeCourseTerms(life())).not.toThrow();
    expect(isLifeStage('elder')).toBe(true);
    expect(isLifeStage('ancient')).toBe(false);
    expect(() =>
      assertGuardianship({
        guardianId: 'r-parent',
        wardId: 'r-child',
        source: 'statutory',
        from: 0,
      }),
    ).not.toThrow();
  });

  test('rejects an out-of-order stage, a one-party birth and a self wardship', () => {
    expect(() =>
      assertLifeCourseTerms({
        ...life(),
        stages: [{ stage: 'infant', minAgeDays: 10, maxAgeDays: 5 }, ...life().stages.slice(1)],
      }),
    ).toThrow('window');
    expect(() =>
      assertLifeCourseTerms({
        ...life(),
        stages: [
          { stage: 'infant', minAgeDays: 0, maxAgeDays: 730 },
          { stage: 'child', minAgeDays: 700, maxAgeDays: 3650 },
          { stage: 'adolescent', minAgeDays: 3650, maxAgeDays: 6570 },
          { stage: 'adult', minAgeDays: 6570, maxAgeDays: 21900 },
          { stage: 'elder', minAgeDays: 21900 },
        ],
      }),
    ).toThrow('window');
    expect(() =>
      assertLifeCourseTerms({
        ...life(),
        birth: { ...life().birth, requiresBothPartners: false as never },
      }),
    ).toThrow('partners');
    expect(() =>
      assertLifeCourseTerms({
        ...life(),
        retirement: { retirementAgeDays: 100, pensionScheduleId: 'pension-v2' },
      }),
    ).toThrow('retirement-before-brain');
    expect(() => assertLifeCourseTerms({ ...life(), version: 'x' as never })).toThrow('version');
    expect(() =>
      assertGuardianship({ guardianId: 'same', wardId: 'same', source: 'statutory', from: 0 }),
    ).toThrow('self');
  });
});

const skills = (): SkillTiersV2Terms => ({
  version: 'skill-tiers-v2',
  tiers: [
    { tier: 'apprentice', practiceHours: 0, requiresExam: false },
    { tier: 'general', practiceHours: 100, requiresExam: false },
    { tier: 'skilled', practiceHours: 400, requiresExam: true },
    { tier: 'professional', practiceHours: 1200, requiresExam: true },
    { tier: 'master', practiceHours: 3000, requiresExam: true },
  ],
  apprenticeships: [
    {
      version: 'apprenticeship-v1',
      masterId: 'r-chef',
      apprenticeId: 'r-apprentice',
      industryTag: 'food',
      trainingHours: 600,
      masterPresentFactor: 0.5,
    },
  ],
});

describe('five-tier skill contract', () => {
  test('orders five tiers and accepts an apprenticeship with a training obligation', () => {
    expect(() => assertSkillTiersV2Terms(skills())).not.toThrow();
    expect(tierCovers('master', 'skilled')).toBe(true);
    expect(tierCovers('general', 'professional')).toBe(false);
    expect(isSkillTierV2('master')).toBe(true);
    expect(isSkillTierV2('legend')).toBe(false);
  });

  test('rejects a duplicated tier and a self apprenticeship', () => {
    expect(() =>
      assertSkillTiersV2Terms({
        ...skills(),
        tiers: [skills().tiers[0]!, ...skills().tiers.slice(1, 4), skills().tiers[0]!],
      }),
    ).toThrow('duplicate');
    expect(() =>
      assertSkillTiersV2Terms({
        ...skills(),
        apprenticeships: [{ ...skills().apprenticeships[0]!, apprenticeId: 'r-chef' }],
      }),
    ).toThrow('self');
    expect(() =>
      assertSkillTiersV2Terms({
        ...skills(),
        apprenticeships: [{ ...skills().apprenticeships[0]!, masterPresentFactor: 2 }],
      }),
    ).toThrow('factor');
    expect(() => assertSkillTiersV2Terms({ ...skills(), version: 'x' as never })).toThrow(
      'version',
    );
  });
});

const visitor = (): VisitorIdentity => ({
  version: 'visitors-v1',
  visitorId: 'v-1',
  reason: 'passerby',
  arrivesAt: 0,
  leavesAt: 3,
  walletId: 'wallet-v-1',
  brainProfile: 'light',
});

describe('visitor identity contract', () => {
  test('accepts a passer-by with a boundary wallet and a light brain', () => {
    expect(() => assertVisitorIdentity(visitor())).not.toThrow();
    expect(isVisitorReason('temporary-work')).toBe(true);
    expect(isVisitorReason('resident')).toBe(false);
    expect(() => assertVisitorIdentity({ ...visitor(), leavesAt: 0 })).toThrow('empty-window');
    expect(() => assertVisitorIdentity({ ...visitor(), reason: 'resident' as never })).toThrow(
      'reason',
    );
    expect(() => assertVisitorIdentity({ ...visitor(), brainProfile: 'full' as never })).toThrow(
      'brain',
    );
  });
});

const preferences = (): InterruptFilterPreferences => ({
  version: 'interrupt-filter-v1',
  residentId: 'r-chen',
  exceptionIds: ['r-parent'],
  emergencyCategories: ['medical-emergency', 'ward-in-danger'],
  revision: 1,
});

describe('interrupt filter preferences contract', () => {
  test('accepts an exception list and a closed emergency set', () => {
    expect(() => assertInterruptFilterPreferences(preferences())).not.toThrow();
    expect(isEmergencyCategory('court-summons')).toBe(true);
    expect(isEmergencyCategory('marketing')).toBe(false);
  });

  test('rejects a self exception and an unknown category', () => {
    expect(() =>
      assertInterruptFilterPreferences({ ...preferences(), exceptionIds: ['r-chen'] }),
    ).toThrow('self-exception');
    expect(() =>
      assertInterruptFilterPreferences({
        ...preferences(),
        emergencyCategories: ['marketing' as never],
      }),
    ).toThrow('emergency');
    expect(() =>
      assertInterruptFilterPreferences({
        ...preferences(),
        emergencyCategories: ['medical-emergency', 'medical-emergency'],
      }),
    ).toThrow('emergency-duplicate');
    expect(() => assertInterruptFilterPreferences({ ...preferences(), revision: 0 })).toThrow(
      'revision',
    );
  });
});
