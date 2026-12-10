import { canonicalJsonDigest } from '@aivilization/sim-core';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { W3_FEATURE_KEYS } from '../featureRegistry';
import { w2bCountyFixture } from './w2bCountyFixture';
import {
  W3_COUNTY_FIXTURE_VERSION,
  w3CountyFixture,
  type W3CountyFixture,
} from './w3CountyFixture';

const at = (path: string): unknown =>
  JSON.parse(readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')) as unknown;

const fixture = (): W3CountyFixture => w3CountyFixture();

describe('W3 golden-town v4 fixture', () => {
  test('the generator is deterministic and keeps the v3 24-person county', () => {
    expect(JSON.stringify(fixture())).toBe(JSON.stringify(w3CountyFixture()));
    expect(fixture().version).toBe(W3_COUNTY_FIXTURE_VERSION);
    expect(fixture().people).toHaveLength(24);
    expect(fixture().base.people).toBe(24);
    expect(fixture().base.visitors).toBe(2);
  });

  test('the v3 base fixture is byte-for-byte unchanged (zero drift)', () => {
    const base = w2bCountyFixture();
    expect(fixture().base.fixtureVersion).toBe('w2b-county-fixture-v1');
    expect(fixture().base.digest).toBe(canonicalJsonDigest(base));
  });

  test('carries all 20 W3 clause markers exactly once', () => {
    expect(fixture().clauses).toHaveLength(20);
    expect(fixture().clauses.map((clause) => clause.key)).toEqual([...W3_FEATURE_KEYS]);
    expect(new Set(fixture().clauses.map((clause) => clause.key)).size).toBe(20);
  });

  test('splits the 24 people 8/8/8 across the three functional districts', () => {
    expect(fixture().districts.map((district) => district.name)).toEqual([
      '老城中心',
      '城西居住片区',
      '城东工业物流片区',
    ]);
    expect(fixture().districts.map((district) => district.memberIds.length)).toEqual([8, 8, 8]);
    const all = new Set(fixture().districts.flatMap((district) => district.memberIds));
    expect(all.size).toBe(24);
    expect(new Set(fixture().people.map((person) => person.id))).toEqual(all);
  });

  test('covers every W3 key with one scenario beat', () => {
    expect(fixture().scenario).toHaveLength(20);
    expect(fixture().scenario.map((beat) => beat.feature)).toEqual([...W3_FEATURE_KEYS]);
    expect(new Set(fixture().scenario.map((beat) => beat.beat)).size).toBe(20);
  });

  test('the committed fixture file is exactly what the generator writes', () => {
    expect(at('../../../../../specs/data/w3-county/w3-county-fixture-v1.json')).toEqual(fixture());
  });
});
