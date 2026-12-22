import { type StatedRefusal } from '@aivilization/sim-core';
import type {
  ResidentOutworkArrivedHomePayload,
  ResidentOutworkArrivedOutsidePayload,
  ResidentOutworkDepartedPayload,
  ResidentOutworkHomeLeaveStartedPayload,
  ResidentOutworkReturnedPayload,
  ResidentOutworkReturnedToWorkPayload,
  ResidentOutworkReturnStartedPayload,
  ResidentOutworkReturnToWorkStartedPayload,
  ResidentOutworkStayedHomePayload,
  ResidentOutworkWageSettledPayload,
} from './outwork';
import type { StandingCropMaturedPayload, StandingCropSpoiledPayload } from './standingCrops';
import type { StateOwnedSubsidySettledPayload } from './stateOwned';
import type { PublicInfraUpgradedPayload } from './publicInfra';
import type { MarketStallOpenedPayload, MarketCrowdRecord } from './marketCalendar';
import type { PublicOfficeAppointedPayload } from './publicAppointments';
import type { EnterpriseOwnership, EnterpriseProductionLine } from '@aivilization/enterprise';
import type { PublicBankChanged } from '@aivilization/credit';
import type {
  PublicOfficesSettledPayload,
  ResidentImmigrationLimitsChanged,
} from './publicOffices';
import type { PublicPaymentCommit } from './publicPayment';
import type { PublicReliefSettledPayload } from './publicRelief';
import type {
  LogisticsTermsChanged,
  PublicReliefChanged,
  PublicServicesChanged,
  PublicTransitChanged,
} from '@aivilization/society';
import type {
  PublicTransitRideBookedPayload,
  PublicTransitRideCancelledPayload,
  PublicTransitSettledPayload,
} from './publicTransit';
import type { PublicCareChargedPayload } from './publicServices';
import type { ResidentLogisticsPayload } from './residentLogistics';
import type {
  CourtRulingCommit,
  PublicCourtsSettledPayload,
  ResidentCourtPayload,
} from './publicCourts';
import type { CourtTermsChanged } from '@aivilization/governance';
import type { AgreementSettlementPayload } from './agreementSettlement';
import type { ClinicFeeChargedPayload } from './clinicCare';
import type { ResidentDepartureActivitySource } from './residentDepartureActivitySource';
import type { ResidentAdmissionEnabledPayload } from './residentAdmission';
import type { ResidentEstateCreditPayload } from './residentEstateCredit';
import type { ResidentSuccessionPayload } from './residentSuccession';
import type { ResidentExitCapture } from './residentExitCapture';
import type { PhysicalHousingRestPolicy, PhysicalHousingRestEvidence } from '@aivilization/society';
import type { ResidentMoodState } from '@aivilization/society';
import type { OpenLaborPolicy } from '@aivilization/society';
import type { ResourcePrincipalPolicy, PrincipalControlChanged } from '@aivilization/authority';
import type { HousingOccupancyState, HousingVacated } from '@aivilization/society';
import type { PublicHousingState, PublicHousingChanged } from '@aivilization/society';
import type { HousingChoiceState, HousingStandardChoice } from '@aivilization/society';
import type { ResidentImmigrationPolicy, ResidentVitalityPolicy } from '@aivilization/society';
import type { ResidentEstateSettledPayload } from './residentEstate';
import type {
  ResidentArrivalsEvaluatedPayload,
  ResidentArrivedPayload,
} from './residentImmigration';
import type {
  OutsideMarketSettledPayload,
  OutsideSpreadCharge,
  OutsideTraderEnabledPayload,
} from './outsideTrader';
import type { TownSafeguardsEnabledPayload } from './townSafeguards';
import type { ResidentOrdersAutoConfirmedPayload } from './residentCommerce';
import type {
  EnterpriseControlEvent,
  EnterpriseManagementAuthority,
  EnterpriseCapitalDistribution,
} from '@aivilization/enterprise';
import type { PublicEmploymentState, PublicEmploymentChanged } from '@aivilization/society';
import type { PublicLaborConfiguration, PublicLaborCommittedPayload } from './publicLaborModel';
import type { ResidentTimeSettledPayload } from './residentTimeSettlement';
import type { EducationAuthorityEnabledPayload } from './educationAuthority';
import type { QualificationOrigin } from '@aivilization/society';
import type { ResidentExtractionPayload } from './residentExtraction';
import type { ResidentStudyConfiguration, ResidentStudyPayload } from './residentStudyModel';
import type { ResidentLaborEnabledPayload, ResidentLaborPayload } from './residentLaborModel';
import type {
  ProductiveEmploymentState,
  ProductiveWagePaidPayload,
} from './productiveEmploymentModel';
import type { ResidentRestEvent, ResidentRestPolicy } from '@aivilization/society';
import type { ResidentPremisesPayload } from './residentPremises';
import type { PremisesFacilityUsePaidPayload } from './townFacilities';
import type { ResidentMaterialsPayload } from './residentMaterials';
import type { ResidentCommonAccountsPayload } from './residentCommonAccounts';
import type { LaborPayPolicy } from '@aivilization/society';
import type { ResidentCommercePayload } from './residentCommerce';
import type {
  AccountingTransaction,
  AmmPool,
  Inventory,
  InventoryQuantityResolution,
} from '@aivilization/economy';
import type { BankState } from '@aivilization/credit';
import type { ShortTermMemoryRecord } from '@aivilization/memory';
import type {
  AgentId,
  CommandSource,
  ConversationId,
  CoreCommandType,
  EventEnvelope,
  HumanCommandAttribution,
  LoanId,
  LocationId,
  SimulationClock,
} from '@aivilization/sim-core';
import type {
  EducationExamResolutionReason,
  EducationExamResolutionStatus,
  EducationExamTargetLevel,
  EducationLevel,
  EducationTrack,
  PhysiologicalState,
  PhysiologicalAxis,
  PhysiologicalDistressState,
  RecruitmentApplicationResolutionStatus,
  RecruitmentResolutionReason,
  SocialRelationState,
  GovernanceChangeAuthority,
  GovernanceChangeRejectionReason,
  GovernedSubsidyPolicy,
  PublicBudgetPolicy,
  TaxPolicy,
} from '@aivilization/society';
import type { TownWeatherKind } from './weather';
import type { TownBulletin } from './bulletin';
import type { WorldSocialMatterState } from './matters';
import type { WorldPetitionState } from './petition';
import type { ConflictGrievance, WorldConflictRecord } from './conflict';
import type { W1EventPayloadByType } from './w1Events';
import type { W2AEventPayloadByType } from './w2aEvents';
import type { W2BEventPayloadByType } from './w2bEvents';
import type { W2BCommerceEventPayloadByType } from './w2bCommerceEvents';
import type { LeisureEventPayloadByType } from './leisureEvents';
import type { W3EventPayloadByType } from './w3Events';
import type { IndustryEventPayloadByType } from './industryEvents';
import type { ServiceEventPayloadByType } from './serviceEvents';
import type { DemandCallEventPayloadByType } from './demandCallEvents';
import type { FactoryEventPayloadByType } from './industryFactoryEvents';
import type { OnlineTradeEventPayloadByType } from './onlineTrade';
import type { W4EventPayloadByType } from './w4Events';
import type { InterTownEventPayloadByType } from './interTownEvents';

export const RUNTIME_AGENT_REGISTRATION_POLICY_VERSION = 'runtime-agent-registration-v3';
export const RUNTIME_AGENT_REGISTRATION_MAX_POPULATION = 100_000;
/** Initial cash balance for runtime-registered and in-migrating agents (whole cents: 100 元). */
export const RUNTIME_AGENT_REGISTRATION_INITIAL_BALANCE = 10_000;
export const RUNTIME_AGENT_REGISTRATION_INITIAL_RESIDENTIAL_TIER = 1;
export const RUNTIME_AGENT_REGISTRATION_INITIAL_PHYSIOLOGY = {
  energy: 100,
  satiety: 100,
  health: 100,
} as const;

export type RuntimeAgentCreatorIdentityRule =
  | 'unverified-attribution-label'
  | 'authenticated-principal-subject';

export function createRuntimeAgentRegistrationPolicyManifest(
  input: {
    readonly creatorIdentityRule?: RuntimeAgentCreatorIdentityRule;
    readonly maxAgentsPerCreator?: number;
  } = {},
) {
  if (
    input.maxAgentsPerCreator !== undefined &&
    (!Number.isInteger(input.maxAgentsPerCreator) || input.maxAgentsPerCreator < 1)
  ) {
    throw new Error('maxAgentsPerCreator must be a positive integer');
  }
  return {
    policyVersion: RUNTIME_AGENT_REGISTRATION_POLICY_VERSION,
    identity: {
      allocation: 'caller-selected-validated-id',
      maximumLength: 128,
      allowedPattern: '^[A-Za-z0-9][A-Za-z0-9._:-]*$',
      duplicateRule: 'reject-with-authoritative-world-event',
    },
    maximumPopulationPerPartition: RUNTIME_AGENT_REGISTRATION_MAX_POPULATION,
    maximumAgentsPerCreator: input.maxAgentsPerCreator ?? null,
    creatorQuotaAuthority: 'world-command-replay',
    initialState: {
      locationId: null,
      physiology: { ...RUNTIME_AGENT_REGISTRATION_INITIAL_PHYSIOLOGY },
      educationScore: 0,
      balance: RUNTIME_AGENT_REGISTRATION_INITIAL_BALANCE,
      residentialTier: RUNTIME_AGENT_REGISTRATION_INITIAL_RESIDENTIAL_TIER,
      job: null,
      inventory: {},
    },
    moneySupplyRule: 'increase-by-initial-agent-balance',
    provenanceRule: 'manifest-seeded-versus-post-bootstrap-command',
    creatorIdentityRule: input.creatorIdentityRule ?? 'unverified-attribution-label',
  } as const;
}

export type AgentRegisteredPayload = {
  readonly registrationId: string;
  readonly policyVersion:
    | 'runtime-agent-registration-v1'
    | 'runtime-agent-registration-v2'
    | typeof RUNTIME_AGENT_REGISTRATION_POLICY_VERSION;
  readonly creatorId: string;
  readonly source: CommandSource;
  readonly displayName: string;
  readonly agentId: AgentId;
  readonly initialState: {
    readonly locationId: null;
    /** Durable home assignment; absent on registrations recorded before residence-v1. */
    readonly residenceLocationId?: LocationId | null;
    readonly physiology: PhysiologicalState;
    readonly educationScore: number;
    readonly educationLevel?: EducationLevel;
    readonly qualificationOrigin?: QualificationOrigin;
    readonly balance: number;
    readonly residentialTier: number;
    readonly job: null;
    readonly inventory: Inventory;
  };
  readonly moneySupplyDelta: number;
  /** Present only when the simulation-wide migration cadence admitted this Agent. */
  readonly migrationArrival?: {
    readonly migrationPolicyVersion: string;
    readonly settledAt: number;
    readonly populationBefore: number;
    readonly residentialCapacity: number;
    readonly openJobSlots: number;
    readonly averageWellbeing: number;
    readonly housingVacancies: number;
    readonly demandScore: number;
    /** Concrete vacancy selected by residence-v1 for this arrival. */
    readonly residenceLocationId?: LocationId;
    readonly occupiedResidentialCapacity?: number;
    readonly residentialAssignmentPolicyVersion?: string;
  };
  readonly humanAttribution?: HumanCommandAttribution;
};

export type AgentRegistrationRejectedPayload = {
  readonly registrationId: string;
  readonly policyVersion:
    | 'runtime-agent-registration-v1'
    | 'runtime-agent-registration-v2'
    | typeof RUNTIME_AGENT_REGISTRATION_POLICY_VERSION;
  readonly creatorId: string;
  readonly source: CommandSource;
  readonly displayName: string;
  readonly agentId: AgentId;
  readonly reason:
    | 'agent-id-already-exists'
    | 'population-capacity-reached'
    | 'agent-id-permanently-reserved'
    | 'resident-exit-capacity-unreserved'
    | 'creator-agent-quota-reached'
    | 'invalid-registration-payload';
  readonly detail?: string;
  readonly humanAttribution?: HumanCommandAttribution;
};

