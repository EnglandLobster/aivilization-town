/**
 * `development-permit-v1` decisions (RFC W3 §4 D10, invariant 11).
 *
 * Every rule here reads only committed facts and published parameters: who holds the parcel's use
 * right, the parcel's area and district, and the definition's use, floor-area-ratio and height
 * ceilings. No membership, attestation or personal standing enters an application: public law
 * reads objective qualifications only. A competent office decides inside the published rules: it
 * may refuse with a reason (which can be challenged), and it can never grant what the rules forbid.
 *
 * Pure decisions; no clock, randomness or I/O.
 */
import { refusal, type RefusalReason } from '@aivilization/sim-core';
import {
  DEVELOPMENT_PERMIT_VERSION,
  DEVELOPMENT_WORK_KINDS,
  LAND_USE_CLASSES,
  assertDevelopmentPermit,
  type DevelopmentPermit,
  type DevelopmentPermitTerms,
  type DevelopmentWorkKind,
  type LandUseClass,
} from './contracts';

/** The committed facts about one parcel an application is judged on. */
export type PermitParcelFacts = {
  readonly parcelId: string;
  readonly areaSqm: number;
  /** The district the parcel lies in; absent: outside every functional district. */
  readonly districtId?: string;
  /** The registered use-right holder, or undefined when nobody holds it. */
  readonly holderId: string | undefined;
};

export type PermitApplication = {
  readonly permitId: string;
  readonly applicantId: string;
  readonly workKind: DevelopmentWorkKind;
  readonly use: LandUseClass;
  readonly houseTypeId?: string;
  readonly floorAreaSqm: number;
  readonly heightM: number;
};

export type PermitDecision =
  | {
      readonly accepted: true;
      readonly permit: DevelopmentPermit;
      /** The applicant's own earlier one for this parcel, which this takes the place of. */
      readonly replaces?: DevelopmentPermit;
    }
  | { readonly accepted: false; readonly reason: RefusalReason };

const refuse = (reason: RefusalReason): PermitDecision => ({ accepted: false, reason });

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

/**
 * The published rule check every application and every grant must pass. Returns the first rule
 * that fails, or undefined. It is the same function for the applicant and the office, so the
 * office cannot grant around it.
 */
export function permitRuleViolation(
  terms: DevelopmentPermitTerms,
  parcel: PermitParcelFacts,
  application: PermitApplication,
): RefusalReason | undefined {
  if (!(DEVELOPMENT_WORK_KINDS as readonly string[]).includes(application.workKind))
    return 'permit:work-kind';
  if (!(LAND_USE_CLASSES as readonly string[]).includes(application.use)) return 'permit:use';
  if (parcel.holderId !== application.applicantId) return refusal('permit:parcel-not-held');
  if (
    !Number.isFinite(application.floorAreaSqm) ||
    application.floorAreaSqm < 0 ||
    (application.workKind !== 'demolition' && application.floorAreaSqm <= 0)
  )
    return 'permit:floor-area';
  if (application.floorAreaSqm > terms.maximumFloorAreaRatio * parcel.areaSqm + 1e-9)
    return refusal('permit:floor-area-above-ratio', {
      ceilingSqm: terms.maximumFloorAreaRatio * parcel.areaSqm,
    });
  if (!Number.isFinite(application.heightM) || application.heightM < 0) return 'permit:height';
  if (application.heightM > terms.maximumHeightM) return 'permit:height-above-cap';
  if (application.use === 'industrial' && parcel.districtId !== terms.industrialDistrictId)
    return refusal('permit:industrial-outside-industrial-district');
  return undefined;
}

