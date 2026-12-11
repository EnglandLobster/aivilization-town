/**
 * W4 block Ⅱ's event vocabulary: the fiscal ledger, tiered public services, branches and district
 * offices (W4 Wave 0, RFC W4 §5).
 *
 * 16 types, frozen in Wave 0; a block may only append optional fields afterwards. The one applier
 * is `w4MetroApplier.ts`. A payload carries every final fact a replay needs; a payment carries its
 * balanced `AccountingTransaction`, and the base value of an assessment names the committed fact it
 * was read from (the code never estimates a value).
 *
 * Types and version constants only. No decision, no ledger and no state lives here.
 */
import type { EventEnvelope } from '@aivilization/sim-core';
import type { AccountingTransaction } from '@aivilization/economy';
import type { DistrictOfficeAct, TaxAssessment, TaxBaseKind } from '@aivilization/governance';
import type { SchoolEnrollment, ServiceEpisode } from '@aivilization/society';
import type { EnterpriseBranch } from '@aivilization/enterprise';

type StockLine = { readonly commodity: string; readonly quantity: number };

export type TaxAssessedPayload = {
  readonly assessment: TaxAssessment;
  readonly at: number;
};
export type TaxPaidPayload = {
  readonly assessmentId?: string;
  readonly taxpayerId: string;
  readonly base: TaxBaseKind;
  readonly period: string;
  readonly amount: number;
  readonly transaction: AccountingTransaction;
  readonly at: number;
  /** Block Ⅱ (append-only): the fiscal month the revenue counts in (cash basis; absent: `period`). */
  readonly revenuePeriod?: string;
  /** Block Ⅱ (append-only): `voluntary` (tax.pay) or `withheld` (statutory withholding). */
  readonly collection?: 'voluntary' | 'withheld';
};
/** A withholding shortfall: a default fact that ranks in the insolvency tax tier (D10). */
export type TaxArrearsRecordedPayload = {
  readonly assessmentId: string;
  readonly taxpayerId: string;
  readonly base: TaxBaseKind;
  readonly amount: number;
  readonly outstanding: number;
  readonly at: number;
};
/** The month's committed revenue by base and the rolled twelve-month total. */
export type FiscalRevenueRolledPayload = {
  readonly period: string;
  readonly revenueByBase: Readonly<Record<string, number>>;
  readonly trailingRevenue: number;
  /** Months of committed history inside the window; the rest blends the opening calibration. */
  readonly coveredMonths: number;
  readonly at: number;
};
export type ServiceReferralIssuedPayload = {
  readonly referralId: string;
  readonly residentId: string;
  readonly fromTierId: string;
  readonly toTierId: string;
  readonly issuedBy: string;
  readonly placeId: string;
  readonly at: number;
};
/** A seat, a qualified staff member on shift and real consumables, all at once (D11). */
export type ServiceAdmittedPayload = {
  readonly episode: ServiceEpisode;
  readonly staffId: string;
  readonly placeId: string;
  readonly consumables: readonly StockLine[];
  readonly transaction?: AccountingTransaction;
  readonly at: number;
  /** Block Ⅱ (append-only): whose stock the consumables leave (the operator or the staff member). */
  readonly consumablesHolderId?: string;
  /** Block Ⅱ (append-only): the health the admission restores (the tier's own parameter). */
  readonly healthRestore?: number;
};
export type ServiceDischargedPayload = {
  readonly episodeId: string;
  readonly residentId: string;
  readonly tierId: string;
  readonly at: number;
};
export type SchoolEnrolledPayload = {
  readonly enrollment: SchoolEnrollment;
  readonly placeId: string;
  readonly transaction?: AccountingTransaction;
  readonly at: number;
};
export type SchoolLevelCompletedPayload = {
  readonly enrollmentId: string;
  readonly residentId: string;
  readonly tierId: string;
  readonly at: number;
};
export type BranchOpenedPayload = {
  readonly branch: EnterpriseBranch;
  readonly at: number;
};
export type BranchClosedPayload = {
  readonly enterpriseId: string;
  readonly branchId: string;
  readonly at: number;
};
/** A branch manager is a scoped charter grant (D12). */
export type BranchManagerAssignedPayload = {
  readonly enterpriseId: string;
  readonly branchId: string;
  readonly managerId: string;
  readonly grantId: string;
  readonly at: number;
};
/** A transfer between branches is a W3 carriage process that takes real time (D12). */
export type BranchTransferDispatchedPayload = {
  readonly transferId: string;
  readonly enterpriseId: string;
  readonly fromBranchId: string;
  readonly toBranchId: string;
  readonly lines: readonly StockLine[];
  readonly carriageAgreementId?: string;
  readonly arrivesAt: number;
  readonly at: number;
};
export type BranchTransferReceivedPayload = {
  readonly transferId: string;
  readonly enterpriseId: string;
  readonly toBranchId: string;
  readonly lines: readonly StockLine[];
  readonly at: number;
};
export type DistrictBudgetAppropriatedPayload = {
  readonly officeId: string;
  readonly districtId: string;
  readonly period: string;
  readonly amount: number;
  readonly transaction: AccountingTransaction;
  readonly at: number;
};
/** A district office's public act, always inside its own district (D13). */
export type DistrictActRecordedPayload = {
  readonly officeId: string;
  readonly districtId: string;
  readonly act: DistrictOfficeAct;
  readonly actorId: string;
  readonly subjectId?: string;
  readonly detail?: string;
  readonly at: number;
  /** Block Ⅱ (append-only): what the act paid out of the office budget, and to whom. */
  readonly cost?: number;
  readonly payeeId?: string;
  readonly transaction?: AccountingTransaction;
};

