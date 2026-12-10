import { canonicalJsonDigest } from '@aivilization/sim-core';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { W2B_FEATURE_KEYS } from '../featureRegistry';
import { w2aCountyFixture } from './w2aCountyFixture';
import {
  W2B_COUNTY_FIXTURE_VERSION,
  w2bCountyFixture,
  type W2bCountyFixture,
} from './w2bCountyFixture';

const at = (path: string): unknown =>
  JSON.parse(readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')) as unknown;

const fixture = (): W2bCountyFixture => w2bCountyFixture();

describe('W2b golden-town v3 fixture', () => {
  test('the generator is deterministic and keeps the v2 24-person county', () => {
    expect(JSON.stringify(fixture())).toBe(JSON.stringify(w2bCountyFixture()));
    expect(fixture().version).toBe(W2B_COUNTY_FIXTURE_VERSION);
    expect(fixture().people).toHaveLength(24);
    expect(fixture().base.people).toBe(24);
    expect(fixture().base.visitors).toBe(2);
  });

  test('the v2 base fixture is byte-for-byte unchanged (zero drift)', () => {
    const base = w2aCountyFixture();
    expect(fixture().base.fixtureVersion).toBe('w2a-county-fixture-v1');
    expect(fixture().base.digest).toBe(canonicalJsonDigest(base));
    expect(fixture().base.digest).toBe(
      'd6f871dbfda6d464b7aae75083911e90a07b755a4d28f0443915b3d819ee3008',
    );
  });

  test('carries all 19 W2b clause markers exactly once', () => {
    expect(fixture().clauses).toHaveLength(19);
    expect(fixture().clauses.map((clause) => clause.key)).toEqual([...W2B_FEATURE_KEYS]);
    expect(new Set(fixture().clauses.map((clause) => clause.key)).size).toBe(19);
  });

  test('covers every RFC §7 W2b script beat exactly once', () => {
    const beats = fixture().scenario.map((entry) => entry.beat);
    for (const beat of [
      'direct-insurance-claim',
      'stop-loss-layer-claim',
      'work-injury',
      'hazard-rates-and-draw',
      'monthly-statistics-publication',
      'monthly-society-report',
      'attestation-positive',
      'attestation-negative-rejected',
      'attestation-revoked-and-replied',
      'member-scope-notice',
      'adjudication-enforced',
      'adjudication-court-takeover',
      'condition-cites-statistics-and-attestation',
      'research-trial-and-registration',
      'duplicate-registration-rejected',
      'registration-audit-rejected',
      'knowledge-transfer-replay',
      'mastery-month-end',
      'commons-collapse-and-metered-quota',
      'metered-deposit-adjudicated',
      'contact-required-and-fallbacks',
      'introduction-accepted',
      'notice-with-contact',
      'encounter-recall',
    ])
      expect(beats, beat).toContain(beat);
    expect(new Set(beats).size).toBe(beats.length);
    expect(fixture().scenario.map((entry) => entry.feature)).toEqual(
      expect.arrayContaining([...W2B_FEATURE_KEYS]),
    );
  });

  test('the committed fixture file is exactly what the generator writes', () => {
    expect(at('../../../../../specs/data/w2b-county/w2b-county-fixture-v1.json')).toEqual(
      fixture(),
    );
  });
});
