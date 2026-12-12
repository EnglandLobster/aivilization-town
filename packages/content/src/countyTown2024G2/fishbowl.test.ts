/**
 * The 40-resident fishbowl band of `county-town-2024-g2`: a valid, deterministic definition whose
 * ids carry nothing about endowment, whose public posts never out-pay the same private tier, whose
 * people have names and situations rather than adjectives, and whose every circumstance names a
 * founded resident.
 */
import { describe, expect, test } from 'vitest';
import { assertTownDefinition, townDefinitionDigest } from '@aivilization/world';
import { countyFishbowlOpening, FISHBOWL_SIZE, fishbowlDailyWage } from './fishbowl';
import { countyG2OpeningOfDefinition, countyTownG2DefinitionFor } from './definition';

describe('county-town-2024-g2, the 40-resident fishbowl', () => {
  test('valid, deterministic per seed, a different town per seed under the same id', () => {
    const a = countyTownG2DefinitionFor(40, 's1');
    expect(() => assertTownDefinition(a)).not.toThrow();
    expect(a.id).toBe('county-town-2024-g2');
    expect(townDefinitionDigest(countyTownG2DefinitionFor(40, 's1'))).toBe(townDefinitionDigest(a));
    expect(townDefinitionDigest(countyTownG2DefinitionFor(40, 's2'))).not.toBe(
      townDefinitionDigest(a),
    );
    const population = a.founding.population;
    expect(population.kind === 'explicit' && population.residents.length).toBe(FISHBOWL_SIZE);
    expect(countyG2OpeningOfDefinition(a)).toEqual(countyFishbowlOpening('s1').opening);
  });

  test('ids are a seeded permutation: neither the id order nor its tie-break carries the endowment', () => {
    const one = countyFishbowlOpening('s1');
    const two = countyFishbowlOpening('s2');
    expect(one.idOfRole).not.toEqual(two.idOfRole);
    expect(new Set(Object.values(one.idOfRole)).size).toBe(FISHBOWL_SIZE);
    // The first id is not the same role across seeds.
    const first = (opening: typeof one) =>
      Object.entries(opening.idOfRole).find(([, id]) => id === 'g2-r01')![0];
    expect(
      new Set(['s1', 's2', 's3', 's4'].map((seed) => first(countyFishbowlOpening(seed)))).size,
    ).toBeGreaterThan(1);
  });

  test('people have names and situations, no traits; public posts pay no more than private ones', () => {
    const { opening } = countyFishbowlOpening('s1');
    for (const resident of opening.residents) {
      expect(resident.displayName).toMatch(/^\p{Script=Han}{2,3}$/u);
      expect(resident.displayName).not.toMatch(/市民/u);
    }
    for (const contract of opening.employmentContracts.filter((c) => c.employerKind === 'public'))
      expect(contract.dailyWage).toBeLessThan(
        fishbowlDailyWage(contract.occupationName, 'private'),
      );
    const g2 = countyTownG2DefinitionFor(40, 's1');
    const occupations = new Map(
      g2.society.occupations.occupations.map((o) => [o.name, o.baseWage]),
    );
    // A nurse earns less than a shopkeeper's anchor; a teacher less than a cook's.
    expect(occupations.get('护士')!).toBeLessThan(occupations.get('店主')!);
    expect(occupations.get('教师')!).toBeLessThan(occupations.get('面馆厨师')!);
  });

  test('every circumstance names founded residents; debts run both ways between households', () => {
    const g2 = countyTownG2DefinitionFor(40, 's3');
    const circumstances = g2.gen2!.circumstances!;
    const population = g2.founding.population;
    const ids = new Set(
      population.kind === 'explicit' ? population.residents.map((r) => r.id) : [],
    );
    for (const obligation of circumstances.obligations) {
      expect(ids.has(obligation.debtorId) && ids.has(obligation.creditorId)).toBe(true);
      expect(obligation.dueAt).toBeGreaterThan(0);
    }
    const kinds = new Set(circumstances.obligations.map((o) => o.kind));
    expect([...kinds].sort()).toEqual(
      [
        'family-loan',
        'medicine',
        'private-loan',
        'rent-arrears',
        'school-fee',
        'trade-credit',
      ].sort(),
    );
    // Some residents are both debtor and creditor (a chain, not a one-way pump).
    const debtors = new Set(circumstances.obligations.map((o) => o.debtorId));
    expect(circumstances.obligations.some((o) => debtors.has(o.creditorId))).toBe(true);
    expect(circumstances.competitions.map((c) => c.kind).sort()).toEqual(
      ['same-goods', 'same-goods', 'same-place', 'same-post'].sort(),
    );
  });
});
