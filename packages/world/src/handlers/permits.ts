/**
 * `development-permit-v1` and the construction ledger at the world boundary (RFC W3 §4 D10, W2a
 * base debt `built-stock-process-not-committed`, invariants 3 and 11).
 *
 * Apply → decide → start → complete:
 *
 * - an application and a decision read only committed facts (the registered use-right holder, the
 *   parcel's area and district) and the published ceilings; an office holder decides, and a grant
 *   re-runs the same rules, so it can never grant what the rules forbid;
 * - a start books the materials the building law needs for the permitted area and takes them out
 *   of the builder's inventory (with the permit key on, a start without a covering permit is
 *   refused);
 * - a completion, once the process duration has passed, books the whole ledger (every unit of
 *   material to built stock or waste), commits the `built-stock-v1` completion fact through the
 *   premises process decision and registers the building title to the builder, in one commit.
 */
import { bookConstructionLedger } from '@aivilization/materials';
import type { UseSpaceConfig } from '@aivilization/industry';
import {
  completeBuiltStockProcess,
  decidePermitApplication,
  decidePermitDecision,
  decidePropertyRegistration,
  emptyBuiltStockLedger,
  newPropertyRecord,
  parcelRightHolder,
  permitCovers,
  type BuiltFloor,
  type BuiltStockLaw,
  type BuiltStockProcess,
  type DevelopmentPermit,
  type DevelopmentPermitTerms,
  type DevelopmentWorkKind,
  type LandUseClass,
  type PermitParcelFacts,
} from '@aivilization/premises';
import type { WorldProjection } from '../projection';
import { w3PropertyStateOf } from '../w3PropertyApplierState';
import { builtStockLedgerOf } from './builtStock';
import { resolveConstructionMaterials } from '../useSpace';
import { readW3CityProjection } from './districts';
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
    holderId: parcelRightHolder(propertyRegistryOf(projection), parcel.parcelId, 'use-right'),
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
      floorAreaSqm: input.floorAreaSqm,
      heightM: input.heightM,
    },
    existing: permitsOf(input.projection),
  });
  if (!decision.accepted) return w3Refused(decision.reason);
  return w3Accepted([{ type: 'DevelopmentPermitApplied', payload: { permit: decision.permit } }], {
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

const totalArea = (floors: readonly BuiltFloor[]) =>
  floors.reduce((sum, floor) => sum + floor.areaM2, 0);

/** Opens a construction process and books its materials out of the builder's inventory. */
export function handleConstructionStart(input: {
  readonly projection: WorldProjection;
  readonly law: BuiltStockLaw;
  /** Present when `development-permit-v1` is on: a start then needs a covering permit. */
  readonly permitTerms?: DevelopmentPermitTerms;
  readonly permitId?: string;
  readonly processId: string;
  readonly parcelId: string;
  readonly buildingId: string;
  readonly builderId: string;
  /** S5 contract build: the customer who holds the parcel and receives the title. */
  readonly principalId?: string;
  /** S5 contract build: whose inventory supplies the materials (default: builderId). */
  readonly materialsOwnerId?: string;
  /** S5 contract build: the service order commissioning the work. */
  readonly serviceOrderId?: string;
  readonly specId: string;
  readonly useSpace?: UseSpaceConfig;
  /** Tools/equipment batches used by the builder, recorded on the construction and its ledger. */
  readonly equipmentIds?: readonly string[];
  readonly floors: readonly BuiltFloor[];
  readonly laborTier: string;
  readonly laborMs: number;
  readonly durationMs: number;
  readonly at: number;
}): W3PropertyHandlerResult {
  const { projection } = input;
  const state = w3PropertyStateOf(projection);
  if (state.construction?.open[input.processId] !== undefined)
    return w3Refused('construction:duplicate-process');
  if (state.construction?.completed[input.processId] !== undefined)
    return w3Refused('construction:duplicate-process');
  const principalId = input.principalId ?? input.builderId;
  const holder = parcelRightHolder(propertyRegistryOf(projection), input.parcelId, 'use-right');
  if (holder === undefined) return w3Refused('construction:parcel-not-held');
  if (holder !== principalId) return w3Refused('construction:builder-not-holder');
  const spec = input.law.specs.find((entry) => entry.specId === input.specId);
  if (spec === undefined) return w3Refused('construction:unknown-spec');
  const rawFloors: unknown = input.floors;
  if (!Array.isArray(rawFloors) || input.floors.length === 0)
    return w3Refused('construction:floors');
  const area = totalArea(input.floors);
  if (!(area > 0) || !Number.isFinite(area)) return w3Refused('construction:floors');
  if (input.floors.length > spec.maxFloors) return w3Refused('construction:floors-above-spec');
  if (input.floors.some((floor) => floor.areaM2 > spec.maxFloorAreaM2))
    return w3Refused('construction:floor-area-above-spec');
  if (!Number.isSafeInteger(input.durationMs) || input.durationMs <= 0)
    return w3Refused('construction:duration');
  if (!Number.isSafeInteger(input.laborMs) || input.laborMs <= 0)
    return w3Refused('construction:labor');
  const building = builtStockLedgerOf(projection)?.buildings[input.buildingId];
  if (building !== undefined) return w3Refused('construction:building-exists');
  if (input.permitTerms !== undefined) {
    const permit = input.permitId === undefined ? undefined : state.permits?.[input.permitId];
    const covered = permitCovers(permit, {
      parcelId: input.parcelId,
      applicantId: principalId,
      floorAreaSqm: area,
      at: input.at,
      ...(input.permitTerms.permitValidityMs === undefined
        ? {}
        : { validityMs: input.permitTerms.permitValidityMs }),
    });
    if (!covered) return w3Refused('construction:permit-required');
    const used =
      input.permitId !== undefined &&
      state.construction?.usedPermits?.[input.permitId] !== undefined;
    if (used) return w3Refused('construction:permit-already-used');
  }
  const materialsOwnerId = input.materialsOwnerId ?? input.builderId;
  const allocated = resolveConstructionMaterials({
    spec,
    floorAreaSqm: area,
    inventory:
      projection.agents[materialsOwnerId]?.inventory ??
      projection.enterprises[materialsOwnerId]?.inventory ??
      {},
    ...(input.useSpace === undefined ? {} : { useSpace: input.useSpace }),
  });
  if (!allocated.ok)
    return w3Refused(`construction:materials-missing:${allocated.missing[0] ?? 'unknown'}`);
  const materials = allocated.materials;
  return w3Accepted(
    [
      {
        type: 'ConstructionStarted',
        payload: {
          processId: input.processId,
          ...(input.permitId === undefined ? {} : { permitId: input.permitId }),
          parcelId: input.parcelId,
          buildingId: input.buildingId,
          builderId: input.builderId,
          ...(input.principalId === undefined ? {} : { principalId: input.principalId }),
          ...(input.materialsOwnerId === undefined
            ? {}
            : { materialsOwnerId: input.materialsOwnerId }),
          ...(input.serviceOrderId === undefined ? {} : { serviceOrderId: input.serviceOrderId }),
          specId: input.specId,
          floors: input.floors.map((floor) => ({ ...floor })),
          materials,
          ...(input.equipmentIds === undefined || input.equipmentIds.length === 0
            ? {}
            : { equipmentIds: [...new Set(input.equipmentIds)].sort() }),
          laborTier: input.laborTier,
          laborMs: input.laborMs,
          durationMs: input.durationMs,
          at: input.at,
        },
      },
    ],
    { processId: input.processId, materials },
  );
}

/**
 * Completes a construction process: the ledger, the built-stock completion fact and the building
 * title, in that order (the ledger opens the built-stock slice the completion needs).
 */
export function handleConstructionComplete(input: {
  readonly projection: WorldProjection;
  readonly law: BuiltStockLaw;
  readonly wasteBps: number;
  readonly parcelAreaSqm: number;
  readonly districtId?: string;
  readonly processId: string;
  readonly actorId: string;
  readonly at: number;
}): W3PropertyHandlerResult {
  const { projection } = input;
  const open = w3PropertyStateOf(projection).construction?.open[input.processId];
  if (open === undefined) return w3Refused(`built-stock-process-not-committed:${input.processId}`);
  if (open.builderId !== input.actorId && open.principalId !== input.actorId)
    return w3Refused('construction:not-the-builder');
  if (input.at - open.at < open.durationMs) return w3Refused('construction:work-incomplete');
  if (projection.premises === undefined) return w3Refused('construction:premises-not-founded');
  const existing = builtStockLedgerOf(projection);
  const opening = existing === undefined;
  let ledger = existing ?? emptyBuiltStockLedger(input.law, {});
  if (ledger.parcelAreaM2[open.parcelId] === undefined)
    ledger = {
      ...ledger,
      parcelAreaM2: { ...ledger.parcelAreaM2, [open.parcelId]: input.parcelAreaSqm },
    };
  const process: BuiltStockProcess = {
    processId: open.processId,
    buildingId: open.buildingId,
    parcelId: open.parcelId,
    openedAt: open.at,
    requiredWorkMs: open.durationMs,
    workedMs: open.durationMs,
    status: 'open',
    plan: { kind: 'new-build', specId: open.specId, floors: open.floors },
  };
  const completion = completeBuiltStockProcess(
    ledger,
    process,
    { law: ledger.law, parcelAreaM2: ledger.parcelAreaM2 },
    input.at,
  );
  if (!completion.accepted) return w3Refused(`construction:${completion.reason}`);
  const spec = ledger.law.specs.find((entry) => entry.specId === open.specId);
  if (spec === undefined) return w3Refused('construction:unknown-spec');
  const constructionLedger = bookConstructionLedger({
    processId: open.processId,
    parcelId: open.parcelId,
    buildingId: open.buildingId,
    materialCostsPerSqm: spec.materialCosts,
    materialIn: open.materials,
    floorAreaSqm: totalArea(open.floors),
    wasteBps: input.wasteBps,
    ...(open.equipmentIds === undefined || open.equipmentIds.length === 0
      ? {}
      : { equipmentIds: open.equipmentIds }),
    laborTier: open.laborTier,
    laborMs: open.laborMs,
    durationMs: open.durationMs,
  });
  const title = newPropertyRecord({
    parcelId: open.parcelId,
    rightKind: 'building-title',
    holderId: open.principalId ?? open.builderId,
    at: input.at,
  });
  const registration = decidePropertyRegistration({
    state: propertyRegistryOf(projection),
    record: title,
  });
  if (!registration.accepted) return w3Refused(registration.reason);
  const { type: _type, ...builtPayload } = completion.event;
  void _type;
  const gatewayId =
    input.districtId === undefined
      ? undefined
      : readW3CityProjection(projection)?.districts?.gateways[input.districtId];
  const parentId =
    gatewayId !== undefined && projection.locations[gatewayId]?.connections !== undefined
      ? gatewayId
      : Object.values(projection.locations)
          .filter((loc) => loc.connections !== undefined)
          .sort((a, b) => a.locationId.localeCompare(b.locationId, 'en'))[0]?.locationId;
  const locationId = `built-${open.buildingId}`;
  const residentialArea = open.floors
    .filter((floor) => floor.use === 'residential')
    .reduce((sum, floor) => sum + floor.areaM2, 0);
  const createdLocation =
    parentId !== undefined && projection.locations[locationId] === undefined
      ? {
          locationId,
          name:
            residentialArea > 0 ? `新建住宅（${open.parcelId}）` : `新建建筑（${open.parcelId}）`,
          kind: (residentialArea > 0 ? 'residence' : 'production') as
            | 'residence'
            | 'production'
            | 'social',
          capacity: residentialArea > 0 ? Math.max(1, Math.floor(residentialArea / 20)) : null,
          parentLocationId: parentId,
          travelDurationSeconds: 180,
        }
      : undefined;
  return w3Accepted(
    [
      {
        type: 'ConstructionCompleted',
        payload: {
          ledger: constructionLedger,
          builderId: open.builderId,
          parcelAreaSqm: input.parcelAreaSqm,
          ...(opening ? { openLedger: { law: input.law } } : {}),
          ...(createdLocation === undefined ? {} : { createdLocation }),
          at: input.at,
        },
      },
      { type: 'BuiltStockCompleted', payload: builtPayload },
      { type: 'PropertyRegistered', payload: { record: title } },
    ],
    {
      processId: open.processId,
      buildingId: open.buildingId,
      propertyId: title.propertyId,
      ...(createdLocation === undefined ? {} : { locationId: createdLocation.locationId }),
      built: constructionLedger.materialToBuiltByCommodity,
      waste: constructionLedger.wasteByCommodity,
    },
  );
}
