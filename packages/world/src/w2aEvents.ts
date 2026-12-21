/**
 * The W2a event payloads, frozen in Wave 0 (RFC §7 W2a.1).
 *
 * These are the facts later tracks commit. The appliers and command handlers arrive with their
 * tracks; W2a.2 joins this map into `WorldEventPayloadByType` through the central applier registry,
 * so a track only adds its registration row. Every field a replay can derive from an earlier fact
 * is optional, with an explicit normalization default, so an old snapshot reading a newer journal
 * never has to guess (AGENTS.md §4). Track B's built-stock hints are optional additions under the
 * same rule; a Wave 0 fact without them still validates and replays unchanged.
 */
import type { EventEnvelope } from '@aivilization/sim-core';
import type { AccountingTransaction } from '@aivilization/economy';
import type { CharterGrant, SubjectHolding } from '@aivilization/authority';
import type { QuantifiedAttributeBatchKey } from '@aivilization/materials';
import type { BuiltFloor, BuiltFloorUse } from '@aivilization/premises';
import type { EnvironmentFieldKind, NetworkConnectionMode } from '@aivilization/premises';
import type { LifeStage } from '@aivilization/society';
import type { EmergencyCategory } from '@aivilization/society';
import type { PartnershipMember, PartnershipTerms } from '@aivilization/enterprise';
type ApprenticeshipTerms = Readonly<Record<string, unknown>>;
type SkillTierV2 = string;
type SkillTierV2Evidence = Readonly<Record<string, unknown>>;
type SkillTierV2QualificationFact = Readonly<Record<string, unknown>>;
type PresenceSlotKind = string;

/** A charter grant was issued, suspended or amended (charter-kernel-v1). */
export type CharterEventPayload = {
  readonly grantId: string;
  readonly revision: number;
  readonly at: number;
  readonly grant?: CharterGrant;
  readonly holdings?: readonly SubjectHolding[];
  readonly reason?: string;
};

/** The built stock changed: completed, renovated, an extra floor, a use change, or demolition. */
export type BuiltStockEventPayload = {
  readonly buildingId: string;
  readonly parcelId: string;
  readonly at: number;
  readonly change: 'completed' | 'renovated' | 'added-floor' | 'use-changed' | 'demolished';
  readonly floors?: readonly BuiltFloor[];
  readonly condition?: number;
  readonly use?: BuiltFloorUse;
  readonly recoveredGoods?: Readonly<Record<string, number>>;
  readonly wasteGoods?: Readonly<Record<string, number>>;
  /**
   * Track B's non-breaking replay hints (optional, so a Wave 0 fact remains valid): the structural
   * law the building was built to and the process whose completion produced this fact. They let a
   * replay recompute the exact condition remainder and refuse a second completion of one process.
   */
  readonly specId?: string;
  readonly processId?: string;
};

/** The body of a newborn, as the birth registration records it. */
export type NewResidentFact = {
  readonly residentId: string;
  readonly displayName: string;
  readonly householdId: string;
  readonly locationId?: string | null;
  readonly residenceLocationId?: string | null;
  readonly physiology?: {
    readonly energy: number;
    readonly satiety: number;
    readonly health: number;
  };
  readonly inventory?: Readonly<Record<string, number>>;
};

/** A birth, a stage change, a brain threshold, a retirement, or guardianship established. */
export type LifeCourseEventPayload = {
  /**
   * The resident's age in simulation days when this fact was recorded (integration wiring). A town
   * founded with elders cannot derive it from `bornAtMs` (their birth precedes simulation time 0),
   * so the fact carries the measured age; absent keeps the derived value.
   */
  readonly ageDays?: number;
  readonly residentId: string;
  readonly at: number;
  readonly change:
    | 'born'
    | 'stage-changed'
    | 'brain-threshold'
    | 'retired'
    | 'guardianship-established';
  readonly stage?: LifeStage;
  readonly guardianId?: string;
  readonly wardId?: string;
  readonly pensionScheduleId?: string;
  /** The two partners whose consent produced a birth. */
  readonly partnerIds?: readonly string[];
  /** The pregnancy the birth completes; absent on non-birth life-course facts. */
  readonly pregnancyId?: string;
  /** The birth registration; absent on non-birth life-course facts. */
  readonly birthId?: string;
  /** The brain profile the age law grants at the threshold (`light`). */
  readonly profile?: 'light';
  /** The newborn's body, carried by the birth so replay adds no resident by guessing. */
  readonly newResident?: NewResidentFact;
  /**
   * A guardianship taken over: the guardian who died, whose guardianship ends with this one. The
   * new guardian is the next of the family, or `public` (the town) when the ward has none.
   */
  readonly succeeds?: string;
};