export type InventoryChangedPayload = {
  readonly quantityResolution?: InventoryQuantityResolution;
  readonly agentId: AgentId;
  readonly itemName: string;
  readonly delta: number;
  readonly reason: string;
};

export type CommodityConsumedPayload = {
  readonly quantityResolution?: InventoryQuantityResolution;
  readonly agentId: AgentId;
  readonly commodityName: string;
  readonly quantity: number;
  readonly utilityPoints: number;
  readonly kind: 'consumable' | 'durable';
  readonly durableLotId?: string;
  readonly expiresAt?: number;
  readonly policyVersion: string;
};

export type DurableGoodExpiredPayload = {
  readonly agentId: AgentId;
  readonly lotId: string;
  readonly commodityName: string;
  readonly quantity: number;
  readonly expiredAt: number;
};

export type PhysiologyChangedPayload = {
  readonly agentId: AgentId;
  readonly previous: PhysiologicalState;
  readonly next: PhysiologicalState;
  readonly reason: string;
  readonly elapsed?: {
    readonly policyVersion: 'resident-elapsed-physiology-v1';
    readonly from: number;
    readonly until: number;
    readonly lowEnergyMs: number;
    readonly physicalHousing?: PhysicalHousingRestEvidence;
    readonly restSessionId?: string;
    readonly laborSessionId?: string;
  };
};

export type PhysiologicalDistressChangedPayload =
  | {
      readonly agentId: AgentId;
      readonly status: 'active';
      readonly state: PhysiologicalDistressState;
      readonly evaluatedAt: number;
      readonly reason: 'started' | 'updated';
    }
  | {
      readonly agentId: AgentId;
      readonly status: 'cleared';
      readonly previousState: PhysiologicalDistressState;
      readonly evaluatedAt: number;
      readonly reason: 'recovered';
    };

export type SafetyNetGrantedPayload = {
  readonly agentId: AgentId;
  readonly policyVersion: string;
  readonly grantedAt: number;
  readonly distressDurationMs: number;
  readonly lowAxes: readonly PhysiologicalAxis[];
  readonly inventory: Inventory;
  readonly reason: 'persistent-physiological-distress';
};

/**
 * Durable per-agent wellbeing scalar settled during time advancement
 * (town-wellbeing). `previous`/`next` carry the durable value before/after
 * this step, `target` the clamped instantaneous target the value converges
 * toward; replaying the event restores `next` verbatim, so no recomputation
 * ever happens in the projection.
 */
export type WellbeingChangedPayload = {
  readonly agentId: AgentId;
  readonly previous: number;
  readonly next: number;
  readonly target: number;
  /**
   * Signed per-factor contributions that produced `target`, recorded for
   * observability. Optional so legacy consumers can ignore it; never read by
   * the projection.
   */
  readonly factorContributions?: Readonly<Record<string, number>>;
  readonly policyVersion: string;
  readonly settledAt: number;
  readonly reason: 'time-settlement';
};

/**
 * resident-mood-v1: the resident's own two private dimensions settle beside the body's physiology.
 * `previous`/`next` are the durable values before/after this step; replay restores `next` verbatim.
 * `recentLaborMs` and `laborBuckets` are the actual work window behind the overwork factor, kept
 * with the event so the next advance (and every replay) sees the same workload.
 */
export type MoodChangedPayload = {
  readonly agentId: AgentId;
  readonly previous: ResidentMoodState;
  readonly next: ResidentMoodState;
  readonly target: ResidentMoodState;
  /** Signed per-factor contributions for the owner's own observability; never read back. */
  readonly factorContributions?: {
    readonly mood: Readonly<Record<string, number>>;
    readonly stress: Readonly<Record<string, number>>;
  };
  readonly recentLaborMs: number;
  readonly laborBuckets: readonly { readonly at: number; readonly laborMs: number }[];
  /** Last instant the dimensions/risk were evaluated; unchanged by a labour-bucket flush. */
  readonly moodSettledAt: number;
  readonly policyVersion: string;
  readonly settledAt: number;
  readonly reason: 'time-settlement';
};

/** resident-mood-v1: a running illness is a body fact, ended by recovery or by treatment. */
export type ResidentIllnessState = {
  readonly id: string;
  readonly startedAt: number;
  readonly trigger: 'overwork' | 'stress';
  /** 0..1; fixed when the illness starts (recorded, never recomputed). */
  readonly severity: number;
  /** Health lost per simulated second while ill. */
  readonly healthDecayPerSecond: number;
  /** Natural recovery instant unless a doctor ends the illness first. */
  readonly recoverAtMs: number;
};

export type ResidentIllnessChangedPayload =
  | {
      readonly agentId: AgentId;
      readonly status: 'started';
      readonly illness: ResidentIllnessState;
      readonly policyVersion: string;
      readonly settledAt: number;
      readonly reason: 'onset';
    }
  | {
      readonly agentId: AgentId;
      readonly status: 'ended';
      readonly previous: ResidentIllnessState;
      readonly policyVersion: string;
      readonly settledAt: number;
      readonly reason: 'recovered' | 'treated';
    };

/** resident-mood-v1: the actual last meal, so diet quality is a recorded fact, not a guess. */
export type ResidentMealRecordedPayload = {
  readonly agentId: AgentId;
  readonly commodityName: string;
  readonly quantity: number;
  readonly satietyPerUnit: number;
  readonly dietTier: number;
  readonly at: number;
  readonly policyVersion: string;
};

export type EducationChangedPayload = {
  readonly agentId: AgentId;
  readonly previousEducationScore: number;
  readonly nextEducationScore: number;
  readonly reason: string;
};

export type EducationInvestmentPaidPayload = {
  readonly agentId: AgentId;
  readonly durationSeconds: number;
  readonly currencyCost: number;
  readonly previousBalance: number;
  readonly nextBalance: number;
  readonly consumedInventory: Inventory;
  readonly reason: string;
};

/**
 * An agent advanced one discrete education level. Under education-system-v2
 * both automatic promotion inside the compulsory stage (0→1, 1→2) and admitted
 * exam resolutions (中考/高考/考研放榜) settle this event; `track` is carried
 * only when the transition also assigns a track (admitted 中考 exam
 * resolutions) and is always absent on automatic promotions.
 */
export type EducationLevelChangedPayload = {
  readonly agentId: AgentId;
  readonly previousLevel: EducationLevel;
  readonly nextLevel: EducationLevel;
  readonly track?: EducationTrack;
  readonly reason: string;
};

/**
 * Tuition settlement for one study session at a compulsory education level.
 * `coveredAmount` is paid by the public treasury (transfer treasury → public
 * education service; moneySupply unchanged, same treatment as PublicBudgetSpent);
 * `selfPaidAmount` is charged from the agent's balance and leaves circulation
 * (burn, same treatment as the legacy EducationInvestmentPaid).
 */
export type EducationCompulsoryFeeCoveredPayload = {
  readonly agentId: AgentId;
  readonly level: EducationLevel;
  readonly durationSeconds: number;
  readonly coveredAmount: number;
  readonly selfPaidAmount: number;
  readonly reason: string;
};

/**
 * One exam application (中考/高考/考研) parked until the next exam-cycle
 * release. The score is snapshotted at submission so the ranking replays
 * exactly even if the agent keeps studying afterwards.
 */
export type EducationExamApplicationSubmittedPayload = {
  readonly applicationId: string;
  readonly cycleNumber: number;
  readonly agentId: AgentId;
  readonly targetLevel: EducationExamTargetLevel;
  readonly educationScore: number;
  /**
   * Ranking-score snapshot (educationScore + submission-time bonuses, e.g.
   * the town-wellbeing exam bonus). Optional so pre-wellbeing submissions
   * replay unchanged; the cycle ranks on it when present.
   */
  readonly effectiveEducationScore?: number;
};

/**
 * 放榜 resolution of one exam application. `track` is carried only on admitted
 * 中考 (target level 3) resolutions; `cutoffScore` is the level group's lowest
 * admitted score (absent when the group admitted nobody).
 */
export type EducationExamResolvedPayload = {
  readonly applicationId: string;
  readonly cycleNumber: number;
  readonly agentId: AgentId;
  readonly targetLevel: EducationExamTargetLevel;
  readonly status: EducationExamResolutionStatus;
  readonly track?: EducationTrack;
  readonly cutoffScore?: number;
  readonly reason: EducationExamResolutionReason;
};

/**
 * Cycle-level exam summary recorded after every resolution of the cycle, so
 * read models can expose per-level admission rates and cutoffs without
 * re-deriving them from individual resolutions.
 */
export type EducationExamCycleCompletedPayload = {
  readonly cycleNumber: number;
  readonly cycleStartedAt: number;
  readonly cycleEndedAt: number;
  readonly policyVersion: string;
  readonly applicationCount: number;
  readonly admittedCount: number;
  readonly rejectedCount: number;
  readonly applicationsByLevel: Readonly<Record<string, number>>;
  readonly admittedByLevel: Readonly<Record<string, number>>;
  readonly cutoffScoresByLevel: Readonly<Record<string, number>>;
};

export const LEGACY_EXCLUSIVE_AGENT_ACTIVITY_TIME_POLICY_VERSION =
  'exclusive-agent-activity-time-v1';
export const EXCLUSIVE_AGENT_ACTIVITY_TIME_POLICY_VERSION = 'exclusive-agent-activity-time-v2';
/**
 * Whether a recorded duration in seconds names exactly `ms` milliseconds. Seconds are written as
 * `ms / 1000`, which does not always multiply back (1001 ms is 1.001 s, and 1.001 * 1000 is
 * 1000.9999999999999), so the comparison is in whole milliseconds.
 */
export function activityDurationMatches(seconds: number, ms: number): boolean {
  return Number.isFinite(seconds) && Math.round(seconds * 1000) === ms;
}
export const RESIDENT_ACTIVITY_PROGRESS_VERSION = 'resident-activity-progress-v1';

export type AgentActivityKind =
  | 'participation'
  | 'travel'
  | 'education'
  | 'labor'
  | 'production'
  | 'trade'
  | 'sleep'
  | 'healthcare';

export type AgentActivityTimeCommittedPayload = {
  readonly agentId: AgentId;
  readonly activity: AgentActivityKind;
  readonly commandType: CoreCommandType;
  readonly policyVersion:
    | typeof LEGACY_EXCLUSIVE_AGENT_ACTIVITY_TIME_POLICY_VERSION
    | typeof EXCLUSIVE_AGENT_ACTIVITY_TIME_POLICY_VERSION
    | typeof RESIDENT_ACTIVITY_PROGRESS_VERSION;
  readonly settlementTiming:
    | 'effects-at-commit'
    | 'effects-at-completion'
    | 'effects-during-activity';
  readonly startedAt: number;
  readonly durationSeconds: number;
  readonly availableAt: number;
};

export type ResidentParticipationEndedPayload = {
  readonly policyVersion: 'resident-participation-end-v1';
  readonly agentId: AgentId;
  readonly startedAt: number;
  readonly previousAvailableAt: number;
  readonly endedAt: number;
  readonly durationSeconds: number;
};

export type WagePaidPayload = {
  readonly laborPayPolicy?: LaborPayPolicy;
  readonly laborSeconds?: number;
  readonly agentId: AgentId;
  readonly occupationName: string;
  readonly amount: number;
  /**
   * Funding source of the wage. 'mint' (or omitted, for legacy events) means the
   * authority minted the wage and moneySupply increases; 'employer' means an
   * enterprise account paid (transfer, supply unchanged); 'treasury' means the
   * public treasury paid (transfer, supply unchanged).
   */
  readonly fundingSource?: 'mint' | 'employer' | 'treasury';
  readonly enterpriseId?: string;
};