/** An application: refused at once when a published rule already fails. */
export function decidePermitApplication(input: {
  readonly terms: DevelopmentPermitTerms;
  readonly parcel: PermitParcelFacts;
  readonly application: PermitApplication;
  readonly existing: Readonly<Record<string, DevelopmentPermit>>;
  /** The permits something is built on already. */
  readonly used: Readonly<Record<string, unknown>>;
  readonly at: number;
}): PermitDecision {
  const { application, parcel } = input;
  if (!isName(application.permitId)) return refuse('permit:permitId');
  if (input.existing[application.permitId] !== undefined) return refuse('permit:duplicate-id');
  const open = Object.values(input.existing).find(
    (permit) =>
      permit.parcelId === parcel.parcelId &&
      (permit.status === 'applied' || permit.status === 'granted'),
  );
  // Whoever thinks better of it before the first brick applies again.
  if (
    open !== undefined &&
    (open.applicantId !== application.applicantId || input.used[open.permitId] !== undefined)
  )
    return refuse(refusal('permit:parcel-has-open-permit'));
  const violation = permitRuleViolation(input.terms, parcel, application);
  if (violation !== undefined) return refuse(violation);
  const permit: DevelopmentPermit = {
    version: DEVELOPMENT_PERMIT_VERSION,
    permitId: application.permitId,
    parcelId: parcel.parcelId,
    applicantId: application.applicantId,
    workKind: application.workKind,
    use: application.use,
    ...(application.houseTypeId === undefined ? {} : { houseTypeId: application.houseTypeId }),
    floorAreaSqm: application.floorAreaSqm,
    heightM: application.heightM,
    status: 'applied',
  };
  assertDevelopmentPermit(permit, input.terms);
  return {
    accepted: true,
    permit,
    ...(open === undefined
      ? {}
      : { replaces: { ...open, status: 'expired', decidedAt: input.at } }),
  };
}

/**
 * The office's decision. Only a holder of a competent office decides; a grant re-runs the published
 * rules on the facts as they stand now; a refusal must give a reason.
 */
export function decidePermitDecision(input: {
  readonly terms: DevelopmentPermitTerms;
  readonly permit: DevelopmentPermit | undefined;
  readonly parcel: PermitParcelFacts;
  readonly authorityId: string;
  readonly competent: boolean;
  readonly decision: 'grant' | 'refuse';
  readonly reason?: string;
  readonly at: number;
}): PermitDecision {
  const { permit } = input;
  if (permit === undefined) return refuse(refusal('permit:unknown-permit'));
  if (permit.status !== 'applied') return refuse(refusal('permit:not-pending'));
  if (input.authorityId === permit.applicantId) return refuse(refusal('permit:self-decision'));
  if (!input.competent) return refuse(refusal('permit:authority-not-competent'));
  if (input.decision === 'refuse') {
    if (!isName(input.reason)) return refuse(refusal('permit:refusal-needs-reason'));
    return {
      accepted: true,
      permit: {
        ...permit,
        status: 'refused',
        authorityId: input.authorityId,
        reason: input.reason,
        decidedAt: input.at,
      },
    };
  }
  const violation = permitRuleViolation(input.terms, input.parcel, {
    permitId: permit.permitId,
    applicantId: permit.applicantId,
    workKind: permit.workKind,
    use: permit.use,
    floorAreaSqm: permit.floorAreaSqm,
    heightM: permit.heightM,
  });
  if (violation !== undefined) return refuse(violation);
  return {
    accepted: true,
    permit: {
      ...permit,
      status: 'granted',
      authorityId: input.authorityId,
      ...(isName(input.reason) ? { reason: input.reason } : {}),
      decidedAt: input.at,
    },
  };
}

/** True when a granted permit covers this work on this parcel at `at` (validity window applied). */
export function permitCovers(
  permit: DevelopmentPermit | undefined,
  input: {
    readonly parcelId: string;
    readonly applicantId: string;
    readonly houseTypeId: string;
    readonly at: number;
    readonly validityMs?: number;
  },
): boolean {
  if (permit === undefined || permit.status !== 'granted') return false;
  if (permit.parcelId !== input.parcelId || permit.applicantId !== input.applicantId) return false;
  if (permit.houseTypeId !== input.houseTypeId) return false;
  if (input.validityMs !== undefined && permit.decidedAt !== undefined)
    return input.at <= permit.decidedAt + input.validityMs;
  return true;
}
