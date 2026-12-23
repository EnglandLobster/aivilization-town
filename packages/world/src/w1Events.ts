import type { AccountingTransaction, GoodSupport } from '@aivilization/economy';
import type { EventEnvelope } from '@aivilization/sim-core';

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
  /** How long an unpaid rent may stay open before it is a default (absent: not at all). */
  readonly graceMs?: number;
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

/** A sector-tax assessment collected into the treasury (`sector-tax`). */
export type SectorTaxChargedPayload = {
  readonly assessmentId: string;
  readonly industryTag: string;
  readonly base: number;
  readonly threshold: number;
  readonly rate: number;
  readonly amount: number;
  readonly payerKind: 'agent' | 'enterprise';
  readonly payerId: string;
  readonly treasuryAccountId: string;
  readonly at: number;
  /** Absent for a zero assessment, which moves no money and records no entry. */
  readonly transaction?: AccountingTransaction;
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

/** A port v3 trade settled (outside-port-v3). */
export type PortTradeSettledPayload = {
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
 * The outside looked at a closed day of the town's trade: how much of its extra buying each good
 * still has, and whether visitors come to the rescue on the day that begins.
 */
export type OutsideSupportReviewedPayload = {
  readonly at: number;
  readonly support: Readonly<Record<string, GoodSupport>>;
  readonly rescue: boolean;
};

/**
 * A definition transfer posted (definition-transfers-v1/v2; v2 adds daily rules), or an operator's
 * counterfactual intervention (`counterfactual-lab-v1`, kind `intervention`): money from a named
 * outside account into a town account, recorded in the balance of payments as a transfer.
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

/**
 * The payload map for the W1 events a track has actually implemented. They stay outside the
 * `WorldEvent` union until the track's applier is dispatched (RFC §7: the projection core belongs
 * to Track S), so an unhandled event can never silently enter a legacy town's replay.
 */
export type W1EventPayloadByType = {
  readonly PortTradeSettled: PortTradeSettledPayload;
  readonly OutsideSupportReviewed: OutsideSupportReviewedPayload;
  readonly DefinitionTransferPosted: DefinitionTransferPostedPayload;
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
