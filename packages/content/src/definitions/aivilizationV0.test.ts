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
  aivilizationCollectiveActionPolicyDefaults,
  aivilizationSocialMattersPolicyDefaults,
  aivilizationTownBulletinPolicyDefaults,
  aivilizationTownGovernancePolicyDefaults,
  aivilizationTownWeatherPolicyDefaults,
} from '../scenarios';
import { townLocations } from '../locations';
import { V0_RESIDENT_POPULATION } from '../residentInitialization';
import { TOWN_DISTRICT_ENDOWMENT, TOWN_DISTRICTS_POLICY } from '../townDistricts';
import { TOWN_DEFINITION_V0 } from './aivilizationV0';

/**
 * The v0 definition's digest. v0 is frozen, and every town without a recorded definition opens as
 * v0: a change to v0's content is a new definition with a new id. The digest moves only when a
 * refactoring step adds a part with today's values (step 6a added spatial, founding, materials and
 * premises: cd037ead… → 96a6c54f…; step 6b added institutions and features, and the optional
 * outside-trader and open-labor terms: 96a6c54f… → 8803aedc…; money-cents-v1 records every amount
 * in cents and adds the `money` contract: 8803aedc… → f4865618…); no town records v0's digest, so
 * no town is affected.
 */
const V0_DIGEST = 'f486561866694f9e8eb6f6f4408e4b306c8f63119f4a276ed437bf466ad883e8';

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
    // Step 6b: every experimental feature's terms are the content table the registry read.
    const { features } = TOWN_DEFINITION_V0;
    expect(features.townWeather).toBe(aivilizationTownWeatherPolicyDefaults);
    expect(features.townGovernance).toBe(aivilizationTownGovernancePolicyDefaults);
    expect(features.townBulletin).toBe(aivilizationTownBulletinPolicyDefaults);
    expect(features.socialMatters).toBe(aivilizationSocialMattersPolicyDefaults);
    expect(features.townCollectiveAction).toBe(aivilizationCollectiveActionPolicyDefaults);
    expect(features.townSurvivalPressure).toBe(survival.starvation);
    expect(Object.keys(features)).toHaveLength(16);
  });

  test('holds the institutions and market regimes a v0 town can found, with the values code held', () => {
    const { institutions, economy, society } = TOWN_DEFINITION_V0;
    expect(institutions.offices!.map((o) => [o.id, o.salaryPerDay])).toEqual([
      ['mayor', 3_000],
      ['treasurer', 2_000],
      ['bank-governor', 2_000],
      ['judge', 2_000],
    ]);
    expect(institutions.courts).toEqual({
      filingFee: 1_000,
      maxOrderedPayment: 20_000,
      pendingLimitMs: 3 * 86_400_000,
      docketCapacity: 20,
    });
    expect(institutions.transit).toEqual({
      fare: 500,
      headwayMinutes: 60,
      seats: 8,
      speedFactor: 2.5,
      costPerDeparture: 1_000,
    });
    expect(institutions.logistics!.standard.dailyCapacityUnitsPerSettlement).toBe(200);
    expect(institutions.logistics!.express.dailyCapacityUnitsPerSettlement).toBe(50);
    expect(institutions.publicServices).toEqual({
      care: { publicShare: 0, capacityPerSettlementHour: 10 },
    });
    expect(institutions.publicEmployment).toEqual({ recruitmentCapacity: 'per-settlement' });
    expect(economy.outsideTrader!.halfSpread).toBe(0.25);
    expect(society.openLabor).toEqual({ version: 'open-labor-v1', publicApplicationsPerCycle: 3 });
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