/** Both registered partners consented and the gestation period started. */
export type PregnancyStartedEventPayload = {
  readonly pregnancyId: string;
  readonly householdId: string;
  readonly partnerIds: readonly string[];
  readonly carryingPartnerId: string;
  readonly at: number;
  readonly dueAt: number;
  readonly gestationDays: number;
  readonly dailyCost: number;
  readonly laborCapacityMultiplier: number;
};

/**
 * childhood-v1 (gen2): a resident's labour capacity changed for a life reason (a pregnancy halves
 * it until the birth restores it). Work and production run at the capacity; 1 removes it.
 */
export type ResidentLaborCapacityChangedPayload = {
  readonly residentId: string;
  readonly multiplier: number;
  readonly reason: 'pregnancy' | 'birth';
  readonly at: number;
};

/** A ward's inherited amount passed into statutory guardianship custody. */
export type GuardianshipCustodyEventPayload = {
  readonly wardId: string;
  readonly guardianId: string;
  readonly at: number;
  readonly amount: number;
  readonly sourceEventId: string;
  readonly source: 'statutory';
};

/** A partnership formed from a charter and member contributions. */
export type PartnershipFormedEventPayload = {
  readonly enterpriseId: string;
  readonly partnershipId: string;
  readonly at: number;
  readonly members: readonly PartnershipMember[];
  /**
   * Track H addition (optional so a Wave 0 fact stays valid): the full charter clauses the
   * formation agreed to. A formation without it still records the member list.
   */
  readonly terms?: PartnershipTerms;
};

/** A partnership's committed contributions moved real balances into the firm (money conserved). */
export type PartnershipContributionTransferredPayload = {
  readonly enterpriseId: string;
  readonly partnershipId: string;
  readonly at: number;
  /** A balanced domestic transaction: every entry is a real account and the sum is zero. */
  readonly transaction: AccountingTransaction;
};

/** A partnership distributed surplus by its charter shares (money conserved). */
export type PartnershipProfitDistributedPayload = {
  readonly enterpriseId: string;
  readonly partnershipId: string;
  readonly at: number;
  readonly total: number;
  readonly shares: readonly { readonly memberId: string; readonly amount: number }[];
  /** A balanced domestic transaction from the firm's account to each member. */
  readonly transaction: AccountingTransaction;
};

/** A partnership dissolved by partner consent and settled remaining funds by charter shares. */
export type PartnershipDissolvedPayload = {
  readonly enterpriseId: string;
  readonly partnershipId: string;
  readonly at: number;
  readonly total: number;
  readonly shares: readonly { readonly memberId: string; readonly amount: number }[];
  /** Absent when the firm held zero balance at dissolution. */
  readonly transaction?: AccountingTransaction;
};

/** An apprenticeship agreement was formed: a job agreement carrying a training obligation. */
export type ApprenticeshipAgreedEventPayload = {
  readonly apprenticeshipId: string;
  readonly terms: ApprenticeshipTerms;
  readonly at: number;
};

/** Practice hours were recorded; supervised hours also count toward the training obligation. */
export type SkillTierPracticeV2RecordedPayload = {
  readonly residentId: string;
  readonly industryTag: string;
  readonly hours: number;
  readonly accumulatedHours: number;
  readonly at: number;
  readonly apprenticeshipId?: string;
  readonly masterPresent?: boolean;
  /** Supervised practice converted to training hours by the definition's factor (0 when absent). */
  readonly countedTrainingHours?: number;
  readonly accumulatedTrainingHours?: number;
};

