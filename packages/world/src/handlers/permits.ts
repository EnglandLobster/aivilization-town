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
 * - when the process duration has passed the town completes it: the completion books the whole ledger (every unit of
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
  floorActivities,
  homesOn,
  newPropertyRecord,
  parcelRightHolder,
  permitCovers,
  workRoomOn,
  type BuiltFloor,
  type BuiltStockLaw,
  type BuiltStockProcess,
  type DevelopmentPermit,
  type DevelopmentPermitTerms,
  type DevelopmentWorkKind,
  type LandUseClass,
  type PermitParcelFacts,
} from '@aivilization/premises';
import {
  type ExternalTradePolicy,
  type OutsidePortTerms,
  type PortDepthUsage,
} from '@aivilization/economy';
import type { ControlAuthorizationPort } from '@aivilization/authority';
import {
  asAgentId,
  asCommandId,
  asCommandIdempotencyKey,
  asSimulationId,
  createEventEnvelope,
  refusal,
  type RefusalReason,
} from '@aivilization/sim-core';
import { applyWorldEvent, type WorldProjection } from '../projection';
import { w3PropertyStateOf } from '../w3PropertyApplierState';
import { builtStockLedgerOf } from './builtStock';
import { builtLocationId } from '../townFacilities';
import { nominalConstructionMaterials, resolveConstructionMaterials } from '../useSpace';
import { planMarketProcurement, type ProcurementAllocation } from '../procurement';
import { residentCommerceEvent } from '../residentCommerce';
import { handleAgentTradePortCommand } from './outsidePort';
import { handleAgentImportCommodityCommand } from './externalTrade';
import type { WorldEvent } from '../events';
import type { ConstructionStartedPayload, TurnkeyConstructionSummary } from '../w3PropertyEvents';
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

