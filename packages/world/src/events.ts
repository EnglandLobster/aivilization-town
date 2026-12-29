import type { OfferPull } from './customBook';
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
import type { FreightArrivedPayload } from './freight';
import type { PublicInfraOrderedPayload, PublicInfraUpgradedPayload } from './publicInfra';
import type { MarketStallOpenedPayload, MarketCrowdRecord } from './marketCalendar';
import type { PublicOfficeAppointedPayload } from './publicAppointments';
import type {
  EnterpriseOwnership,
  EnterprisePartnersChanged,
  JobPostingWords,
} from '@aivilization/enterprise';
import type {
  FirmLoanCollateral,
  LoanRateBreakdownItem,
  PublicBankChanged,
} from '@aivilization/credit';
import type { PublicOfficesSettledPayload } from './publicOffices';
import type { PublicPaymentCommit } from './publicPayment';
import type { PublicReliefSettledPayload } from './publicRelief';
import type { SuperiorAdvanceSettledPayload } from './superiorAdvance';
import type { FirmEquipmentDisposedPayload } from './firmCredit';
import type { EnterpriseBankruptcyChangedPayload, EnterpriseLiquidatedPayload } from './bankruptcy';
import type {
  TownBorrowingSettledPayload,
  TownBorrowStartCommit,
  TownProjectFundDrawnPayload,
} from './publicBorrowing';
import type { LogisticsTermsChanged, PublicReliefChanged } from '@aivilization/society';
import type { ResidentLogisticsPayload } from './residentLogistics';
import type { AgreementSettlementPayload } from './agreementSettlement';
import type { ClinicFeeChargedPayload } from './clinicCare';
import type {
  SocialInsuranceBenefitPaidPayload,
  SocialInsuranceFirmPaidPayload,
} from './socialInsurance';
import type { ResidentDepartureActivitySource } from './residentDepartureActivitySource';
import type { ResidentExitCapture } from './residentExitCapture';
import type { PhysicalHousingRestPolicy, PhysicalHousingRestEvidence } from '@aivilization/society';
import type { IllnessCause, ResidentMoodState } from '@aivilization/society';
import type { OpenLaborPolicy } from '@aivilization/society';
import type { HousingOccupancyState, HousingVacated } from '@aivilization/society';
import type { PublicHousingState, PublicHousingChanged } from '@aivilization/society';
import type { HousingChoiceState } from '@aivilization/society';
import type { ResidentVitalityPolicy } from '@aivilization/society';
import type { EarnedWageLeftOwingPayload, ResidentEstateSettledPayload } from './residentEstate';
import type { TownSafeguardsEnabledPayload } from './townSafeguards';
import type { ResidentOrdersAutoConfirmedPayload } from './residentCommerce';
import type { EnterpriseCapitalDistribution } from '@aivilization/enterprise';
import type { PublicEmploymentState, PublicEmploymentChanged } from '@aivilization/society';
import type { PublicLaborConfiguration, PublicLaborCommittedPayload } from './publicLaborModel';
import type { ResidentTimeSettledPayload } from './residentTimeSettlement';
import type { EducationAuthorityEnabledPayload } from './educationAuthority';
import type { QualificationOrigin } from '@aivilization/society';
import type { ResidentStudyConfiguration, ResidentStudyPayload } from './residentStudyModel';
import type { ResidentLaborEnabledPayload, ResidentLaborPayload } from './residentLaborModel';
import type { ResidentRestEvent, ResidentRestPolicy } from '@aivilization/society';
import type { ResidentCommercePayload } from './residentCommerce';
import type {
  AccountingTransaction,
  AmmPool,
  Inventory,
  InventoryQuantityResolution,
} from '@aivilization/economy';
import type { ShortTermMemoryRecord } from '@aivilization/memory';
import type {
  AgentId,
  CommandSource,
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
  RecruitmentApplicationResolutionStatus,
  RecruitmentResolutionReason,
  SocialRelationState,
  GovernanceChangeAuthority,
  GovernedSubsidyPolicy,
  PublicBudgetPolicy,
  TaxPolicy,
} from '@aivilization/society';
import type { LandPricedPayload } from './landPrices';
import type { SettlementEventPayloadByType } from './settlement';
import type { AgentTravelStartedPayload, TrafficHourBeganPayload } from './traffic';
import type { W1EventPayloadByType } from './w1Events';
import type { W2AEventPayloadByType } from './w2aEvents';
import type { W2BEventPayloadByType } from './w2bEvents';
import type { W2BCommerceEventPayloadByType } from './w2bCommerceEvents';
import type { W3EventPayloadByType } from './w3Events';
import type { IndustryEventPayloadByType } from './industryEvents';
import type { ServiceEventPayloadByType } from './serviceEvents';
import type { FactoryEventPayloadByType } from './industryFactoryEvents';
import type { OnlineTradeEventPayloadByType } from './onlineTrade';
import type { InterTownEventPayloadByType } from './interTownEvents';
import type {
  PUBLIC_GOVERNANCE_POLICY,
  PublicJurisdictionGrant,
  PublicProcedure,
  PublicGovernanceEvent,
} from '@aivilization/governance';
import type { TownGovernancePolicy } from '@aivilization/society';