/** A five-tier certificate was granted; certificates never decay. */
export type SkillTierCertificateV2GrantedPayload = {
  readonly qualification: SkillTierV2QualificationFact;
  readonly evidence: SkillTierV2Evidence;
};

/** A vocational-training process consumed classroom capacity, work hours and a fee. */
export type VocationalTrainingCompletedPayload = {
  readonly sessionId: string;
  readonly classroomId: string;
  readonly traineeId: string;
  readonly industryTag: string;
  readonly tier: SkillTierV2;
  readonly hours: number;
  readonly fee: number;
  readonly at: number;
  /** The balanced fee transfer from the trainee to the classroom's account, when one is charged. */
  readonly transaction?: AccountingTransaction;
  /** Present when the process also awarded the target certificate. */
  readonly qualification?: SkillTierV2QualificationFact;
};

/** A presence service slot reserved or released; a failed step releases atomically. */
export type PresenceServiceEventPayload = {
  readonly reservationId: string;
  readonly serviceId: string;
  readonly slotKind: PresenceSlotKind;
  readonly customerId: string;
  readonly at: number;
  readonly change: 'reserved' | 'released';
  readonly slotIndex?: number;
  readonly releasedBecause?: string;
  /**
   * Track C's replay hints (optional, so a Wave 0 fact stays valid): the exact interval, the
   * service capacity, the process and price, and the companion sessions freed with the slot.
   * Without them an old fact still replays as one opaque reservation.
   */
  readonly processId?: string;
  readonly capacity?: number;
  readonly from?: number;
  readonly to?: number;
  readonly price?: number;
  readonly companionSessionIds?: readonly string[];
};

/** A household durable was acquired, wore by real use, was repaired, or needs replacing. */
export type HouseholdDurableEventPayload = {
  readonly durableId: string;
  readonly ownerId: string;
  readonly at: number;
  readonly commodity?: string;
  readonly attributes?: Readonly<Record<string, number>>;
  readonly qualityTier?: number;
  readonly initialDurability?: number;
  readonly uses?: number;
  readonly elapsedMs?: number;
  readonly wear?: number;
  readonly remainingDurability?: number;
  readonly repaired?: number;
  readonly threshold?: number;
};

/** A visitor arrived in town or left; the boundary wallet stays outside domestic circulation. */
export type VisitorEventPayload = {
  readonly visitorId: string;
  readonly at: number;
  readonly change: 'arrived' | 'departed';
  readonly walletId?: string;
  readonly leftover?: number;
  /**
   * Track V's non-breaking additions: the boundary balance a visitor arrives with and the balance
   * left after a purchase. They let a replay check the wallet without a second ledger; a Wave 0
   * fact without them still validates (the wallet then starts at zero).
   */
  readonly initialBalance?: number;
  readonly walletBalanceAfter?: number;
};

/** A visitor bought a service or a good inside town: a boundary export paid from the wallet. */
export type VisitorSpentEventPayload = {
  readonly visitorId: string;
  readonly at: number;
  /** Positive magnitude credited to the seller and added to circulating money. */
  readonly amount: number;
  readonly sellerId: string;
  readonly sellerKind?: 'agent' | 'enterprise';
  readonly period: string;
  /** The boundary balance after the purchase; absent on an event that predates the field. */
  readonly walletBalanceAfter?: number;
  /** The balanced outside-wallet -> seller transaction; required by the Track V applier. */
  readonly transaction?: AccountingTransaction;
};

/** A scheduled external transfer (a pension benefit) paid to a town account. */
export type TransferSchedulePostedEventPayload = {
  readonly scheduleId: string;
  readonly kind: 'pension';
  readonly beneficiaryId: string;
  readonly period: string;
  readonly amount: number;
  readonly at: number;
  readonly transaction?: AccountingTransaction;
};

/** A classified subsidy was refused because its named budget account could not cover it. */
export type SectorSubsidyRefusedEventPayload = {
  readonly industryTag: string;
  readonly period: string;
  readonly budgetAccountId: string;
  readonly recipientId: string;
  readonly requestedAmount: number;
  readonly available: number;
  readonly reason: string;
  readonly at: number;
};

