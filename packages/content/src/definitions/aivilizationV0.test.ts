import { describe, expect, test } from 'vitest';
import {
  assertTownDefinition,
  townDefinitionDigest,
  townDefinitionReference,
  type TownDefinition,
} from '@aivilization/world';
import { V0_GOODS } from '../commodities';
import { V0_OCCUPATIONS } from '../jobs';
import {
  aivilizationCreditPolicyDefaults,
  aivilizationEducationPolicyDefaults,
  aivilizationEducationSystemPolicyDefaults,
  aivilizationExternalTradePolicyDefaults,
  aivilizationHealthcarePolicyDefaults,
  aivilizationJobApplicationPolicyDefaults,
  aivilizationLifestylePolicyDefaults,
  aivilizationProductionPolicyDefaults,
  aivilizationResidentialAssignmentPolicyDefaults,
  aivilizationResidentialPhysiologyCaps,
  aivilizationScenarioDefaults,
  aivilizationSurvivalTimePolicyDefaults,
  aivilizationTaxPolicyDefaults,
  aivilizationWagePolicyDefaults,
} from '../scenarios';
import { TOWN_DEFINITION_V0 } from './aivilizationV0';

/**
 * The v0 definition's digest. It never moves: v0 is frozen, and every town without a recorded
 * definition opens as v0. A change to v0's content is a new definition with a new id.
 */
const V0_DIGEST = 'cd037eadc2254d3dcca157e931df3af438f443974e2abcd8672090d635a09478';

describe('TOWN_DEFINITION_V0', () => {
  test('is a valid town definition with a pinned digest', () => {
    expect(() => assertTownDefinition(TOWN_DEFINITION_V0)).not.toThrow();
    expect(townDefinitionDigest(TOWN_DEFINITION_V0)).toBe(V0_DIGEST);
    expect(townDefinitionReference(TOWN_DEFINITION_V0)).toBe(`aivilization-v0@${V0_DIGEST}`);
  });

  test('is the existing content tables with no value changed', () => {
    const { economy, credit, society } = TOWN_DEFINITION_V0;
    const survival = aivilizationSurvivalTimePolicyDefaults;
    expect(economy.goods).toBe(V0_GOODS);
    expect(economy.productionEfficiency).toBe(
      aivilizationProductionPolicyDefaults.productionEfficiency,
    );
    expect(economy.externalTrade).toBe(aivilizationExternalTradePolicyDefaults);
    expect(credit.bank).toBe(aivilizationCreditPolicyDefaults);
    expect(society.occupations).toBe(V0_OCCUPATIONS);
    expect(society.physiology.maximum).toBe(aivilizationScenarioDefaults.maxPhysiology);
    expect(society.physiology.residentialCaps).toBe(aivilizationResidentialPhysiologyCaps);
    expect(society.survival).toEqual({
      sleepDeprivation: survival.sleepDeprivation,
      stochasticIllness: survival.stochasticIllness,
      residentialUpkeep: survival.residentialUpkeep,
      landValue: survival.landValue,
      physiologicalSafetyNet: survival.physiologicalSafetyNet,
    });
    expect(society.healthcare.treatmentCost).toBe(
      aivilizationHealthcarePolicyDefaults.seeDoctorTreatmentCost,
    );
    expect(society.education.investment).toBe(aivilizationEducationPolicyDefaults.studyInvestment);
    expect(society.education.system).toBe(aivilizationEducationSystemPolicyDefaults);
    expect(society.wage).toBe(aivilizationWagePolicyDefaults);
    expect(society.jobApplication).toBe(aivilizationJobApplicationPolicyDefaults);
    expect(society.tax).toBe(aivilizationTaxPolicyDefaults);
    expect(society.lifestyle).toBe(aivilizationLifestylePolicyDefaults);
    expect(society.housing.assignment).toBe(aivilizationResidentialAssignmentPolicyDefaults);
  });

  test('is frozen all the way down', () => {
    expect(Object.isFrozen(TOWN_DEFINITION_V0)).toBe(true);
    expect(Object.isFrozen(TOWN_DEFINITION_V0.enterprise.firms.solvency)).toBe(true);
    expect(Object.isFrozen(TOWN_DEFINITION_V0.society.publicBudget.allocations[0])).toBe(true);
  });

  test('a changed copy has another digest; a broken one is refused', () => {
    const copy = structuredClone(TOWN_DEFINITION_V0);
    expect(townDefinitionDigest(copy)).toBe(V0_DIGEST);
    const varied: TownDefinition = {
      ...copy,
      society: { ...copy.society, tax: { ...copy.society.tax, tradeTaxRate: 0.06 } },
    };
    expect(townDefinitionDigest(varied)).not.toBe(V0_DIGEST);
    expect(() => assertTownDefinition(varied)).not.toThrow();
    expect(() =>
      assertTownDefinition({
        ...copy,
        society: {
          ...copy.society,
          survival: {
            ...copy.society.survival,
            physiologicalSafetyNet: {
              ...copy.society.survival.physiologicalSafetyNet,
              essentialInventoryTargets: { Mooncake: 1 },
            },
          },
        },
      }),
    ).toThrow('invalid-town-definition:unknown-good:safety-net-basket:Mooncake');
  });
});
