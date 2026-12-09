import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import type { TownDefinition } from '@aivilization/world';
import { OPEN_SOCIETY_TOOLS } from './catalog';
import { assembleCapabilityCatalog, W1_CATALOG_FRAGMENTS } from './w1CatalogFragments';
import { W1_FEATURE_KEYS, assertW1FeatureRegistry, w1Feature } from './w1FeatureRegistry';
import {
  SKILL_TIERS_V1_KEY,
  SKILL_TIERS_V1_REGISTRATION,
  assertSkillTiersV1Terms,
  skillTiersV1Active,
  skillTiersV1CatalogFragment,
  skillTiersV1Policy,
  skillTiersV1PolicyOf,
  skillTiersV1Terms,
} from './skillTiersV1';
import {
  SECURED_CREDIT_V1_KEY,
  SECURED_CREDIT_V1_REGISTRATION,
  SECURED_CREDIT_V1_YEAR_MS,
  assertSecuredCreditV1Terms,
  securedCreditV1Active,
  securedCreditV1CatalogFragment,
  securedCreditV1Policy,
  securedCreditV1PolicyOf,
  securedCreditV1Terms,
} from './securedCreditV1';

const skills = {
  version: 'skill-tiers-v1',
  industryTags: ['milling', 'building'],
  practiceHoursToTier: [100, 300],
  foundingQualifications: [
    {
      version: 'skill-tiers-v1',
      residentId: 'r1',
      industryTag: 'milling',
      tier: 'professional',
      origin: 'founding',
      earnedAt: 0,
    },
  ],
} as const;

const credit = { version: 'secured-credit-v1', maxLtvBps: 7_000, minPledgeValue: 50 } as const;

const definition = { w1: { skills, credit } } as unknown as TownDefinition;

describe('skill-tiers-v1 feature module', () => {
  test('names its registry row, stays off by default and refuses a malformed calibration', () => {
    expect(SKILL_TIERS_V1_KEY).toBe('skill-tiers-v1');
    expect(SKILL_TIERS_V1_REGISTRATION).toEqual(w1Feature('skill-tiers-v1'));
    expect(skillTiersV1Active([])).toBe(false);
    expect(skillTiersV1Active(['skill-tiers-v1'])).toBe(true);
    expect(skillTiersV1CatalogFragment()).toEqual({
      feature: 'skill-tiers-v1',
      tools: [],
      skillPages: [],
    });
    expect(skillTiersV1Terms(definition)).toBe(skills);
    expect(skillTiersV1Policy(skills)).toEqual({
      version: 'skill-tiers-v1',
      industryTags: ['milling', 'building'],
      practiceHoursToTier: [100, 300],
    });
    expect(() => assertSkillTiersV1Terms(skills)).not.toThrow();
    expect(skillTiersV1PolicyOf(definition)).toEqual({
      version: 'skill-tiers-v1',
      industryTags: ['milling', 'building'],
      practiceHoursToTier: [100, 300],
    });
    expect(skillTiersV1PolicyOf({ w1: {} } as unknown as TownDefinition)).toBeUndefined();
  });

  test('refuses a bad version, duplicate tag, wrong threshold shape and unknown founding tag', () => {
    expect(() => assertSkillTiersV1Terms({ ...skills, version: 'v0' as never })).toThrow(
      'invalid-skill-tiers-v1-terms:invalid-skill-tier-policy:version',
    );
    expect(() =>
      assertSkillTiersV1Terms({ ...skills, industryTags: ['milling', 'milling'] as never }),
    ).toThrow('invalid-skill-tiers-v1-terms:invalid-skill-tier-policy:duplicate-tag');
    expect(() => assertSkillTiersV1Terms({ ...skills, practiceHoursToTier: [1] as never })).toThrow(
      'invalid-skill-tiers-v1-terms:invalid-skill-tier-policy:practice-hours',
    );
    expect(() => assertSkillTiersV1Terms({ ...skills, industryTags: [] as never })).toThrow(
      'invalid-skill-tiers-v1-terms:invalid-skill-tier-policy:tags',
    );
    expect(() =>
      assertSkillTiersV1Terms({
        ...skills,
        foundingQualifications: [
          { ...skills.foundingQualifications[0], industryTag: 'unknown' },
        ] as never,
      }),
    ).toThrow('invalid-skill-tiers-v1-terms:unknown-skill-tier-tag:unknown');
  });
});