/** The 16 metro types, frozen (RFC W4 §5). */
export const W4_METRO_EVENT_TYPES = [
  'TaxAssessed',
  'TaxPaid',
  'TaxArrearsRecorded',
  'FiscalRevenueRolled',
  'ServiceReferralIssued',
  'ServiceAdmitted',
  'ServiceDischarged',
  'SchoolEnrolled',
  'SchoolLevelCompleted',
  'BranchOpened',
  'BranchClosed',
  'BranchManagerAssigned',
  'BranchTransferDispatched',
  'BranchTransferReceived',
  'DistrictBudgetAppropriated',
  'DistrictActRecorded',
] as const;
export type W4MetroEventType = (typeof W4_METRO_EVENT_TYPES)[number];

export type W4MetroEventPayloadByType = {
  readonly TaxAssessed: TaxAssessedPayload;
  readonly TaxPaid: TaxPaidPayload;
  readonly TaxArrearsRecorded: TaxArrearsRecordedPayload;
  readonly FiscalRevenueRolled: FiscalRevenueRolledPayload;
  readonly ServiceReferralIssued: ServiceReferralIssuedPayload;
  readonly ServiceAdmitted: ServiceAdmittedPayload;
  readonly ServiceDischarged: ServiceDischargedPayload;
  readonly SchoolEnrolled: SchoolEnrolledPayload;
  readonly SchoolLevelCompleted: SchoolLevelCompletedPayload;
  readonly BranchOpened: BranchOpenedPayload;
  readonly BranchClosed: BranchClosedPayload;
  readonly BranchManagerAssigned: BranchManagerAssignedPayload;
  readonly BranchTransferDispatched: BranchTransferDispatchedPayload;
  readonly BranchTransferReceived: BranchTransferReceivedPayload;
  readonly DistrictBudgetAppropriated: DistrictBudgetAppropriatedPayload;
  readonly DistrictActRecorded: DistrictActRecordedPayload;
};

export type W4MetroEventOf<TType extends W4MetroEventType> = EventEnvelope<
  TType,
  W4MetroEventPayloadByType[TType]
>;