export type EnterpriseFoundedPayload = {
  readonly enterpriseId: string;
  readonly name: string;
  readonly ownerAgentId: AgentId;
  readonly occupationName: string;
  readonly initialCapital: number;
  readonly ownerPreviousBalance: number;
  readonly ownerNextBalance: number;
  readonly maxEmployees: number;
  readonly policyVersion: string;
  /** Its place of business and trade; absent on firms founded before they were recorded. */
  readonly placeId?: string;
  readonly industryTag?: string;
  /** The line it opens with; absent: none yet. */
  readonly productionRecipeId?: string;
  /** Ownership class; absent means `'private'`. */
  readonly ownership?: EnterpriseOwnership;
};

export type EnterpriseMemberJoinedPayload = {
  readonly enterpriseId: string;
  readonly agentId: AgentId;
  readonly occupationName: string;
  readonly previousJob: string | null;
  /**
   * Contracted wage copied from the enterprise job posting at join time.
   * Absent on legacy events; payroll falls back to the world wage regime.
   */
  readonly wageOffer?: number;
};

export type EnterpriseJobPostingUpdatedPayload = {
  readonly managementAuthority?: EnterpriseManagementAuthority;
  readonly enterpriseId: string;
  readonly ownerAgentId: AgentId;
  readonly wageOffer: number;
  readonly openSlots: number;
};

/**
 * passers-by-v1: at a meal time, people passing through bought portions from the town's counters;
 * the money came from outside the town, the portions left with them.
 */
export type PassersByServedPayload = {
  /** The meal time served (a town instant); every meal time up to it is served. */
  readonly at: number;
  readonly servings: readonly {
    readonly offerId: string;
    readonly offerRevision: number;
    readonly commodity: string;
    readonly quantity: number;
    readonly unitPrice: number;
    readonly amount: number;
  }[];
  /** market-calendar-v1: a market-day or festival outside-buyer event (absent: a meal time). */
  readonly channel?: MarketCrowdRecord['channel'];
  /** Town day index of the event (required when `channel` is present). */
  readonly dayIndex?: number;
  /** Outside buyers the schedule brought to town for this event. */
  readonly expectedBuyers?: number;
  readonly festivalId?: string;
  readonly demandMultiplierBps?: number;
};

/**
 * perishable-loss-v1: one day's spoilage at a town midnight, taken out of its holders' stock (a
 * resident's goods, a firm's stock, a counter shelf). Nothing is paid; the goods are gone.
 */
export type GoodsSpoiledPayload = {
  readonly at: number;
  readonly items: readonly {
    readonly holder: 'agent' | 'enterprise' | 'shelf';
    /** The resident, the firm, or the counter offer. */
    readonly id: string;
    readonly commodity: string;
    readonly quantity: number;
  }[];
};

/**
 * equipment-depreciation-v1: firms' equipment values set at an instant. At founding the opening
 * value (`depreciated` 0); at a town midnight the day's wear, booked against retained earnings.
 */
export type EnterpriseEquipmentValuedPayload = {
  readonly at: number;
  readonly items: readonly {
    readonly enterpriseId: string;
    readonly value: number;
    readonly depreciated: number;
  }[];
};

/** firm-production-v1: the owner sets what the firm's work makes (its line) and may bind an unplaced startup's place. */
export type EnterpriseProductionLineSetPayload = {
  readonly managementAuthority?: EnterpriseManagementAuthority;
  readonly enterpriseId: string;
  readonly actorId: AgentId;
  readonly recipeId: string;
  readonly industryTag?: string;
  readonly placeId?: string;
};

/** factory-lines-v1: a firm adopts, switches or removes a production line. */
export type EnterpriseProductionLineAddedPayload = {
  readonly managementAuthority?: EnterpriseManagementAuthority;
  readonly enterpriseId: string;
  readonly actorId: AgentId;
  readonly line: EnterpriseProductionLine;
};
export type EnterpriseProductionLineActiveSetPayload = {
  readonly managementAuthority?: EnterpriseManagementAuthority;
  readonly enterpriseId: string;
  readonly actorId: AgentId;
  readonly lineId: string;
  readonly active: boolean;
};
export type EnterpriseProductionLineRemovedPayload = {
  readonly managementAuthority?: EnterpriseManagementAuthority;
  readonly enterpriseId: string;
  readonly actorId: AgentId;
  readonly lineId: string;
};

export type EnterpriseEmployeeLeftPayload = {
  readonly enterpriseId: string;
  readonly agentId: AgentId;
  readonly occupationName: string;
  readonly previousJob: string | null;
};

/** A resident gives up their public job (a public post): the job ends; earned wages stay theirs. */
export type PublicJobLeftPayload = {
  readonly agentId: AgentId;
  readonly occupationName: string;
};

export type EnterpriseEmployeeLaidOffPayload = {
  readonly managementAuthority?: EnterpriseManagementAuthority;
  readonly enterpriseId: string;
  readonly agentId: AgentId;
  readonly occupationName: string;
  readonly previousJob: string | null;
};

/**
 * Wage-arrears memo for an enterprise payroll that could not pay in full (or
 * repaid earlier arrears). Carries no money movement itself: the paid part is
 * settled by the companion WagePaid event, emitted only when paidAmount > 0.
 */
export type EnterpriseWageArrearsUpdatedPayload = {
  readonly enterpriseId: string;
  readonly agentId: AgentId;
  readonly wageAmount: number;
  readonly paidAmount: number;
  readonly previousArrears: number;
  readonly nextArrears: number;
};

export type EnterpriseFundedPayload = {
  readonly enterpriseId: string;
  readonly funderAgentId: AgentId;
  readonly amount: number;
  readonly funderPreviousBalance: number;
  readonly funderNextBalance: number;
  readonly enterprisePreviousBalance: number;
  readonly enterpriseNextBalance: number;
};

export type EnterpriseInsolvencyStartedPayload = {
  readonly enterpriseId: string;
  readonly evaluatedAt: number;
  readonly balance: number;
  readonly minimumCashBalance: number;
  readonly policyVersion: string;
};

export type EnterpriseSolvencyRestoredPayload = {
  readonly enterpriseId: string;
  readonly evaluatedAt: number;
  readonly balance: number;
  readonly policyVersion: string;
};

export type EnterpriseBankruptcyDeclaredPayload = {
  readonly enterpriseId: string;
  readonly declaredAt: number;
  readonly balance: number;
  readonly insolvencyStartedAt: number;
  readonly policyVersion: string;
};

export type EnterpriseDividendPaidPayload = {
  readonly enterpriseId: string;
  readonly totalAmount: number;
  readonly payments: readonly {
    readonly agentId: AgentId;
    readonly amount: number;
  }[];
  readonly previousBalance: number;
  readonly nextBalance: number;
  readonly previousRetainedEarnings: number;
  readonly nextRetainedEarnings: number;
  readonly paidAt: number;
  readonly policyVersion: string;
};

export type EnterpriseClosedPayload = {
  readonly capitalDistributions?: readonly EnterpriseCapitalDistribution[];
  readonly managementAuthority?: EnterpriseManagementAuthority;
  readonly enterpriseId: string;
  readonly ownerAgentId: AgentId;
  readonly returnedBalance: number;
  readonly returnedInventory: Inventory;
  readonly employeeAgentIds: readonly AgentId[];
  readonly reason: 'owner-closed' | 'insolvent' | 'owner-departed';
  /**
   * Owner-departure closure only: the firm's cash burned out of the town
   * economy (the owner left; nobody inherits) and the inventory that
   * perished with the firm. returnedBalance/returnedInventory stay zero on
   * this variant; the departed owner is excluded from employeeAgentIds.
   */
  readonly burnedBalance?: number;
  readonly burnedInventory?: Inventory;
};

export type IncomeTaxChargedPayload = {
  readonly agentId: AgentId;
  readonly occupationName: string;
  readonly taxableAmount: number;
  readonly amount: number;
  readonly previousBalance: number;
  readonly nextBalance: number;
};

export type TradeTaxChargedPayload = {
  readonly agentId: AgentId;
  readonly commodityName: string;
  readonly saleProceeds: number;
  readonly amount: number;
  readonly previousBalance: number;
  readonly nextBalance: number;
  readonly enterpriseId?: string;
};

/**
 * Flat tax on an enterprise dividend payout, charged from the enterprise cash
 * account into the treasury (transfer; moneySupply unchanged). Emitted right
 * after the EnterpriseDividendPaid event it taxes.
 */
export type DividendTaxChargedPayload = {
  readonly enterpriseId: string;
  readonly dividendAmount: number;
  readonly amount: number;
  readonly enterprisePreviousBalance: number;
  readonly enterpriseNextBalance: number;
  readonly previousTreasury: number;
  readonly nextTreasury: number;
  readonly policyVersion: string;
  /**
   * enterprise-closure-dividend-tax-v1: charged before an owner's closure on the profit it returns
   * (`dividendAmount` is that taxable profit), not after a dividend.
   */
  readonly closureTax?: {
    readonly policyVersion: string;
    readonly taxDue: number;
    readonly uncoveredTax: number;
  };
};

export type SubsidyPaidPayload = {
  readonly agentId: AgentId;
  readonly amount: number;
  readonly previousBalance: number;
  readonly nextBalance: number;
  readonly reason: string;
  /**
   * Funding source of the subsidy. 'mint' (or omitted, for legacy events) means
   * the authority minted the subsidy and moneySupply increases; 'treasury'
   * means the public treasury paid (transfer, supply unchanged, treasury
   * debited by the same amount).
   */
  readonly fundingSource?: 'mint' | 'treasury';
};

export type PublicBudgetSpentPayload = {
  readonly policyVersion: string;
  readonly service: string;
  readonly amount: number;
  readonly previousTreasury: number;
  readonly nextTreasury: number;
  readonly settledAt: number;
  readonly fundingDestination: 'public-service-account';
};

/**
 * An agent deposits cash into the town bank (transfer agent → bank account;
 * moneySupply unchanged). The bank slice is created by the first credit event
 * when the scenario did not seed bank reserves.
 */
export type DepositMadePayload = {
  readonly agentId: AgentId;
  readonly amount: number;
  readonly previousBalance: number;
  readonly nextBalance: number;
  readonly bankPreviousBalance: number;
  readonly bankNextBalance: number;
  readonly policyVersion: string;
};

/** An agent withdraws from its deposit ledger (transfer bank → agent). */
export type WithdrawalMadePayload = {
  readonly agentId: AgentId;
  readonly amount: number;
  readonly previousBalance: number;
  readonly nextBalance: number;
  readonly bankPreviousBalance: number;
  readonly bankNextBalance: number;
  readonly policyVersion: string;
};

/** Loan approval is issuance (transfer bank → borrower of the principal). */
export type LoanIssuedPayload = {
  readonly loanId: LoanId;
  readonly borrowerAgentId: AgentId;
  readonly principal: number;
  readonly dailyInterestRate: number;
  readonly termDays: number;
  readonly issuedAt: number;
  readonly borrowerPreviousBalance: number;
  readonly borrowerNextBalance: number;
  readonly bankPreviousBalance: number;
  readonly bankNextBalance: number;
  readonly policyVersion: string;
};

/**
 * One daily loan settlement: the day's interest accrual plus the cash
 * auto-collected from the borrower (transfer borrower → bank; zero on a fully
 * missed day, in which case no accounting transfer is checked). Repayment
 * applies interest-first, then principal; `status: 'repaid'` closes the loan
 * and increments the borrower's repaid credit history.
 */
export type LoanRepaidPayload = {
  readonly collectionPolicyVersion?: 'credit-shared-borrower-cash-budget-v1';
  readonly loanId: LoanId;
  readonly borrowerAgentId: AgentId;
  readonly settledAt: number;
  readonly interestAccrued: number;
  readonly paidAmount: number;
  readonly interestPaid: number;
  readonly principalPaid: number;
  readonly missedPayments: number;
  readonly status: 'active' | 'repaid';
  readonly borrowerPreviousBalance: number;
  readonly borrowerNextBalance: number;
  readonly bankPreviousBalance: number;
  readonly bankNextBalance: number;
  readonly policyVersion: string;
};

