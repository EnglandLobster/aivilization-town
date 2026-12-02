import { TOWN_DEFINITION_V0 } from '@aivilization/content';
import { describe, expect, test } from 'vitest';
import {
  allocateFoundingResidents,
  assertPopulationTerms,
  explicitPopulation,
  foundTownLayout,
  generatePopulation,
  type ExplicitPopulationTerms,
  type GeneratedPopulationTerms,
} from './index';

const V0 = TOWN_DEFINITION_V0.founding.population as GeneratedPopulationTerms;
const body = { energy: 100, satiety: 100, health: 100 };

function settled(count: number, seed = 'one') {
  const layout = foundTownLayout(TOWN_DEFINITION_V0.spatial, { residents: count });
  return generatePopulation(V0, {
    seed,
    first: 0,
    count,
    body,
    initialization: 'settled',
    ...allocateFoundingResidents(layout, count, 'settled'),
  });
}

describe('generated population (resident-initialization-v2)', () => {
  test('settled residents get deterministic varied resources, optional jobs and reciprocal acquaintances', () => {
    expect(() => assertPopulationTerms(V0)).not.toThrow();
    const a = settled(20);
    expect(a).toEqual(settled(20));
    expect(a).not.toEqual(settled(20, 'two'));
    expect(new Set(a.map((r) => r.background)).size).toBeGreaterThan(10);
    expect(a.some((r) => r.job === null)).toBe(true);
    expect(a.some((r) => r.job !== null)).toBe(true);
    const byId = new Map(a.map((r) => [r.id as string, r]));
    for (const r of a) {
      expect(r.balance).toBeGreaterThanOrEqual(300);
      expect(r.inventory.Apple).toBeGreaterThanOrEqual(4);
      expect(r.physiology.energy).toBe(100);
      expect(r.residenceLocationId).toBeTruthy();
      for (const other of r.acquaintances!) expect(byId.get(other)!.acquaintances).toContain(r.id);
    }
    expect(a[0]).toMatchObject({ id: 'resident-0001', displayName: '市民 0001' });
  });

  test('newcomers start with the base attributes and no acquaintances; arrivals continue the series', () => {
    const all = generatePopulation(V0, {
      seed: 'one',
      first: 0,
      count: 5,
      body,
      initialization: 'newcomers',
    });
    expect(all.every((r) => r.job === null && Object.keys(r.inventory).length === 0)).toBe(true);
    expect(all.every((r) => r.acquaintances?.length === 0)).toBe(true);
    expect(all.map((r) => r.balance)).toEqual([100, 125, 150, 175, 200]);
    expect(all.map((r) => r.educationScore)).toEqual([0, 80, 160, 240, 320]);
    const later = generatePopulation(V0, {
      seed: 'one',
      first: 3,
      count: 2,
      body,
      initialization: 'newcomers',
    });
    expect(later).toEqual(all.slice(3));
  });

  test('without continuity: template backgrounds by index, no draws, no acquaintances', () => {
    const plain = generatePopulation(V0, { seed: 'one', first: 0, count: 4, body });
    expect(plain.map((r) => r.background)).toEqual([
      ...V0.templateBackgrounds,
      V0.templateBackgrounds[0],
    ]);
    expect(plain.every((r) => r.acquaintances === undefined)).toBe(true);
  });

  test('settled acquaintances are neighbours who share a home district', () => {
    const residents = settled(120);
    const home = new Map<string, unknown>(residents.map((r) => [r.id, r.residenceLocationId]));
    expect(new Set(home.values()).size).toBe(3);
    for (const r of residents) {
      expect(r.acquaintances).toHaveLength(2);
      for (const other of r.acquaintances!) expect(home.get(other)).toBe(r.residenceLocationId);
    }
  });

  test('refuses shares that do not add up and unversioned generators', () => {
    expect(() =>
      assertPopulationTerms({
        ...V0,
        settled: {
          ...V0.settled,
          jobsByMinimumEducation: [
            { minimumEducation: 0, options: [{ occupation: 'Cleaner', share: 0.5 }] },
          ],
        },
      }),
    ).toThrow('invalid-population-terms:job-shares');
    expect(() =>
      assertPopulationTerms({ ...V0, policyVersion: 'resident-initialization-v9' as never }),
    ).toThrow('invalid-population-terms:policy-version');
  });
});

describe('explicit population', () => {
  const terms: ExplicitPopulationTerms = {
    kind: 'explicit',
    residents: [
      {
        id: 'li-ming',
        displayName: '李明',
        background: '开面馆十年。',
        acquaintances: ['wang-fang'],
        locationId: 'noodles',
        residenceLocationId: 'home',
        educationScore: 9,
        balance: 42_000,
        residentialTier: 1,
        job: 'Cook',
        inventory: { Flour: 20 },
      },
      {
        id: 'wang-fang',
        displayName: '王芳',
        background: '种地。',
        acquaintances: ['li-ming'],
        locationId: 'field',
        residenceLocationId: 'home',
        educationScore: 6,
        balance: 35_000,
        residentialTier: 1,
        job: null,
        inventory: {},
      },
    ],
    households: [],
  };

  test('founds exactly the listed residents', () => {
    expect(() => assertPopulationTerms(terms)).not.toThrow();
    const founders = explicitPopulation(terms, body);
    expect(founders.map((f) => [f.id, f.job, f.balance, f.locationId])).toEqual([
      ['li-ming', 'Cook', 42_000, 'noodles'],
      ['wang-fang', null, 35_000, 'field'],
    ]);
  });

  test('a listed resident may not hold an ID that a later arrival will be given', () => {
    const named = (ids: readonly [string, string]): ExplicitPopulationTerms => ({
      ...terms,
      residents: terms.residents.map((r, index) => ({
        ...r,
        id: ids[index]!,
        acquaintances: [ids[1 - index]!],
      })),
      newcomers: V0,
    });
    const { idPrefix, serialDigits } = V0.series;
    const id = (serial: number) => `${idPrefix}-${String(serial).padStart(serialDigits, '0')}`;
    // Arrivals are numbered after the two founders: serials 1 and 2 are never generated.
    expect(() => assertPopulationTerms(named([id(1), id(2)]))).not.toThrow();
    expect(() => assertPopulationTerms(named(['li-ming', `${idPrefix}-x3`]))).not.toThrow();
    expect(() => assertPopulationTerms(named([id(1), id(3)]))).toThrow(
      `invalid-population-terms:resident-id-in-newcomer-series:${id(3)}`,
    );
    // Without a newcomer generator nobody arrives, so any ID is free.
    const closed: ExplicitPopulationTerms = {
      ...terms,
      residents: named([id(1), id(3)]).residents,
    };
    expect(() => assertPopulationTerms(closed)).not.toThrow();
  });

  test('households are validated, but founding them is not yet supported', () => {
    const withHousehold = {
      ...terms,
      households: [{ householdId: 'h1', memberIds: ['li-ming', 'wang-fang'] }],
    };
    expect(() => assertPopulationTerms(withHousehold)).not.toThrow();
    expect(() => explicitPopulation(withHousehold, body)).toThrow(
      'town-population-households-not-yet-supported',
    );
    expect(() =>
      assertPopulationTerms({
        ...terms,
        households: [{ householdId: 'h1', memberIds: ['nobody'] }],
      }),
    ).toThrow('invalid-population-terms:household-member:h1:nobody');
  });
});
