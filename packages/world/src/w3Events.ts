/**
 * The W3 event vocabulary, frozen in Wave 0 (RFC W3 §7 W3.1).
 *
 * Every W3 fact is a world event. The projection-side families (institutions, property, city)
 * register empty appliers in `worldAppliers.ts`; the worker-side subscription visibility folds in
 * `w3StateAppliers.ts`. A payload carries every final fact a replay needs, and a field a replay can
 * derive from an earlier fact is optional with an explicit normalization default (AGENTS.md §4).
 *
 * Types and version constants only. No decision, no ledger and no state lives here.
 */
import type { EventEnvelope } from '@aivilization/sim-core';
import type { AccountingTransaction, DistrictSeriesPublication } from '@aivilization/economy';
import type {
  CompositeInventionSpec,
  FormatTemplate,
  FranchiseAgreement,
} from '@aivilization/knowledge';
import type {
  DevelopmentPermit,
  FieldDiffusionTerms,
  LandGrant,
  PropertyRecord,
  PropertyTransfer,
} from '@aivilization/premises';
import type { CarrierQuote, CarriageAgreement } from '@aivilization/commerce';
import type { CrossDistrictLine } from '@aivilization/society';
import type {
  OutsiderAnsweredPayload,
  ResidentMovedInPayload,
  VotingStandingsCountedPayload,
} from './handlers/townArrival';

/** Permits, land grants and property (D10). */
export type DevelopmentPermitAppliedPayload = {
  readonly permit: DevelopmentPermit;
};
export type DevelopmentPermitDecidedPayload = {
  readonly permit: DevelopmentPermit;
  readonly at: number;
};
export type LandGrantedPayload = {
  readonly grant: LandGrant;
  readonly transaction: AccountingTransaction;
};
export type PropertyRegisteredPayload = {
  readonly record: PropertyRecord;
};
export type PropertyTransferredPayload = {
  readonly transfer: PropertyTransfer;
  readonly record: PropertyRecord;
  readonly transaction: AccountingTransaction;
};
export type PropertyLienPayload = {
  readonly propertyId: string;
  readonly lienId: string;
  readonly kind: string;
  readonly holderId: string;
  readonly amount: number;
  /** A lien on one co-owner's share of a property held in shares. */
  readonly shareOf?: string;
  readonly at: number;
};
export type DistrictSeriesPublishedPayload = {
  readonly publication: DistrictSeriesPublication;
};
export type TransitDepartedPayload = {
  readonly lineId: string;
  readonly at: number;
  readonly seatsTaken: number;
  /** Block Ⅲ additive: the riders who boarded and the rides they held. */
  readonly riders?: readonly {
    readonly rideId: string;
    readonly riderId: string;
    readonly fromPlaceId: string;
    readonly toPlaceId: string;
    readonly arrivesAt: number;
  }[];
  /** Block Ⅲ additive: booked rides whose rider was not at the stop when the bus left. */
  readonly missedRideIds?: readonly string[];
  /**
   * W4.F additive (`tiered-public-services-v1`, D11): the departure's operating cost paid from the
   * line's public budget account to the outside operator. Absent on every town without the cost.
   */
  readonly operatingCost?: { readonly amount: number; readonly transaction: AccountingTransaction };
  /**
   * W4.F additive: the budget account could not cover the operating cost, so the bus did not leave;
   * every booked ride is in `missedRideIds` and nobody boarded.
   */
  readonly stoppedForBudget?: { readonly shortfall: number };
};
/** Block Ⅲ additive: one booked seat on a line's next departure, the fare paid to the treasury. */
export type TransitRideBookedPayload = {
  readonly rideId: string;
  readonly lineId: string;
  readonly riderId: string;
  readonly fromDistrictId: string;
  readonly toDistrictId: string;
  readonly departureAt: number;
  readonly fare: number;
  readonly transaction?: AccountingTransaction;
  readonly at: number;
};
export type FieldDiffusedPayload = {
  readonly terms: FieldDiffusionTerms;
  readonly at: number;
  /** Block Ⅲ additive: the integer readings after the settled steps. */
  readonly readings?: Readonly<Record<string, number>>;
  /** Block Ⅲ additive: the day's committed sources, in the same integer units. */
  readonly daySources?: Readonly<Record<string, number>>;
  readonly settledThrough?: number;
  readonly steps?: number;
};

export const W3_EVENT_TYPES = [
  'DevelopmentPermitApplied',
  'DevelopmentPermitDecided',
  'LandGranted',
  'PropertyRegistered',
  'PropertyTransferred',
  'PropertyLienRegistered',
  'PropertyLienReleased',
  'DistrictSeriesPublished',
  'TransitDeparted',
  'FieldDiffused',
  'OutsiderAnswered',
  'ResidentMovedIn',
  'VotingStandingsCounted',
  'TransitRideBooked',
] as const;
export type W3EventType = (typeof W3_EVENT_TYPES)[number];

export type W3EventPayloadByType = {
  readonly DevelopmentPermitApplied: DevelopmentPermitAppliedPayload;
  readonly DevelopmentPermitDecided: DevelopmentPermitDecidedPayload;
  readonly LandGranted: LandGrantedPayload;
  readonly PropertyRegistered: PropertyRegisteredPayload;
  readonly PropertyTransferred: PropertyTransferredPayload;
  readonly PropertyLienRegistered: PropertyLienPayload;
  readonly PropertyLienReleased: PropertyLienPayload;
  readonly DistrictSeriesPublished: DistrictSeriesPublishedPayload;
  readonly TransitDeparted: TransitDepartedPayload;
  readonly FieldDiffused: FieldDiffusedPayload;
  readonly OutsiderAnswered: OutsiderAnsweredPayload;
  readonly ResidentMovedIn: ResidentMovedInPayload;
  readonly VotingStandingsCounted: VotingStandingsCountedPayload;
  readonly TransitRideBooked: TransitRideBookedPayload;
};