/** Whether a building stands on the parcel or is going up on it. */
function parcelIsBuiltOn(projection: WorldProjection, parcelId: string): boolean {
  const open = w3PropertyStateOf(projection).construction?.open ?? {};
  return (
    parcelRightHolder(propertyRegistryOf(projection), parcelId, 'building-title') !== undefined ||
    Object.values(open).some((work) => work.parcelId === parcelId)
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
  /** The most floor the parcel may carry. */
  readonly floorAreaCeilingSqm: number;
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
  if (holder === undefined) return w3Refused(refusal('construction:parcel-not-held'));
  if (holder !== principalId) return w3Refused(refusal('construction:builder-not-holder'));
  const spec = input.law.specs.find((entry) => entry.specId === input.specId);
  if (spec === undefined) return w3Refused(refusal('construction:unknown-spec'));
  const rawFloors: unknown = input.floors;
  if (!Array.isArray(rawFloors) || input.floors.length === 0)
    return w3Refused('construction:floors');
  const area = totalArea(input.floors);
  if (!(area > 0) || !Number.isFinite(area)) return w3Refused('construction:floors');
  if (input.floors.length > spec.maxFloors) return w3Refused('construction:floors-above-spec');
  if (input.floors.some((floor) => floor.areaM2 > spec.maxFloorAreaM2))
    return w3Refused(refusal('construction:floor-area-above-spec'));
  if (!Number.isSafeInteger(input.durationMs) || input.durationMs <= 0)
    return w3Refused('construction:duration');
  if (!Number.isSafeInteger(input.laborMs) || input.laborMs <= 0)
    return w3Refused('construction:labor');
  const built = builtStockLedgerOf(projection)?.buildings[input.buildingId] !== undefined;
  // What starts also finishes: a parcel carries one building, under its ceiling.
  if (built || parcelIsBuiltOn(projection, input.parcelId))
    return w3Refused(refusal('construction:building-exists'));
  if (area > input.floorAreaCeilingSqm + 1e-9)
    return w3Refused(
      refusal('construction:above-parcel-ceiling', { ceilingSqm: input.floorAreaCeilingSqm }),
    );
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
    if (!covered) return w3Refused(refusal('construction:permit-required'));
    const used =
      input.permitId !== undefined &&
      state.construction?.usedPermits?.[input.permitId] !== undefined;
    if (used) return w3Refused(refusal('construction:permit-already-used'));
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

/** When the work under way on a building is done. */
export const constructionDoneAt = (work: ConstructionStartedPayload): number =>
  work.at + work.durationMs;

/** The next instant some building is finished; the town finishes it, nobody has to ask. */
export function nextBuildingDone(projection: WorldProjection): number | undefined {
  const open = Object.values(w3PropertyStateOf(projection).construction?.open ?? {});
  return open.length === 0 ? undefined : Math.min(...open.map(constructionDoneAt));
}

const BUILDING_KINDS: Readonly<
  Record<
    BuiltFloor['use'] | 'mixed',
    { readonly name: string; readonly kind: 'residence' | 'production' | 'market' | 'social' }
  >
> = {
  residential: { name: '新建住宅', kind: 'residence' },
  commercial: { name: '新建商铺', kind: 'market' },
  industrial: { name: '新建厂房', kind: 'production' },
  storage: { name: '新建仓库', kind: 'production' },
  public: { name: '新建公共建筑', kind: 'social' },
  mixed: { name: '新建商住楼', kind: 'residence' },
};

/**
 * Completes a construction process: the ledger, the built-stock completion fact and the building
 * title, in that order (the ledger opens the built-stock slice the completion needs).
 */
export function handleConstructionComplete(input: {
  readonly projection: WorldProjection;
  readonly law: BuiltStockLaw;
  readonly wasteBps: number;
  readonly floorAreaCeilingSqm: number;
  readonly districtId?: string;
  readonly processId: string;
  readonly at: number;
}): W3PropertyHandlerResult {
  const { projection } = input;
  const open = w3PropertyStateOf(projection).construction?.open[input.processId];
  if (open === undefined) return w3Refused('construction:not-open');
  if (input.at < constructionDoneAt(open)) return w3Refused('construction:work-incomplete');
  if (projection.premises === undefined) return w3Refused('construction:premises-not-founded');
  const existing = builtStockLedgerOf(projection);
  const opening = existing === undefined;
  let ledger = existing ?? emptyBuiltStockLedger(input.law, {});
  if (ledger.parcelAreaM2[open.parcelId] === undefined)
    ledger = {
      ...ledger,
      parcelAreaM2: { ...ledger.parcelAreaM2, [open.parcelId]: input.floorAreaCeilingSqm },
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
  if (spec === undefined) return w3Refused(refusal('construction:unknown-spec'));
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
  const locationId = builtLocationId(open.buildingId);
  const uses = new Set(open.floors.map((floor) => floor.use));
  const { name, kind } = BUILDING_KINDS[uses.size === 1 ? open.floors[0]!.use : 'mixed'];
  const createdLocation =
    parentId !== undefined && projection.locations[locationId] === undefined
      ? {
          locationId,
          name: `${name}（${open.parcelId}）`,
          kind,
          activityAffinities: floorActivities(open.floors),
          capacity: Math.max(
            1,
            kind === 'residence'
              ? homesOn(open.floors)
              : workRoomOn(open.floors, projection.premises.policy.areaPerOccupant),
          ),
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
          floorAreaCeilingSqm: input.floorAreaCeilingSqm,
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

// --- Circuit B: `turnkey-construction-v1` (Victoria-3 auto-procurement + build start) --------

export const DEFAULT_MIN_FLOOR_AREA_SQM = 40;

export type TurnkeyConstructionResult =
  | {
      readonly accepted: true;
      readonly events: readonly WorldEvent[];
      readonly constructionFact: {
        readonly type: 'ConstructionStarted';
        readonly payload: ConstructionStartedPayload;
      };
      readonly allocations: readonly ProcurementAllocation[];
      readonly turnkey: TurnkeyConstructionSummary;
      readonly nextPortUsage: PortDepthUsage;
      readonly data: {
        readonly processId: string;
        readonly buildingId: string;
        readonly materials: Readonly<Record<string, number>>;
        readonly localSpendCents: number;
        readonly importSpendCents: number;
        readonly totalSpendCents: number;
      };
    }
  | {
      readonly accepted: false;
      readonly reason: RefusalReason;
      readonly detail?: Readonly<Record<string, unknown>>;
    };

/**
 * Victoria-3 turnkey construction start: validates parcel right, flexible area (`minFloorAreaSqm`
 * default 40㎡, compatible with legacy 100㎡ defaults) and development permit, deducts materials
 * already held by `materialsOwnerId`, plans atomic procurement (local active counters first, then
 * outside port), and emits `ResidentCommerceCommitted` + `PortTradeSettled` /
 * `ExternalTradeExecuted` + `ConstructionStarted` (with optional `turnkey` summary).
 *
 * Refuses atomically with zero events if supply is short, budget is exceeded, or cash is short.
 */
export function handleTurnkeyConstructionStart(input: {
  readonly projection: WorldProjection;
  readonly law: BuiltStockLaw;
  readonly permitTerms?: DevelopmentPermitTerms;
  readonly permitId?: string;
  readonly processId: string;
  readonly parcelId: string;
  readonly buildingId: string;
  readonly builderId: string;
  readonly principalId?: string;
  readonly materialsOwnerId?: string;
  readonly serviceOrderId?: string;
  readonly specId: string;
  readonly useSpace?: UseSpaceConfig;
  readonly equipmentIds?: readonly string[];
  readonly floors: readonly BuiltFloor[];
  readonly floorAreaCeilingSqm: number;
  /** Flexible minimum floor area override (defaults to 40㎡). */
  readonly minFloorAreaSqm?: number;
  /** Maximum cash spend allowed for procuring missing materials (cents). */
  readonly maxBudgetCents: number;
  /** Prefer local active non-insider counters before falling back to outside port (default true). */
  readonly preferLocal?: boolean;
  readonly portTerms?: OutsidePortTerms;
  readonly portSeed?: string;
  readonly portUsage?: PortDepthUsage;
  readonly externalTradePolicy?: ExternalTradePolicy;
  readonly enterpriseAuthorization?: ControlAuthorizationPort;
  readonly memberCollectives?: readonly string[];
  readonly laborTier: string;
  readonly laborMs: number;
  readonly durationMs: number;
  readonly at: number;
  readonly nextSequence: number;
  readonly simulationId: string;
  readonly requestId: string;
}): TurnkeyConstructionResult {
  const { projection } = input;
  const state = w3PropertyStateOf(projection);
  if (state.construction?.open[input.processId] !== undefined)
    return { accepted: false, reason: 'construction:duplicate-process' };
  if (state.construction?.completed[input.processId] !== undefined)
    return { accepted: false, reason: 'construction:duplicate-process' };
  const principalId = input.principalId ?? input.builderId;
  const holder = parcelRightHolder(propertyRegistryOf(projection), input.parcelId, 'use-right');
  if (holder === undefined)
    return { accepted: false, reason: refusal('construction:parcel-not-held') };
  if (holder !== principalId)
    return { accepted: false, reason: refusal('construction:builder-not-holder') };
  const spec = input.law.specs.find((entry) => entry.specId === input.specId);
  if (spec === undefined) return { accepted: false, reason: refusal('construction:unknown-spec') };
  if (!Array.isArray(input.floors) || input.floors.length === 0)
    return { accepted: false, reason: 'construction:floors' };
  const area = totalArea(input.floors);
  const minArea = input.minFloorAreaSqm ?? DEFAULT_MIN_FLOOR_AREA_SQM;
  if (!(area > 0) || !Number.isFinite(area))
    return { accepted: false, reason: 'construction:floors' };
  if (area + 1e-9 < minArea)
    return {
      accepted: false,
      reason: refusal('construction:area-below-minimum'),
      detail: { areaSqm: area, minFloorAreaSqm: minArea },
    };
  if (input.floors.length > spec.maxFloors)
    return { accepted: false, reason: 'construction:floors-above-spec' };
  if (input.floors.some((floor: BuiltFloor) => floor.areaM2 > spec.maxFloorAreaM2))
    return { accepted: false, reason: refusal('construction:floor-area-above-spec') };
  if (!Number.isSafeInteger(input.durationMs) || input.durationMs <= 0)
    return { accepted: false, reason: 'construction:duration' };
  if (!Number.isSafeInteger(input.laborMs) || input.laborMs <= 0)
    return { accepted: false, reason: 'construction:labor' };
  if (parcelIsBuiltOn(projection, input.parcelId))
    return { accepted: false, reason: refusal('construction:building-exists') };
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
    if (!covered) return { accepted: false, reason: refusal('construction:permit-required') };
    if (
      input.permitId !== undefined &&
      state.construction?.usedPermits?.[input.permitId] !== undefined
    )
      return { accepted: false, reason: refusal('construction:permit-already-used') };
  }
  if (!Number.isFinite(input.maxBudgetCents) || input.maxBudgetCents < 0)
    return { accepted: false, reason: 'construction:invalid-budget' };

  const materialsOwnerId = input.materialsOwnerId ?? input.builderId;
  const ownerEnterprise = projection.enterprises[materialsOwnerId];
  const ownerAgent = projection.agents[materialsOwnerId];
  if (ownerEnterprise === undefined && ownerAgent === undefined)
    return { accepted: false, reason: refusal('construction:unknown-materials-owner') };
  const buyerKind = ownerEnterprise !== undefined ? 'enterprise' : 'agent';
  const availableCashCents = Math.floor(
    Math.max(0, ownerEnterprise?.balance ?? ownerAgent?.balance ?? 0),
  );
  const ownerInventory = ownerEnterprise?.inventory ?? ownerAgent?.inventory ?? {};

  const neededMaterials = nominalConstructionMaterials({
    spec,
    floorAreaSqm: area,
    ...(input.useSpace === undefined ? {} : { useSpace: input.useSpace }),
  });
  const roundQty = (value: number) => Math.round(value * 1e6) / 1e6;
  const ownUsedMaterials: Record<string, number> = {};
  const shortfall: Record<string, number> = {};
  for (const [commodity, required] of Object.entries(neededMaterials).sort(([a], [b]) =>
    a.localeCompare(b, 'en'),
  )) {
    if (required <= 1e-9) continue;
    const held = Math.max(0, ownerInventory[commodity] ?? 0);
    const used = roundQty(Math.min(required, held));
    const missing = roundQty(Math.max(0, required - used));
    if (used > 1e-9) ownUsedMaterials[commodity] = used;
    if (missing > 1e-9) shortfall[commodity] = missing;
  }

  const effectiveMaxTotalCents = Math.min(Math.floor(input.maxBudgetCents), availableCashCents);
  const plan = planMarketProcurement({
    projection,
    buyerId: materialsOwnerId,
    buyerKind,
    actorAgentId: input.builderId,
    ...(input.memberCollectives === undefined
      ? {}
      : { memberCollectives: input.memberCollectives }),
    needs: shortfall,
    preferLocal: input.preferLocal ?? true,
    maxTotalCents: effectiveMaxTotalCents,
    ...(input.portTerms === undefined ? {} : { portTerms: input.portTerms }),
    ...(input.portSeed === undefined ? {} : { portSeed: input.portSeed }),
    ...(input.portUsage === undefined ? {} : { portUsage: input.portUsage }),
    ...(input.externalTradePolicy === undefined
      ? {}
      : { externalTradePolicy: input.externalTradePolicy }),
    at: input.at,
  });

  if (!plan.ok) {
    const overBudget = plan.reason === 'budget-exceeded';
    const insufficientCash =
      overBudget &&
      plan.requiredCents !== undefined &&
      plan.requiredCents <= Math.floor(input.maxBudgetCents) &&
      plan.requiredCents > availableCashCents;
    return {
      accepted: false,
      reason: insufficientCash
        ? refusal('construction:turnkey-insufficient-cash')
        : overBudget
          ? refusal('construction:turnkey-over-budget')
          : refusal('construction:materials-short', {
              port: plan.reason === 'port-quota-exhausted',
              commodities: Object.keys(plan.shortByCommodity),
            }),
      detail: {
        neededMaterials,
        ownUsedMaterials,
        shortfall,
        maxBudgetCents: Math.floor(input.maxBudgetCents),
        availableCashCents,
        ...(plan.requiredCents === undefined ? {} : { requiredCents: plan.requiredCents }),
        ...(plan.observedUnitPriceCents === undefined
          ? {}
          : { observedUnitPriceCents: plan.observedUnitPriceCents }),
        shortByCommodity: plan.shortByCommodity,
      },
    };
  }

  // Dry-run every procurement event against a working copy of the projection before returning.
  let working = projection;
  let seq = input.nextSequence;
  let workingUsage: PortDepthUsage = { ...(input.portUsage ?? {}) };
  const events: WorldEvent[] = [];

  for (let index = 0; index < plan.allocations.length; index += 1) {
    const allocation = plan.allocations[index]!;
    if (allocation.source === 'local-counter') {
      const committed = residentCommerceEvent({
        projection: working,
        actorId: input.builderId,
        command: {
          type: 'orders.buy-now',
          id: `${input.processId}:turnkey-local:${index}`,
          offerId: allocation.offerId,
          offerRevision: allocation.offerRevision,
          quantity: allocation.quantity,
          ...(buyerKind === 'enterprise' ? { asEnterpriseId: materialsOwnerId } : {}),
        },
        requestId: `${input.requestId}:local:${index}`,
        simulationId: input.simulationId,
        nextSequence: seq,
        ...(input.enterpriseAuthorization === undefined
          ? {}
          : { enterpriseAuthorization: input.enterpriseAuthorization }),
        ...(input.memberCollectives === undefined
          ? {}
          : { memberCollectives: () => input.memberCollectives! }),
        inTownCounterErrand: true,
      });
      if (!committed.accepted) {
        return {
          accepted: false,
          reason: committed.reason,
          detail: { allocation },
        };
      }
      for (const event of committed.events) {
        working = applyWorldEvent(working, event);
        events.push(event);
        seq += 1;
      }
      continue;
    }

    if (allocation.mode === 'port-v3') {
      if (input.portTerms === undefined)
        return { accepted: false, reason: 'construction:turnkey-port-terms-missing' };
      const portResult = handleAgentTradePortCommand({
        command: {
          id: `${input.requestId}:port:${index}`,
          simulationId: input.simulationId,
          issuedAt: input.at,
          actorId: input.builderId,
          payload: {
            commodity: allocation.commodity,
            direction: 'import',
            quantity: allocation.quantity,
            ...(buyerKind === 'enterprise' ? { asEnterpriseId: materialsOwnerId } : {}),
          },
        },
        projection: working,
        nextSequence: seq,
        terms: input.portTerms,
        seed: input.portSeed ?? '',
        usage: workingUsage,
        ...(input.enterpriseAuthorization === undefined
          ? {}
          : { authorize: input.enterpriseAuthorization }),
      });
      if (portResult.status !== 'accepted') {
        return {
          accepted: false,
          reason: portResult.reason,
          detail: { allocation, remaining: portResult.remaining },
        };
      }
      // eslint-disable-next-line no-restricted-syntax -- port event envelope conforms to WorldEvent union.
      const event = portResult.event as unknown as WorldEvent;
      working = applyWorldEvent(working, event);
      events.push(event);
      workingUsage = portResult.usage;
      seq += 1;
      continue;
    }

    const extPolicy = working.townSafeguards?.policy.externalTrade ?? input.externalTradePolicy;
    if (extPolicy === undefined)
      return { accepted: false, reason: 'construction:turnkey-external-policy-missing' };
    const extEvents = handleAgentImportCommodityCommand({
      command: {
        id: asCommandId(`${input.requestId}:ext:${index}`),
        simulationId: asSimulationId(input.simulationId),
        type: 'AgentImportCommodity',
        issuedAt: input.at,
        actorId: asAgentId(input.builderId),
        idempotencyKey: asCommandIdempotencyKey(`${input.requestId}:ext:${index}`),
        source: 'agent-runtime',
        payload: {
          commodityName: allocation.commodity,
          quantity: allocation.quantity,
          ...(buyerKind === 'enterprise' ? { asEnterpriseId: materialsOwnerId } : {}),
        },
      },
      projection: working,
      policy: extPolicy,
      ...(input.enterpriseAuthorization === undefined
        ? {}
        : { enterpriseAuthorization: input.enterpriseAuthorization }),
      nextSequence: seq,
    });
    const tradeEvent = extEvents.find((event) => event.type === 'ExternalTradeExecuted');
    if (tradeEvent === undefined) {
      const rejected = extEvents.find((event) => event.type === 'ActionRejected');
      const reason = rejected?.type === 'ActionRejected' ? rejected.payload.reason : 'unknown';
      return {
        accepted: false,
        reason: `construction:turnkey-import-refused:${reason}`,
        detail: { allocation },
      };
    }
    working = applyWorldEvent(working, tradeEvent);
    events.push(tradeEvent);
    seq += 1;
  }

  // Start construction using the exact existing handler on the post-procurement projection.
  const started = handleConstructionStart({
    projection: working,
    law: input.law,
    ...(input.permitTerms === undefined ? {} : { permitTerms: input.permitTerms }),
    ...(input.permitId === undefined ? {} : { permitId: input.permitId }),
    processId: input.processId,
    parcelId: input.parcelId,
    buildingId: input.buildingId,
    builderId: input.builderId,
    ...(input.principalId === undefined ? {} : { principalId: input.principalId }),
    ...(input.materialsOwnerId === undefined ? {} : { materialsOwnerId: input.materialsOwnerId }),
    ...(input.serviceOrderId === undefined ? {} : { serviceOrderId: input.serviceOrderId }),
    specId: input.specId,
    ...(input.useSpace === undefined ? {} : { useSpace: input.useSpace }),
    ...(input.equipmentIds === undefined ? {} : { equipmentIds: input.equipmentIds }),
    floors: input.floors,
    floorAreaCeilingSqm: input.floorAreaCeilingSqm,
    laborTier: input.laborTier,
    laborMs: input.laborMs,
    durationMs: input.durationMs,
    at: input.at,
  });
  if (!started.accepted) {
    return { accepted: false, reason: started.reason };
  }
  const baseFact = started.facts.find((fact) => fact.type === 'ConstructionStarted');
  if (baseFact === undefined) {
    return { accepted: false, reason: 'construction:start-fact-missing' };
  }
  const turnkey: TurnkeyConstructionSummary = {
    maxBudgetCents: Math.floor(input.maxBudgetCents),
    localSpendCents: plan.localSpendCents,
    importSpendCents: plan.importSpendCents,
    ownUsedMaterials,
  };
  const constructionPayload: ConstructionStartedPayload = {
    ...(baseFact.payload as ConstructionStartedPayload),
    turnkey,
  };
  // eslint-disable-next-line no-restricted-syntax -- validated ConstructionStarted envelope boundary.
  const constructionEvent = createEventEnvelope({
    id: `${input.requestId}:construction-start`,
    simulationId: input.simulationId,
    commandId: input.requestId,
    type: 'ConstructionStarted',
    occurredAt: input.at,
    sequence: seq,
    payload: constructionPayload,
  }) as unknown as WorldEvent;
  events.push(constructionEvent);

  return {
    accepted: true,
    events,
    constructionFact: { type: 'ConstructionStarted', payload: constructionPayload },
    allocations: plan.allocations,
    turnkey,
    nextPortUsage: workingUsage,
    data: {
      processId: input.processId,
      buildingId: input.buildingId,
      materials: constructionPayload.materials,
      localSpendCents: plan.localSpendCents,
      importSpendCents: plan.importSpendCents,
      totalSpendCents: plan.totalSpendCents,
    },
  };
}