/** A network connection opened, a bill settled, or short supply rationed by a published rule. */
export type NetworkEventPayload = {
  readonly connectionId: string;
  readonly at: number;
  readonly change: 'connection-opened' | 'billed' | 'rationed';
  readonly carrier?: string;
  readonly mode?: NetworkConnectionMode;
  readonly quantity?: number;
  readonly amount?: number;
  readonly ruleId?: string;
  /** Optional domestic payer override (e.g. household head's agent id); absent uses `connection.accountId`. */
  readonly payerAccountId?: string;
  /** Optional state-owned utility enterprise receiving paid bill revenue; absent credits town treasury. */
  readonly payeeEnterpriseId?: string;
  /** Optional balanced double-entry accounting transaction for paid bills (domestic, zero supply delta). */
  readonly transaction?: AccountingTransaction;
  /** True when the payer lacked cash at billing time (bill recorded without debit; owed as an obligation). */
  readonly unpaid?: boolean;
};

/** Waste was collected into a stock or processed. */
export type WasteEventPayload = {
  readonly locationId: string;
  readonly at: number;
  readonly change: 'collected' | 'processed';
  readonly commodity?: string;
  readonly quantity?: number;
};

/** Track U: one period's network supply identity `produced + purchased === used + loss`. */
export type NetworkPeriodSettledPayload = {
  readonly carrier: string;
  readonly periodStart: number;
  readonly periodEnd: number;
  readonly produced: number;
  readonly purchased: number;
  readonly used: number;
  readonly loss: number;
  readonly outsideCost: number;
  readonly ruleId?: string;
  /** Optional state-owned utility enterprise whose stock supplied this period. */
  readonly supplierEnterpriseId?: string;
  /** Whole units deducted from `supplierEnterpriseId`'s warehouse stock for this period. */
  readonly suppliedFromStock?: number;
};

/** Track U: the town bought a network good from the outside as a boundary outflow. */
export type NetworkOutsidePurchasedPayload = {
  readonly carrier: string;
  readonly at: number;
  readonly quantity: number;
  readonly amount: number;
  readonly counterpartyId: string;
  readonly period: string;
};

/** Track U: a network asset was maintained or expanded through a process fact. */
export type NetworkAssetChangedPayload = {
  readonly assetId: string;
  readonly at: number;
  readonly change: 'maintained' | 'expanded';
  readonly condition?: number;
  readonly capacity?: number;
  readonly connectionPoints?: number;
  readonly processId?: string;
};

/** Track U: a meter was read by a worker; the reading is the fact, not a guess from the clock. */
export type MeterReadingRecordedPayload = {
  readonly meterId: string;
  readonly connectionId: string;
  readonly at: number;
  readonly reading: number;
  readonly readById: string;
  readonly laborMs: number;
};

/** Track U: waste was produced at a place by consumption or a process. */
export type WasteGeneratedPayload = {
  readonly locationId: string;
  readonly at: number;
  readonly change: 'generated';
  readonly commodity: string;
  readonly quantity: number;
  readonly source: 'consumption' | 'process';
  readonly processId?: string;
};

/** Track U: a committed byproduct or waste pile became a place-level field source. */
export type EnvironmentFieldSourcePayload = {
  readonly locationId: string;
  readonly at: number;
  readonly kind: EnvironmentFieldKind;
  readonly magnitude: number;
  readonly source: 'byproduct' | 'waste-pile';
};

/** Track U: a body stayed at a place and received a bounded dose-response effect. */
export type EnvironmentExposurePayload = {
  readonly residentId: string;
  readonly locationId: string;
  readonly at: number;
  readonly kind: EnvironmentFieldKind;
  readonly dwellMs: number;
  readonly reading: number;
  readonly effect: number;
  readonly healthDelta: number;
  readonly sleepQualityDelta: number;
  /** True when a paired `PhysiologyChanged` event applies the health delta (new commits); absent in legacy events. */
  readonly physiologyEventEmitted?: true;
};

