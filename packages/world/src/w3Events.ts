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
  DevelopmentPermit,
  FieldDiffusionTerms,
  LandGrant,
  PropertyRecord,
  PropertyTransfer,
} from '@aivilization/premises';
import type { CarrierQuote, CarriageAgreement } from '@aivilization/commerce';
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
  /** The land under a finished house, part of the house's title from now on. */
  readonly landId?: string;
};
export type PropertyTransferredPayload = {
  readonly transfer: PropertyTransfer;
  readonly record: PropertyRecord;
  /** Absent: no money moved as it passed, for all of it was paid before. */
  readonly transaction?: AccountingTransaction;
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
  'FieldDiffused',
  'OutsiderAnswered',
  'ResidentMovedIn',
  'VotingStandingsCounted',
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
  readonly FieldDiffused: FieldDiffusedPayload;
  readonly OutsiderAnswered: OutsiderAnsweredPayload;
  readonly ResidentMovedIn: ResidentMovedInPayload;
  readonly VotingStandingsCounted: VotingStandingsCountedPayload;
};