/**
 * A loan crossed the missed-payment grace threshold at a daily settlement.
 * The partial payment collected that day (if any) still settles as a
 * transfer; the outstanding principal/interest stay on the book as the
 * bank's recorded loss and the borrower's defaulted credit history grows.
 */
export type LoanDefaultedPayload = {
  readonly collectionPolicyVersion?: 'credit-shared-borrower-cash-budget-v1';
  readonly loanId: LoanId;
  readonly borrowerAgentId: AgentId;
  readonly defaultedAt: number;
  readonly interestAccrued: number;
  readonly paidAmount: number;
  readonly interestPaid: number;
  readonly principalPaid: number;
  readonly missedPayments: number;
  readonly outstandingPrincipal: number;
  readonly outstandingInterest: number;
  readonly borrowerPreviousBalance: number;
  readonly borrowerNextBalance: number;
  readonly bankPreviousBalance: number;
  readonly bankNextBalance: number;
  readonly policyVersion: string;
};

/**
 * Daily deposit interest paid out of the bank cash account (transfers bank →
 * depositors), batched per accrual cadence. Deposit principal is unchanged.
 */
export type DepositInterestPaidPayload = {
  readonly collectionPolicyVersion?: 'credit-shared-borrower-cash-budget-v1';
  readonly paidAt: number;
  readonly payments: readonly {
    readonly agentId: AgentId;
    readonly amount: number;
    readonly previousBalance: number;
    readonly nextBalance: number;
  }[];
  readonly bankPreviousBalance: number;
  readonly bankNextBalance: number;
  readonly policyVersion: string;
};

/**
 * credit-v2 (time-weighted town bank). Every payload carries what the credit domain decided
 * (`@aivilization/credit` creditV2) plus the cash it moved; a set-off or a write-off is a book entry
 * inside the bank and moves no wallet. `riskPolicyVersion` names the bank's credit-v2 rules.
 */
export type TimeWeightedDepositAccrualStartedPayload = {
  readonly startedAt: number;
  readonly policyVersion: 'credit-v2';
};
export type TimedDepositMadePayload = {
  readonly agentId: AgentId;
  readonly amount: number;
  readonly madeAt: number;
  readonly previousBalance: number;
  readonly nextBalance: number;
  readonly bankPreviousBalance: number;
  readonly bankNextBalance: number;
  readonly policyVersion: string;
  readonly riskPolicyVersion: 'credit-v2';
};
export type TimedWithdrawalMadePayload = {
  readonly agentId: AgentId;
  readonly amount: number;
  readonly withdrawnAt: number;
  readonly previousBalance: number;
  readonly nextBalance: number;
  readonly bankPreviousBalance: number;
  readonly bankNextBalance: number;
  readonly policyVersion: string;
  readonly riskPolicyVersion: 'credit-v2';
};
/** One installment: `cashPaid` leaves the wallet; `depositSetOff` is taken from the deposit. */
export type LoanInstallmentCollectedPayload = {
  readonly loanId: LoanId;
  readonly borrowerAgentId: AgentId;
  readonly settledAt: number;
  readonly interestAccrued: number;
  readonly cashPaid: number;
  readonly depositSetOff: number;
  readonly interestPaid: number;
  readonly principalPaid: number;
  readonly missedPayments: number;
  readonly status: 'active' | 'repaid' | 'defaulted';
  readonly borrowerPreviousBalance: number;
  readonly borrowerNextBalance: number;
  readonly bankPreviousBalance: number;
  readonly bankNextBalance: number;
  readonly policyVersion: string;
  readonly riskPolicyVersion: 'credit-v2';
};
export type DefaultedDebtSetOffPayload = {
  readonly loanId: LoanId;
  readonly borrowerAgentId: AgentId;
  readonly setOffAt: number;
  readonly amount: number;
  readonly interestApplied: number;
  readonly principalApplied: number;
  readonly riskPolicyVersion: 'credit-v2';
};
/** A borrower's own cash repayment of defaulted debt. */
export type DefaultedLoanRecoveredPayload = {
  readonly loanId: LoanId;
  readonly borrowerAgentId: AgentId;
  readonly recoveredAt: number;
  readonly paidAmount: number;
  readonly interestPaid: number;
  readonly principalPaid: number;
  readonly borrowerPreviousBalance: number;
  readonly borrowerNextBalance: number;
  readonly bankPreviousBalance: number;
  readonly bankNextBalance: number;
  readonly riskPolicyVersion: 'credit-v2';
};
export type DefaultedLoanWrittenOffPayload = {
  readonly loanId: LoanId;
  readonly borrowerAgentId: AgentId;
  readonly writtenOffAt: number;
  readonly outstandingPrincipal: number;
  readonly outstandingInterest: number;
  readonly riskPolicyVersion: 'credit-v2';
};
/** Every depositor settling this cadence (zero amounts included); positive amounts are paid. */
export type TimeWeightedDepositInterestPaidPayload = {
  readonly paidAt: number;
  readonly settlements: readonly {
    readonly agentId: AgentId;
    readonly weightedBalanceMs: number;
    readonly interestBearingBalanceMs: number;
    readonly amount: number;
    readonly previousBalance: number;
    readonly nextBalance: number;
  }[];
  readonly bankPreviousBalance: number;
  readonly bankNextBalance: number;
  readonly policyVersion: string;
  readonly riskPolicyVersion: 'credit-v2';
};

/** Owner-partition cash reflection derived from one authoritative interest batch. */
export type BankInterestCreditedPayload = {
  readonly agentId: AgentId;
  readonly amount: number;
  readonly previousBalance: number;
  readonly nextBalance: number;
  readonly paidAt: number;
  readonly policyVersion: string;
};

/**
 * Integration snapshot of the single town-bank aggregate. Authority fanout
 * uses this after credit settlement so every partition reads the same deposit,
 * loan, history, and reserve state without re-deciding any banking rule.
 */
export type TownBankSnapshotRecordedPayload = {
  readonly bank: BankState;
  readonly recordedAt: number;
  readonly reason: 'credit-command' | 'credit-accrual' | 'customer-departure';
  readonly policyVersion: string;
};

export type CommodityProducedPayload = {
  readonly managementAuthority?: EnterpriseManagementAuthority;
  readonly agentId: AgentId;
  readonly produced: Inventory;
  readonly consumedInputs: Inventory;
  readonly energyCost: number;
  readonly satietyCost: number;
  readonly laborSeconds: number;
  readonly productionEfficiency?: number;
  readonly enterpriseId?: string;
};

export type RenewableResourceRegeneratedPayload = {
  readonly regionId: string;
  readonly commodityName: string;
  readonly previousStock: number;
  readonly nextStock: number;
  readonly regeneratedStock: number;
  readonly carryingCapacity: number;
  readonly cadenceCount: number;
  readonly settledThrough: number;
  readonly policyVersion: string;
};

export type RenewableResourceExtractedPayload = {
  readonly regionId: string;
  readonly commodityName: string;
  readonly producerAgentId: AgentId;
  readonly outputQuantity: number;
  readonly extractedStock: number;
  readonly previousStock: number;
  readonly nextStock: number;
  readonly carryingCapacity: number;
  readonly lastRegenerationAt: number;
  readonly policyVersion: string;
  readonly enterpriseId?: string;
};

export type TradeExecutedPayload = {
  readonly managementAuthority?: EnterpriseManagementAuthority;
  readonly quantityResolution?: InventoryQuantityResolution;
  readonly agentId: AgentId;
  readonly side: 'buy' | 'sell';
  readonly commodityName: string;
  readonly commodityQuantity: number;
  readonly currencyQuantity: number;
  readonly poolAfter: AmmPool;
  readonly moneySupplyDelta: number;
  readonly effectivePrice?: number;
  readonly spotPriceBefore?: number;
  readonly spotPriceAfter?: number;
  readonly slippageRatio?: number;
  readonly invariantBefore?: number;
  readonly invariantAfter?: number;
  /**
   * Regional market this trade settled against. Only present when the
   * regional-markets switch is enabled; omitted keeps the legacy event shape
   * replayable against the single global pool.
   */
  readonly regionId?: string;
  readonly enterpriseId?: string;
  /**
   * outside-market-trader-v1: what the outside kept, paid by the trader on top of a buy or out of
   * a sale. `currencyQuantity` stays the plain market value the pool moved by.
   */
  readonly outsideSpread?: OutsideSpreadCharge;
};

export type ResourceTransferredPayload = {
  readonly quantityResolution?: InventoryQuantityResolution;
  readonly sourceAgentId: AgentId;
  readonly targetAgentId: AgentId;
  readonly commodityName: string;
  readonly quantity: number;
  readonly note?: string;
};

export type MarketPriceIndexRecordedPayload = {
  readonly baselineAt: number;
  readonly food: number;
  readonly nonFood: number;
  readonly overall: number;
  readonly foodCount: number;
  readonly nonFoodCount: number;
  readonly ratios: Readonly<Record<string, number>>;
  /** price-index-winsorized-v1: the bounded ratios that entered the means. */
  readonly winsorPolicyVersion?: string;
  readonly winsorizedRatios?: Readonly<Record<string, number>>;
  readonly clampedCommodities?: readonly string[];
  /** Whether current prices were the pools' spots or their town-wide geometric TWAPs. */
  readonly currentPriceSource?: 'spot' | 'twap-geometric';
};

/**
 * Per-tick observability snapshot of the town's economic composition, recorded
 * by the worker market-metrics channel after agent actions settle. Purely a
 * read-model fact: every field is derived from authoritative projection state
 * at `recordedAt` and the event never changes economic state on replay.
 *
 * `composition` splits where currency sits: agents, enterprises, treasury,
 * town-bank cash, and public-service accounts sum to `moneySupply`;
 * `ammPoolCurrency` is the currency locked in AMM
 * pools and `ammPoolCommodityValue` the same pools' commodity reserves valued
 * at each pool's spot price; `externalNetInflow` is the cumulative net
 * currency the external market injected into domestic pools
 * (`externalMarket.currencyReserveNetImports`, 0 before any rebalance).
 *
 * `enterprises.bankruptTotal` is the cumulative count of enterprises ever
 * declared bankrupt (the projection keeps the tally because a closed
 * enterprise's status no longer records the reason). `gini` measures
 * inequality over agent net worth (balance + inventory valued at town-wide
 * spot prices); 0 when no agents exist. `deposits` and `loansOutstanding`
 * (principal + accrued interest of active loans) read the town bank, 0 when
 * no bank exists.
 */
export type EconomicCompositionRecordedPayload = {
  readonly recordedAt: number;
  readonly moneySupply: number;
  readonly composition: {
    readonly agents: number;
    readonly enterprises: number;
    readonly treasury: number;
    readonly bank: number;
    /**
     * Cash accumulated in education, healthcare, infrastructure, and other
     * public-service accounts. Optional for replay compatibility with v1
     * observations that omitted this circulating sector.
     */
    readonly publicServices?: number;
    readonly collectives?: number;
    /** Actual preserved personal cash; absent on legacy observations. */
    readonly estates?: number;
    readonly ammPoolCurrency: number;
    readonly ammPoolCommodityValue: number;
    readonly externalNetInflow: number;
  };
  readonly enterprises: {
    readonly total: number;
    readonly active: number;
    readonly insolvent: number;
    readonly bankruptTotal: number;
  };
  readonly gini: number;
  readonly deposits: number;
  readonly loansOutstanding: number;
  /**
   * Agent headcount per discrete education level ('0'..'5') at `recordedAt`,
   * recorded by the worker market-metrics channel when an enabled
   * education-system policy is available. Agents without a durable
   * `educationLevel` (legacy registrations) fall back to deriving the level
   * from `educationScore` via the policy thresholds, matching the E1
   * fallback semantics. Optional so events recorded before the
   * education-system observability stage stay replay-compatible.
   */
  readonly educationDistribution?: Readonly<Record<string, number>>;
  /** Optional carrying-capacity observation; absent on legacy/non-survival runs. */
  readonly survival?: {
    readonly livingAgents: number;
    readonly deathsByCause: Readonly<Record<string, number>>;
    readonly emigrated: number;
    readonly resources: readonly {
      readonly regionId: string;
      readonly commodityName: string;
      readonly stock: number;
      readonly carryingCapacity: number;
      readonly stockRatio: number;
      readonly cumulativeExtracted: number;
      readonly scarcityRejections: number;
    }[];
  };
};

