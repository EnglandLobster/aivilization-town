import type { TownDefinition } from '@aivilization/world';
import { V0_GOODS } from '../../commodities';
import { deepFreeze } from '../../deepFreeze';
import { V0_OCCUPATIONS } from '../../jobs';
import {
  aivilizationCollectiveActionPolicyDefaults,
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
  aivilizationTownBulletinPolicyDefaults,
  aivilizationTownGovernancePolicyDefaults,
  aivilizationSocialMattersPolicyDefaults,
  aivilizationWagePolicyDefaults,
} from '../../scenarios';

const survival = aivilizationSurvivalTimePolicyDefaults;

export type CountyBaseDefaults = Pick<
  TownDefinition,
  'economy' | 'enterprise' | 'credit' | 'society' | 'materials' | 'features'
>;

export const COUNTY_BASE_DEFAULTS: CountyBaseDefaults = deepFreeze({
  economy: {
    goods: V0_GOODS,
    productionEfficiency: aivilizationProductionPolicyDefaults.productionEfficiency,
    externalTrade: aivilizationExternalTradePolicyDefaults,
    externalMarket: {
      policyVersion: 'external-market-liquidity-v1',
      cadenceMs: 3_600_000,
      commodityReserveFloor: 25,
      commodityReserveCeiling: 100_000,
      currencyReserveFloor: 25_000,
      currencyReserveCeiling: 100_000_000,
      maxAdjustmentRatioPerCadence: 0.1,
    },
  },
  enterprise: {
    firms: {
      policyVersion: 'agent-enterprise-v3',
      minimumInitialCapital: 10_000,
      maximumInitialCapital: 100_000_000,
      maximumEmployees: 100,
      solvency: {
        evaluationCadenceMs: 3_600_000,
        minimumCashBalance: 100,
        gracePeriodMs: 21_600_000,
      },
      dividend: {
        paymentCadenceMs: 86_400_000,
        minimumCashReserve: 10_000,
        payoutRatio: 0.25,
      },
    },
  },
  credit: { bank: aivilizationCreditPolicyDefaults },
  society: {
    occupations: V0_OCCUPATIONS,
    physiology: {
      maximum: aivilizationScenarioDefaults.maxPhysiology,
      residentialCaps: aivilizationResidentialPhysiologyCaps,
      laborCost: { energyCostPerHour: 10, satietyCostPerHour: 10 },
      criticalThresholds: { energy: 1, health: 1 },
      sleepEnergyRecoveryPerSecond: 1,
    },
    survival: {
      sleepDeprivation: survival.sleepDeprivation,
      stochasticIllness: survival.stochasticIllness,
      residentialUpkeep: survival.residentialUpkeep,
      landValue: survival.landValue,
      physiologicalSafetyNet: survival.physiologicalSafetyNet,
    },
    healthcare: {
      healthRecoveryPerSecond: 1,
      treatmentCost: aivilizationHealthcarePolicyDefaults.seeDoctorTreatmentCost,
    },
    education: {
      investment: aivilizationEducationPolicyDefaults.studyInvestment,
      system: aivilizationEducationSystemPolicyDefaults,
    },
    wage: aivilizationWagePolicyDefaults,
    jobApplication: aivilizationJobApplicationPolicyDefaults,
    tax: aivilizationTaxPolicyDefaults,
    lifestyle: aivilizationLifestylePolicyDefaults,
    housing: {
      assignment: aivilizationResidentialAssignmentPolicyDefaults,
      upgrade: { maxResidentialTier: 6, currencyCostPerTargetTier: 10_000 },
    },
    publicBudget: {
      policyVersion: 'public-budget-v1',
      cadenceMs: 3_600_000,
      minimumTreasuryReserve: 10_000,
      allocations: [
        { service: 'education', amountPerCadence: 1000 },
        { service: 'healthcare', amountPerCadence: 1000 },
        { service: 'infrastructure', amountPerCadence: 1000 },
      ],
    },
    openLabor: { version: 'open-labor-v1', publicApplicationsPerCycle: 3 },
  },
  materials: {
    recipeTiming: { workMsPerRecipeSecond: 60_000, minimumWorkMs: 60_000 },
    processing: { minResidentialTier: 1 },
    sources: { rule: 'per-raw-recipe-per-settlement', initialQuantity: 100, capacity: 2 },
  },
  features: {
    townBulletin: aivilizationTownBulletinPolicyDefaults,
    socialMatters: aivilizationSocialMattersPolicyDefaults,
    townCollectiveAction: aivilizationCollectiveActionPolicyDefaults,
    townGovernance: aivilizationTownGovernancePolicyDefaults,
  },
});
