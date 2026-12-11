import type { AccountingTransaction } from '@aivilization/economy';
import type {
  AgreementBreachFact,
  DueSchedule,
  ExactRevisionConsent,
} from '@aivilization/authority';
import type {
  BilateralLoanContract,
  PledgeDefaultTransfer,
  PledgeableAssetKind,
} from '@aivilization/credit';
import type {
  QualificationRevocationFact,
  SkillTierEvidence,
  SkillTierQualificationFact,
} from '@aivilization/society';
import type { StandingOrderTerms } from '@aivilization/commerce';
import type { EventEnvelope } from '@aivilization/sim-core';

/**
 * The W1 event payloads, frozen in Wave 0 (RFC §3, §6 W1.1).
 *
 * These are the facts a later track commits; the appliers and command handlers that produce them
 * arrive with their tracks. Every field a replay can derive from an earlier fact is optional, and
 * every new field is optional with an explicit normalization default, so an old snapshot reading a
 * newer journal never has to guess (AGENTS.md §4). Nothing here is added to the `WorldEvent` union
 * yet: a type alone cannot change a town's bytes, and the union is extended per track with its
 * applier.
 */

/** A process session started, interrupted, resumed or completed (production-process-v2). */
export type ProcessSessionEventPayload = {
  readonly sessionId: string;
  readonly processId: string;
  readonly actorId: string;
  readonly stationId: string;
  readonly startedAt: number;
  readonly skillTier?: 'general' | 'skilled' | 'professional';
  readonly siteSlot?: number;
  readonly toolBatchIds?: readonly string[];
  /** Set on completion or interruption; the final facts a replay needs. */
  readonly endedAt?: number;
  readonly outputs?: Readonly<Record<string, number>>;
  readonly byproducts?: Readonly<Record<string, number>>;
  readonly wearByBatch?: Readonly<Record<string, number>>;
  readonly reason?: string;
};

/** A batch spoiled at a touch or the daily checkpoint (production-process-v2). */
export type BatchSpoiledEventPayload = {
  readonly batchId: string;
  readonly commodity: string;
  readonly quantity: number;
  readonly at: number;
  readonly processId?: string;
};

/** A standing order executed one purchase or stopped for one closed-set reason. */
export type StandingOrderEventPayload = {
  readonly orderId: string;
  readonly at: number;
  /** The checkpoint that decided this fact; the applier uses it to keep the daily spend bucket. */
  readonly dayIndex?: number;
  readonly buyerId?: string;
  readonly sellerId?: string;
  readonly commodity?: string;
  readonly executed?: {
    readonly quantity: number;
    readonly unitPrice: number;
    readonly total: number;
  };
  readonly stoppedBecause?: string;
  readonly detail?: string;
  /**
   * The goods the execution delivered in the same commit as the money. Absent on an execution
   * committed before a handler delivered stock: replay keeps the historical meaning (money only)
   * instead of inventing a delivery.
   */
  readonly delivery?: {
    readonly commodity: string;
    readonly quantity: number;
    readonly sellerId: string;
    readonly buyerId: string;
    /**
     * The seller's tracked batches the delivery moved, FIFO, in the same commit: each consumed
     * batch names the batch the buyer receives with the same dates, and a batch that spoiled at
     * the touch is the seller's loss. Absent on a delivery of untracked stock and on an execution
     * committed before batch-aware delivery; replay then moves only the commodity totals.
     */
    readonly batchMovements?: readonly StandingOrderBatchMovement[];
  };
  /** The balanced buyer-to-seller movement; replay reads the same amounts from the payload. */
  readonly transaction?: AccountingTransaction;
};

/** A standing order written, confirmed, paused or cancelled by its buyer. */
export type StandingOrderChangedPayload = {
  readonly orderId: string;
  readonly at: number;
  readonly status: 'draft' | 'active' | 'paused' | 'cancelled';
  readonly revision: number;
  readonly origin?: 'resident' | 'founding-draft';
  readonly terms?: StandingOrderTerms;
  /** The instant the resident confirmed the exact revision; absent only for an unconfirmed draft. */
  readonly confirmedAt?: number;
};

/** A served meal consumed on the spot (dining is a process with a customer present). */
export type DiningServiceServedPayload = {
  readonly orderId: string;
  readonly sellerId: string;
  readonly customerId: string;
  readonly chefId: string;
  readonly processId: string;
  readonly commodity: string;
  readonly quantity: number;
  readonly unitPrice: number;
  readonly total: number;
  readonly at: number;
  /** The reserved interval; absent on an old fact whose occupancy cannot be reconstructed. */
  readonly from?: number;
  readonly to?: number;
  readonly seatStationId: string;
  readonly seatSlot: number;
  readonly kitchenStationId: string;
  readonly kitchenSlot: number;
  readonly experience: {
    readonly hot: boolean;
    readonly freshlyMade: boolean;
    readonly seated: boolean;
  };
};