export type ExternalMarketRebalancedPayload = {
  readonly policyVersion: string;
  readonly commodityName: string;
  readonly regionId?: string;
  readonly poolAfter: AmmPool;
  readonly commodityReserveDelta: number;
  readonly currencyReserveDelta: number;
  readonly settledAt: number;
};

/** Who an external trade settled for: an agent's own account or an enterprise's. */
export type ExternalTradeActor = { readonly agentId: AgentId } | { readonly enterpriseId: string };

/**
 * One settled external trade with the external sector. An export credits the
 * trader from the external sector (injection: moneySupply rises by
 * `totalCurrency`) and ships the commodity out of the trader's inventory; an
 * import debits the trader into the external sector (burn: moneySupply falls)
 * and delivers the commodity. `balanceBefore`/`balanceAfter` carry the rolling
 * per-commodity net-export balance (positive = net exports) around the trade.
 */
export type ExternalTradeExecutedPayload = {
  readonly managementAuthority?: EnterpriseManagementAuthority;
  readonly quantityResolution?: InventoryQuantityResolution;
  readonly trader: ExternalTradeActor;
  readonly direction: 'export' | 'import';
  readonly commodityName: string;
  readonly quantity: number;
  readonly unitPrice: number;
  readonly totalCurrency: number;
  readonly balanceBefore: number;
  readonly balanceAfter: number;
  readonly spotPrice: number;
  readonly policyVersion: string;
  /** external-trade-v2: the anchored base price (spread applied) the batch was priced from. */
  readonly referencePrice?: number;
  /** external-trade-v2: which anchor set it. */
  readonly referenceAnchor?: string;
  /** outside-market-trader-v1: the price was quoted off the outside's bid (export) or ask (import). */
  readonly outsideQuote?: {
    readonly policyVersion: string;
    readonly halfSpread: number;
    readonly quotedPrice: number;
  };
};

/**
 * One decay cadence of every rolling external-trade balance
 * (`balance × (1 − decayRatio)`), settled by AdvanceSimulationTime at each
 * crossed policy cadence boundary. Pure state update: no funds or goods move.
 */
export type ExternalTradeBalancesDecayedPayload = {
  readonly policyVersion: string;
  readonly balancesBefore: Readonly<Record<string, number>>;
  readonly balancesAfter: Readonly<Record<string, number>>;
  readonly decayedAt: number;
};

export type JobApplicationSubmittedPayload = {
  readonly publicEmploymentRevision?: number;
  readonly applicationId: string;
  readonly cycleNumber: number;
  readonly agentId: AgentId;
  readonly occupationName: string;
  readonly residentialTier: number;
  readonly educationScore: number;
  /**
   * Effective education score (raw + vocational-track tier bonus) the
   * recruitment cycle ranks this application with. Recorded at submission so
   * replay never recomputes it; absent on legacy applications, which rank by
   * the raw educationScore.
   */
  readonly effectiveEducationScore?: number;
};

export type JobApplicationResolvedPayload = {
  readonly publicEmploymentRevision?: number;
  readonly applicationId: string;
  readonly cycleNumber: number;
  readonly agentId: AgentId;
  readonly occupationName: string;
  readonly status: RecruitmentApplicationResolutionStatus;
  readonly reason: RecruitmentResolutionReason;
};

export type JobAssignedPayload = {
  readonly agentId: AgentId;
  readonly occupationName: string;
  readonly previousJob: string | null;
  readonly applicationId?: string;
  readonly cycleNumber?: number;
};

export type RecruitmentCycleCompletedPayload = {
  readonly publicEmploymentRevision?: number;
  readonly cycleNumber: number;
  readonly cycleStartedAt: number;
  readonly cycleEndedAt: number;
  readonly policyVersion: string;
  readonly applicationCount: number;
  readonly acceptedCount: number;
  readonly rejectedCount: number;
};

export type ResidentialTierUpgradedPayload = {
  readonly publicHousingRevision?: number;
  readonly agentId: AgentId;
  readonly previousResidentialTier: number;
  readonly nextResidentialTier: number;
  readonly currencyCost: number;
  readonly consumedInventory: Inventory;
};

export type HousingCapacityExpandedPayload = {
  readonly builderAgentId: AgentId;
  readonly locationId: LocationId;
  readonly previousCapacity: number;
  readonly nextCapacity: number;
  readonly addedCapacity: number;
  readonly populationAtDecision: number;
  readonly townResidentialCapacityAtDecision: number;
  readonly occupancyRatioAtDecision: number;
  readonly consumedInventory: Inventory;
  readonly policyVersion: string;
};

export type ResidentialUpkeepChargedPayload = {
  readonly publicHousingRevision?: number;
  readonly agentId: AgentId;
  readonly residentialTier: number;
  readonly amount: number;
  readonly unpaidAmount: number;
  readonly previousBalance: number;
  readonly nextBalance: number;
  readonly reason: string;
  /** Balanced agent -> housing-maintenance transfer; absent on old archives. */
  readonly transactions?: readonly AccountingTransaction[];
};

export type ResidentialUpkeepArrearsUpdatedPayload = {
  readonly publicHousingRevision?: number;
  readonly agentId: AgentId;
  readonly previousArrears: number;
  readonly nextArrears: number;
  readonly reason: string;
};

/**
 * Regional land value index fact, emitted by the world at each land value
 * cadence boundary. The index is a deterministic function of the previous
 * index and the recorded regional inputs (population, market liquidity)
 * smoothed per the land value policy; it only modulates housing upkeep
 * pricing and never moves currency by itself. Payload carries the inputs and
 * policy version so the pricing basis stays auditable and replayable.
 */
export type RegionalLandValueUpdatedPayload = {
  readonly regionId: string;
  readonly previousIndex: number;
  readonly nextIndex: number;
  readonly rawIndex: number;
  readonly agentCount: number;
  readonly marketLiquidity: number;
  readonly serviceQualityContribution?: number;
  readonly policyVersion: string;
  readonly settledAt: number;
  readonly reason: 'land-value-cadence';
};

/** Final regional public-service quality and its replay/audit inputs. */
export type RegionalServiceQualityUpdatedPayload = {
  readonly regionId: string;
  readonly service: 'education' | 'healthcare';
  readonly previousQuality: number | null;
  readonly quality: number;
  readonly fundedAmount: number;
  readonly occupancy: number;
  readonly capacity: number;
  readonly budgetEfficiency: number;
  readonly occupancyRatio: number;
  readonly capacityEfficiency: number;
  readonly landValueContribution: number;
  readonly wellbeingContribution: number;
  readonly policyVersion: string;
  readonly settledAt: number;
  readonly reason: 'service-quality-cadence';
};

export type ResidentialTierDowngradedPayload = {
  readonly agentId: AgentId;
  readonly previousResidentialTier: number;
  readonly nextResidentialTier: number;
  readonly arrearsCleared: number;
  readonly reason: string;
};

export type AgentTimeEffectsSettledPayload = {
  readonly agentId: AgentId;
  readonly previousSettledAt: number;
  readonly nextSettledAt: number;
};

export type HouseholdCareTransferredPayload = {
  readonly payerId: string;
  readonly beneficiaryId: string;
  readonly amount: number;
  readonly payerPreviousBalance: number;
  readonly payerNextBalance: number;
  readonly beneficiaryPreviousBalance: number;
  readonly beneficiaryNextBalance: number;
  readonly reason: 'household-care-payment';
  /** life-course-v2: the ward this payment cared for, when a guardian paid it. */
  readonly wardId?: string;
  readonly careKind?: 'eat' | 'wear' | 'care' | 'schooling';
  /** Balanced payer -> beneficiary transfer; absent on old archives. */
  readonly transactions?: readonly AccountingTransaction[];
};

export type MedicalTreatmentChargedPayload = {
  readonly agentId: AgentId;
  /**
   * The person the charge benefited, when a third party paid for them (household care). Absent on
   * a real consultation, where the charged agent is the patient.
   */
  readonly beneficiaryId?: string;
  readonly amount: number;
  readonly previousBalance: number;
  readonly nextBalance: number;
  readonly reason: string;
};

export type SocialInteractionCompletedPayload = {
  readonly sourceAgentId: AgentId;
  readonly targetAgentId: AgentId;
  readonly summary: string;
  readonly relationDelta: number;
  readonly attitudeDelta: number;
  readonly outcomePolicyVersion?: string;
  readonly outcomeSignals?: readonly string[];
  readonly outcomeSignalSeverities?: readonly {
    readonly signal: string;
    readonly severity: number;
  }[];
  readonly nextRelation: SocialRelationState;
};

export type AgentLocationChangedPayload = {
  readonly agentId: AgentId;
  readonly previousLocationId: LocationId | null;
  readonly nextLocationId: LocationId;
  readonly reason: string;
  readonly spatialPolicyVersion?: string;
  readonly routeLocationIds?: readonly LocationId[];
  readonly baseTravelDurationSeconds?: number;
  readonly congestionMultiplier?: number;
  readonly edgeCongestionMultiplier?: number;
  readonly destinationCongestionMultiplier?: number;
  readonly routeEdgeFlows?: readonly SpatialRouteEdgeFlowPayload[];
  readonly travelDurationSeconds?: number;
};

export type SpatialRouteEdgeFlowPayload = {
  readonly fromLocationId: LocationId;
  readonly toLocationId: LocationId;
  readonly activeTraversalCount: number;
  readonly congestionMultiplier: number;
};

export type AgentTravelStartedPayload = {
  readonly agentId: AgentId;
  readonly fromLocationId: LocationId;
  readonly toLocationId: LocationId;
  readonly routeLocationIds: readonly LocationId[];
  readonly spatialPolicyVersion: string;
  readonly baseTravelDurationSeconds: number;
  readonly congestionMultiplier: number;
  readonly edgeCongestionMultiplier?: number;
  readonly destinationCongestionMultiplier?: number;
  readonly routeEdgeFlows?: readonly SpatialRouteEdgeFlowPayload[];
  readonly travelDurationSeconds: number;
  readonly departedAt: number;
  readonly arrivesAt: number;
  readonly reason: string;
};

export type LocationObservedPayload = {
  readonly agentId: AgentId;
  readonly locationId: LocationId;
  readonly locationName: string;
  readonly observedAgentIds: readonly AgentId[];
  readonly activityAffinities: readonly string[];
  readonly focus?: string;
};

export type ConversationTurnPayload = {
  readonly turnIndex: number;
  readonly speakerAgentId: AgentId;
  readonly utterance: string;
  readonly intent?: string;
};

export type ConversationRecordedPayload = {
  readonly conversationId: ConversationId;
  readonly initiatorAgentId: AgentId;
  readonly participantAgentIds: readonly AgentId[];
  readonly locationId: LocationId;
  readonly topic: string;
  readonly turns: readonly ConversationTurnPayload[];
};

export type ActionRejectedPayload = {
  readonly agentId: AgentId;
  readonly commandType: CoreCommandType;
  readonly reason: string;
  /** The reason with its facts, where it has any; older records say everything in `reason`. */
  readonly refusal?: StatedRefusal;
};

export type ShortTermMemoryRecordedPayload = {
  readonly record: ShortTermMemoryRecord;
};

export type SimulationTimeAdvancedPayload = {
  readonly previous: SimulationClock;
  readonly next: SimulationClock;
  readonly deltaMs: number;
  /**
   * Optional for legacy events. New events pin the reducer branch so a future
   * social-decay policy cannot silently reinterpret historical time advances.
   */
  readonly socialRelationDecayPolicyVersion?: string;
};

