import type { TownDefinition } from '@aivilization/world';
import { V0_GOODS } from '../commodities';
import { deepFreeze } from '../deepFreeze';
import { V0_OCCUPATIONS } from '../jobs';
import { townLocations } from '../locations';
import { V0_RESIDENT_POPULATION } from '../residentInitialization';
import { TOWN_DISTRICT_ENDOWMENT, TOWN_DISTRICTS_POLICY } from '../townDistricts';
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
  aivilizationHousingConstructionPolicyDefaults,
  aivilizationOutMigrationPolicyDefaults,
  aivilizationRenewableResourcePolicyDefaults,
  aivilizationSocialMattersPolicyDefaults,
  aivilizationTownBulletinPolicyDefaults,
  aivilizationTownCalendarPolicyDefaults,
  aivilizationTownConditionsPolicyDefaults,
  aivilizationTownConflictPolicyDefaults,
  aivilizationTownDiscoursePolicyDefaults,
  aivilizationTownGovernancePolicyDefaults,
  aivilizationTownLifecyclePolicyDefaults,
  aivilizationTownServiceQualityPolicyDefaults,
  aivilizationTownWeatherPolicyDefaults,
  aivilizationTownWellbeingPolicyDefaults,
} from '../scenarios';

const survival = aivilizationSurvivalTimePolicyDefaults;
const DAY = 86_400_000;

/**
 * The v0 town (the AIvilization v0 paper's town), frozen: the existing content tables with no
 * value changed, plus the calibrations the worker used to hold as constants (labor and sleep
 * physiology, the incapacitation thresholds, treatment recovery, the residential upgrade price,
 * the enterprise terms, the outside market's reserve floors and the public budget), and its
 * founding: the district grid of the 7-place map, each district's endowment, the resident
 * generator, the materials and premises founding terms the worker used to hold; the founding
 * terms of its public institutions (offices, court, transit, parcels, public services and
 * employment), the outside trader's and open labor's calibration, and every experimental
 * feature's terms (the content tables the feature registry used to read). Every town
 * without a recorded definition is this one. Fixing or recalibrating any of it makes a new
 * definition with a new id; this one never changes (its digest is pinned).
 */