/** A place-level field settled a reading or an exposure effect. */
export type EnvironmentFieldEventPayload = {
  readonly locationId: string;
  readonly at: number;
  readonly kind: EnvironmentFieldKind;
  readonly reading: number;
  readonly exposedResidentId?: string;
  readonly effect?: number;
};

/** A classified subsidy was paid from a named budget account with a balance. */
export type SectorSubsidyPaidPayload = {
  readonly industryTag: string;
  readonly period: string;
  readonly amount: number;
  readonly budgetAccountId: string;
  readonly recipientId: string;
  readonly at: number;
  /** Track V: the balanced budget -> recipient transfer; the applier refuses a supply change. */
  readonly transaction?: AccountingTransaction;
};

/** A sleep window batched non-exception messages, or an exception/emergency woke the sleeper. */
export type InterruptFilterEventPayload = {
  readonly residentId: string;
  readonly at: number;
  readonly change: 'batched' | 'woken';
  readonly messageIds?: readonly string[];
  readonly category?: EmergencyCategory;
  readonly senderId?: string;
};

/** A low-cash reminder was written for the owner only; nothing follows from it. */
export type LowCashReminderEventPayload = {
  readonly enterpriseId: string;
  readonly at: number;
  readonly balance: number;
  readonly threshold: number;
};

/** A combination law produced a quantified attribute batch, or a hidden value was revealed. */
export type AttributeEventPayload = {
  readonly batchId: string;
  readonly commodity: string;
  readonly at: number;
  readonly key?: QuantifiedAttributeBatchKey;
  readonly processId?: string;
  /**
   * Who owns the batch and how much it holds. Optional so the Wave 0 envelope stays readable; the
   * `attribute-space-v1` producer always records both, and the applier requires them for a produced
   * fact (the ledger is keyed by owner + commodity + quantized key).
   */
  readonly ownerId?: string;
  readonly quantity?: number;
  /** Where the batch sits; an on-site inspection needs it to prove presence. */
  readonly placeId?: string;
  readonly revealedTiming?: 'on-use' | 'on-inspection';
  readonly revealedToId?: string;
};

export const W2A_EVENT_TYPES = [
  'CharterGrantIssued',
  'CharterGrantSuspended',
  'CharterAmended',
  'BuiltStockCompleted',
  'BuiltStockRenovated',
  'BuiltStockDemolished',
  'ResidentBorn',
  'ResidentReachedBrainThreshold',
  'ResidentLifeStageChanged',
  'ResidentRetired',
  'GuardianshipEstablished',
  'GuardianshipCustodyRecorded',
  'PregnancyStarted',
  'ResidentLaborCapacityChanged',
  'PartnershipFormed',
  'PartnershipContributionTransferred',
  'PartnershipProfitDistributed',
  'PartnershipDissolved',
  'ApprenticeshipAgreed',
  'SkillTierPracticeV2Recorded',
  'SkillTierCertificateV2Granted',
  'VocationalTrainingCompleted',
  'PresenceServiceReserved',
  'PresenceServiceReleased',
  'HouseholdDurableAcquired',
  'HouseholdDurableWorn',
  'HouseholdDurableRepaired',
  'HouseholdDurableReplacementNeeded',
  'VisitorArrived',
  'VisitorDeparted',
  'VisitorSpent',
  'TransferSchedulePosted',
  'NetworkConnectionOpened',
  'NetworkUsageBilled',
  'NetworkRationed',
  'NetworkPeriodSettled',
  'NetworkOutsidePurchased',
  'NetworkAssetChanged',
  'MeterReadingRecorded',
  'WasteGenerated',
  'WasteCollected',
  'WasteProcessed',
  'EnvironmentFieldSourceRecorded',
  'EnvironmentFieldSettled',
  'EnvironmentExposureRecorded',
  'SectorSubsidyPaid',
  'SectorSubsidyRefused',
  'InterruptBatchDelivered',
  'InterruptExceptionWoken',
  'LowCashReminded',
  'AttributeBatchProduced',
  'AttributeRevealed',
] as const;
export type W2aEventType = (typeof W2A_EVENT_TYPES)[number];