/**
 * Simulation-wide weather transition settled by the AdvanceSimulationTime
 * handler under the town-weather policy. `transitionedAt` is the simulation
 * time (not wall time) at which the new weather takes effect.
 */
export type WeatherChangedPayload = {
  readonly policyVersion: string;
  readonly from: TownWeatherKind;
  readonly to: TownWeatherKind;
  readonly transitionedAt: number;
};

/**
 * A town-calendar day/night phase transition settled by the
 * AdvanceSimulationTime handler under the town-calendar policy. Phases are a
 * pure function of the simulation clock and the policy table, so the recorded
 * facts (`startedAtMs`/`endsAtMs`/`dayIndex`) always agree with an
 * independent re-derivation; one event is emitted per crossed phase start,
 * never merged across phases.
 */
export type TownDayPhaseChangedPayload = {
  readonly policyVersion: string;
  readonly dayIndex: number;
  readonly previousPhase: string;
  readonly phase: string;
  readonly startedAtMs: number;
  readonly endsAtMs: number;
};

/**
 * A lifecycle stage transition settled by the AdvanceSimulationTime handler
 * under the versioned town-lifecycle policy. The stage is a pure
 * function of the agent's registration timestamp, the simulation clock, and
 * the policy thresholds; `ageDays` records the age at the transition so
 * replay needs no recomputation. 'child'/'teen' stages are reserved for a
 * future birth mechanism — every registered agent starts as 'adult'.
 */
export type AgentAgedPayload = {
  readonly agentId: AgentId;
  readonly previousStage: 'child' | 'teen' | 'adult' | 'elderly';
  readonly nextStage: 'child' | 'teen' | 'adult' | 'elderly';
  readonly ageDays: number;
  readonly changedAt: number;
  readonly policyVersion: string;
  readonly reason: 'aging';
};

/**
 * Forced retirement settled by the lifecycle block of AdvanceSimulationTime:
 * an elderly agent still holding a job stops working and starts accruing the
 * hourly pension. `retiredAtMs` is the settlement instant the projection
 * stores; the companion EnterpriseEmployeeLeft events (one per membership)
 * precede this event in the same batch.
 */
export type AgentRetiredPayload = {
  readonly agentId: AgentId;
  readonly previousJob: string;
  readonly retiredAtMs: number;
  readonly ageDays: number;
  readonly policyVersion: string;
  readonly reason: 'forced-retirement';
};

/**
 * One pension accrual interval for a retired, living agent, paid from the
 * public treasury (a transfer between circulating accounts — supply
 * unchanged). When the projection carries no treasury slice the payment is
 * minted, mirroring the WagePaid/SubsidyPaid funding-source convention.
 * Retirement fires at the end of a settlement interval, so the first pension
 * covers the interval AFTER the retirement interval.
 */
export type PensionPaidPayload = {
  readonly agentId: AgentId;
  readonly amount: number;
  readonly previousBalance: number;
  readonly nextBalance: number;
  readonly fundingSource: 'treasury' | 'mint';
  readonly pensionPerHour: number;
  readonly elapsedMs: number;
  readonly settledAt: number;
  readonly policyVersion: string;
  readonly reason: 'retirement-pension';
};

/**
 * A death settled at the END of a settlement interval (the agent was alive for
 * the interval's other settlements). The reducer removes the agent from the
 * projection and burns the estate's circulating currency — a destruction out
 * of circulation (AGENTS.md §5 category 3), reducing moneySupply by
 * `estate.burnedCurrency` with the death estate as the counterpart record.
 * Inventory items perish with the holder (recorded for observability, no
 * currency effect). Bank positions settle through the companion
 * LoanWrittenOff/DepositForfeited events emitted just before this event.
 */
export type AgentDiedPayload = {
  readonly agentId: AgentId;
  /** 'exhaustion' only from resident-vitality-v1 (health spent while energy was too low). */
  readonly cause: 'old-age' | 'illness' | 'starvation' | 'exhaustion';
  readonly diedAt: number;
  readonly ageDays: number;
  /** Present for lifecycle deaths; starvation can be enabled independently. */
  readonly lifespanDays?: number;
  readonly retired: boolean;
  readonly policyVersion: string;
  /** Explicit preservation facts; absent on all legacy population events. */
  readonly exitPreservation?: ResidentExitCapture;
  readonly estate: {
    /** Circulating currency burned with the estate; reduces moneySupply. */
    readonly burnedCurrency: number;
    /** Inventory items that perished with the holder, per commodity. */
    readonly inventoryByCommodity: Readonly<Record<string, number>>;
    /** Deposit liability extinguished via DepositForfeited (0 when none). */
    readonly depositForfeited: number;
    /** Loan ids written off via LoanWrittenOff, in emission order. */
    readonly writtenOffLoanIds: readonly LoanId[];
  };
};

/**
 * A happiness-driven departure settled at the END of a settlement interval
 * (town-migration-v2+, CS2 NotHappy): the agent was alive for the interval's
 * other settlements, then left town. The reducer removes the agent exactly
 * like a death — the estate accounting is shared (AGENTS.md §5 category 3:
 * the departing agent's circulating currency moves out of the town economy,
 * moneySupply falls by estate.burnedCurrency with the out-migration
 * counterpart recorded).
 */
export type AgentEmigratedPayload = {
  readonly agentId: AgentId;
  readonly cause: 'dissatisfaction';
  readonly emigratedAt: number;
  /** Settled wellbeing that drove the departure (the policy fallback when unset). */
  readonly wellbeing: number;
  /** Age at departure in simulation days; present only with a lifecycle policy. */
  readonly ageDays?: number;
  readonly policyVersion: string;
  /** Explicit preservation facts; absent on all legacy population events. */
  readonly exitPreservation?: ResidentExitCapture;
  readonly estate: {
    readonly burnedCurrency: number;
    readonly inventoryByCommodity: Readonly<Record<string, number>>;
    readonly depositForfeited: number;
    readonly writtenOffLoanIds: readonly LoanId[];
  };
};

/**
 * The bank wrote a deceased borrower's loan off its book (credit
 * 'LoanWrittenOff' domain event). No cash moves: the loan money was already
 * circulating, so moneySupply is unchanged and the borrower's credit history
 * is untouched (death is not a behavioral default).
 */
export type LoanWrittenOffPayload = {
  readonly loanId: LoanId;
  readonly borrowerAgentId: AgentId;
  readonly writtenOffAt: number;
  readonly outstandingPrincipal: number;
  readonly outstandingInterest: number;
  readonly reason: 'borrower-deceased';
};

/**
 * A deceased depositor's deposit liability was extinguished (credit
 * 'DepositForfeited' domain event). No cash moves and moneySupply is
 * unchanged: the bank keeps the cash, the claim dies with the depositor.
 */
export type DepositForfeitedPayload = {
  readonly agentId: AgentId;
  readonly forfeitedAmount: number;
  readonly forfeitedAt: number;
  readonly reason: 'depositor-deceased';
};

/**
 * A petition raised by one resident (collective-action-v1). The payload
 * carries the full petition snapshot; the raiser's signature is included.
 */
export type PetitionRaisedPayload = {
  readonly petition: WorldPetitionState;
  readonly policyVersion: string;
};

/** One signature on an open petition. */
export type PetitionSignedPayload = {
  readonly petitionId: string;
  readonly agentId: AgentId;
  readonly previousSignatureCount: number;
  readonly signatureCount: number;
};

/**
 * The petition crossed the policy threshold: a town-wide observable fact,
 * consumed by observability today and reserved as the governance input for
 * the town-level policy commands (roadmap P6). Fired at most once per
 * petition, immediately after the crossing PetitionSigned event.
 */
export type PetitionThresholdReachedPayload = {
  readonly petitionId: string;
  readonly topic: string;
  readonly signatureCount: number;
  readonly threshold: number;
  readonly reachedAt: number;
  readonly policyVersion: string;
};

/**
 * A town governance aggregate accepted one policy change. The complete final
 * policy is recorded so replay never consults current defaults or re-runs the
 * governance decision. `governanceRevision` is the aggregate revision, not
 * the event-stream sequence.
 */
export type GovernancePolicyChangedPayload = {
  readonly policyKind: 'tax' | 'public-budget' | 'subsidy';
  readonly governancePolicyVersion: string;
  readonly governanceRevision: number;
  readonly reason: string;
  readonly authority: GovernanceChangeAuthority;
  readonly taxPolicy?: TaxPolicy;
  readonly publicBudgetPolicy?: PublicBudgetPolicy;
  readonly subsidyPolicy?: GovernedSubsidyPolicy;
  readonly changedAt: number;
};

/** Stable, durable rejection for town-level commands, including actorless operators. */
export type GovernanceChangeRejectedPayload = {
  readonly commandType: 'SetTaxPolicy' | 'SetPublicBudget' | 'SetSubsidyPolicy';
  readonly governancePolicyVersion: string;
  readonly reason:
    | GovernanceChangeRejectionReason
    | 'missing-governance-policy'
    | 'invalid-command-payload'
    | 'governance-authorization-rejected';
  readonly detail: string;
  readonly actorAgentId?: AgentId;
  readonly humanAttribution?: HumanCommandAttribution;
  readonly rejectedAt: number;
};

/** An open petition expired without reaching its threshold. */
export type PetitionExpiredPayload = {
  readonly petitionId: string;
  readonly expiredAt: number;
};

/**
 * A bulletin accepted for the town board but not yet effective: residents
 * become aware of it (BulletinPosted) once simulation time reaches
 * bulletin.effectiveAt.
 */
export type BulletinScheduledPayload = {
  readonly bulletin: TownBulletin;
  readonly humanAttribution?: HumanCommandAttribution;
};

/**
 * A bulletin effective on the town board. Emitted either directly by the
 * post/issue command (immediate bulletins) or by AdvanceSimulationTime when
 * the clock crosses a scheduled bulletin's effectiveAt.
 */
export type BulletinPostedPayload = {
  readonly bulletin: TownBulletin;
  readonly humanAttribution?: HumanCommandAttribution;
};

/** A social matter enters the board (help-request: open; commitment: latent). */
export type MatterRaisedPayload = {
  readonly matter: WorldSocialMatterState;
};

export type MatterRespondedPayload = {
  readonly matterId: string;
  readonly responderAgentId: AgentId;
  readonly decision: 'accept' | 'reject' | 'defer' | 'withdraw';
  readonly respondedAt: number;
};

export type MatterAssignedPayload = {
  readonly matterId: string;
  readonly assigneeAgentId: AgentId;
  readonly assignedAt: number;
};

/** World-verified partial fulfillment progress (e.g. a partial delivery). */
export type MatterProgressedPayload = {
  readonly matterId: string;
  readonly deliveredQuantity: number;
  readonly transferEventId: string;
};

export type MatterClosedPayload = {
  readonly matterId: string;
  readonly closure: 'fulfilled' | 'breached' | 'expired' | 'withdrawn';
  readonly closedAt: number;
  readonly fulfillmentEventId?: string;
};

/** A co-located verbal confrontation (town-conflict switch). */
export type ConfrontationRecordedPayload = {
  readonly conflictId: string;
  readonly initiatorAgentId: AgentId;
  readonly targetAgentId: AgentId;
  readonly locationId: LocationId;
  readonly statement: string;
  readonly witnessAgentIds: readonly AgentId[];
  readonly recordedAt: number;
};

/** A world-adjudicated attack: grievance, hit, and damage are all rule-based. */
export type AttackRecordedPayload = {
  readonly conflictId: string;
  readonly attackerAgentId: AgentId;
  readonly targetAgentId: AgentId;
  readonly locationId: LocationId;
  readonly grievance: ConflictGrievance;
  readonly damage: number;
  readonly targetPreviousHealth: number;
  readonly targetNextHealth: number;
  readonly attackerEnergyCost: number;
  readonly witnessAgentIds: readonly AgentId[];
  readonly recordedAt: number;
};

