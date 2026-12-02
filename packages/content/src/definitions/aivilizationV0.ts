import type { TownDefinition } from '@aivilization/world';
import { V0_GOODS } from '../commodities';
import { deepFreeze } from '../deepFreeze';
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

const survival = aivilizationSurvivalTimePolicyDefaults;

/**
 * The v0 town (the AIvilization v0 paper's town), frozen: the existing content tables with no
 * value changed, plus the calibrations the worker used to hold as constants (labor and sleep
 * physiology, the incapacitation thresholds, treatment recovery, the residential upgrade price,
 * the enterprise terms, the outside market's reserve floors and the public budget). Every town
 * without a recorded definition is this one. Fixing or recalibrating any of it makes a new
 * definition with a new id; this one never changes (its digest is pinned).
 */
export const TOWN_DEFINITION_V0: TownDefinition = deepFreeze({
  version: 'town-definition-v1',
  id: 'aivilization-v0',
  economy: {
    goods: V0_GOODS,
    productionEfficiency: aivilizationProductionPolicyDefaults.productionEfficiency,
    externalTrade: aivilizationExternalTradePolicyDefaults,
    externalMarket: {
      policyVersion: 'external-market-liquidity-v1',
      cadenceMs: 3_600_000,
      commodityReserveFloor: 25,
      commodityReserveCeiling: 100_000,
      currencyReserveFloor: 250,
      currencyReserveCeiling: 1_000_000,
      maxAdjustmentRatioPerCadence: 0.1,
    },
  },
  enterprise: {
    firms: {
      policyVersion: 'agent-enterprise-v3',
      minimumInitialCapital: 100,
      maximumInitialCapital: 1_000_000,
      maximumEmployees: 100,
      solvency: {
        evaluationCadenceMs: 3_600_000,
        minimumCashBalance: 1,
        gracePeriodMs: 21_600_000,
      },
      dividend: {
        paymentCadenceMs: 86_400_000,
        minimumCashReserve: 100,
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
      upgrade: { maxResidentialTier: 6, currencyCostPerTargetTier: 100 },
    },
    publicBudget: {
      policyVersion: 'public-budget-v1',
      cadenceMs: 3_600_000,
      minimumTreasuryReserve: 100,
      allocations: [
        { service: 'education', amountPerCadence: 10 },
        { service: 'healthcare', amountPerCadence: 10 },
        { service: 'infrastructure', amountPerCadence: 10 },
      ],
    },
  },
});
