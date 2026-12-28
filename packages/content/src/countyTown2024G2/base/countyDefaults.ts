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

/** Town-bank lending to firms: mayor's loan rate is the floor; spreads read ledger facts only. */
export const COUNTY_FIRM_CREDIT_TERMS: TownDefinition['credit']['firm'] = deepFreeze({
  maxLoanCents: 30_000_000,
  unsecuredMaxLoanCents: 8_000_000,
  maxOpenLoans: 3,
  maxLtvRatio: 0.7,
  termDays: 365,
  unsecuredSpreadDailyRate: 0.04 / 365,
  ltvSpreadSteps: [
    { maxLtv: 0.35, dailySpread: 0 },
    { maxLtv: 0.55, dailySpread: 0.012 / 365 },
    { maxLtv: 0.7, dailySpread: 0.025 / 365 },
  ],
  existingDebtSpreadSteps: [
    { minExistingDebtCents: 0, dailySpread: 0 },
    { minExistingDebtCents: 5_000_000, dailySpread: 0.012 / 365 },
    { minExistingDebtCents: 15_000_000, dailySpread: 0.025 / 365 },
  ],
  delinquentSpreadDailyRate: 0.05 / 365,
});

export const COUNTY_PUBLIC_BORROWING_TERMS: TownDefinition['credit']['publicBorrowing'] =
  deepFreeze({
    monthLengthMs: 30 * 86_400_000,
    maxTermMonths: 36,
    maxTownBankPrincipalCents: 30_000_000,
    superiorDailyInterestRate: 0.035 / 365,
    superiorMaxPrincipalCents: 80_000_000,
  });

export type CountyBaseDefaults = Pick<
  TownDefinition,
  'economy' | 'enterprise' | 'credit' | 'society' | 'features'
>;

export const COUNTY_BASE_DEFAULTS: CountyBaseDefaults = deepFreeze({
  economy: {
    goods: V0_GOODS,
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
  credit: {
    bank: aivilizationCreditPolicyDefaults,
    firm: COUNTY_FIRM_CREDIT_TERMS,
    publicBorrowing: COUNTY_PUBLIC_BORROWING_TERMS,
  },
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
  features: {
    townBulletin: aivilizationTownBulletinPolicyDefaults,
    socialMatters: aivilizationSocialMattersPolicyDefaults,
    townCollectiveAction: aivilizationCollectiveActionPolicyDefaults,
    townGovernance: aivilizationTownGovernancePolicyDefaults,
  },
});