/** A third party mediating a conflict pair (town-conflict switch). */
export type InterventionRecordedPayload = {
  readonly conflictId: string;
  readonly intervenerAgentId: AgentId;
  readonly attackerAgentId: AgentId;
  readonly targetAgentId: AgentId;
  readonly locationId: LocationId;
  readonly statement: string;
  readonly witnessAgentIds: readonly AgentId[];
  readonly recordedAt: number;
};

/**
 * An Agent whose durable ownership moved to another execution partition. In the
 * departing partition's stream this event ends the Agent's local presence: the
 * projection stops tracking it, while the durable cognitive history stays for
 * audit and replay. Emitted by simulation-wide authority settlement, never by a
 * partition-local command.
 */
export type AgentOwnershipDepartedPayload = {
  readonly agentId: AgentId;
  readonly toPartitionKey: string;
  readonly transferOperationId: string;
  /**
   * Circulating Agent-account balance whose shard ownership moves with the
   * Agent. Optional for replay compatibility with ownership-transfer-v1.
   */
  readonly circulatingBalanceTransferred?: number;
};

/**
 * An Agent whose durable ownership arrived from another execution partition,
 * carrying its authoritative world state at transfer time. In the receiving
 * partition's stream this event begins the Agent's local presence; the matching
 * cognitive state (memory, profile, objectives, plans) is hydrated by the
 * runtime materializer from the authority-held snapshot.
 */
export type AgentOwnershipArrivedPayload = {
  readonly agentId: AgentId;
  readonly fromPartitionKey: string;
  readonly transferOperationId: string;
  /** Matching shard allocation moved out by AgentOwnershipDeparted. */
  readonly circulatingBalanceTransferred?: number;
  readonly agentState: {
    readonly locationId: LocationId | null;
    /** Durable home assignment; absent on ownership arrivals recorded before residence-v1. */
    readonly residenceLocationId?: LocationId | null;
    readonly physiology: PhysiologicalState;
    readonly educationScore: number;
    readonly balance: number;
    readonly residentialTier: number;
    readonly job: string | null;
    readonly inventory: Inventory;
    /** Owned durable-good lots; absent on arrivals recorded before this field existed. */
    readonly durableGoods?: readonly {
      readonly lotId: string;
      readonly commodityName: string;
      readonly quantity: number;
      readonly utilityPoints: number;
      readonly acquiredAt: number;
      readonly expiresAt: number;
    }[];
    /** Unpaid residential upkeep carried across execution partitions. */
    readonly upkeepArrears?: number;
    /**
     * Durable wellbeing scalar at transfer time. Optional so pre-wellbeing
     * arrival events stay replayable; absent means the policy initialValue.
     */
    readonly wellbeing?: number;
    /** Durable lifecycle stage at transfer time; absent means 'adult' (legacy). */
    readonly lifeStage?: 'child' | 'teen' | 'adult' | 'elderly';
    /** Retirement timestamp at transfer time; absent means not retired. */
    readonly retiredAtMs?: number;
    /**
     * Registration-time anchor at transfer (the full registration record does
     * not travel). Absent on legacy arrivals: the migrant then counts age from
     * simulation time zero, matching scenario-seeded agents.
     */
    readonly registeredAtMs?: number;
    /**
     * Education aggregate state at transfer time. Optional so pre-education
     * arrival events stay replayable; absent means the destination derives
     * the level from educationScore (the same fallback every read path uses).
     */
    readonly educationLevel?: EducationLevel;
    readonly educationTrack?: EducationTrack;
    readonly examAttempts?: number;
    /**
     * Full runtime-registration provenance. This remains optional for legacy
     * arrival events, but new transfers preserve creator authorization,
     * display name, quota accounting, and participant-access ownership.
     */
    readonly registration?: {
      readonly registrationId: string;
      readonly policyVersion: string;
      readonly creatorId: string;
      readonly source: string;
      readonly displayName: string;
      readonly registeredAt: number;
      readonly provenance: 'post-bootstrap-command';
      readonly humanAttribution?: HumanCommandAttribution;
    };
  };
  /**
   * Owner-scoped runtime facts travel with the Agent so a partition handoff
   * cannot reset action availability, physiology cadence, or safety-net
   * duration. Optional fields keep older arrival events replayable.
   */
  readonly activityTime?: AgentActivityTimeCommittedPayload & {
    readonly committedAt: number;
  };
  readonly lastTimeSettledAt?: number;
  readonly physiologicalDistress?: PhysiologicalDistressState;
  /**
   * Authoritative social read state involving the migrant. Conversations and
   * conflicts are normally delivered only to then-current owner partitions;
   * carrying these slices prevents a new owner from forgetting long-lived
   * relationships, promises, or grievances. Optional for legacy arrivals.
   */
  readonly socialRelations?: readonly SocialRelationState[];
  readonly socialCommitments?: readonly {
    readonly commitmentId: string;
    readonly promisorAgentId: AgentId;
    readonly beneficiaryAgentId: AgentId;
    readonly topic: string;
    readonly statement: string;
    readonly status: 'open' | 'fulfilled' | 'breached';
    readonly createdAt: number;
    readonly resolvedAt?: number;
    readonly resolutionConversationId?: ConversationId;
  }[];
  readonly conflictRecords?: readonly WorldConflictRecord[];
};

export type AgentResidenceChangedPayload = {
  readonly agentId: AgentId;
  readonly previousResidenceLocationId: LocationId | null;
  readonly nextResidenceLocationId: LocationId;
  readonly capacityAtDecision: number | null;
  readonly occupancyBefore: number;
  readonly occupancyAfter: number;
  readonly reason: 'agent-choice' | 'migration-arrival';
  readonly policyVersion: string;
};