/** A lease signed, transferred, subleased, charged rent or breached (land-tenure-v1). */
export type LeaseEventPayload = {
  readonly leaseId: string;
  readonly parcelId: string;
  readonly lessorId: string;
  readonly lesseeId: string;
  readonly use: string;
  readonly from: number;
  readonly to: number;
  readonly rentPerPeriod?: number;
  readonly parentLeaseId?: string;
  readonly at?: number;
  readonly because?: string;
  /**
   * A public grant's premium, moved from the grantee to the treasury in the same commit. Absent on
   * a grant without a premium and on a fact committed before the premium moved with it; replay then
   * keeps the historical meaning (no money).
   */
  readonly transaction?: AccountingTransaction;
};

/** A sector-tax assessment collected into the treasury (sector-tax-v1). */
export type SectorTaxChargedPayload = {
  readonly assessmentId: string;
  readonly industryTag: string;
  readonly base: number;
  readonly threshold: number;
  readonly rateBps: number;
  readonly amount: number;
  readonly payerKind: 'agent' | 'enterprise';
  readonly payerId: string;
  readonly treasuryAccountId: string;
  readonly at: number;
  /** Absent for a zero assessment, which moves no money and records no entry. */
  readonly transaction?: AccountingTransaction;
};

/** A pledge registered, released, or transferred because its contract defaulted. */
export type PledgeEventPayload = {
  readonly pledgeId: string;
  readonly assetId: string;
  readonly assetKind: 'durable-batch' | 'inventory-batch' | 'lease';
  readonly debtorId: string;
  readonly lenderId: string;
  readonly value?: number;
  readonly contractId?: string;
  readonly at: number;
  readonly releasedAt?: number;
  /** Why the lien ended, when the release fact carried it; absent on older facts. */
  readonly reason?: 'repaid' | 'manual' | 'cancelled';
};

/** A pledged asset moved to the lender because its contract defaulted (secured-credit-v1). */
export type PledgeDefaultTransferredPayload = PledgeDefaultTransfer & {
  readonly assetKind: PledgeableAssetKind;
};

/** Practice hours accumulated toward a qualification (skill-tiers-v1). */
export type SkillTierPracticeRecordedPayload = {
  readonly residentId: string;
  readonly industryTag: string;
  readonly hours: number;
  readonly accumulatedHours: number;
  readonly at: number;
};

/** An earned tier and the evidence it was earned on (skill-tiers-v1). */
export type SkillTierQualificationGrantedPayload = {
  readonly qualification: SkillTierQualificationFact;
  readonly evidence: SkillTierEvidence;
};

/** An explicit revocation, the only way a tier goes down (skill-tiers-v1). */
export type SkillTierQualificationRevokedPayload = {
  readonly revocation: QualificationRevocationFact;
};

/** A bilateral loan issued between two named parties (secured-credit-v1). */
export type BilateralLoanIssuedPayload = {
  readonly contract: BilateralLoanContract;
  readonly due: DueSchedule;
  readonly consent: ExactRevisionConsent;
  readonly issuedAt: number;
  /**
   * The principal's lender-to-borrower movement, committed with the loan. Absent on a fact
   * committed before the loan moved money with it; replay then keeps the historical meaning.
   */
  readonly transaction?: AccountingTransaction;
};

/** A bilateral loan payment: interest first, then principal (secured-credit-v1). */
export type BilateralLoanPaidPayload = {
  readonly contractId: string;
  readonly at: number;
  readonly amount: number;
  readonly interestPaid: number;
  readonly principalPaid: number;
  readonly status: 'active' | 'repaid';
  readonly releasedPledgeIds: readonly string[];
  /** The borrower-to-lender movement of this payment; absent on an older fact (no money). */
  readonly transaction?: AccountingTransaction;
};

/** One missed due movement recorded as an agreement breach fact (secured-credit-v1). */
export type BilateralLoanBreachedPayload = {
  readonly contractId: string;
  readonly breach: AgreementBreachFact;
  readonly missedMovements: number;
  readonly accruedInterest: number;
};

/** The contract's default clause ran; only its pledged assets moved (secured-credit-v1). */
export type BilateralLoanDefaultedPayload = {
  readonly contractId: string;
  readonly at: number;
  readonly missedMovements: number;
  readonly transfers: readonly PledgeDefaultTransfer[];
};

/**
 * One tracked batch a port export moved: a consumed tracked batch or a batch that spoiled at the
 * touch. The quantity a trade moves beyond these is untracked inventory. Absent on an old trade
 * fact, which moved only the commodity total.
 */
export type PortBatchMovement = {
  readonly type: 'PerishableBatchConsumed' | 'BatchSpoiled';
  readonly batchId: string;
  readonly commodity: string;
  readonly quantity: number;
  readonly at: number;
  readonly ownerId: string;
};

/** One seller batch a standing-order delivery moved; a consumed batch reappears with the buyer. */
export type StandingOrderBatchMovement = PortBatchMovement & {
  readonly received?: {
    readonly batchId: string;
    readonly producedAt: number;
    readonly expiresAt?: number;
  };
};

