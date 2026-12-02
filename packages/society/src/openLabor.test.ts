import { describe, expect, it } from 'vitest';
import { occupations, TOWN_DEFINITION_V0, V0_GOODS, V0_OCCUPATIONS } from '@aivilization/content';
import { assertOpenLaborPolicy, openHousingUpgrade, openPublicEmploymentTerms } from './openLabor';
import { evaluatePublicOccupation, publicEmploymentQuota } from './publicEmployment';

/** v0's open-labor calibration (the town definition's `society.openLabor`). */
const OPEN_LABOR_POLICY = TOWN_DEFINITION_V0.society.openLabor!;

const catalogs = { occupations: V0_OCCUPATIONS, goods: V0_GOODS };
const cycle = {
  policyVersion: 'recruitment-cycle-v1',
  cycleDurationMs: 86_400_000,
  defaultOccupationCapacity: 2,
  occupationCapacityOverrides: { Doctor: 1 },
};

describe('open-labor-v1', () => {
  it('seeds public terms with no tier, score or rank and one flat limit', () => {
    const t = openPublicEmploymentTerms(OPEN_LABOR_POLICY, cycle, catalogs);
    expect(t.occupations).toHaveLength(occupations.length);
    expect(
      t.occupations.every(
        (o) => o.minimumResidentialTier === 1 && o.educationFloor === 0 && o.eligibilityShare === 1,
      ),
    ).toBe(true);
    expect(t.occupations.find((o) => o.occupationName === 'Doctor')!.prerequisiteCommodity).toBe(
      'Transistor',
    );
    expect(t).toMatchObject({
      quotaByResidentialTier: [3],
      ranking: ['submitted'],
      defaultOccupationCapacity: 2,
      occupationCapacityOverrides: { Doctor: 1 },
    });
    for (const tier of [1, 2, 6]) expect(publicEmploymentQuota(t, tier)).toBe(3);
    // The least schooled resident at the lowest tier qualifies for the top job, paying its good.
    expect(
      evaluatePublicOccupation({
        terms: t,
        catalog: V0_OCCUPATIONS,
        occupationName: 'Doctor',
        agent: { residentialTier: 1, educationScore: 0, inventory: { Transistor: 1 } },
        populationEducationScores: [0, 300, 900],
      }),
    ).toMatchObject({ status: 'accepted', consumedInventory: { Transistor: 1 } });
    expect(
      evaluatePublicOccupation({
        terms: t,
        catalog: V0_OCCUPATIONS,
        occupationName: 'Doctor',
        agent: { residentialTier: 1, educationScore: 0, inventory: {} },
        populationEducationScores: [0, 300, 900],
      }),
    ).toMatchObject({ status: 'rejected', reason: 'missing-prerequisite' });
  });

  it('keeps the housing price and goods and drops only the education minimum', () => {
    expect(
      openHousingUpgrade({
        maxResidentialTier: 3,
        costs: [
          {
            targetResidentialTier: 2,
            currencyCost: 200,
            minEducationScore: 20,
            inventoryCosts: { Beef: 1 },
          },
          { targetResidentialTier: 3, currencyCost: 300 },
        ],
      }),
    ).toEqual({
      maxResidentialTier: 3,
      costs: [
        {
          targetResidentialTier: 2,
          currencyCost: 200,
          minEducationScore: 0,
          inventoryCosts: { Beef: 1 },
        },
        { targetResidentialTier: 3, currencyCost: 300 },
      ],
    });
  });

  it('refuses an invalid policy', () => {
    for (const p of [
      { ...OPEN_LABOR_POLICY, publicApplicationsPerCycle: 0 },
      { ...OPEN_LABOR_POLICY, publicApplicationsPerCycle: 1.5 },
      { ...OPEN_LABOR_POLICY, publicApplicationsPerCycle: 101 },
      { ...OPEN_LABOR_POLICY, version: 'open-labor-v0' },
      { ...OPEN_LABOR_POLICY, extra: true },
    ])
      expect(() => assertOpenLaborPolicy(p as never)).toThrow('invalid-open-labor-policy');
  });
});
