import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  parseEnterprisePnlView,
  parseHouseholdLedgerView,
  parseObservationFactStreamV2,
  parseSocietyObservationDocument,
} from '@aivilization/observability';
import { describe, expect, test, beforeAll } from 'vitest';
import { countyFactsFixture, countyObservationFixture, countyW1Fixture } from './w1CountyFixture';
import {
  W2A_COUNTY_FIXTURE_VERSION,
  w2aCountyFixture,
  type W2aCountyFixture,
} from './w2aCountyFixture';
import { canonicalJsonDigest } from '@aivilization/sim-core';
import {
  W2B_FEATURE_KEYS,
  W3_FEATURE_KEYS,
  W4_FEATURE_BLOCKS,
  W4_FEATURE_KEYS,
} from '../featureRegistry';
import {
  W2B_COUNTY_FIXTURE_VERSION,
  w2bCountyFixture,
  type W2bCountyFixture,
} from './w2bCountyFixture';
import {
  W3_COUNTY_FIXTURE_VERSION,
  w3CountyFixture,
  type W3CountyFixture,
} from './w3CountyFixture';
import { METRO_V4_DISTRICT_IDS } from '@aivilization/content/metro2024V4';
import { W4_METRO_FIXTURE_VERSION, w4MetroFixture, type W4MetroFixture } from './w4MetroFixture';
import { W4_BANKING_BEATS } from './w4BankingBeats';
import { W4_METRO_BEATS } from './w4MetroBeats';
import { W4_BRAIN_BEATS } from './w4BrainBeats';

const at = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
const json = (path: string): unknown => JSON.parse(at(path)) as unknown;

describe('W1 county fixture', () => {
  test('the facts and observation documents satisfy their published contracts', () => {
    expect(() => parseObservationFactStreamV2(countyFactsFixture())).not.toThrow();
    expect(() => parseSocietyObservationDocument(countyObservationFixture())).not.toThrow();
    const w1 = countyW1Fixture();
    for (const statement of w1.enterprisePnl)
      expect(() => parseEnterprisePnlView(statement)).not.toThrow();
    for (const ledger of w1.householdLedger)
      expect(() => parseHouseholdLedgerView(ledger)).not.toThrow();
  });

  test('the generator is deterministic and describes two chains and twelve people', () => {
    expect(JSON.stringify(countyFactsFixture())).toBe(JSON.stringify(countyFactsFixture()));
    expect(JSON.stringify(countyObservationFixture())).toBe(
      JSON.stringify(countyObservationFixture()),
    );
    const document = countyObservationFixture();
    expect(document.overview.population.residents).toBe(12);
    expect(document.residents).toHaveLength(12);
    expect(countyW1Fixture().chains.map((chain) => chain.id)).toEqual([
      'field-to-noodle',
      'forest-to-house',
    ]);
    expect(countyW1Fixture().importSubstitution[0]?.windows.at(-1)?.importShare).toBeLessThan(
      countyW1Fixture().importSubstitution[0]?.windows[0]?.importShare ?? 1,
    );
  });

  test('the committed fixture files are exactly what the generator writes', () => {
    expect(json('../../../../web/test/fixtures/w1-county-observation-v1.json')).toEqual(
      countyObservationFixture(),
    );
    expect(json('../../../../../specs/data/w1-county/observation-facts-v2.json')).toEqual(
      countyFactsFixture(),
    );
    expect(json('../../../../../specs/data/w1-county/w1-county-extension.json')).toEqual(
      countyW1Fixture(),
    );
  });
});

describe('w2aCountyFixture', () => {
  const at = (path: string): unknown =>
    JSON.parse(readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')) as unknown;

  const fixture = (): W2aCountyFixture => w2aCountyFixture();

  describe('W2a golden-town v2 fixture', () => {
    test('the generator is deterministic and describes a 24-person mini county', () => {
      expect(JSON.stringify(fixture())).toBe(JSON.stringify(w2aCountyFixture()));
      expect(fixture().version).toBe(W2A_COUNTY_FIXTURE_VERSION);
      expect(fixture().people).toHaveLength(24);
      expect(fixture().visitors).toHaveLength(2);
    });

    test('covers three generations, a partnership, both utility modes and opening relations', () => {
      const document = fixture();
      const chen = document.households.find((household) => household.householdId === 'hh-chen');
      expect(chen?.memberIds).toHaveLength(7);
      expect(document.people.some((person) => person.lifeStage === 'unborn')).toBe(true);
      expect(
        document.people.filter((person) => person.householdId === 'hh-chen' && person.retired),
      ).toHaveLength(2);
      const noodle = document.enterprises.find(
        (enterprise) => enterprise.enterpriseId === 'e-noodle',
      );
      expect(noodle?.form).toBe('partnership');
      expect(noodle?.managerId).toBe('r-zhou-mianxiang');
      expect(noodle?.employeeIds).toHaveLength(2);
      expect(document.utilities.map((connection) => connection.mode).sort()).toEqual([
        'flat-rate',
        'metered',
      ]);
      expect(document.relations.length).toBeGreaterThan(0);
      expect(document.waste.stops.length).toBeGreaterThan(0);
    });

    test('covers every RFC §7 script beat exactly once', () => {
      const beats = fixture().scenario.map((entry) => entry.beat);
      for (const beat of [
        'directive-within-scope',
        'directive-outside-scope',
        'birth',
        'brain-threshold',
        'pension-posting',
        'renovation',
        'inspection-reveal',
        'use-reveal',
        'rationing',
        'subsidy',
        'guarantee-recourse',
        'low-cash-reminder',
        'sleep-batched',
        'sleep-exception-wake',
      ])
        expect(beats, beat).toContain(beat);
      expect(new Set(beats).size).toBe(beats.length);
    });

    test('the committed fixture file is exactly what the generator writes', () => {
      expect(at('../../../../../specs/data/w2a-county/w2a-county-fixture-v1.json')).toEqual(
        fixture(),
      );
    });
  });
});

describe('w2bCountyFixture', () => {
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

    test('carries every W2b clause marker exactly once', () => {
      expect(fixture().clauses).toHaveLength(W2B_FEATURE_KEYS.length);
      expect(fixture().clauses.map((clause) => clause.key)).toEqual([...W2B_FEATURE_KEYS]);
      expect(new Set(fixture().clauses.map((clause) => clause.key)).size).toBe(
        W2B_FEATURE_KEYS.length,
      );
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
});

describe('w3CountyFixture', () => {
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

    test('carries every W3 clause marker exactly once', () => {
      const n = W3_FEATURE_KEYS.length;
      expect(fixture().clauses).toHaveLength(n);
      expect(fixture().clauses.map((clause) => clause.key)).toEqual([...W3_FEATURE_KEYS]);
      expect(new Set(fixture().clauses.map((clause) => clause.key)).size).toBe(n);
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
      const n = W3_FEATURE_KEYS.length;
      expect(fixture().scenario).toHaveLength(n);
      expect(fixture().scenario.map((beat) => beat.feature)).toEqual([...W3_FEATURE_KEYS]);
      expect(new Set(fixture().scenario.map((beat) => beat.beat)).size).toBe(n);
    });

    test('the committed fixture file is exactly what the generator writes', () => {
      expect(at('../../../../../specs/data/w3-county/w3-county-fixture-v1.json')).toEqual(
        fixture(),
      );
    });
  });
});

describe('w4MetroFixture', () => {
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
});