export const RUNTIME_AGENT_REGISTRATION_POLICY_VERSION = 'runtime-agent-registration-v3';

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
  readonly trigger: IllnessCause;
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

export type EnterpriseFoundedPayload = {
  readonly enterpriseId: string;
  readonly name: string;
  readonly ownerAgentId: AgentId;
  readonly occupationName: string;
  readonly initialCapital: number;
  readonly ownerPreviousBalance: number;
  readonly ownerNextBalance: number;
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
  readonly enterpriseId: string;
  readonly ownerAgentId: AgentId;
  readonly wageOffer: number;
  readonly openSlots: number;
  readonly occupationName?: string;
  readonly says?: JobPostingWords;
};

/**
 * passers-by-v1: at a meal time, people passing through bought portions from the town's counters;
 * the money came from outside the town, the portions left with them.
 */
export type PassersByServedPayload = {
  /** The meal time served (a town instant); every meal time up to it is served. */
  readonly at: number;
  /** They came because the town's trade had drained it (absent: whoever comes by anyway). */
  readonly rescue?: true;
  /** Ordinary households of the town on their round (absent: people from outside it). */
  readonly households?: true;
  /** Materials for the house of this id, paid out of what its builders paid in. */
  readonly forHouse?: string;
  readonly servings: readonly {
    readonly offerId: string;
    readonly offerRevision: number;
    readonly commodity: string;
    readonly quantity: number;
    readonly unitPrice: number;
    readonly amount: number;
    /** The money, from outside into the account of whoever sold: in every book that reads one. */
    readonly transaction: AccountingTransaction;
  }[];
  /** What the shops drew when they chose, and what each missed by it; those like any other are left out. */
  readonly pulls?: readonly OfferPull[];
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
    readonly holder: 'agent' | 'enterprise' | 'shelf' | 'entrusted';
    /** The resident, the firm, or the counter offer; of what is somebody else's, whoever has it. */
    readonly id: string;
    /** Whose it is (`entrusted`). */
    readonly ownerId?: string;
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

/** firm-production-v1: the owner sets what the firm's work makes (its line). */
export type EnterpriseProductionLineSetPayload = {
  readonly enterpriseId: string;
  readonly actorId: AgentId;
  readonly recipeId: string;
  readonly industryTag?: string;
};

export type EnterpriseEmployeeLeftPayload = {
  readonly enterpriseId: string;
  readonly agentId: AgentId;
  readonly occupationName: string;
  readonly previousJob: string | null;
  /** Their contract ran out, they retired, or are gone from the town; absent: they gave notice. */
  readonly why?: 'term' | 'retired' | 'party-gone';
  /** What they said with it. */
  readonly words?: string;
};

/** A resident gives up their public job (a public post): the job ends; earned wages stay theirs. */
export type PublicJobLeftPayload = {
  readonly agentId: AgentId;
  readonly occupationName: string;
};

/** They do not want the post any more that they asked for. */
export type JobApplicationWithdrawnPayload = {
  readonly agentId: AgentId;
  readonly applicationId: string;
};

export type EnterpriseEmployeeLaidOffPayload = {
  readonly enterpriseId: string;
  readonly agentId: AgentId;
  readonly occupationName: string;
  readonly previousJob: string | null;
  /** What the owner said with it. */
  readonly words?: string;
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

/** Who holds a firm changed, with the money and goods that went in and out of it for that. */
export type EnterprisePartnersChangedPayload = Omit<EnterprisePartnersChanged, 'type'> & {
  readonly enterpriseId: string;
  /** Everybody who signed it; absent: a holder died or left the town. */
  readonly signedBy?: readonly string[];
};

export type EnterpriseDividendPaidPayload = {
  readonly enterpriseId: string;
  readonly totalAmount: number;
  /** How much of it was no profit but what had been put in: no dividend, and not taxed as one. */
  readonly returnedCapital?: number;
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
  readonly enterpriseId: string;
  readonly ownerAgentId: AgentId;
  readonly returnedBalance: number;
  readonly returnedInventory: Inventory;
  readonly employeeAgentIds: readonly AgentId[];
  readonly reason: 'owner-closed' | 'owner-departed' | 'liquidated';
  /**
   * Owner-departure closure only: the firm's cash burned out of the town
   * economy (the owner left; nobody inherits) and the inventory that
   * perished with the firm. returnedBalance/returnedInventory stay zero on
   * this variant; the departed owner is excluded from employeeAgentIds.
   */
  readonly burnedBalance?: number;
  readonly burnedInventory?: Inventory;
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

export type PublicBudgetSpentPayload = {
  readonly policyVersion: string;
  readonly service: string;
  readonly amount: number;
  readonly previousTreasury: number;
  readonly nextTreasury: number;
  readonly settledAt: number;
  readonly fundingDestination: 'public-service-account';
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
  readonly collateral?: FirmLoanCollateral;
  readonly guarantorId?: string;
  readonly rateBreakdown?: readonly LoanRateBreakdownItem[];
};

export type LoanAssumedPayload = {
  readonly loanId: LoanId;
  readonly borrowerAgentId: AgentId;
  readonly heirAgentId: AgentId;
  readonly assumedAt: number;
};

export type LoanDebtAdjustedPayload = {
  readonly loanId: LoanId;
  readonly borrowerAgentId: AgentId;
  readonly adjustedAt: number;
  readonly principalAfter: number;
  readonly interestAfter: number;
  readonly termDaysAfter: number;
  readonly missedPaymentsAfter: number;
  readonly statusAfter: 'active' | 'defaulted' | 'repaid' | 'written-off';
  readonly reason: string;
  readonly collateralEnforcedAt?: number;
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

export type ResourceTransferredPayload = {
  readonly quantityResolution?: InventoryQuantityResolution;
  readonly sourceAgentId: AgentId;
  readonly targetAgentId: AgentId;
  readonly commodityName: string;
  readonly quantity: number;
  readonly note?: string;
  /** Taken from the family's goods at home by whoever eats or cooks there. */
  readonly atHome?: 'eat' | 'cook';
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
  /** The family who live there with them: the home is fitted out for all of them. */
  readonly housemateIds?: readonly AgentId[];
  /** They live with somebody whose home is that far already: nothing is paid. */
  readonly homeKeeperId?: AgentId;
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
  readonly travelDurationSeconds?: number;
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
  /** The town they had their home in, when not this one: it counts them among its dead. */
  readonly homeTown?: string;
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
  /** `own-decision`: a resident of the open town who left by their own act (`town-departure-v1`). */
  readonly cause: 'dissatisfaction' | 'own-decision';
  readonly emigratedAt: number;
  /** Settled wellbeing that drove a dissatisfied departure (the policy fallback when unset). */
  readonly wellbeing?: number;
  /** Age at departure in simulation days; present only with a lifecycle policy. */
  readonly ageDays?: number;
  /** The town they had their home in, when not this one. */
  readonly homeTown?: string;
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
  readonly ResidentPhysicalHousingRestEnabled: { readonly policy: PhysicalHousingRestPolicy };
  readonly ResidentRestEnabled: { readonly policy: ResidentRestPolicy };
  readonly ResidentHousingOccupancyEnabled: HousingOccupancyState;
  readonly ResidentHousingVacated: HousingVacated;
  readonly TownSafeguardsEnabled: TownSafeguardsEnabledPayload;
  readonly ResidentOrdersAutoConfirmed: ResidentOrdersAutoConfirmedPayload;
  readonly ResidentVitalityEnabled: { readonly policy: ResidentVitalityPolicy };
  readonly ResidentEstateSettled: ResidentEstateSettledPayload;
  readonly EarnedWageLeftOwing: EarnedWageLeftOwingPayload;
  readonly ResidentPublicHousingEnabled: { readonly state: PublicHousingState };
  readonly ResidentPublicEmploymentEnabled: { readonly state: PublicEmploymentState };
  readonly ResidentOpenLaborEnabled: { readonly policy: OpenLaborPolicy };
  readonly ResidentPublicGovernanceEnabled: {
    readonly policy: typeof PUBLIC_GOVERNANCE_POLICY;
    readonly grant: PublicJurisdictionGrant;
    readonly procedure: PublicProcedure;
    readonly institutionPolicy: TownGovernancePolicy;
  };
  readonly ResidentPublicGovernanceCommitted: {
    readonly policyVersion: typeof PUBLIC_GOVERNANCE_POLICY.version;
    readonly events: readonly PublicGovernanceEvent[];
    readonly policyChange?: GovernancePolicyChangedPayload;
    readonly housingChange?: PublicHousingChanged;
    readonly employmentChange?: PublicEmploymentChanged;
    readonly publicPayment?: PublicPaymentCommit;
    /** public-offices-v1: `set-bank`, or invalidating an act that set it. */
    readonly bankChange?: PublicBankChanged;
    /** resident-driven-provision-v1: `set-relief`, or invalidating an act that set it. */
    readonly reliefChange?: PublicReliefChanged;
    /** town-logistics-v1: `set-logistics`, or invalidating an act that set it. */
    readonly logisticsChange?: LogisticsTermsChanged;
    readonly townBorrow?: TownBorrowStartCommit;
  };
  readonly PublicOfficesSettled: PublicOfficesSettledPayload;
  readonly PublicOfficeAppointed: PublicOfficeAppointedPayload;
  readonly PublicReliefSettled: PublicReliefSettledPayload;
  /** agreements-v1 (gen2): the money one agreement, obligation or ruling step moves. */
  readonly ResidentAgreementSettled: AgreementSettlementPayload;
  /** town-clinic-v1 (gen2): a consultation's fee into the treasury. */
  readonly ClinicFeeCharged: ClinicFeeChargedPayload;
  readonly SocialInsuranceBenefitPaid: SocialInsuranceBenefitPaidPayload;
  readonly SocialInsuranceFirmPaid: SocialInsuranceFirmPaidPayload;
  readonly ResidentRestSessionChanged: Omit<ResidentRestEvent, 'type'> & {
    readonly departure?: ResidentDepartureActivitySource;
  };
  readonly ResidentStudyEnabled: ResidentStudyConfiguration;
  readonly ResidentStudyCommitted: ResidentStudyPayload;
  readonly PublicLaborEnabled: PublicLaborConfiguration;
  readonly PublicLaborCommitted: PublicLaborCommittedPayload;
  readonly ResidentTimeSettled: ResidentTimeSettledPayload;
  readonly ResidentLaborEnabled: ResidentLaborEnabledPayload;
  readonly ResidentEducationAuthorityEnabled: EducationAuthorityEnabledPayload;
  readonly ResidentLaborCommitted: ResidentLaborPayload;
  readonly ResidentCommerceCommitted: ResidentCommercePayload;
  /** town-logistics-v1: a parcel sent or collected. */
  readonly ResidentLogisticsCommitted: ResidentLogisticsPayload;
  readonly ResourceTransferred: ResourceTransferredPayload;
  readonly CommodityConsumed: CommodityConsumedPayload;
  readonly DurableGoodExpired: DurableGoodExpiredPayload;
  readonly ExternalMarketRebalanced: ExternalMarketRebalancedPayload;
  readonly JobApplicationSubmitted: JobApplicationSubmittedPayload;
  readonly JobApplicationResolved: JobApplicationResolvedPayload;
  readonly JobAssigned: JobAssignedPayload;
  readonly RecruitmentCycleCompleted: RecruitmentCycleCompletedPayload;
  readonly ResidentialTierUpgraded: ResidentialTierUpgradedPayload;
  readonly AgentResidenceChanged: AgentResidenceChangedPayload;
  readonly ResidentialUpkeepCharged: ResidentialUpkeepChargedPayload;
  readonly ResidentialUpkeepArrearsUpdated: ResidentialUpkeepArrearsUpdatedPayload;
  readonly MedicalTreatmentCharged: MedicalTreatmentChargedPayload;
  readonly SocialInteractionCompleted: SocialInteractionCompletedPayload;
  readonly AgentTravelStarted: AgentTravelStartedPayload;
  readonly AgentLocationChanged: AgentLocationChangedPayload;
  readonly InventoryChanged: InventoryChangedPayload;
  readonly PhysiologyChanged: PhysiologyChangedPayload;
  readonly WellbeingChanged: WellbeingChangedPayload;
  readonly MoodChanged: MoodChangedPayload;
  readonly ResidentIllnessChanged: ResidentIllnessChangedPayload;
  readonly ResidentMealRecorded: ResidentMealRecordedPayload;
  readonly EducationChanged: EducationChangedPayload;
  readonly EducationLevelChanged: EducationLevelChangedPayload;
  readonly EducationExamApplicationSubmitted: EducationExamApplicationSubmittedPayload;
  readonly EducationExamResolved: EducationExamResolvedPayload;
  readonly EducationExamCycleCompleted: EducationExamCycleCompletedPayload;
  readonly AgentActivityTimeCommitted: AgentActivityTimeCommittedPayload;
  readonly EnterpriseFounded: EnterpriseFoundedPayload;
  readonly EnterpriseMemberJoined: EnterpriseMemberJoinedPayload;
  readonly EnterpriseFunded: EnterpriseFundedPayload;
  readonly EnterprisePartnersChanged: EnterprisePartnersChangedPayload;
  readonly EnterpriseDividendPaid: EnterpriseDividendPaidPayload;
  readonly EnterpriseClosed: EnterpriseClosedPayload;
  readonly EnterpriseJobPostingUpdated: EnterpriseJobPostingUpdatedPayload;
  readonly EnterpriseProductionLineSet: EnterpriseProductionLineSetPayload;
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
  readonly JobApplicationWithdrawn: JobApplicationWithdrawnPayload;
  readonly EnterpriseEmployeeLaidOff: EnterpriseEmployeeLaidOffPayload;
  readonly StateOwnedSubsidySettled: StateOwnedSubsidySettledPayload;
  readonly PublicInfraOrdered: PublicInfraOrderedPayload;
  readonly PublicInfraUpgraded: PublicInfraUpgradedPayload;
  readonly DividendTaxCharged: DividendTaxChargedPayload;
  readonly PublicBudgetSpent: PublicBudgetSpentPayload;
  readonly LoanIssued: LoanIssuedPayload;
  readonly LoanRepaid: LoanRepaidPayload;
  readonly LoanDefaulted: LoanDefaultedPayload;
  readonly TimeWeightedDepositAccrualStarted: TimeWeightedDepositAccrualStartedPayload;
  readonly TimedDepositMade: TimedDepositMadePayload;
  readonly TimedWithdrawalMade: TimedWithdrawalMadePayload;
  readonly LoanInstallmentCollected: LoanInstallmentCollectedPayload;
  readonly DefaultedDebtSetOff: DefaultedDebtSetOffPayload;
  readonly DefaultedLoanRecovered: DefaultedLoanRecoveredPayload;
  readonly DefaultedLoanWrittenOff: DefaultedLoanWrittenOffPayload;
  readonly TimeWeightedDepositInterestPaid: TimeWeightedDepositInterestPaidPayload;
  readonly ActionRejected: ActionRejectedPayload;
  readonly ShortTermMemoryRecorded: ShortTermMemoryRecordedPayload;
  readonly SimulationTimeAdvanced: SimulationTimeAdvancedPayload;
  readonly TownDayPhaseChanged: TownDayPhaseChangedPayload;
  readonly AgentDied: AgentDiedPayload;
  readonly AgentEmigrated: AgentEmigratedPayload;
  readonly LoanWrittenOff: LoanWrittenOffPayload;
  readonly DepositForfeited: DepositForfeitedPayload;
} & W1EventPayloadByType &
  W2AEventPayloadByType &
  W2BEventPayloadByType &
  W2BCommerceEventPayloadByType &
  W3EventPayloadByType &
  InterTownEventPayloadByType &
  IndustryEventPayloadByType &
  ServiceEventPayloadByType &
  FactoryEventPayloadByType &
  OnlineTradeEventPayloadByType &
  SettlementEventPayloadByType & {
    readonly TrafficHourBegan: TrafficHourBeganPayload;
    readonly LandPriced: LandPricedPayload;
    readonly SuperiorAdvanceSettled: SuperiorAdvanceSettledPayload;
    readonly TownBorrowingSettled: TownBorrowingSettledPayload;
    readonly TownProjectFundDrawn: TownProjectFundDrawnPayload;
    readonly LoanAssumed: LoanAssumedPayload;
    readonly LoanDebtAdjusted: LoanDebtAdjustedPayload;
    readonly FirmEquipmentDisposed: FirmEquipmentDisposedPayload;
    readonly EnterpriseBankruptcyChanged: EnterpriseBankruptcyChangedPayload;
    readonly EnterpriseLiquidated: EnterpriseLiquidatedPayload;
    readonly FreightArrived: FreightArrivedPayload;
  };

export type WorldEventType = keyof WorldEventPayloadByType;

export type WorldEventOf<TType extends WorldEventType> = EventEnvelope<
  TType,
  WorldEventPayloadByType[TType]
>;

export type WorldEvent = {
  readonly [TType in WorldEventType]: WorldEventOf<TType>;
}[WorldEventType];