export const TOWN_DEFINITION_V0: TownDefinition = deepFreeze({
  version: 'town-definition-v1',
  money: 'money-cents-v1',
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
      currencyReserveFloor: 25_000,
      currencyReserveCeiling: 100_000_000,
      maxAdjustmentRatioPerCadence: 0.1,
    },
    // outside-market-trader-v1: the outside buys 25% below and sells 25% above spot, closes a
    // quarter of the gap to its reference reserves each day, prices a processed good at least 25%
    // above its inputs, and on one day in ten shifts one good by 30-50% for two to four days.
    outsideTrader: {
      version: 'outside-market-trader-v1',
      halfSpread: 0.25,
      intervalMs: DAY,
      dailyReversion: 0.25,
      valueAddedPremium: 0.25,
      shock: {
        dailyProbability: 0.1,
        minMagnitude: 0.3,
        maxMagnitude: 0.5,
        minDays: 2,
        maxDays: 4,
      },
      priceRecordLimit: 20,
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
    // open-labor-v1: the same 3 public job applications a day for everyone.
    openLabor: { version: 'open-labor-v1', publicApplicationsPerCycle: 3 },
  },
  spatial: {
    layout: 'replicated-districts',
    districts: TOWN_DISTRICTS_POLICY,
    template: townLocations,
  },
  founding: {
    endowment: TOWN_DISTRICT_ENDOWMENT,
    population: V0_RESIDENT_POPULATION,
  },
  materials: {
    // Legacy material ratios and costs; one recipe second is one simulated minute.
    recipeTiming: { workMsPerRecipeSecond: 60_000, minimumWorkMs: 60_000 },
    processing: { minResidentialTier: 1 },
    // Explicit coarse initial resource area in each district's production place.
    sources: { rule: 'per-raw-recipe-per-settlement', initialQuantity: 100, capacity: 2 },
  },
  premises: {
    policy: {
      maxSites: 1000,
      maxProjects: 5000,
      maxProjectsPerController: 100,
      maxFloorArea: 2000,
      maxWorkers: 30,
      maxReservations: 20,
      maxShiftMs: 8 * 3600000,
      settlementIntervalMs: 60000,
      areaPerOccupant: 4,
      maxStoragePerArea: 100,
      baseMaterialsPerArea: { Wood: 1 },
      fixtureMaterials: {
        workstations: { 'Iron Ingot': 1 },
        careStations: { 'Iron Ingot': 1, 'Copper Ingot': 1 },
        teachingStations: { Book: 1 },
        storageUnits: { Wood: 0.01 },
      },
      workMsPerArea: 60000,
      fixtureWorkMs: {
        workstations: 60000,
        careStations: 120000,
        teachingStations: 60000,
        storageUnits: 100,
      },
      energyPerWorkHour: 10,
      satietyPerWorkHour: 5,
      maintenanceFraction: 0.25,
      refitFraction: 0.1,
      demolitionWorkFraction: 0.5,
      salvageFraction: 0.5,
      wearIntervalMs: 86400000,
      wearPerInterval: 1,
    },
    // Each district's open land: one site at its square and one at its production place.
    sites: { placeKinds: ['production', 'social'], usableFloorArea: 400, accessTravelMs: 60000 },
    // town-facilities-v1, sized against a district's 40 residents and each place's room capacity:
    // the clinic (room for 20) has 5 care stations, one per 8 residents; the school (40) has 20
    // teaching stations, one per 2; the workshop (45) has 15 processing workstations, one per 2.7,
    // beside its 16 gathering slots. A district grown toward 100 has to build more.
    facilities: [
      { placeKind: 'healthcare', careStations: 5, teachingStations: 0, workstations: 0 },
      { placeKind: 'education', careStations: 0, teachingStations: 20, workstations: 0 },
      { placeKind: 'production', careStations: 0, teachingStations: 0, workstations: 15 },
    ],
  },
  institutions: {
    // public-offices-v1: three seats, so a small town is not all officials, and a judge with the
    // court. Terms of three simulated days; salaries per simulated day, modest beside a 3,000
    // treasury (70 a day for the three, about what one public job pays); the judge as the treasurer
    // and the bank governor. Each office lists every action it may hold: the mayor's levers over
    // immigration, relief, transit, services, parcels and the court exist only in towns that have
    // them, and the judge's seat only with a court.
    offices: [
      {
        id: 'mayor',
        title: '镇长 (mayor)',
        actions: [
          'set-budget',
          'pay',
          'set-employment',
          'control-resource',
          'set-immigration',
          'set-relief',
          'set-transit',
          'set-services',
          'set-logistics',
          'set-courts',
        ],
        termMs: 3 * DAY,
        salaryPerDay: 3000,
      },
      {
        id: 'treasurer',
        title: '财政官 (treasurer)',
        actions: ['set-tax', 'set-subsidy', 'set-housing'],
        termMs: 3 * DAY,
        salaryPerDay: 2000,
      },
      {
        id: 'bank-governor',
        title: '银行行长 (bank governor)',
        actions: ['set-bank'],
        termMs: 3 * DAY,
        salaryPerDay: 2000,
      },
      {
        id: 'judge',
        title: '法官 (judge)',
        actions: ['rule-case'],
        termMs: 3 * DAY,
        salaryPerDay: 2000,
      },
    ],
    // town-courts-v1: a fee of 10 is half a day of a judge's salary, enough that filing is a choice
    // and small enough not to bar anyone; 200 is the scale of a sizeable order between residents;
    // three days is one judge's term, so a case filed while the seat is vacant is still open when
    // the next judge sits; 20 open cases is ample for a small town and residents raise it as it grows.
    courts: {
      filingFee: 1000,
      maxOrderedPayment: 20_000,
      pendingLimitMs: 3 * DAY,
      docketCapacity: 20,
    },
    // town-transit-v1: a departure an hour from every stop, 8 seats, two and a half times walking
    // speed, a fare of 5 and an operating cost of 10 a departure (the floor for 8 seats at 2.5x;
    // about an hour of a public job's pay).
    transit: { fare: 500, headwayMinutes: 60, seats: 8, speedFactor: 2.5, costPerDeparture: 1000 },
    // town-logistics-v1: against a public wage of about 30 an hour and goods of about 10 a unit, a
    // parcel of 5 units across a district (14 minutes) costs 3.7 standard or 9.6 express, well below
    // the time a round trip on foot costs; capacity per district; parcels wait three days.
    logistics: {
      standard: {
        baseFee: 200,
        feePerMinute: 5,
        feePerUnit: 20,
        speedFactor: 3,
        dailyCapacityUnitsPerSettlement: 200,
      },
      express: {
        baseFee: 500,
        feePerMinute: 15,
        feePerUnit: 50,
        speedFactor: 1,
        dailyCapacityUnitsPerSettlement: 50,
      },
      holdingMs: 3 * DAY,
    },
    // public-services-v1: no public share of care (there was none); 10 care admissions per hour
    // per district (a quarter of a full district's 40 residents), a real limit that rarely binds.
    publicServices: { care: { publicShare: 0, capacityPerSettlementHour: 10 } },
    // Public recruitment opens the recruitment cycle's places per occupation in every district.
    publicEmployment: { recruitmentCapacity: 'per-settlement' },
  },
  // The experimental features' terms: the content tables the feature registry read.
  features: {
    townWeather: aivilizationTownWeatherPolicyDefaults,
    townConditions: aivilizationTownConditionsPolicyDefaults,
    townBulletin: aivilizationTownBulletinPolicyDefaults,
    socialMatters: aivilizationSocialMattersPolicyDefaults,
    townConflict: aivilizationTownConflictPolicyDefaults,
    townWellbeing: aivilizationTownWellbeingPolicyDefaults,
    townCalendar: aivilizationTownCalendarPolicyDefaults,
    townLifecycle: aivilizationTownLifecyclePolicyDefaults,
    townDiscourse: aivilizationTownDiscoursePolicyDefaults,
    townCollectiveAction: aivilizationCollectiveActionPolicyDefaults,
    townMigration: aivilizationOutMigrationPolicyDefaults,
    townServiceQuality: aivilizationTownServiceQualityPolicyDefaults,
    townGovernance: aivilizationTownGovernancePolicyDefaults,
    townSurvivalPressure: survival.starvation,
    townCarryingCapacity: aivilizationRenewableResourcePolicyDefaults,
    townConstruction: aivilizationHousingConstructionPolicyDefaults,
  },
});