export type W2AEventPayloadByType = {
  readonly CharterGrantIssued: CharterEventPayload;
  readonly CharterGrantSuspended: CharterEventPayload;
  readonly CharterAmended: CharterEventPayload;
  readonly BuiltStockCompleted: BuiltStockEventPayload;
  readonly BuiltStockRenovated: BuiltStockEventPayload;
  readonly BuiltStockDemolished: BuiltStockEventPayload;
  readonly ResidentBorn: LifeCourseEventPayload;
  readonly ResidentReachedBrainThreshold: LifeCourseEventPayload;
  readonly ResidentLifeStageChanged: LifeCourseEventPayload;
  readonly ResidentRetired: LifeCourseEventPayload;
  readonly GuardianshipEstablished: LifeCourseEventPayload;
  readonly GuardianshipCustodyRecorded: GuardianshipCustodyEventPayload;
  readonly PregnancyStarted: PregnancyStartedEventPayload;
  readonly ResidentLaborCapacityChanged: ResidentLaborCapacityChangedPayload;
  readonly PartnershipFormed: PartnershipFormedEventPayload;
  readonly PartnershipContributionTransferred: PartnershipContributionTransferredPayload;
  readonly PartnershipProfitDistributed: PartnershipProfitDistributedPayload;
  readonly PartnershipDissolved: PartnershipDissolvedPayload;
  readonly ApprenticeshipAgreed: ApprenticeshipAgreedEventPayload;
  readonly SkillTierPracticeV2Recorded: SkillTierPracticeV2RecordedPayload;
  readonly SkillTierCertificateV2Granted: SkillTierCertificateV2GrantedPayload;
  readonly VocationalTrainingCompleted: VocationalTrainingCompletedPayload;
  readonly PresenceServiceReserved: PresenceServiceEventPayload;
  readonly PresenceServiceReleased: PresenceServiceEventPayload;
  readonly HouseholdDurableAcquired: HouseholdDurableEventPayload;
  readonly HouseholdDurableWorn: HouseholdDurableEventPayload;
  readonly HouseholdDurableRepaired: HouseholdDurableEventPayload;
  readonly HouseholdDurableReplacementNeeded: HouseholdDurableEventPayload;
  readonly VisitorArrived: VisitorEventPayload;
  readonly VisitorDeparted: VisitorEventPayload;
  readonly VisitorSpent: VisitorSpentEventPayload;
  readonly TransferSchedulePosted: TransferSchedulePostedEventPayload;
  readonly NetworkConnectionOpened: NetworkEventPayload;
  readonly NetworkUsageBilled: NetworkEventPayload;
  readonly NetworkRationed: NetworkEventPayload;
  readonly NetworkPeriodSettled: NetworkPeriodSettledPayload;
  readonly NetworkOutsidePurchased: NetworkOutsidePurchasedPayload;
  readonly NetworkAssetChanged: NetworkAssetChangedPayload;
  readonly MeterReadingRecorded: MeterReadingRecordedPayload;
  readonly WasteGenerated: WasteGeneratedPayload;
  readonly WasteCollected: WasteEventPayload;
  readonly WasteProcessed: WasteEventPayload;
  readonly EnvironmentFieldSourceRecorded: EnvironmentFieldSourcePayload;
  readonly EnvironmentFieldSettled: EnvironmentFieldEventPayload;
  readonly EnvironmentExposureRecorded: EnvironmentExposurePayload;
  readonly SectorSubsidyPaid: SectorSubsidyPaidPayload;
  readonly SectorSubsidyRefused: SectorSubsidyRefusedEventPayload;
  readonly InterruptBatchDelivered: InterruptFilterEventPayload;
  readonly InterruptExceptionWoken: InterruptFilterEventPayload;
  readonly LowCashReminded: LowCashReminderEventPayload;
  readonly AttributeBatchProduced: AttributeEventPayload;
  readonly AttributeRevealed: AttributeEventPayload;
};

export type W2AEventOf<TType extends W2aEventType> = EventEnvelope<
  TType,
  W2AEventPayloadByType[TType]
>;

export type W2AEvent = {
  readonly [TType in W2aEventType]: W2AEventOf<TType>;
}[W2aEventType];
