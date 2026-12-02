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
import { townLocations } from '../locations';
import { V0_RESIDENT_POPULATION } from '../residentInitialization';
import { TOWN_DISTRICT_ENDOWMENT, TOWN_DISTRICTS_POLICY } from '../townDistricts';
import { TOWN_DEFINITION_V0 } from './aivilizationV0';

/**
 * The v0 definition's digest. v0 is frozen, and every town without a recorded definition opens as
 * v0: a change to v0's content is a new definition with a new id. The digest moves only when a
 * refactoring step adds a part with today's values (step 6a added spatial, founding, materials and
 * premises: cd037ead… → 96a6c54f…); no town records v0's digest, so no town is affected.
 */
const V0_DIGEST = '96a6c54f8909b27b401bafaf02f0df46786372d89da21f9bd1e857ff0a87a253';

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
    const { spatial, founding } = TOWN_DEFINITION_V0;
    expect(spatial).toEqual({
      layout: 'replicated-districts',
      districts: TOWN_DISTRICTS_POLICY,
      template: townLocations,
    });
    expect(founding.endowment).toBe(TOWN_DISTRICT_ENDOWMENT);
    expect(founding.population).toBe(V0_RESIDENT_POPULATION);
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
