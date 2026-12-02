import { describe, expect, test } from 'vitest';
import { assertOccupationCatalog } from '@aivilization/society';
import { jobTiers, occupations, V0_OCCUPATIONS } from './jobs';

describe('V0_OCCUPATIONS', () => {
  test('is a valid catalog built from the paper tables with no value changed', () => {
    expect(() => assertOccupationCatalog(V0_OCCUPATIONS)).not.toThrow();
    expect(
      V0_OCCUPATIONS.occupations.map((o) => {
        const { wageRegime, ...row } = o;
        void wageRegime;
        return row;
      }),
    ).toEqual(occupations);
    expect(V0_OCCUPATIONS.jobLadder).toEqual(
      jobTiers.map((t) => {
        const { wageType, ...rung } = t;
        void wageType;
        return rung;
      }),
    );
  });

  test('writes out the wage regime the code used to derive from the tier (static up to tier 3)', () => {
    for (const o of V0_OCCUPATIONS.occupations)
      expect(o.wageRegime).toBe(o.jobTier <= 3 ? 'static' : 'dynamic');
  });

  test('is frozen; the raw tables are not', () => {
    expect(Object.isFrozen(V0_OCCUPATIONS)).toBe(true);
    expect(Object.isFrozen(V0_OCCUPATIONS.occupations)).toBe(true);
    expect(Object.isFrozen(V0_OCCUPATIONS.occupations[0])).toBe(true);
    expect(Object.isFrozen(V0_OCCUPATIONS.jobLadder![0])).toBe(true);
    expect(Object.isFrozen(occupations[0])).toBe(false);
  });
});
