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
import type { DirectiveScope } from '@aivilization/authority';
import type { QuantifiedAttributeBatchKey } from '@aivilization/materials';
import type { BuiltFloor, BuiltFloorUse } from '@aivilization/premises';
import type { EnvironmentFieldKind, NetworkConnectionMode } from '@aivilization/premises';
import type { LifeStage } from '@aivilization/society';
import type { EmergencyCategory } from '@aivilization/society';
import type { PartnershipMember } from '@aivilization/enterprise';
import type { GuaranteeTerms } from '@aivilization/credit';
import type { PresenceSlotKind } from '@aivilization/commerce';

/** A charter grant was issued, suspended or amended (charter-kernel-v1). */
export type CharterEventPayload = {
  readonly grantId: string;
  readonly revision: number;
  readonly at: number;
  readonly grant?: CharterGrant;
  readonly holdings?: readonly SubjectHolding[];
  readonly reason?: string;
};

/** A manager issued one directive, or a directive outside the agreed scope returned to the person. */
export type DirectiveEventPayload = {
  readonly directiveId: string;
  readonly managerId: string;
  readonly workerId: string;
  readonly agreementId: string;
  readonly at: number;
  readonly scope?: DirectiveScope;
  readonly withinScope?: boolean;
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
};

/** A guarantee given or recourse taken against the guarantor's existing balance. */
export type GuaranteeEventPayload = {
  readonly guaranteeId: string;
  readonly contractId: string;
  readonly at: number;
  readonly change: 'given' | 'recourse';
  readonly terms?: GuaranteeTerms;
  readonly amount?: number;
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
};

/** Waste was collected into a stock or processed. */
export type WasteEventPayload = {
  readonly locationId: string;
  readonly at: number;
  readonly change: 'collected' | 'processed';
  readonly commodity?: string;
  readonly quantity?: number;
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
  'DirectiveIssued',
  'DirectiveReturned',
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
  'PartnershipFormed',
  'GuaranteeGiven',
  'GuaranteeRecourseTaken',
  'PresenceServiceReserved',
  'PresenceServiceReleased',
  'VisitorArrived',
  'VisitorDeparted',
  'VisitorSpent',
  'TransferSchedulePosted',
  'NetworkConnectionOpened',
  'NetworkUsageBilled',
  'NetworkRationed',
  'WasteCollected',
  'EnvironmentFieldSettled',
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
  readonly DirectiveIssued: DirectiveEventPayload;
  readonly DirectiveReturned: DirectiveEventPayload;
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
  readonly PartnershipFormed: PartnershipFormedEventPayload;
  readonly GuaranteeGiven: GuaranteeEventPayload;
  readonly GuaranteeRecourseTaken: GuaranteeEventPayload;
  readonly PresenceServiceReserved: PresenceServiceEventPayload;
  readonly PresenceServiceReleased: PresenceServiceEventPayload;
  readonly VisitorArrived: VisitorEventPayload;
  readonly VisitorDeparted: VisitorEventPayload;
  readonly VisitorSpent: VisitorSpentEventPayload;
  readonly TransferSchedulePosted: TransferSchedulePostedEventPayload;
  readonly NetworkConnectionOpened: NetworkEventPayload;
  readonly NetworkUsageBilled: NetworkEventPayload;
  readonly NetworkRationed: NetworkEventPayload;
  readonly WasteCollected: WasteEventPayload;
  readonly EnvironmentFieldSettled: EnvironmentFieldEventPayload;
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
