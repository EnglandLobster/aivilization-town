/**
 * `development-permit-v1` at the world boundary (RFC W3 §4 D10): apply, then decide. Both read only
 * committed facts (the registered use-right holder, the parcel's area and district) and the
 * published ceilings; an office holder decides, and a grant re-runs the same rules, so it can never
 * grant what the rules forbid. What a permit allows is built in `construction.ts`.
 */
import {
  decidePermitApplication,
  decidePermitDecision,
  parcelRightHolder,
  type DevelopmentPermit,
  type DevelopmentPermitTerms,
  type DevelopmentWorkKind,
  type LandUseClass,
  type PermitParcelFacts,
} from '@aivilization/premises';
import type { WorldProjection } from '../projection';
import { w3PropertyStateOf } from '../w3PropertyApplierState';
import {
  balancedTransaction,
  propertyPartyAccount,
  propertyPartyBalance,
  propertyRegistryOf,
  TREASURY_ACCOUNT,
  w3Accepted,
  w3Refused,
  type W3PropertyHandlerResult,
} from './property';

/** The committed facts about one parcel: its area and district (definition data) and holder. */
export function permitParcelFacts(
  projection: WorldProjection,
  parcel: { readonly parcelId: string; readonly areaSqm: number; readonly districtId?: string },
): PermitParcelFacts {
  return {
    parcelId: parcel.parcelId,
    areaSqm: parcel.areaSqm,
    ...(parcel.districtId === undefined ? {} : { districtId: parcel.districtId }),
    holderId:
      parcelRightHolder(propertyRegistryOf(projection), parcel.parcelId, 'use-right') ??
      parcelRightHolder(propertyRegistryOf(projection), parcel.parcelId, 'building-title'),
  };
}

export function permitsOf(
  projection: WorldProjection,
): Readonly<Record<string, DevelopmentPermit>> {
  return w3PropertyStateOf(projection).permits ?? {};
}

export function handlePermitApply(input: {
  readonly projection: WorldProjection;
  readonly terms: DevelopmentPermitTerms;
  readonly parcel: PermitParcelFacts;
  readonly permitId: string;
  readonly applicantId: string;
  readonly workKind: DevelopmentWorkKind;
  readonly use: LandUseClass;
  readonly houseTypeId?: string;
  readonly floorAreaSqm: number;
  readonly heightM: number;
}): W3PropertyHandlerResult {
  const decision = decidePermitApplication({
    terms: input.terms,
    parcel: input.parcel,
    application: {
      permitId: input.permitId,
      applicantId: input.applicantId,
      workKind: input.workKind,
      use: input.use,
      ...(input.houseTypeId === undefined ? {} : { houseTypeId: input.houseTypeId }),
      floorAreaSqm: input.floorAreaSqm,
      heightM: input.heightM,
    },
    existing: permitsOf(input.projection),
    used: w3PropertyStateOf(input.projection).construction?.usedPermits ?? {},
    at: input.projection.clock.now,
  });
  if (!decision.accepted) return w3Refused(decision.reason);
  const facts = [
    ...(decision.replaces === undefined
      ? []
      : [
          {
            type: 'DevelopmentPermitDecided' as const,
            payload: { permit: decision.replaces, at: input.projection.clock.now },
          },
        ]),
    { type: 'DevelopmentPermitApplied' as const, payload: { permit: decision.permit } },
  ];
  return w3Accepted(facts, {
    permitId: input.permitId,
    status: 'applied',
  });
}

export function handlePermitDecide(input: {
  readonly projection: WorldProjection;
  readonly terms: DevelopmentPermitTerms;
  readonly parcel: PermitParcelFacts;
  readonly permitId: string;
  readonly authorityId: string;
  readonly competent: boolean;
  readonly decision: 'grant' | 'refuse';
  readonly reason?: string;
  readonly at: number;
}): W3PropertyHandlerResult {
  const decision = decidePermitDecision({
    terms: input.terms,
    permit: permitsOf(input.projection)[input.permitId],
    parcel: input.parcel,
    authorityId: input.authorityId,
    competent: input.competent,
    decision: input.decision,
    ...(input.reason === undefined ? {} : { reason: input.reason }),
    at: input.at,
  });
  if (!decision.accepted) return w3Refused(decision.reason);
  const fee =
    decision.permit.status === 'granted' && decision.permit.workKind === 'change-of-use'
      ? input.terms.changeOfUseFee
      : 0;
  let transaction;
  if (fee > 0) {
    const balance = propertyPartyBalance(input.projection, decision.permit.applicantId) ?? 0;
    if (balance + 1e-9 < fee) return w3Refused('permit:change-of-use-fee-unpaid');
    transaction = balancedTransaction(
      `${input.permitId}:change-of-use-fee`,
      'permit-change-of-use-fee',
      [
        {
          account: propertyPartyAccount(input.projection, decision.permit.applicantId),
          amount: -fee,
        },
        { account: TREASURY_ACCOUNT, amount: fee },
      ],
    );
  }
  return w3Accepted(
    [
      {
        type: 'DevelopmentPermitDecided',
        payload: {
          permit: decision.permit,
          at: input.at,
          ...(transaction === undefined ? {} : { transaction }),
        },
      },
    ],
    {
      permitId: input.permitId,
      status: decision.permit.status,
      ...(fee > 0 ? { changeOfUseFee: fee } : {}),
    },
  );
}
