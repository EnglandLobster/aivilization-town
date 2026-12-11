import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, test } from 'vitest';
import { canonicalJsonDigest } from '@aivilization/sim-core';
import { METRO_V4_DISTRICT_IDS } from '@aivilization/content/metro2024V4';
import { W4_FEATURE_BLOCKS, W4_FEATURE_KEYS } from '../featureRegistry';
import { w3CountyFixture } from './w3CountyFixture';
import { W4_METRO_FIXTURE_VERSION, w4MetroFixture, type W4MetroFixture } from './w4MetroFixture';
import { W4_BANKING_BEATS } from './w4BankingBeats';
import { W4_METRO_BEATS } from './w4MetroBeats';
import { W4_BRAIN_BEATS } from './w4BrainBeats';

const SNAPSHOT = '../../../../../specs/data/w4-metro/w4-metro-fixture-v1.json';

describe('W4 golden-town v5 fixture', () => {
  // C3: the committed snapshot is opened once per file; nothing founds a town here.
  let snapshot: W4MetroFixture;
  beforeAll(() => {
    snapshot = JSON.parse(
      readFileSync(fileURLToPath(new URL(SNAPSHOT, import.meta.url)), 'utf8'),
    ) as W4MetroFixture;
  });

  test('the committed snapshot is exactly what the deterministic generator writes', () => {
    expect(JSON.stringify(w4MetroFixture())).toBe(JSON.stringify(w4MetroFixture()));
    expect(snapshot).toEqual(w4MetroFixture());
    expect(snapshot.version).toBe(W4_METRO_FIXTURE_VERSION);
  });

  test('golden town v4 is byte-for-byte unchanged and its 24 people come first (zero drift)', () => {
    const base = w3CountyFixture();
    expect(snapshot.base).toEqual({
      fixtureVersion: 'w3-county-fixture-v1',
      digest: canonicalJsonDigest(base),
      people: 24,
    });
    expect(snapshot.people.slice(0, 24)).toEqual(base.people);
  });

  test('30 people in five districts: v4 8/8/8 onto old core, west, east, plus 3 CBD and 3 south', () => {
    expect(snapshot.people).toHaveLength(30);
    expect(snapshot.districts.map((district) => district.districtId)).toEqual([
      ...METRO_V4_DISTRICT_IDS,
    ]);
    expect(snapshot.districts.map((district) => district.memberIds.length)).toEqual([
      8, 3, 8, 8, 3,
    ]);
    const members = snapshot.districts.flatMap((district) => district.memberIds);
    expect(new Set(members).size).toBe(30);
    expect(new Set(members)).toEqual(new Set(snapshot.people.map((person) => person.id)));
  });

  test('carries the W4 institutions every block beat stands on', () => {
    const { institutions } = snapshot;
    expect(institutions.commercialBanks.map((bank) => bank.bankId)).toEqual(['bank-a', 'bank-b']);
    for (const bank of institutions.commercialBanks)
      expect(snapshot.people.some((person) => person.id === bank.officerId)).toBe(true);
    expect(institutions.multiBranchEnterprise.branches).toHaveLength(3);
    const districtOf = new Map(snapshot.places.map((place) => [place.placeId, place.districtId]));
    expect(
      institutions.multiBranchEnterprise.branches.map((branch) => districtOf.get(branch.placeId)),
    ).toEqual(['district-old-core', 'district-west-residential', 'district-cbd']);
    expect(institutions.care.map((site) => districtOf.get(site.placeId))).toEqual([
      'district-west-residential',
      'district-south-science-education',
    ]);
    expect(institutions.schooling.map((site) => site.tier)).toEqual([
      'primary',
      'middle',
      'vocational',
    ]);
    expect(institutions.districtOffices.map((office) => office.districtId)).toEqual([
      'district-cbd',
      'district-west-residential',
    ]);
    expect(institutions.constitutionTaxBases).toContain('property-holding');
  });

  test('carries all 12 W4 clause markers exactly once', () => {
    expect(snapshot.clauses.map((clause) => clause.key)).toEqual([...W4_FEATURE_KEYS]);
  });

  test('each block beat file names only its own block’s keys, with unique beat ids', () => {
    const files = [
      ['banking', W4_BANKING_BEATS],
      ['metro', W4_METRO_BEATS],
      ['brain', W4_BRAIN_BEATS],
    ] as const;
    const ids = files.flatMap(([, beats]) => beats.map((beat) => beat.beat));
    expect(new Set(ids).size).toBe(ids.length);
    for (const [block, beats] of files)
      for (const beat of beats) {
        expect(W4_FEATURE_BLOCKS[beat.feature], beat.beat).toBe(block);
        if (beat.kind === 'refusal') expect(beat.refusal, beat.beat).toBeTruthy();
      }
  });
});
