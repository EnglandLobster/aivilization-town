import { describe, expect, test } from 'vitest';
import {
  assertQualificationRevocationFact,
  assertSkillTierQualificationFact,
  heldSkillTier,
  skillTierCovers,
  skillTierRank,
  type SkillTierQualificationFact,
} from './index';

const fact: SkillTierQualificationFact = {
  version: 'skill-tiers-v1',
  residentId: 'r1',
  industryTag: 'milling',
  tier: 'skilled',
  origin: 'practice',
  earnedAt: 100,
};

describe('skill-tiers-v1 contract', () => {
  test('accepts a qualification and computes coverage', () => {
    expect(() => assertSkillTierQualificationFact(fact)).not.toThrow();
    expect(skillTierRank('professional')).toBe(2);
    expect(skillTierCovers('professional', 'skilled')).toBe(true);
    expect(skillTierCovers('general', 'professional')).toBe(false);
    expect(heldSkillTier([fact], 'r1', 'milling')).toBe('skilled');
    expect(heldSkillTier([fact], 'r2', 'milling')).toBeUndefined();
    expect(
      heldSkillTier([fact, { ...fact, tier: 'professional', earnedAt: 200 }], 'r1', 'milling'),
    ).toBe('professional');
  });

  test('refuses an unknown tier, origin or missing names', () => {
    expect(() => assertSkillTierQualificationFact({ ...fact, tier: 'master' as never })).toThrow(
      'invalid-skill-qualification:tier',
    );
    expect(() => assertSkillTierQualificationFact({ ...fact, origin: 'gift' as never })).toThrow(
      'invalid-skill-qualification:origin',
    );
    expect(() => assertSkillTierQualificationFact({ ...fact, residentId: '' })).toThrow(
      'invalid-skill-qualification:resident',
    );
    expect(() => assertSkillTierQualificationFact({ ...fact, industryTag: '' })).toThrow(
      'invalid-skill-qualification:tag',
    );
    expect(() => assertSkillTierQualificationFact({ ...fact, earnedAt: -1 })).toThrow(
      'invalid-skill-qualification:earned-at',
    );
    expect(() => assertSkillTierQualificationFact({ ...fact, version: 'x' as never })).toThrow(
      'invalid-skill-qualification:version',
    );
    expect(() => assertSkillTierQualificationFact(null as never)).toThrow(
      'invalid-skill-qualification:shape',
    );
  });

  test('revocation is the only way a tier goes down', () => {
    expect(() =>
      assertQualificationRevocationFact({
        version: 'skill-tiers-v1',
        residentId: 'r1',
        industryTag: 'milling',
        tier: 'skilled',
        revokedAt: 300,
        reason: 'licence-withdrawn',
      }),
    ).not.toThrow();
    expect(() =>
      assertQualificationRevocationFact({
        version: 'skill-tiers-v1',
        residentId: 'r1',
        industryTag: 'milling',
        tier: 'master' as never,
        revokedAt: 300,
        reason: 'x',
      }),
    ).toThrow('invalid-qualification-revocation:tier');
    expect(() =>
      assertQualificationRevocationFact({
        version: 'skill-tiers-v1',
        residentId: 'r1',
        industryTag: 'milling',
        tier: 'skilled',
        revokedAt: 300,
        reason: '',
      }),
    ).toThrow('invalid-qualification-revocation:reason');
    expect(() =>
      assertQualificationRevocationFact({
        version: 'x' as never,
        residentId: 'r1',
        industryTag: 'milling',
        tier: 'skilled',
        revokedAt: 300,
        reason: 'x',
      }),
    ).toThrow('invalid-qualification-revocation:version');
    expect(() => assertQualificationRevocationFact(null as never)).toThrow(
      'invalid-qualification-revocation:shape',
    );
  });
});