/** A port v3 trade settled (outside-port-v3). */
export type PortTradeSettledV3Payload = {
  /** The resident or enterprise whose balance and inventory moved. */
  readonly actorId?: string;
  readonly asEnterpriseId?: string;
  readonly commodity: string;
  readonly direction: 'import' | 'export';
  readonly quantity: number;
  readonly referencePrice: number;
  readonly unitPrice: number;
  readonly freight: number;
  readonly total: number;
  readonly at: number;
  readonly counterparty: 'outside';
  /**
   * The tracked batches an export moved in the same atomic commit. Absent for imports and for an
   * export committed before batch-aware delivery; replay then moves only the commodity total.
   */
  readonly batchMovements?: readonly PortBatchMovement[];
  /** The balanced transfer of cash across the boundary; the BoP classifier reads it. */
  readonly transaction?: AccountingTransaction;
};

/**
 * A definition transfer posted (definition-transfers-v1), or an operator's counterfactual
 * intervention (`counterfactual-lab-v1`, kind `intervention`): money from a named outside account
 * into a town account, recorded in the balance of payments as a transfer.
 */
export type DefinitionTransferPostedPayload = {
  readonly ruleId: string;
  readonly kind: 'superior-grant' | 'remittance' | 'intervention';
  readonly period: string;
  readonly amount: number;
  readonly accountId: string;
  readonly householdId?: string;
  readonly at: number;
  /** The balanced transfer of cash from outside into the town account; the BoP classifier reads it. */
  readonly transaction?: AccountingTransaction;
};

/** A reporting period closed: the enterprise PnL and household ledger are facts from here. */
export type ReportPeriodClosedPayload = {
  readonly period: string;
  readonly from: number;
  readonly to: number;
  readonly enterpriseIds?: readonly string[];
  readonly householdIds?: readonly string[];
};

/** The W1 event vocabulary a track may extend the world union with. */
export const W1_EVENT_TYPES = [
  'ProcessSessionStarted',
  'ProcessSessionInterrupted',
  'ProcessSessionCompleted',
  'BatchSpoiled',
  'StandingOrderExecuted',
  'StandingOrderStopped',
  'StandingOrderChanged',
  'DiningServiceServed',
  'LeaseSigned',
  'LeaseTransferred',
  'LeaseRentDue',
  'LeaseBreached',
  'SectorTaxCharged',
  'PledgeRegistered',
  'PledgeReleased',
  'PledgeDefaultTransferred',
  'SkillTierPracticeRecorded',
  'SkillTierQualificationGranted',
  'SkillTierQualificationRevoked',
  'BilateralLoanIssued',
  'BilateralLoanPaid',
  'BilateralLoanBreached',
  'BilateralLoanDefaulted',
  'PortTradeSettledV3',
  'DefinitionTransferPosted',
  'ReportPeriodClosed',
] as const;
export type W1EventType = (typeof W1_EVENT_TYPES)[number];

/**
 * The payload map for the W1 events a track has actually implemented. They stay outside the
 * `WorldEvent` union until the track's applier is dispatched (RFC §7: the projection core belongs
 * to Track S), so an unhandled event can never silently enter a legacy town's replay.
 */
export type W1EventPayloadByType = {
  readonly PortTradeSettledV3: PortTradeSettledV3Payload;
  readonly DefinitionTransferPosted: DefinitionTransferPostedPayload;
  readonly PledgeRegistered: PledgeEventPayload;
  readonly PledgeReleased: PledgeEventPayload;
  readonly PledgeDefaultTransferred: PledgeDefaultTransferredPayload;
  readonly SkillTierPracticeRecorded: SkillTierPracticeRecordedPayload;
  readonly SkillTierQualificationGranted: SkillTierQualificationGrantedPayload;
  readonly SkillTierQualificationRevoked: SkillTierQualificationRevokedPayload;
  readonly BilateralLoanIssued: BilateralLoanIssuedPayload;
  readonly BilateralLoanPaid: BilateralLoanPaidPayload;
  readonly BilateralLoanBreached: BilateralLoanBreachedPayload;
  readonly BilateralLoanDefaulted: BilateralLoanDefaultedPayload;
  readonly StandingOrderExecuted: StandingOrderEventPayload;
  readonly StandingOrderStopped: StandingOrderEventPayload;
  readonly StandingOrderChanged: StandingOrderChangedPayload;
  readonly DiningServiceServed: DiningServiceServedPayload;
  readonly ReportPeriodClosed: ReportPeriodClosedPayload;
  readonly LeaseSigned: LeaseEventPayload;
  readonly LeaseTransferred: LeaseEventPayload;
  readonly LeaseRentDue: LeaseEventPayload;
  readonly LeaseBreached: LeaseEventPayload;
  readonly SectorTaxCharged: SectorTaxChargedPayload;
};

export type W1EventOf<TType extends keyof W1EventPayloadByType> = EventEnvelope<
  TType,
  W1EventPayloadByType[TType]
>;

export type W1Event = {
  readonly [TType in keyof W1EventPayloadByType]: W1EventOf<TType>;
}[keyof W1EventPayloadByType];