export type WorldEventPayloadByType = {
  readonly ResidentHousingChoiceEnabled: HousingChoiceState;
  readonly ResidentHousingStandardChosen: HousingStandardChoice;
  readonly ResidentPhysicalHousingRestEnabled: { readonly policy: PhysicalHousingRestPolicy };
  readonly ResidentRestEnabled: { readonly policy: ResidentRestPolicy };
  readonly ResidentHousingOccupancyEnabled: HousingOccupancyState;
  readonly ResidentHousingVacated: HousingVacated;
  readonly ResidentImmigrationEnabled: { readonly policy: ResidentImmigrationPolicy };
  readonly ResidentArrivalsEvaluated: ResidentArrivalsEvaluatedPayload;
  readonly ResidentArrived: ResidentArrivedPayload;
  readonly OutsideTraderEnabled: OutsideTraderEnabledPayload;
  readonly OutsideMarketSettled: OutsideMarketSettledPayload;
  readonly TownSafeguardsEnabled: TownSafeguardsEnabledPayload;
  readonly ResidentOrdersAutoConfirmed: ResidentOrdersAutoConfirmedPayload;
  readonly ResidentVitalityEnabled: { readonly policy: ResidentVitalityPolicy };
  readonly ResidentEstateSettled: ResidentEstateSettledPayload;
  readonly ResidentPublicHousingEnabled: { readonly state: PublicHousingState };
  readonly ResidentPublicEmploymentEnabled: { readonly state: PublicEmploymentState };
  readonly ResidentOpenLaborEnabled: { readonly policy: OpenLaborPolicy };
  readonly ResidentPublicGovernanceEnabled: {
    readonly policy: typeof PUBLIC_GOVERNANCE_POLICY;
    readonly grant: PublicJurisdictionGrant;
    readonly procedure: PublicProcedure;
    readonly institutionPolicy: TownGovernancePolicy;
  };
  readonly ResidentPremisesResourcePrincipalsEnabled: {
    readonly policy: { readonly version: 'premises-resource-principals-v2' };
  };
  readonly ResidentResourcePrincipalsEnabled: { readonly policy: ResourcePrincipalPolicy };
  readonly ResidentResourcePrincipalControlCommitted: {
    readonly actorId: string;
    readonly change: PrincipalControlChanged;
  };
  readonly ResidentPublicGovernanceCommitted: {
    readonly principalChange?: PrincipalControlChanged;
    readonly materialCommit?: ResidentMaterialsPayload;
    readonly premisesCommit?: ResidentPremisesPayload;
    readonly policyVersion: typeof PUBLIC_GOVERNANCE_POLICY.version;
    readonly events: readonly PublicGovernanceEvent[];
    readonly policyChange?: GovernancePolicyChangedPayload;
    readonly housingChange?: PublicHousingChanged;
    readonly employmentChange?: PublicEmploymentChanged;
    readonly publicPayment?: PublicPaymentCommit;
    /** public-offices-v1: `set-bank`, or invalidating an act that set it. */
    readonly bankChange?: PublicBankChanged;
    /** public-offices-v1: `set-immigration`, or invalidating an act that set it. */
    readonly immigrationChange?: ResidentImmigrationLimitsChanged;
    /** resident-driven-provision-v1: `set-relief`, or invalidating an act that set it. */
    readonly reliefChange?: PublicReliefChanged;
    /** town-transit-v1: `set-transit`, or invalidating an act that set it. */
    readonly transitChange?: PublicTransitChanged;
    /** public-services-v1: `set-services`, or invalidating an act that set it. */
    readonly servicesChange?: PublicServicesChanged;
    /** town-logistics-v1: `set-logistics`, or invalidating an act that set it. */
    readonly logisticsChange?: LogisticsTermsChanged;
    /** town-courts-v1: `set-courts`, or invalidating an act that set it. */
    readonly courtsChange?: CourtTermsChanged;
    /** town-courts-v1: a judge's `rule-case` act and the money and goods it moved. */
    readonly courtRuling?: CourtRulingCommit;
  };
  readonly PublicOfficesSettled: PublicOfficesSettledPayload;
  readonly PublicOfficeAppointed: PublicOfficeAppointedPayload;
  readonly PublicReliefSettled: PublicReliefSettledPayload;
  readonly PublicTransitRideBooked: PublicTransitRideBookedPayload;
  readonly PublicTransitRideCancelled: PublicTransitRideCancelledPayload;
  readonly PublicTransitDeparturesSettled: PublicTransitSettledPayload;
  readonly PublicCareCharged: PublicCareChargedPayload;
  readonly ResidentCourtCommitted: ResidentCourtPayload;
  /** agreements-v1 (gen2): the money one agreement, obligation or ruling step moves. */
  readonly ResidentAgreementSettled: AgreementSettlementPayload;
  /** town-clinic-v1 (gen2): a consultation's fee into the treasury. */
  readonly ClinicFeeCharged: ClinicFeeChargedPayload;
  readonly PublicCourtsSettled: PublicCourtsSettledPayload;
  readonly ResidentRestSessionChanged: Omit<ResidentRestEvent, 'type'> & {
    readonly departure?: ResidentDepartureActivitySource;
  };
  readonly ResidentStudyEnabled: ResidentStudyConfiguration;
  readonly ResidentStudyCommitted: ResidentStudyPayload;
  readonly ResidentEnterpriseControlCommitted: {
    readonly actorId: string;
    readonly event: EnterpriseControlEvent;
  };
  readonly PublicLaborEnabled: PublicLaborConfiguration;
  readonly PublicLaborCommitted: PublicLaborCommittedPayload;
  readonly ResidentTimeSettled: ResidentTimeSettledPayload;
  readonly ResidentLaborEnabled: ResidentLaborEnabledPayload;
  readonly ResidentEducationAuthorityEnabled: EducationAuthorityEnabledPayload;
  readonly ResidentProductiveEmploymentEnabled: ProductiveEmploymentState;
  readonly ResidentProductiveWagePaid: ProductiveWagePaidPayload;
  readonly ResidentLaborCommitted: ResidentLaborPayload;
  readonly ResidentExtractionEnabled: ResidentExtractionPayload;
  readonly ResidentMaterialsCommitted: ResidentMaterialsPayload;
  readonly ResidentPremisesCommitted: ResidentPremisesPayload;
  readonly PremisesFacilityUsePaid: PremisesFacilityUsePaidPayload;
  readonly ResidentEstateCreditCommitted: ResidentEstateCreditPayload;
  readonly ResidentSuccessionCommitted: ResidentSuccessionPayload;
  readonly ResidentAdmissionEnabled: ResidentAdmissionEnabledPayload;
  readonly ResidentCommonAccountsCommitted: ResidentCommonAccountsPayload;
  readonly ResidentCommerceCommitted: ResidentCommercePayload;
  /** town-logistics-v1: a parcel sent or collected. */
  readonly ResidentLogisticsCommitted: ResidentLogisticsPayload;
  readonly AgentRegistered: AgentRegisteredPayload;
  readonly AgentRegistrationRejected: AgentRegistrationRejectedPayload;
  readonly RenewableResourceRegenerated: RenewableResourceRegeneratedPayload;
  readonly RenewableResourceExtracted: RenewableResourceExtractedPayload;
  readonly CommodityProduced: CommodityProducedPayload;
  readonly TradeExecuted: TradeExecutedPayload;
  readonly ResourceTransferred: ResourceTransferredPayload;
  readonly CommodityConsumed: CommodityConsumedPayload;
  readonly DurableGoodExpired: DurableGoodExpiredPayload;
  readonly MarketPriceIndexRecorded: MarketPriceIndexRecordedPayload;
  readonly EconomicCompositionRecorded: EconomicCompositionRecordedPayload;
  readonly ExternalMarketRebalanced: ExternalMarketRebalancedPayload;
  readonly ExternalTradeExecuted: ExternalTradeExecutedPayload;
  readonly ExternalTradeBalancesDecayed: ExternalTradeBalancesDecayedPayload;
  readonly JobApplicationSubmitted: JobApplicationSubmittedPayload;
  readonly JobApplicationResolved: JobApplicationResolvedPayload;
  readonly JobAssigned: JobAssignedPayload;
  readonly RecruitmentCycleCompleted: RecruitmentCycleCompletedPayload;
  readonly ResidentialTierUpgraded: ResidentialTierUpgradedPayload;
  readonly AgentResidenceChanged: AgentResidenceChangedPayload;
  readonly HousingCapacityExpanded: HousingCapacityExpandedPayload;
  readonly ResidentialTierDowngraded: ResidentialTierDowngradedPayload;
  readonly ResidentialUpkeepCharged: ResidentialUpkeepChargedPayload;
  readonly ResidentialUpkeepArrearsUpdated: ResidentialUpkeepArrearsUpdatedPayload;
  readonly RegionalLandValueUpdated: RegionalLandValueUpdatedPayload;
  readonly RegionalServiceQualityUpdated: RegionalServiceQualityUpdatedPayload;
  readonly AgentTimeEffectsSettled: AgentTimeEffectsSettledPayload;
  readonly MedicalTreatmentCharged: MedicalTreatmentChargedPayload;
  readonly HouseholdCareTransferred: HouseholdCareTransferredPayload;
  readonly SocialInteractionCompleted: SocialInteractionCompletedPayload;
  readonly AgentTravelStarted: AgentTravelStartedPayload;
  readonly AgentLocationChanged: AgentLocationChangedPayload;
  readonly LocationObserved: LocationObservedPayload;
  readonly ConversationRecorded: ConversationRecordedPayload;
  readonly InventoryChanged: InventoryChangedPayload;
  readonly PhysiologyChanged: PhysiologyChangedPayload;
  readonly PhysiologicalDistressChanged: PhysiologicalDistressChangedPayload;
  readonly SafetyNetGranted: SafetyNetGrantedPayload;
  readonly WellbeingChanged: WellbeingChangedPayload;
  readonly MoodChanged: MoodChangedPayload;
  readonly ResidentIllnessChanged: ResidentIllnessChangedPayload;
  readonly ResidentMealRecorded: ResidentMealRecordedPayload;
  readonly EducationInvestmentPaid: EducationInvestmentPaidPayload;
  readonly EducationChanged: EducationChangedPayload;
  readonly EducationLevelChanged: EducationLevelChangedPayload;
  readonly EducationCompulsoryFeeCovered: EducationCompulsoryFeeCoveredPayload;
  readonly EducationExamApplicationSubmitted: EducationExamApplicationSubmittedPayload;
  readonly EducationExamResolved: EducationExamResolvedPayload;
  readonly EducationExamCycleCompleted: EducationExamCycleCompletedPayload;
  readonly AgentActivityTimeCommitted: AgentActivityTimeCommittedPayload;
  readonly WagePaid: WagePaidPayload;
  readonly ResidentParticipationEnded: ResidentParticipationEndedPayload;
  readonly EnterpriseFounded: EnterpriseFoundedPayload;
  readonly EnterpriseMemberJoined: EnterpriseMemberJoinedPayload;
  readonly EnterpriseFunded: EnterpriseFundedPayload;
  readonly EnterpriseInsolvencyStarted: EnterpriseInsolvencyStartedPayload;
  readonly EnterpriseSolvencyRestored: EnterpriseSolvencyRestoredPayload;
  readonly EnterpriseBankruptcyDeclared: EnterpriseBankruptcyDeclaredPayload;
  readonly EnterpriseDividendPaid: EnterpriseDividendPaidPayload;
  readonly EnterpriseClosed: EnterpriseClosedPayload;
  readonly EnterpriseJobPostingUpdated: EnterpriseJobPostingUpdatedPayload;
  readonly EnterpriseProductionLineSet: EnterpriseProductionLineSetPayload;
  readonly EnterpriseProductionLineAdded: EnterpriseProductionLineAddedPayload;
  readonly EnterpriseProductionLineActiveSet: EnterpriseProductionLineActiveSetPayload;
  readonly EnterpriseProductionLineRemoved: EnterpriseProductionLineRemovedPayload;
  readonly PassersByServed: PassersByServedPayload;
  readonly MarketStallOpened: MarketStallOpenedPayload;
  readonly StandingCropMatured: StandingCropMaturedPayload;
  readonly StandingCropSpoiled: StandingCropSpoiledPayload;
  readonly GoodsSpoiled: GoodsSpoiledPayload;
  readonly EnterpriseEquipmentValued: EnterpriseEquipmentValuedPayload;
  readonly ResidentOutworkDeparted: ResidentOutworkDepartedPayload;
  readonly ResidentOutworkArrivedOutside: ResidentOutworkArrivedOutsidePayload;
  readonly ResidentOutworkWageSettled: ResidentOutworkWageSettledPayload;
  readonly ResidentOutworkReturnStarted: ResidentOutworkReturnStartedPayload;
  readonly ResidentOutworkReturned: ResidentOutworkReturnedPayload;
  readonly ResidentOutworkHomeLeaveStarted: ResidentOutworkHomeLeaveStartedPayload;
  readonly ResidentOutworkArrivedHome: ResidentOutworkArrivedHomePayload;
  readonly ResidentOutworkReturnToWorkStarted: ResidentOutworkReturnToWorkStartedPayload;
  readonly ResidentOutworkReturnedToWork: ResidentOutworkReturnedToWorkPayload;
  readonly ResidentOutworkStayedHome: ResidentOutworkStayedHomePayload;
  readonly EnterpriseEmployeeLeft: EnterpriseEmployeeLeftPayload;
  readonly PublicJobLeft: PublicJobLeftPayload;
  readonly EnterpriseEmployeeLaidOff: EnterpriseEmployeeLaidOffPayload;
  readonly EnterpriseWageArrearsUpdated: EnterpriseWageArrearsUpdatedPayload;
  readonly StateOwnedSubsidySettled: StateOwnedSubsidySettledPayload;
  readonly PublicInfraUpgraded: PublicInfraUpgradedPayload;
  readonly IncomeTaxCharged: IncomeTaxChargedPayload;
  readonly TradeTaxCharged: TradeTaxChargedPayload;
  readonly DividendTaxCharged: DividendTaxChargedPayload;
  readonly SubsidyPaid: SubsidyPaidPayload;
  readonly PublicBudgetSpent: PublicBudgetSpentPayload;
  readonly DepositMade: DepositMadePayload;
  readonly WithdrawalMade: WithdrawalMadePayload;
  readonly LoanIssued: LoanIssuedPayload;
  readonly LoanRepaid: LoanRepaidPayload;
  readonly LoanDefaulted: LoanDefaultedPayload;
  readonly DepositInterestPaid: DepositInterestPaidPayload;
  readonly TimeWeightedDepositAccrualStarted: TimeWeightedDepositAccrualStartedPayload;
  readonly TimedDepositMade: TimedDepositMadePayload;
  readonly TimedWithdrawalMade: TimedWithdrawalMadePayload;
  readonly LoanInstallmentCollected: LoanInstallmentCollectedPayload;
  readonly DefaultedDebtSetOff: DefaultedDebtSetOffPayload;
  readonly DefaultedLoanRecovered: DefaultedLoanRecoveredPayload;
  readonly DefaultedLoanWrittenOff: DefaultedLoanWrittenOffPayload;
  readonly TimeWeightedDepositInterestPaid: TimeWeightedDepositInterestPaidPayload;
  readonly BankInterestCredited: BankInterestCreditedPayload;
  readonly TownBankSnapshotRecorded: TownBankSnapshotRecordedPayload;
  readonly ActionRejected: ActionRejectedPayload;
  readonly ShortTermMemoryRecorded: ShortTermMemoryRecordedPayload;
  readonly SimulationTimeAdvanced: SimulationTimeAdvancedPayload;
  readonly WeatherChanged: WeatherChangedPayload;
  readonly TownDayPhaseChanged: TownDayPhaseChangedPayload;
  readonly AgentAged: AgentAgedPayload;
  readonly AgentRetired: AgentRetiredPayload;
  readonly PensionPaid: PensionPaidPayload;
  readonly AgentDied: AgentDiedPayload;
  readonly AgentEmigrated: AgentEmigratedPayload;
  readonly LoanWrittenOff: LoanWrittenOffPayload;
  readonly DepositForfeited: DepositForfeitedPayload;
  readonly PetitionRaised: PetitionRaisedPayload;
  readonly PetitionSigned: PetitionSignedPayload;
  readonly PetitionThresholdReached: PetitionThresholdReachedPayload;
  readonly PetitionExpired: PetitionExpiredPayload;
  readonly GovernancePolicyChanged: GovernancePolicyChangedPayload;
  readonly GovernanceChangeRejected: GovernanceChangeRejectedPayload;
  readonly BulletinScheduled: BulletinScheduledPayload;
  readonly BulletinPosted: BulletinPostedPayload;
  readonly MatterRaised: MatterRaisedPayload;
  readonly MatterResponded: MatterRespondedPayload;
  readonly MatterAssigned: MatterAssignedPayload;
  readonly MatterProgressed: MatterProgressedPayload;
  readonly MatterClosed: MatterClosedPayload;
  readonly ConfrontationRecorded: ConfrontationRecordedPayload;
  readonly AttackRecorded: AttackRecordedPayload;
  readonly InterventionRecorded: InterventionRecordedPayload;
  readonly AgentOwnershipDeparted: AgentOwnershipDepartedPayload;
  readonly AgentOwnershipArrived: AgentOwnershipArrivedPayload;
} & W1EventPayloadByType &
  W2AEventPayloadByType &
  W2BEventPayloadByType &
  W2BCommerceEventPayloadByType &
  LeisureEventPayloadByType &
  W3EventPayloadByType &
  W4EventPayloadByType &
  InterTownEventPayloadByType &
  IndustryEventPayloadByType &
  ServiceEventPayloadByType &
  DemandCallEventPayloadByType &
  FactoryEventPayloadByType &
  OnlineTradeEventPayloadByType;

export type WorldEventType = keyof WorldEventPayloadByType;

export type WorldEventOf<TType extends WorldEventType> = EventEnvelope<
  TType,
  WorldEventPayloadByType[TType]
>;

export type WorldEvent = {
  readonly [TType in WorldEventType]: WorldEventOf<TType>;
}[WorldEventType];

export type AgentInventorySnapshot = Inventory;
import type {
  PUBLIC_GOVERNANCE_POLICY,
  PublicJurisdictionGrant,
  PublicProcedure,
  PublicGovernanceEvent,
} from '@aivilization/governance';
import type { TownGovernancePolicy } from '@aivilization/society';