describe('secured-credit-v1 feature module', () => {
  test('names its row, needs its declared dependency and reads the town calibration', () => {
    expect(SECURED_CREDIT_V1_KEY).toBe('secured-credit-v1');
    expect(SECURED_CREDIT_V1_REGISTRATION).toEqual(w1Feature('secured-credit-v1'));
    expect(securedCreditV1Active([])).toBe(false);
    expect(securedCreditV1Active(['secured-credit-v1'])).toBe(false);
    expect(securedCreditV1Active(['secured-credit-v1', 'land-tenure-v1'])).toBe(true);
    expect(securedCreditV1CatalogFragment()).toEqual({
      feature: 'secured-credit-v1',
      tools: [],
      skillPages: [],
    });
    expect(securedCreditV1Terms(definition)).toBe(credit);
    expect(securedCreditV1Policy(credit)).toEqual({
      version: 'secured-credit-v1',
      maxLtvBps: 7_000,
      minPledgeValue: 50,
      yearMs: SECURED_CREDIT_V1_YEAR_MS,
    });
    expect(securedCreditV1PolicyOf(definition)).toEqual({
      version: 'secured-credit-v1',
      maxLtvBps: 7_000,
      minPledgeValue: 50,
      yearMs: SECURED_CREDIT_V1_YEAR_MS,
    });
    expect(securedCreditV1PolicyOf({ w1: {} } as unknown as TownDefinition)).toBeUndefined();
    expect(SECURED_CREDIT_V1_YEAR_MS).toBe(365 * 24 * 60 * 60 * 1000);
  });

  test('refuses an out-of-range LTV, a negative floor and a bad version', () => {
    expect(() => assertSecuredCreditV1Terms(credit)).not.toThrow();
    expect(() => assertSecuredCreditV1Terms({ ...credit, maxLtvBps: 10_001 })).toThrow(
      'invalid-secured-credit-v1-terms:invalid-bilateral-loan-policy:ltv',
    );
    expect(() => assertSecuredCreditV1Terms({ ...credit, minPledgeValue: -1 })).toThrow(
      'invalid-secured-credit-v1-terms:invalid-bilateral-loan-policy:min-value',
    );
    expect(() => assertSecuredCreditV1Terms({ ...credit, version: 'v0' as never })).toThrow(
      'invalid-secured-credit-v1-terms:invalid-bilateral-loan-policy:version',
    );
  });
});

describe('default-off zero drift and removal drill', () => {
  test('with every W1 switch off the catalog is the baseline and the new rows are off', () => {
    expect(() => assertW1FeatureRegistry()).not.toThrow();
    expect(assembleCapabilityCatalog(OPEN_SOCIETY_TOOLS, [])).toBe(OPEN_SOCIETY_TOOLS);
    expect(assembleCapabilityCatalog(OPEN_SOCIETY_TOOLS, [...W1_FEATURE_KEYS])).toBe(
      OPEN_SOCIETY_TOOLS,
    );
    for (const fragment of W1_CATALOG_FRAGMENTS) {
      expect(fragment.tools).toEqual([]);
      expect(fragment.skillPages).toEqual([]);
    }
    expect(w1Feature('skill-tiers-v1').enabledByDefault).toBe(false);
    expect(w1Feature('secured-credit-v1').enabledByDefault).toBe(false);
  });

  test('removing either feature module leaves the registry and catalog compiled', () => {
    const registry = readFileSync(join(__dirname, 'w1FeatureRegistry.ts'), 'utf8');
    const fragments = readFileSync(join(__dirname, 'w1CatalogFragments.ts'), 'utf8');
    const catalog = readFileSync(join(__dirname, 'catalog.ts'), 'utf8');
    for (const source of [registry, fragments, catalog]) {
      expect(source).not.toContain('./skillTiersV1');
      expect(source).not.toContain('./securedCreditV1');
    }
  });
});
