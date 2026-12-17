/**
 * Industry S5 service operations: publish offers, propose/accept one unified `ServiceOrder` through
 * the `agreements-v1` consent gate (the act leg `service.order`), start and fulfil its closed effect
 * by producing the owning context's real facts, confirm/dispute, use an active right, and read.
 *
 * The operation is one act: consent, payment (immediate or an obligation), breach and disputes stay
 * in agreements/cases. Effects are executed by their owning context: materials durability, the
 * construction/built-stock ledger with title to the customer, commerce-style shipment escrow and
 * fuel, and knowledge holdings/teaching with real teacher and venue time.
 */
import {
  assertServiceEffect,
  assertServiceOffer,
  assertStandingServiceConsent,
  conflictingUseRight,
  decideServiceOrderTransition,
  nextUseRightCapacitySlot,
  sameServiceAsset,
  useRightIsLive,
  type KnowledgeAccessEffect,
  type ServiceAssetRef,
  type ServiceEffect,
  type ServiceOffer,
  type ServiceOrder,
  type ServicePaymentTerms,
  type ServiceUseRightGrant,
  type StandingServiceConsent,
} from '@aivilization/services';
import {
  EMPTY_AGREEMENTS_STATE,
  type Agreement,
  type AgreementEvent,
} from '@aivilization/agreements';
import { enterpriseMayOperate } from '@aivilization/enterprise';
import {
  agreementSettlementEvent,
  allocateRequirementsFromInventory,
  createDistrictMapPort,
  handleConstructionComplete,
  handleConstructionStart,
  handleTeachKnowledge,
  householdDurablesProjectionOf,
  industryStateOf,
  industryUseSpaceConfigOf,
  permitsOf,
  propertyRegistryOf,
  registryStateOf,
  serviceStateOf,
  enterprisePartyId,
  parseEnterprisePartyId,
  partyInventoryOf,
  readW3CityProjection,
  w3PropertyStateOf,
  type TownDefinition,
  type WorldProjection,
} from '@aivilization/world';
import {
  parcelRightHolder,
  permitCovers,
  type BuiltFloor,
  type BuiltFloorUse,
} from '@aivilization/premises';
import { planTransportTrip } from '@aivilization/materials';
import { townRepresentativeOf } from './agreements/agreementPolicy';
import { cateringConfirmRenqingEvents } from './renqing/renqingOperations';
import { toolTimeSavingBps, toolTimeSavingFactor, type MethodSpec } from '@aivilization/industry';
import {
  consentGate,
  envelopes,
  sequenced,
  type FeatureOperationContext,
  type FeatureOperationOutcome,
} from './featureOperations';
import {
  SERVICE_FEATURE_OPERATION_KEYS,
  type ServiceFeatureOperation,
} from './serviceOperationCatalog';
import { nextAgreementId } from './agreements/agreementIds';

const refuse = (reason: string): FeatureOperationOutcome => ({ kind: 'refused', reason });
const read = (data: unknown): FeatureOperationOutcome => ({ kind: 'read', data });
const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const nowOf = (context: FeatureOperationContext): number => context.state.world.clock.now;

export function isServiceFeatureOperation(name: string): name is ServiceFeatureOperation {
  return Object.hasOwn(SERVICE_FEATURE_OPERATION_KEYS, name);
}

function enterpriseIdOfParty(world: WorldProjection, id: string): string | undefined {
  const prefixed = parseEnterprisePartyId(id);
  if (prefixed !== undefined)
    return world.enterprises[prefixed] !== undefined ? prefixed : undefined;
  return world.agents[id] === undefined && world.enterprises[id] !== undefined ? id : undefined;
}

function partyExists(world: WorldProjection, id: string): boolean {
  return (
    world.agents[id] !== undefined ||
    id === 'public' ||
    enterpriseIdOfParty(world, id) !== undefined
  );
}

function actsFor(world: WorldProjection, actorId: string, partyId: string): boolean {
  if (partyId === actorId) return true;
  if (partyId === 'public') return townRepresentativeOf(world) === actorId;
  const enterpriseId = enterpriseIdOfParty(world, partyId);
  if (enterpriseId === undefined) return false;
  const enterprise = world.enterprises[enterpriseId];
  return (
    enterprise !== undefined &&
    enterprise.status === 'active' &&
    enterpriseMayOperate(enterprise, actorId, 'trade')
  );
}

function controlsHolding(world: WorldProjection, holderId: string, partyId: string): boolean {
  if (holderId === partyId) return true;
  if (holderId === 'public') return partyId === 'public' || actsFor(world, partyId, 'public');
  const holderEnterprise = enterpriseIdOfParty(world, holderId);
  if (holderEnterprise !== undefined) {
    const enterprise = world.enterprises[holderEnterprise];
    if (enterprise === undefined) return false;
    if (partyId === enterprise.ownerAgentId) return true;
    const partyEnterprise = enterpriseIdOfParty(world, partyId);
    if (partyEnterprise === holderEnterprise) return true;
    if (partyEnterprise !== undefined)
      return world.enterprises[partyEnterprise]?.ownerAgentId === enterprise.ownerAgentId;
    return (
      world.agents[partyId] !== undefined && enterpriseMayOperate(enterprise, partyId, 'trade')
    );
  }
  const partyEnterprise = enterpriseIdOfParty(world, partyId);
  return (
    partyEnterprise !== undefined && world.enterprises[partyEnterprise]?.ownerAgentId === holderId
  );
}

function providerAgentOf(world: WorldProjection, providerId: string): string | undefined {
  if (world.agents[providerId] !== undefined) return providerId;
  if (providerId === 'public') return townRepresentativeOf(world);
  const enterpriseId = enterpriseIdOfParty(world, providerId);
  return enterpriseId === undefined ? undefined : world.enterprises[enterpriseId]?.ownerAgentId;
}

function homesOf(definition: TownDefinition): readonly { parcelId: string; locationId: string }[] {
  return definition.society.housing.assignment.permit?.homes ?? [];
}

function locationOfProperty(definition: TownDefinition, parcelId: string): string | undefined {
  return homesOf(definition).find((home) => home.parcelId === parcelId)?.locationId;
}

function propertyAssetLocation(
  context: FeatureOperationContext,
  providerId: string,
  asset: ServiceAssetRef,
): { readonly locationId?: string } | undefined {
  const world = context.state.world;
  const registry = propertyRegistryOf(world);
  const homes = homesOf(context.definition);
  const holder = (recordHolder: string) => controlsHolding(world, recordHolder, providerId);
  for (const home of homes) {
    if (asset.id !== home.locationId && asset.id !== home.parcelId) continue;
    const record = Object.values(registry.records).find(
      (entry) =>
        entry.parcelId === home.parcelId &&
        entry.rightKind === 'building-title' &&
        holder(entry.holderId),
    );
    if (record !== undefined) return { locationId: home.locationId };
  }
  const direct = registry.records[asset.id];
  if (direct !== undefined && holder(direct.holderId)) {
    const locationId = locationOfProperty(context.definition, direct.parcelId);
    return locationId === undefined ? {} : { locationId };
  }
  const byParcel = Object.values(registry.records).find(
    (entry) => entry.parcelId === asset.id && holder(entry.holderId),
  );
  if (byParcel !== undefined) {
    const locationId = locationOfProperty(context.definition, byParcel.parcelId);
    return locationId === undefined ? {} : { locationId };
  }
  return undefined;
}

function authorizeAsset(
  context: FeatureOperationContext,
  providerId: string,
  asset: ServiceAssetRef,
):
  | { readonly ok: true; readonly locationId?: string }
  | { readonly ok: false; readonly reason: string } {
  const world = context.state.world;
  const process = world.materials?.processV2;
  if (asset.kind === 'durable-batch' || asset.kind === 'equipment') {
    const durable = process?.durableBatches[asset.id];
    if (durable !== undefined)
      return controlsHolding(world, durable.ownerId, providerId)
        ? { ok: true }
        : { ok: false, reason: 'service:asset-not-providers' };
    const industryBatch = industryStateOf(world).batches[asset.id];
    if (industryBatch !== undefined) {
      if (controlsHolding(world, industryBatch.ownerId, providerId)) return { ok: true };
      return { ok: false, reason: 'service:asset-not-providers' };
    }
    const firm = world.enterprises[asset.id];
    if (firm !== undefined) {
      if (controlsHolding(world, firm.enterpriseId, providerId) && (firm.equipmentValue ?? 0) > 0)
        return { ok: true };
      return { ok: false, reason: 'service:asset-not-providers' };
    }
    if (asset.kind === 'equipment') {
      // A firm's equipment is addressed by its enterprise id or `<id>:equipment`.
      const enterpriseId = asset.id.endsWith(':equipment')
        ? asset.id.slice(0, -':equipment'.length)
        : undefined;
      const owner = enterpriseId === undefined ? undefined : world.enterprises[enterpriseId];
      if (
        owner !== undefined &&
        controlsHolding(world, owner.enterpriseId, providerId) &&
        (owner.equipmentValue ?? 0) > 0
      )
        return { ok: true };
    }
    return { ok: false, reason: `service:unknown-asset:${asset.id}` };
  }
  if (asset.kind === 'space') {
    const firmByPlace = Object.values(world.enterprises).find(
      (firm) =>
        firm.status === 'active' &&
        firm.placeId === asset.id &&
        controlsHolding(world, firm.enterpriseId, providerId),
    );
    if (firmByPlace !== undefined) return { ok: true, locationId: asset.id };
    const firmById = world.enterprises[asset.id];
    if (firmById !== undefined && controlsHolding(world, firmById.enterpriseId, providerId)) {
      return firmById.placeId === undefined
        ? { ok: true }
        : { ok: true, locationId: firmById.placeId };
    }
    const building = world.premises?.buildings[asset.id];
    if (
      building !== undefined &&
      building.status === 'operational' &&
      (controlsHolding(world, building.ownerId, providerId) ||
        ('controller' in building.control &&
          isRecord(building.control.controller) &&
          typeof building.control.controller.id === 'string' &&
          controlsHolding(world, building.control.controller.id, providerId)))
    )
      return { ok: true, locationId: building.locationId };
    const leaseId = context.state.w1?.leases.currentLeaseByParcel[asset.id];
    const lease = leaseId === undefined ? undefined : context.state.w1?.leases.leases[leaseId];
    if (lease !== undefined && controlsHolding(world, lease.lesseeId, providerId))
      return { ok: true };
    const property = propertyAssetLocation(context, providerId, asset);
    if (property !== undefined) return { ok: true, ...property };
    return { ok: false, reason: 'service:asset-not-providers' };
  }
  // room, property, building: an owned home/building right
  const building = world.premises?.buildings[asset.id];
  if (
    building !== undefined &&
    building.status === 'operational' &&
    controlsHolding(world, building.ownerId, providerId)
  )
    return { ok: true, locationId: building.locationId };
  const property = propertyAssetLocation(context, providerId, asset);
  if (property !== undefined) return { ok: true, ...property };
  return { ok: false, reason: 'service:asset-not-providers' };
}

function artifactHeld(
  world: WorldProjection,
  holderId: string,
  artifact: KnowledgeAccessEffect['artifact'],
): boolean {
  const candidates = new Set<string>([holderId]);
  const enterpriseId = enterpriseIdOfParty(world, holderId);
  if (enterpriseId !== undefined) {
    candidates.add(enterpriseId);
    const owner = world.enterprises[enterpriseId]?.ownerAgentId;
    if (owner !== undefined) candidates.add(owner);
  }
  for (const candidate of candidates) {
    if (artifact.kind === 'product-definition') {
      const record = industryStateOf(world).products.definitions[artifact.id];
      if (
        record !== undefined &&
        (record.registrantId === candidate ||
          industryStateOf(world).products.holdings[`${candidate}/${artifact.id}`] !== undefined)
      )
        return true;
    } else {
      const registry = registryStateOf(world)?.registry;
      const record = registry?.records[artifact.id];
      if (
        record !== undefined &&
        (record.registrantId === candidate ||
          registry?.holdings[`${candidate}/${artifact.id}`] !== undefined)
      )
        return true;
    }
  }
  return false;
}

function priceCentsOf(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value;
  return undefined;
}

function makeGrantId(orderId: string): string {
  return `${orderId}:use-right`;
}

function shipmentIdOf(orderId: string): string {
  return `${orderId}:shipment`;
}

function buildProcessId(orderId: string): string {
  return `service-build:${orderId}`;
}

function buildBuildingId(orderId: string): string {
  return `service-building:${orderId}`;
}
type SelectedBuildTool = {
  readonly batches: readonly { readonly batchId: string; readonly wear: number }[];
  readonly factor: number;
  readonly summaries: readonly string[];
};

function selectBuildTools(input: {
  readonly context: FeatureOperationContext;
  readonly providerAgentId: string;
  readonly method: MethodSpec | undefined;
}):
  | { readonly ok: true; readonly tools: SelectedBuildTool }
  | { readonly ok: false; readonly reason: string } {
  if (input.method === undefined || input.method.toolRules.length === 0)
    return { ok: true, tools: { batches: [], factor: 1, summaries: [] } };
  const world = input.context.state.world;
  const industry = industryStateOf(world);
  const owned = (ownerKind: 'agent' | 'enterprise', ownerId: string): boolean =>
    ownerKind === 'agent'
      ? ownerId === input.providerAgentId
      : controlsHolding(world, ownerId, input.providerAgentId);
  const candidates = Object.values(industry.batches)
    .filter(
      (batch) =>
        batch.quantity > 0 && batch.ownerKind !== 'escrow' && owned(batch.ownerKind, batch.ownerId),
    )
    .map((batch) => {
      const capabilities = Object.fromEntries(
        Object.entries(batch.coordinates).filter(
          ([dimensionId, value]) => dimensionId.startsWith('cap.') && value > 0,
        ),
      );
      return {
        batch,
        capabilities,
        durability: industry.toolDurability[batch.batchId] ?? batch.coordinates['durability'] ?? 1,
      };
    });
  const wearByBatch = new Map<string, number>();
  const capabilities: number[] = [];
  const summaries: string[] = [];
  for (const rule of input.method.toolRules) {
    const eligible = candidates
      .filter((candidate) => (candidate.capabilities[rule.dimensionId] ?? 0) >= rule.minCapability)
      .sort((left, right) => {
        const leftCap = left.capabilities[rule.dimensionId] ?? 0;
        const rightCap = right.capabilities[rule.dimensionId] ?? 0;
        return rightCap !== leftCap
          ? rightCap - leftCap
          : right.durability !== left.durability
            ? right.durability - left.durability
            : left.batch.batchId.localeCompare(right.batch.batchId, 'en');
      });
    if (eligible.length === 0) {
      capabilities.push(0);
      continue;
    }
    const capable = eligible.find((candidate) => candidate.durability >= rule.wearPerBatch - 1e-9);
    if (capable === undefined)
      return { ok: false, reason: `service:tool-exhausted:${rule.dimensionId}` };
    const capability = Math.min(1, Math.max(0, capable.capabilities[rule.dimensionId] ?? 0));
    capabilities.push(capability);
    wearByBatch.set(
      capable.batch.batchId,
      (wearByBatch.get(capable.batch.batchId) ?? 0) + rule.wearPerBatch,
    );
    summaries.push(
      `${capable.batch.batchId}（${rule.dimensionId} ${capability}，省工 ${toolTimeSavingBps(rule, capability)} bps）`,
    );
  }
  return {
    ok: true,
    tools: {
      batches: [...wearByBatch.entries()]
        .sort(([left], [right]) => left.localeCompare(right, 'en'))
        .map(([batchId, wear]) => ({ batchId, wear: Math.round(wear * 1e9) / 1e9 })),
      factor: toolTimeSavingFactor(input.method.toolRules, capabilities),
      summaries,
    },
  };
}

function parcelFacts(
  definition: TownDefinition,
  parcelId: string,
):
  | { readonly parcelId: string; readonly areaSqm: number; readonly districtId?: string }
  | undefined {
  const grant = definition.w3?.landGrant?.parcels?.find((entry) => entry.parcelId === parcelId);
  if (grant !== undefined)
    return {
      parcelId,
      areaSqm: grant.areaSqm,
      ...(grant.districtId === undefined ? {} : { districtId: grant.districtId }),
    };
  const w1 = definition.w1?.land.parcels.find((entry) => entry.parcelId === parcelId);
  return w1 === undefined ? undefined : { parcelId, areaSqm: w1.areaSqm };
}

function floorsFor(
  areaSqm: number,
  spec: { readonly maxFloorAreaM2: number; readonly maxFloors: number },
  use: BuiltFloorUse,
): BuiltFloor[] | undefined {
  if (!(areaSqm > 0) || areaSqm > spec.maxFloorAreaM2 * spec.maxFloors) return undefined;
  const floors: BuiltFloor[] = [];
  let remaining = areaSqm;
  for (let level = 1; level <= spec.maxFloors && remaining > 1e-6; level += 1) {
    const areaM2 = Math.min(remaining, spec.maxFloorAreaM2);
    floors.push({ level, areaM2, use });
    remaining = Math.round((remaining - areaM2) * 1e6) / 1e6;
  }
  return remaining > 1e-6 ? undefined : floors;
}

type RepairTarget =
  | {
      readonly kind: 'process';
      readonly batchId: string;
      readonly ownerId: string;
      readonly durability: number;
      readonly durabilityMax: number;
      readonly damage: number;
      readonly commodity: string;
    }
  | {
      readonly kind: 'household';
      readonly durableId: string;
      readonly ownerId: string;
      readonly initialDurability: number;
      readonly damage: number;
    }
  | {
      readonly kind: 'industry';
      readonly batchId: string;
      readonly ownerId: string;
      readonly durability: number;
      readonly durabilityMax: number;
      readonly damage: number;
    };

function repairTargetOf(
  context: FeatureOperationContext,
  asset: ServiceAssetRef,
  customerId: string,
  repairAmount: number,
):
  | { readonly ok: true; readonly target: RepairTarget; readonly restore: number }
  | { readonly ok: false; readonly reason: string } {
  const world = context.state.world;
  const process = world.materials?.processV2?.durableBatches[asset.id];
  if (process !== undefined) {
    if (!controlsHolding(world, process.ownerId, customerId))
      return { ok: false, reason: 'service:repair-target-not-customer' };
    const damage = Math.max(0, process.durabilityMax - process.durability);
    if (damage <= 1e-9) return { ok: false, reason: 'service:nothing-to-repair' };
    const restore = Math.min(damage, repairAmount * process.durabilityMax);
    if (restore <= 0) return { ok: false, reason: 'service:nothing-to-repair' };
    return {
      ok: true,
      target: {
        kind: 'process',
        batchId: process.batchId,
        ownerId: process.ownerId,
        durability: process.durability,
        durabilityMax: process.durabilityMax,
        damage,
        commodity: process.commodity,
      },
      restore,
    };
  }
  const household = householdDurablesProjectionOf(world)?.entries[asset.id];
  if (household !== undefined) {
    if (!controlsHolding(world, household.ownerId, customerId))
      return { ok: false, reason: 'service:repair-target-not-customer' };
    const damage = Math.max(0, household.wornTotal - household.repairedTotal);
    if (damage <= 1e-9) return { ok: false, reason: 'service:nothing-to-repair' };
    const restore = Math.min(damage, repairAmount * household.initialDurability);
    if (restore <= 0) return { ok: false, reason: 'service:nothing-to-repair' };
    return {
      ok: true,
      target: {
        kind: 'household',
        durableId: household.durableId,
        ownerId: household.ownerId,
        initialDurability: household.initialDurability,
        damage,
      },
      restore,
    };
  }
  const industry = industryStateOf(world);
  const current = industry.toolDurability[asset.id];
  const batch = industry.batches[asset.id];
  if (current !== undefined) {
    let ownerId: string | undefined;
    let durabilityMax = 1;
    if (batch !== undefined) {
      ownerId = batch.ownerId;
      durabilityMax = Math.max(1e-6, batch.coordinates['durability'] ?? 1);
    } else if (asset.id.startsWith('inv:')) {
      const rest = asset.id.slice('inv:'.length);
      const split = rest.lastIndexOf(':');
      if (split > 0) {
        ownerId = rest.slice(0, split);
        const commodity = rest.slice(split + 1);
        const useSpace = context.definition.industry?.useSpace;
        const point = useSpace?.points.find((entry) => entry.definitionId === commodity);
        durabilityMax = Math.max(1e-6, point?.coordinates['durability'] ?? 1);
      }
    }
    if (ownerId === undefined) return { ok: false, reason: 'service:repair-target-unknown' };
    if (!controlsHolding(world, ownerId, customerId))
      return { ok: false, reason: 'service:repair-target-not-customer' };
    const damage = Math.max(0, durabilityMax - current);
    if (damage <= 1e-9) return { ok: false, reason: 'service:nothing-to-repair' };
    const restore = Math.min(damage, repairAmount * durabilityMax);
    if (restore <= 0) return { ok: false, reason: 'service:nothing-to-repair' };
    return {
      ok: true,
      target: {
        kind: 'industry',
        batchId: asset.id,
        ownerId,
        durability: current,
        durabilityMax,
        damage,
      },
      restore,
    };
  }
  return { ok: false, reason: `service:repair-target-unknown:${asset.id}` };
}

function orderChangedFact(
  context: FeatureOperationContext,
  order: ServiceOrder,
  change: string,
  evidenceFactId?: string,
): { readonly type: string; readonly payload: unknown } {
  return {
    type: 'ServiceOrderChanged',
    payload: {
      order,
      change,
      ...(context.agreementId === undefined ? {} : { agreementId: context.agreementId }),
      ...(evidenceFactId === undefined ? {} : { evidenceFactId }),
    },
  };
}

function transitionOrder(
  order: ServiceOrder,
  transition: 'fulfill' | 'confirm' | 'dispute' | 'start',
  actorId: string,
  at: number,
  evidenceFactId?: string,
) {
  return decideServiceOrderTransition({
    order,
    transition,
    actorId,
    at,
    ...(evidenceFactId === undefined ? {} : { evidenceFactId }),
  });
}

function serviceOfferOperation(context: FeatureOperationContext): FeatureOperationOutcome {
  const p = context.payload;
  const world = context.state.world;
  const now = nowOf(context);
  if (!isRecord(p['effect'])) return refuse('service:effect-required');
  let effect: ServiceEffect;
  try {
    effect = p['effect'] as unknown as ServiceEffect;
    assertServiceEffect(effect);
  } catch (error) {
    return refuse(error instanceof Error ? error.message : 'service:invalid-effect');
  }
  const rawProviderId = isName(p['providerId']) ? p['providerId'] : context.actorId;
  if (!partyExists(world, rawProviderId)) return refuse('service:unknown-provider');
  if (!actsFor(world, context.actorId, rawProviderId)) return refuse('service:not-provider');
  const providerFirmId = enterpriseIdOfParty(world, rawProviderId);
  const providerId =
    providerFirmId === undefined ? rawProviderId : enterprisePartyId(providerFirmId);
  const providerAccount =
    providerFirmId === undefined ? undefined : { kind: 'enterprise' as const, id: providerFirmId };
  let standingConsent: StandingServiceConsent | undefined;
  if (p['standingConsent'] !== undefined) {
    if (!isRecord(p['standingConsent'])) return refuse('service:standing-consent');
    try {
      assertStandingServiceConsent(
        p['standingConsent'] as unknown as StandingServiceConsent,
        effect,
      );
    } catch (error) {
      return refuse(error instanceof Error ? error.message : 'service:standing-consent');
    }
    standingConsent = p['standingConsent'] as unknown as StandingServiceConsent;
  }
  const priceCents =
    priceCentsOf(p['price'] ?? p['priceCents'] ?? standingConsent?.unitPriceCents) ?? 0;
  if (effect.kind === 'use-right') {
    if (effect.to <= now) return refuse('service:use-right-window-past');
    const authorized = authorizeAsset(context, providerId, effect.asset);
    if (!authorized.ok) return refuse(authorized.reason);
  }
  const offerId = isName(p['offerId']) ? p['offerId'] : `offer:${context.requestId}`;
  if (serviceStateOf(world).offers[offerId] !== undefined) return refuse('service:offer-exists');
  const offer: ServiceOffer = {
    version: 'service-orders-v1',
    offerId,
    providerId,
    ...(providerAccount === undefined ? {} : { providerAccount }),
    effect,
    priceCents,
    active: true,
    createdAt: now,
    ...(typeof p['maxOrders'] === 'number' &&
    Number.isSafeInteger(p['maxOrders']) &&
    p['maxOrders'] > 0
      ? { maxOrders: p['maxOrders'] }
      : {}),
    ...(standingConsent === undefined ? {} : { standingConsent }),
    ...(typeof p['notes'] === 'string' ? { notes: p['notes'] } : {}),
  };
  try {
    assertServiceOffer(offer);
  } catch (error) {
    return refuse(error instanceof Error ? error.message : 'service:invalid-offer');
  }
  return {
    kind: 'commit',
    capability: 'feature.service-offer',
    effects: {
      worldEvents: envelopes(context, [{ type: 'ServiceOfferPublished', payload: { offer } }]),
    },
    data: { offerId, offer },
  };
}

function serviceOrderOperation(context: FeatureOperationContext): FeatureOperationOutcome {
  const p = context.payload;
  const world = context.state.world;
  const now = nowOf(context);
  const services = serviceStateOf(world);
  let offer: ServiceOffer | undefined;
  let providerId: string;
  let customerId: string;
  let effect: ServiceEffect;
  let priceCents = 0;
  let note: string | undefined;
  let orderIdGiven: string | undefined;
  let standing:
    | {
        readonly consent: StandingServiceConsent;
        readonly totalCents: number;
        readonly units: number;
      }
    | undefined;

  if (isName(p['offerId'])) {
    offer = services.offers[p['offerId']];
    if (offer === undefined) return refuse(`service:unknown-offer:${p['offerId']}`);
    if (!offer.active) return refuse('service:offer-inactive');
    if (offer.providerId === context.actorId || actsFor(world, context.actorId, offer.providerId))
      return refuse('service:offer-own');
    const maxOrders = offer.maxOrders;
    if (maxOrders !== undefined) {
      const selectedOfferId = offer.offerId;
      const taken = Object.values(services.orders).filter(
        (order) =>
          order.offerId === selectedOfferId &&
          order.status !== 'cancelled' &&
          order.status !== 'expired',
      ).length;
      if (taken >= maxOrders) return refuse('service:offer-full');
    }
    providerId =
      offer.providerAccount === undefined
        ? offer.providerId
        : enterprisePartyId(offer.providerAccount.id);
    customerId = context.actorId;
    effect = offer.effect;
    priceCents = offer.priceCents;
    if (offer.standingConsent !== undefined) {
      const consent = offer.standingConsent;
      if (consent.pricing === 'per-hour') {
        if (effect.kind !== 'use-right') return refuse('service:standing-needs-use-right');
        const hours = p['hours'] === undefined ? 1 : p['hours'];
        if (
          typeof hours !== 'number' ||
          !Number.isSafeInteger(hours) ||
          hours < 1 ||
          (consent.maxHours !== undefined && hours > consent.maxHours)
        )
          return refuse('service:hours');
        const start = p['startAt'] === undefined ? now : p['startAt'];
        if (!isTime(start) || start < now || start < effect.from)
          return refuse('service:use-right-window-past');
        const end = start + hours * 3_600_000;
        if (!Number.isSafeInteger(end) || end > effect.to)
          return refuse('service:use-right-window');
        effect = { ...effect, from: start, to: end };
        const total = consent.unitPriceCents * hours;
        if (!Number.isSafeInteger(total)) return refuse('service:price');
        priceCents = total;
        standing = { consent, totalCents: total, units: hours };
      } else {
        const units = p['quantity'] === undefined ? 1 : p['quantity'];
        if (
          typeof units !== 'number' ||
          !Number.isSafeInteger(units) ||
          units < 1 ||
          (consent.maxUnits !== undefined && units > consent.maxUnits)
        )
          return refuse('service:quantity');
        const total = consent.unitPriceCents * units;
        if (!Number.isSafeInteger(total)) return refuse('service:price');
        priceCents = total;
        standing = { consent, totalCents: total, units };
      }
    }
  } else {
    const counterpartyId = p['counterpartyId'];
    if (!isName(counterpartyId)) return refuse('service:counterparty');
    if (!partyExists(world, counterpartyId)) return refuse('service:unknown-counterparty');
    const asProvider = p['as'] === 'provider';
    providerId = asProvider ? context.actorId : counterpartyId;
    customerId = asProvider ? counterpartyId : context.actorId;
    if (!isRecord(p['effect'])) return refuse('service:effect-required');
    effect = p['effect'] as unknown as ServiceEffect;
    priceCents = priceCentsOf(p['price'] ?? p['priceCents']) ?? 0;
    if (isName(p['orderId'])) orderIdGiven = p['orderId'];
    if (typeof p['note'] === 'string') note = p['note'];
  }
  try {
    assertServiceEffect(effect);
  } catch (error) {
    return refuse(error instanceof Error ? error.message : 'service:invalid-effect');
  }
  if (customerId === providerId) return refuse('service:with-yourself');
  if (!partyExists(world, customerId)) return refuse('service:unknown-customer');
  if (!partyExists(world, providerId)) return refuse('service:unknown-provider');
  if (effect.kind === 'catering') {
    if (effect.from < now) return refuse('service:catering-window-past');
    if (context.state.activity !== undefined) {
      const activity = context.state.activity.activities[effect.activityId];
      if (activity === undefined) return refuse('service:unknown-activity');
      if (activity.hostId !== customerId) return refuse('service:activity-not-customers');
      if (activity.status !== 'planned') return refuse('service:activity-already-over');
    }
  }
  const settlementValue = p['settlement'];
  const settlement: ServicePaymentTerms['settlement'] =
    settlementValue === 'on-completion' || settlementValue === 'scheduled'
      ? settlementValue
      : 'on-acceptance';
  if (standing !== undefined && settlement !== 'on-acceptance')
    return refuse('service:standing-prepaid');
  const deadline = isTime(p['deadline']) ? p['deadline'] : undefined;
  const dueAtInput = isTime(p['dueAt']) ? p['dueAt'] : undefined;
  if (settlement !== 'on-acceptance') {
    if (dueAtInput === undefined && deadline === undefined)
      return refuse('service:payment-due-required');
  }
  const dueAt =
    settlement === 'on-acceptance' ? undefined : (dueAtInput ?? deadline ?? now + 86_400_000);
  if (dueAt !== undefined && dueAt <= now) return refuse('service:payment-due-past');
  const termsPayload: Record<string, unknown> = {
    customerId,
    providerId,
    effect,
    priceCents,
    settlement,
    ...(dueAt === undefined ? {} : { dueAt }),
    ...(deadline === undefined ? {} : { deadline }),
    ...(note === undefined ? {} : { note }),
    ...(orderIdGiven === undefined ? {} : { orderId: orderIdGiven }),
    ...(offer === undefined ? {} : { offerId: offer.offerId }),
  };
  const counterpartyId = context.actorId === customerId ? providerId : customerId;
  const providerEnterpriseId = enterpriseIdOfParty(world, providerId);
  const originalProviderId =
    providerEnterpriseId === undefined ? providerId : enterprisePartyId(providerEnterpriseId);
  const originalCustomerId = customerId;
  let agreementEvents: AgreementEvent[] | undefined;
  let agreementId: string;
  if (standing !== undefined) {
    if (offer === undefined) return refuse('service:standing-needs-offer');
    if (context.state.agreements === undefined) return refuse('service:agreements-not-enabled');
    if (priceCents <= 0) return refuse('service:standing-price');
    const payer = world.agents[originalCustomerId];
    if (payer === undefined) return refuse('service:standing-customer-not-resident');
    if (payer.balance < priceCents) return refuse('service:insufficient-funds');
    const agreementText =
      offer?.notes !== undefined && offer.notes.trim() !== ''
        ? offer.notes
        : `服务报价 ${offer?.offerId ?? ''}`;
    agreementId = nextAgreementId(context.state.agreements ?? EMPTY_AGREEMENTS_STATE);
    const agreement: Agreement = {
      id: agreementId,
      proposerId: originalCustomerId,
      counterpartyId: originalProviderId,
      text: `${agreementText}（${standing.units} ${standing.consent.pricing === 'per-hour' ? '小时' : '份'}，共 ${priceCents} 分）`,
      legs: [
        {
          kind: 'pay',
          from: originalCustomerId,
          to: originalProviderId,
          amountCents: priceCents,
        },
      ],
      status: 'accepted',
      proposedAt: now,
      decidedAt: now,
      expiresAt: now + 86_400_000,
    };
    agreementEvents = [{ type: 'AgreementChanged', change: 'accepted', agreement }];
  } else {
    const extraLegs =
      priceCents > 0
        ? [
            {
              kind: 'pay' as const,
              from: customerId,
              to: providerId,
              amountCents: priceCents,
              ...(dueAt === undefined ? {} : { due: dueAt }),
            },
          ]
        : [];
    // The trial (inside consentGate) validates the effect under the exact same terms without moving
    // state; an effect that cannot be carried out is refused before it is offered.
    const gate = consentGate(context, 'service.order', counterpartyId, termsPayload, extraLegs);
    if (!gate.ready) return gate.outcome;
    agreementId = context.agreementId ?? 'trial';
  }

  // The agreement's acceptance is executing this act: create the accepted order and settle any
  // acceptance-time effect (a use right or a copy grant) as real facts. ServiceOrder names the
  // account id itself (plain enterprise id / public), while agreement settlements keep the party id.
  const providerAccount =
    providerEnterpriseId === undefined
      ? undefined
      : { kind: 'enterprise' as const, id: providerEnterpriseId };
  providerId = providerEnterpriseId ?? providerId;
  customerId = parseEnterprisePartyId(customerId) ?? customerId;
  if (customerId === providerId) return refuse('service:with-yourself');
  const orderId = orderIdGiven ?? `so:${agreementId === 'trial' ? context.requestId : agreementId}`;
  if (services.orders[orderId] !== undefined) return refuse('service:order-exists');
  const priceTerms: ServicePaymentTerms = {
    priceCents,
    settlement,
    ...(dueAt === undefined ? {} : { dueAt }),
  };
  const baseOrder: ServiceOrder = {
    version: 'service-orders-v1',
    orderId,
    customerId,
    providerId,
    ...(providerAccount === undefined ? {} : { providerAccount }),
    ...(offer === undefined ? {} : { offerId: offer.offerId }),
    effect,
    priceTerms,
    ...(deadline === undefined ? {} : { deadline }),
    status: 'accepted',
    agreementId,
    createdAt: now,
    acceptedAt: now,
    revision: 1,
  };
  const facts: { readonly type: string; readonly payload: unknown }[] = [];
  let finalOrder: ServiceOrder = baseOrder;
  let change = 'accepted';
  let evidenceFactId: string | undefined;

  if (effect.kind === 'use-right') {
    if (effect.to <= now) return refuse('service:use-right-window-past');
    const authorized = authorizeAsset(context, providerId, effect.asset);
    if (!authorized.ok) return refuse(authorized.reason);
    const existing = Object.values(services.useRights);
    let capacitySlot: number | undefined;
    let capacityTotal: number | undefined;
    if (standing !== undefined) {
      if (authorized.locationId !== undefined) {
        if (
          world.agents[customerId]?.locationId !== authorized.locationId ||
          world.transitByAgent?.[customerId] !== undefined
        )
          return refuse('service:customer-not-at-place');
      }
      const capacity = standing.consent.capacity ?? 1;
      const slot = nextUseRightCapacitySlot(existing, {
        asset: effect.asset,
        from: effect.from,
        to: effect.to,
        ...(effect.recurrence === undefined ? {} : { recurrence: effect.recurrence }),
        capacity,
      });
      if (!slot.ok) return refuse(slot.reason);
      capacitySlot = slot.slot;
      capacityTotal = capacity;
    } else {
      const conflict = conflictingUseRight(existing, effect);
      if (conflict !== undefined) return refuse(`service:use-right-conflict:${conflict.grantId}`);
    }
    const grantId = makeGrantId(orderId);
    const grant: ServiceUseRightGrant = {
      grantId,
      orderId,
      asset: effect.asset,
      customerId,
      providerId,
      from: effect.from,
      to: effect.to,
      ...(effect.capacityUnits === undefined ? {} : { capacityUnits: effect.capacityUnits }),
      ...(capacitySlot === undefined ? {} : { capacitySlot }),
      ...(capacityTotal === undefined ? {} : { capacityTotal }),
      ...(effect.recurrence === undefined ? {} : { recurrence: effect.recurrence }),
      ...(effect.restrictions === undefined ? {} : { restrictions: effect.restrictions }),
      grantedAt: now,
      status: 'active',
      ...(authorized.locationId === undefined ? {} : { locationId: authorized.locationId }),
    };
    finalOrder = {
      ...baseOrder,
      status: 'fulfilled',
      fulfilledAt: now,
      acceptanceEvidenceFactId: grantId,
    };
    change = 'fulfilled';
    evidenceFactId = grantId;
    facts.push(orderChangedFact(context, finalOrder, change, evidenceFactId));
    facts.push({ type: 'ServiceUseRightGranted', payload: { grant } });
  } else if (effect.kind === 'knowledge-access' && effect.mode === 'copy') {
    if (!artifactHeld(world, providerId, effect.artifact))
      return refuse('service:provider-lacks-artifact');
    if (artifactHeld(world, customerId, effect.artifact))
      return refuse('service:customer-already-holds');
    const licenseId = `${orderId}:license`;
    finalOrder = {
      ...baseOrder,
      status: 'fulfilled',
      fulfilledAt: now,
      acceptanceEvidenceFactId: licenseId,
    };
    change = 'fulfilled';
    evidenceFactId = licenseId;
    facts.push(orderChangedFact(context, finalOrder, change, evidenceFactId));
    facts.push({
      type: 'KnowledgeLicenseGranted',
      payload: {
        licenseId,
        artifactId: effect.artifact.id,
        holderId: customerId,
        fee: 0,
        at: now,
      },
    });
  } else if (effect.kind === 'transform-state') {
    const transformChange = effect.change;
    if (transformChange.kind === 'restore-durability') {
      const target = repairTargetOf(context, effect.target, customerId, transformChange.amount);
      if (!target.ok) return refuse(target.reason);
    } else if (transformChange.kind === 'build') {
      if (effect.target.kind !== 'parcel') return refuse('service:build-target-parcel');
      const law = context.definition.w2?.builtStock;
      const spec = law?.specs.find((entry) => entry.specId === transformChange.specId);
      if (spec === undefined) return refuse('construction:unknown-spec');
      if (
        parcelRightHolder(propertyRegistryOf(world), effect.target.id, 'use-right') !== customerId
      )
        return refuse('construction:parcel-not-held');
    } else {
      return refuse('service:transform-change-unsupported');
    }
    facts.push(orderChangedFact(context, finalOrder, change));
  } else if (effect.kind === 'relocate') {
    if (
      !isName(effect.item.definitionId) &&
      effect.item.requirement === undefined &&
      (effect.item.batchIds?.length ?? 0) === 0
    )
      return refuse('service:relocate-item');
    facts.push(orderChangedFact(context, finalOrder, change));
  } else if (effect.kind === 'knowledge-access' && effect.mode === 'class') {
    if (!artifactHeld(world, providerId, effect.artifact))
      return refuse('service:provider-lacks-artifact');
    facts.push(orderChangedFact(context, finalOrder, change));
  } else if (effect.kind === 'catering') {
    facts.push(orderChangedFact(context, finalOrder, change));
  }
  if (facts.length === 0) facts.push(orderChangedFact(context, finalOrder, change));
  const worldEvents = [...envelopes(context, facts)];
  if (standing !== undefined) {
    const settled = agreementSettlementEvent({
      projection: world,
      ref: agreementId,
      reason: 'agreement-leg',
      transfers: [{ from: originalCustomerId, to: originalProviderId, amount: priceCents }],
      requestId: `${context.requestId}:standing`,
      simulationId: context.manifest.simulationId,
      nextSequence: context.state.worldSequence + worldEvents.length + 1,
    });
    if (!settled.accepted) return refuse(`service:payment:${settled.reason}`);
    worldEvents.push(settled.event);
  }
  return {
    kind: 'commit',
    capability: 'feature.service-order',
    effects: {
      worldEvents: sequenced(context, worldEvents),
      ...(agreementEvents === undefined ? {} : { agreementEvents }),
    },
    data: {
      orderId,
      status: finalOrder.status,
      agreementId,
      ...(evidenceFactId === undefined ? {} : { evidenceFactId }),
      ...(standing === undefined
        ? {}
        : { standingConsent: true, totalCents: standing.totalCents, units: standing.units }),
    },
  };
}

function serviceStartOperation(context: FeatureOperationContext): FeatureOperationOutcome {
  const p = context.payload;
  if (!isName(p['orderId'])) return refuse('service:order-id');
  const world = context.state.world;
  const order = serviceStateOf(world).orders[p['orderId']];
  if (order === undefined) return refuse(`service:unknown-order:${p['orderId']}`);
  if (!actsFor(world, context.actorId, order.providerId)) return refuse('service:provider-only');
  if (order.status !== 'accepted') return refuse(`service:cannot-start-${order.status}`);
  const now = nowOf(context);
  const providerAgentId = providerAgentOf(world, order.providerId) ?? context.actorId;
  const effect = order.effect;

  if (effect.kind === 'transform-state') {
    if (effect.change.kind === 'restore-durability') {
      const next = transitionOrder(order, 'start', providerAgentId, now);
      if (!next.ok) return refuse(next.reason);
      return {
        kind: 'commit',
        capability: 'feature.service-start',
        effects: {
          worldEvents: envelopes(context, [orderChangedFact(context, next.order, 'started')]),
        },
        data: { orderId: order.orderId, status: next.order.status },
      };
    }
    const buildChange = effect.change;
    if (buildChange.kind !== 'build') return refuse('service:transform-change-unsupported');
    const law = context.definition.w2?.builtStock;
    const permitTerms = context.definition.w3?.permits;
    if (law === undefined || context.definition.w3?.constructionLedger === undefined)
      return refuse('feature-not-defined');
    if (effect.target.kind !== 'parcel') return refuse('service:build-target-parcel');
    const parcel = parcelFacts(context.definition, effect.target.id);
    if (parcel === undefined) return refuse('construction:unknown-parcel');
    const spec = law.specs.find((entry) => entry.specId === buildChange.specId);
    if (spec === undefined) return refuse('construction:unknown-spec');
    const floors = floorsFor(buildChange.floorAreaSqm, spec, buildChange.use);
    if (floors === undefined) return refuse('construction:floors-above-spec');
    const state = w3PropertyStateOf(world);
    const used = state.construction?.usedPermits ?? {};
    const permit = Object.values(permitsOf(world))
      .filter(
        (entry) =>
          entry.parcelId === parcel.parcelId &&
          entry.status === 'granted' &&
          entry.applicantId === order.customerId &&
          used[entry.permitId] === undefined &&
          permitCovers(entry, {
            parcelId: parcel.parcelId,
            applicantId: order.customerId,
            floorAreaSqm: buildChange.floorAreaSqm,
            at: now,
            ...(permitTerms?.permitValidityMs === undefined
              ? {}
              : { validityMs: permitTerms.permitValidityMs }),
          }),
      )
      .sort((left, right) => left.permitId.localeCompare(right.permitId, 'en'))[0];
    if (permit === undefined) return refuse('construction:permit-required');
    const baseDurationMs = Math.max(
      60_000,
      effect.estimatedWorkMs !== undefined && effect.estimatedWorkMs > 0
        ? Math.round(effect.estimatedWorkMs)
        : Math.round(
            buildChange.floorAreaSqm *
              (context.definition.premises.policy.workMsPerArea ?? 120_000),
          ),
    );
    const assembleMethod = context.definition.industry?.methods.find(
      (method) => method.family === 'assemble',
    );
    const selectedTools = selectBuildTools({
      context,
      providerAgentId,
      method: assembleMethod,
    });
    if (!selectedTools.ok) return refuse(selectedTools.reason);
    const durationMs = Math.max(60_000, Math.round(baseDurationMs * selectedTools.tools.factor));
    const useSpace = industryUseSpaceConfigOf(context.definition.industry);
    const handled = handleConstructionStart({
      projection: world,
      law,
      ...(permitTerms === undefined ? {} : { permitTerms }),
      permitId: permit.permitId,
      processId: buildProcessId(order.orderId),
      parcelId: parcel.parcelId,
      buildingId: buildBuildingId(order.orderId),
      builderId: providerAgentId,
      principalId: order.customerId,
      materialsOwnerId: order.customerId,
      serviceOrderId: order.orderId,
      specId: spec.specId,
      ...(useSpace === undefined ? {} : { useSpace }),
      ...(selectedTools.tools.batches.length === 0
        ? {}
        : { equipmentIds: selectedTools.tools.batches.map((tool) => tool.batchId) }),
      floors,
      laborTier: 'general',
      laborMs: durationMs,
      durationMs,
      at: now,
    });
    if (!handled.accepted) return refuse(handled.reason);
    const next = transitionOrder(order, 'start', providerAgentId, now);
    if (!next.ok) return refuse(next.reason);
    const industry = industryStateOf(world);
    const equipmentWearFacts = selectedTools.tools.batches.map((tool) => {
      const batch = industry.batches[tool.batchId];
      if (batch === undefined) throw new Error(`service-tool-unknown:${tool.batchId}`);
      const before = industry.toolDurability[tool.batchId] ?? batch.coordinates['durability'] ?? 1;
      return {
        type: 'ServiceEquipmentWorn' as const,
        payload: {
          batchId: tool.batchId,
          wear: tool.wear,
          durability: Math.round((before - tool.wear) * 1e9) / 1e9,
          orderId: order.orderId,
          at: now,
        },
      };
    });
    return {
      kind: 'commit',
      capability: 'feature.service-start',
      effects: {
        worldEvents: sequenced(
          context,
          envelopes(context, [
            ...handled.facts,
            ...equipmentWearFacts,
            orderChangedFact(context, next.order, 'started'),
          ]),
        ),
      },
      data: {
        orderId: order.orderId,
        processId: buildProcessId(order.orderId),
        status: next.order.status,
        durationMs,
        baseDurationMs,
        tools: selectedTools.tools.summaries,
      },
    };
  }

  if (effect.kind === 'relocate') {
    if (
      world.agents[effect.recipientId] === undefined &&
      world.enterprises[effect.recipientId] === undefined
    )
      return refuse('service:unknown-recipient');
    const item = effect.item;
    const customerInventory = partyInventoryOf(world, order.customerId) ?? {};
    const goods: { readonly commodity: string; readonly quantity: number }[] = [];
    if (isName(item.definitionId)) {
      if ((customerInventory[item.definitionId] ?? 0) + 1e-9 < item.quantity)
        return refuse(`service:goods-short:${item.definitionId}`);
      goods.push({ commodity: item.definitionId, quantity: item.quantity });
    } else if (item.requirement !== undefined) {
      const useSpace = industryUseSpaceConfigOf(context.definition.industry);
      if (useSpace === undefined) return refuse('service:requirement-needs-use-space');
      const allocated = allocateRequirementsFromInventory({
        demands: [
          {
            demandId: order.orderId,
            requirement: { ...item.requirement, quantity: item.quantity },
          },
        ],
        inventory: customerInventory,
        terms: useSpace.terms,
      });
      if (!allocated.ok) return refuse(`service:goods-short:${allocated.missing[0] ?? 'unknown'}`);
      for (const [commodity, quantity] of Object.entries(allocated.goods))
        goods.push({ commodity, quantity });
    } else {
      return refuse('service:batch-selection-unsupported');
    }
    const carriage = readW3CityProjection(world)?.carriage;
    const providerAgentForVehicle = providerAgentOf(world, order.providerId);
    const providerEnterprise = enterpriseIdOfParty(world, order.providerId);
    const candidates = Object.values(carriage?.vehicles ?? {}).filter((vehicle) => {
      if (vehicle.ownerId === order.providerId || vehicle.ownerId === providerAgentForVehicle)
        return true;
      const vehicleEnterprise = enterpriseIdOfParty(world, vehicle.ownerId);
      if (providerEnterprise !== undefined && vehicleEnterprise === providerEnterprise) return true;
      return world.enterprises[vehicle.ownerId]?.ownerAgentId === providerAgentForVehicle;
    });
    const vehicle = candidates.sort((left, right) =>
      left.vehicleId.localeCompare(right.vehicleId, 'en'),
    )[0];
    if (vehicle === undefined) return refuse('service:no-carrier-vehicle');
    const districts = createDistrictMapPort(world, context.definition.w3?.districts);
    const rawDistance = districts.distanceM({
      fromLocationId: effect.fromLocationId,
      toLocationId: effect.toLocationId,
    });
    if (rawDistance === undefined) return refuse('service:no-route');
    const distanceM = rawDistance > 0 ? rawDistance : 100;
    const maximumDistanceM = context.definition.w3?.carriage?.maximumTripDistanceM ?? 100_000;
    const fuelHolders = [
      order.providerId,
      ...(providerAgentForVehicle === undefined ? [] : [providerAgentForVehicle]),
      ...Object.values(world.enterprises)
        .filter(
          (entry) => entry.status === 'active' && entry.ownerAgentId === providerAgentForVehicle,
        )
        .map((entry) => entry.enterpriseId),
    ];
    const fuelHolder = [...new Set(fuelHolders)].find(
      (holderId) => (partyInventoryOf(world, holderId)?.[vehicle.fuelCommodity] ?? 0) > 0,
    );
    const fuelStock =
      fuelHolder === undefined
        ? 0
        : (partyInventoryOf(world, fuelHolder)?.[vehicle.fuelCommodity] ?? 0);
    const plan = planTransportTrip({
      distanceM,
      maximumDistanceM,
      speedKmh: vehicle.speedKmh,
      fuelPerKm: vehicle.fuelPerKm,
      fuelStock,
    });
    if (!plan.accepted) return refuse(plan.reason);
    if (fuelHolder === undefined) return refuse('transport:fuel-short');
    const next = transitionOrder(order, 'start', providerAgentId, now);
    if (!next.ok) return refuse(next.reason);
    const shipment = {
      shipmentId: shipmentIdOf(order.orderId),
      orderId: order.orderId,
      customerId: order.customerId,
      carrierId: fuelHolder,
      recipientId: effect.recipientId,
      fromLocationId: effect.fromLocationId,
      toLocationId: effect.toLocationId,
      goods,
      vehicleId: vehicle.vehicleId,
      fuel: { commodity: vehicle.fuelCommodity, quantity: plan.fuelUsed },
      departAt: now,
      arrivalAt: now + plan.durationMs,
      distanceKm: plan.distanceKm,
      status: 'in-transit' as const,
    };
    return {
      kind: 'commit',
      capability: 'feature.service-start',
      effects: {
        worldEvents: sequenced(
          context,
          envelopes(context, [
            { type: 'ServiceShipmentStarted', payload: { shipment } },
            orderChangedFact(context, next.order, 'started'),
          ]),
        ),
      },
      data: {
        orderId: order.orderId,
        shipmentId: shipment.shipmentId,
        arrivalAt: shipment.arrivalAt,
        fuel: shipment.fuel,
        goods,
        status: next.order.status,
      },
    };
  }

  if (effect.kind === 'knowledge-access' && effect.mode === 'class') {
    if (!artifactHeld(world, order.providerId, effect.artifact))
      return refuse('service:provider-lacks-artifact');
    const provider = world.agents[providerAgentId];
    if (provider === undefined) return refuse('service:unknown-provider-agent');
    const sessions = effect.sessions ?? 1;
    const sessionDurationMs = effect.sessionDurationMs ?? 3_600_000;
    const totalMs = sessions * sessionDurationMs;
    const venueId = effect.venueId ?? provider.locationId;
    if (!isName(venueId)) return refuse('service:venue-required');
    if (provider.locationId !== venueId) return refuse('service:provider-not-at-venue');
    const active = world.activityTimeByAgent[providerAgentId];
    if (active !== undefined && active.availableAt > now) return refuse('service:provider-busy');
    const to = now + totalMs;
    const existing = Object.values(serviceStateOf(world).occupancies ?? {});
    const venueBusy = existing.some(
      (entry) => entry.venueId === venueId && entry.from < to && now < entry.to,
    );
    if (venueBusy) return refuse('service:venue-busy');
    const processSessions = Object.values(world.materials?.processV2?.sessions ?? {}).filter(
      (session) =>
        session.status === 'active' &&
        session.stationId === venueId &&
        session.startedAt < to &&
        now < session.endsAt,
    );
    if (processSessions.length > 0) return refuse('service:venue-busy');
    const occupancy = {
      occupancyId: `${order.orderId}:occupancy`,
      orderId: order.orderId,
      providerId: providerAgentId,
      venueId,
      from: now,
      to,
      occupiedAt: now,
    };
    const next = transitionOrder(order, 'start', providerAgentId, now);
    if (!next.ok) return refuse(next.reason);
    return {
      kind: 'commit',
      capability: 'feature.service-start',
      effects: {
        worldEvents: sequenced(
          context,
          envelopes(context, [
            { type: 'ServiceOccupancyRecorded', payload: { occupancy } },
            {
              type: 'AgentActivityTimeCommitted',
              payload: {
                agentId: providerAgentId,
                activity: 'education',
                commandType: 'AgentStudy',
                policyVersion: 'exclusive-agent-activity-time-v2',
                settlementTiming: 'effects-at-commit',
                startedAt: now,
                durationSeconds: totalMs / 1000,
                availableAt: to,
              },
            },
            orderChangedFact(context, next.order, 'started'),
          ]),
        ),
      },
      data: { orderId: order.orderId, occupancy, status: next.order.status },
    };
  }

  return refuse('service:start-unsupported-effect');
}

function serviceCompleteOperation(context: FeatureOperationContext): FeatureOperationOutcome {
  const p = context.payload;
  if (!isName(p['orderId'])) return refuse('service:order-id');
  const world = context.state.world;
  const order = serviceStateOf(world).orders[p['orderId']];
  if (order === undefined) return refuse(`service:unknown-order:${p['orderId']}`);
  if (!actsFor(world, context.actorId, order.providerId)) return refuse('service:provider-only');
  if (order.status !== 'accepted' && order.status !== 'in-progress')
    return refuse(`service:cannot-fulfill-${order.status}`);
  const now = nowOf(context);
  const providerAgentId = providerAgentOf(world, order.providerId) ?? context.actorId;
  const effect = order.effect;

  if (effect.kind === 'transform-state') {
    if (effect.change.kind === 'restore-durability') {
      const target = repairTargetOf(context, effect.target, order.customerId, effect.change.amount);
      if (!target.ok) return refuse(target.reason);
      const fact =
        target.target.kind === 'process'
          ? {
              type: 'ResidentMaterialsCommitted',
              payload: {
                policyVersion: 'resident-materials-v2',
                events: [
                  {
                    type: 'DurableBatchRestored',
                    batchId: target.target.batchId,
                    restored: target.restore,
                    durability: target.target.durability + target.restore,
                    at: now,
                  },
                ],
              },
            }
          : target.target.kind === 'household'
            ? {
                type: 'HouseholdDurableRepaired',
                payload: {
                  durableId: target.target.durableId,
                  ownerId: target.target.ownerId,
                  at: now,
                  repaired: target.restore,
                  remainingDurability: Math.min(
                    target.target.initialDurability,
                    target.target.initialDurability - target.target.damage + target.restore,
                  ),
                },
              }
            : {
                type: 'ServiceEquipmentRestored',
                payload: {
                  batchId: target.target.batchId,
                  restored: target.restore,
                  durability: target.target.durability + target.restore,
                  at: now,
                },
              };
      const evidence = `${order.orderId}:repair`;
      const next = transitionOrder(order, 'fulfill', providerAgentId, now, evidence);
      if (!next.ok) return refuse(next.reason);
      return {
        kind: 'commit',
        capability: 'feature.service-complete',
        effects: {
          worldEvents: sequenced(
            context,
            envelopes(context, [
              fact,
              orderChangedFact(context, next.order, 'fulfilled', evidence),
            ]),
          ),
        },
        data: { orderId: order.orderId, restored: target.restore, status: next.order.status },
      };
    }
    const completeChange = effect.change;
    if (completeChange.kind !== 'build') return refuse('service:transform-change-unsupported');
    if (order.status !== 'in-progress') return refuse('service:not-started');
    const law = context.definition.w2?.builtStock;
    const ledgerTerms = context.definition.w3?.constructionLedger;
    if (law === undefined || ledgerTerms === undefined) return refuse('feature-not-defined');
    if (effect.target.kind !== 'parcel') return refuse('service:build-target-parcel');
    const parcel = parcelFacts(context.definition, effect.target.id);
    if (parcel === undefined) return refuse('construction:unknown-parcel');
    const handled = handleConstructionComplete({
      projection: world,
      law,
      wasteBps: ledgerTerms.maximumWasteBps,
      parcelAreaSqm: parcel.areaSqm,
      ...(parcel.districtId === undefined ? {} : { districtId: parcel.districtId }),
      processId: buildProcessId(order.orderId),
      actorId: providerAgentId,
      at: now,
    });
    if (!handled.accepted) return refuse(handled.reason);
    const propertyId =
      isRecord(handled.data) && typeof handled.data['propertyId'] === 'string'
        ? handled.data['propertyId']
        : `${order.orderId}:property`;
    const next = transitionOrder(order, 'fulfill', providerAgentId, now, propertyId);
    if (!next.ok) return refuse(next.reason);
    return {
      kind: 'commit',
      capability: 'feature.service-complete',
      effects: {
        worldEvents: sequenced(
          context,
          envelopes(context, [
            ...handled.facts,
            orderChangedFact(context, next.order, 'fulfilled', propertyId),
          ]),
        ),
      },
      data: {
        orderId: order.orderId,
        propertyId,
        ledger: handled.data,
        status: next.order.status,
      },
    };
  }

  if (effect.kind === 'relocate') {
    if (order.status !== 'in-progress') return refuse('service:not-started');
    const shipmentId = shipmentIdOf(order.orderId);
    const shipment = serviceStateOf(world).shipments[shipmentId];
    if (shipment === undefined) return refuse(`service:unknown-shipment:${shipmentId}`);
    if (now < shipment.arrivalAt) return refuse('service:shipment-not-arrived');
    if (shipment.status !== 'in-transit') return refuse('service:shipment-not-in-transit');
    const evidence = shipmentId;
    const next = transitionOrder(order, 'fulfill', providerAgentId, now, evidence);
    if (!next.ok) return refuse(next.reason);
    return {
      kind: 'commit',
      capability: 'feature.service-complete',
      effects: {
        worldEvents: sequenced(
          context,
          envelopes(context, [
            { type: 'ServiceShipmentDelivered', payload: { shipmentId, at: now } },
            orderChangedFact(context, next.order, 'fulfilled', evidence),
          ]),
        ),
      },
      data: { orderId: order.orderId, shipmentId, status: next.order.status, deliveredAt: now },
    };
  }

  if (effect.kind === 'knowledge-access' && effect.mode === 'class') {
    if (order.status !== 'in-progress') return refuse('service:not-started');
    const occupancyId = `${order.orderId}:occupancy`;
    const occupancy = serviceStateOf(world).occupancies[occupancyId];
    if (occupancy === undefined) return refuse('service:occupancy-missing');
    if (now < occupancy.to) return refuse('service:class-not-finished');
    if (!artifactHeld(world, order.providerId, effect.artifact))
      return refuse('service:provider-lacks-artifact');
    const terms = context.definition.w2b?.knowledgeTransfer;
    if (terms === undefined) return refuse('service:knowledge-terms-missing');
    const record = industryStateOf(world).products.definitions[effect.artifact.id];
    const parentTechnique =
      record === undefined
        ? {}
        : Object.fromEntries(
            Object.entries(record.definition.parameters).map(([id, value]) => [
              id,
              Math.min(1, Math.max(0, value)),
            ]),
          );
    const handled = handleTeachKnowledge({
      command: {
        id: `${context.requestId}:class`,
        simulationId: context.manifest.simulationId,
        actorId: providerAgentId,
        issuedAt: now,
        payload: {
          copyId: `${order.orderId}:copy`,
          artifactId: effect.artifact.id,
          parentArtifactId: effect.artifact.id,
          teacherId: providerAgentId,
          learnerId: providerAgentOf(world, order.customerId) ?? order.customerId,
          parentTechnique,
          terms,
          seed: context.manifest.seed,
          fee: 0,
        },
      },
      projection: world,
      nextSequence: context.state.worldSequence + 1,
    });
    if (handled.status !== 'accepted') return refuse(handled.reason);
    const copyId = `${order.orderId}:copy`;
    const next = transitionOrder(order, 'fulfill', providerAgentId, now, copyId);
    if (!next.ok) return refuse(next.reason);
    const orderEvent = envelopes(context, [
      orderChangedFact(context, next.order, 'fulfilled', copyId),
    ]);
    return {
      kind: 'commit',
      capability: 'feature.service-complete',
      effects: {
        worldEvents: sequenced(context, [...handled.events, ...orderEvent]),
      },
      data: { orderId: order.orderId, copyId, status: next.order.status },
    };
  }

  if (effect.kind === 'catering') {
    if (now < effect.from) return refuse('service:catering-not-ready');
    const evidence = `${order.orderId}:catering`;
    const next = transitionOrder(order, 'fulfill', providerAgentId, now, evidence);
    if (!next.ok) return refuse(next.reason);
    return {
      kind: 'commit',
      capability: 'feature.service-complete',
      effects: {
        worldEvents: envelopes(context, [
          orderChangedFact(context, next.order, 'fulfilled', evidence),
        ]),
      },
      data: {
        orderId: order.orderId,
        activityId: effect.activityId,
        status: next.order.status,
      },
    };
  }

  return refuse('service:complete-unsupported-effect');
}

function serviceConfirmOperation(context: FeatureOperationContext): FeatureOperationOutcome {
  const p = context.payload;
  if (!isName(p['orderId'])) return refuse('service:order-id');
  const order = serviceStateOf(context.state.world).orders[p['orderId']];
  if (order === undefined) return refuse(`service:unknown-order:${p['orderId']}`);
  if (!actsFor(context.state.world, context.actorId, order.customerId))
    return refuse('service:customer-only');
  const at = nowOf(context);
  const next = transitionOrder(order, 'confirm', context.actorId, at);
  if (!next.ok) return refuse(next.reason);
  const activityEvents = cateringConfirmRenqingEvents(
    context.state,
    next.order,
    context.actorId,
    at,
  );
  return {
    kind: 'commit',
    capability: 'feature.service-confirm',
    effects: {
      worldEvents: envelopes(context, [orderChangedFact(context, next.order, 'confirmed')]),
      ...(activityEvents.length === 0 ? {} : { activityEvents }),
    },
    data: { orderId: order.orderId, status: next.order.status },
  };
}

function serviceDisputeOperation(context: FeatureOperationContext): FeatureOperationOutcome {
  const p = context.payload;
  if (!isName(p['orderId'])) return refuse('service:order-id');
  const order = serviceStateOf(context.state.world).orders[p['orderId']];
  if (order === undefined) return refuse(`service:unknown-order:${p['orderId']}`);
  if (
    !actsFor(context.state.world, context.actorId, order.customerId) &&
    !actsFor(context.state.world, context.actorId, order.providerId)
  )
    return refuse('service:not-a-party');
  const next = transitionOrder(order, 'dispute', context.actorId, nowOf(context));
  if (!next.ok) return refuse(next.reason);
  return {
    kind: 'commit',
    capability: 'feature.service-dispute',
    effects: {
      worldEvents: envelopes(context, [orderChangedFact(context, next.order, 'disputed')]),
    },
    data: {
      orderId: order.orderId,
      status: next.order.status,
      note: 'File a case on the agreement with cases.file; the order itself rules nothing.',
    },
  };
}

function serviceUseOperation(context: FeatureOperationContext): FeatureOperationOutcome {
  const p = context.payload;
  const world = context.state.world;
  const now = nowOf(context);
  const grants = Object.values(serviceStateOf(world).useRights ?? {});
  let asset: ServiceAssetRef | undefined;
  if (isRecord(p['asset']) && isName(p['asset']['kind']) && isName(p['asset']['id']))
    asset = { kind: p['asset']['kind'] as ServiceAssetRef['kind'], id: p['asset']['id'] };
  const grantId = isName(p['grantId']) ? p['grantId'] : undefined;
  const mine = grants.filter((grant) => actsFor(world, context.actorId, grant.customerId));
  const matching = mine.filter(
    (grant) =>
      (grantId === undefined || grant.grantId === grantId) &&
      (asset === undefined || sameServiceAsset(grant.asset, asset)),
  );
  const active = mine.find(
    (grant) =>
      useRightIsLive(grant, now) && (asset === undefined || sameServiceAsset(grant.asset, asset)),
  );
  const grant =
    active ??
    (grantId !== undefined
      ? matching.find((entry) => entry.grantId === grantId)
      : matching.sort((left, right) => right.grantedAt - left.grantedAt)[0]);
  if (grant === undefined) return refuse('service:use-right-not-held');
  if (!useRightIsLive(grant, now)) return refuse('service:use-right-expired');
  const useId = `${context.requestId}:use`;
  const use = {
    useId,
    grantId: grant.grantId,
    orderId: grant.orderId,
    actorId: context.actorId,
    asset: grant.asset,
    at: now,
  };
  return {
    kind: 'commit',
    capability: 'feature.service-use',
    effects: {
      worldEvents: envelopes(context, [{ type: 'ServiceUseRecorded', payload: { use } }]),
    },
    data: { useId, grant },
  };
}

function serviceReadOperation(context: FeatureOperationContext): FeatureOperationOutcome {
  const world = context.state.world;
  const services = serviceStateOf(world);
  const actor = context.actorId;
  const involvedOrder = (order: ServiceOrder) =>
    actsFor(world, actor, order.customerId) || actsFor(world, actor, order.providerId);
  const orders = Object.values(services?.orders ?? {})
    .filter(
      (order) =>
        involvedOrder(order) &&
        (typeof context.payload['orderId'] !== 'string' ||
          order.orderId === context.payload['orderId']),
    )
    .sort((left, right) => left.orderId.localeCompare(right.orderId, 'en'));
  const orderIds = new Set(orders.map((order) => order.orderId));
  return read({
    offers: Object.values(services?.offers ?? {})
      .filter((offer) => offer.active && offer.providerId !== actor)
      .sort((left, right) => left.offerId.localeCompare(right.offerId, 'en')),
    orders,
    useRights: Object.values(services.useRights)
      .filter(
        (grant) =>
          orderIds.has(grant.orderId) ||
          grant.customerId === actor ||
          actsFor(world, actor, grant.providerId),
      )
      .sort((left, right) => left.grantId.localeCompare(right.grantId, 'en')),
    shipments: Object.values(services?.shipments ?? {})
      .filter((shipment) => orderIds.has(shipment.orderId))
      .sort((left, right) => left.shipmentId.localeCompare(right.shipmentId, 'en')),
    occupancies: Object.values(services?.occupancies ?? {})
      .filter((occupancy) => orderIds.has(occupancy.orderId))
      .sort((left, right) => left.occupancyId.localeCompare(right.occupancyId, 'en')),
    uses: Object.values(services?.uses ?? {})
      .filter((use) => use.actorId === actor)
      .sort((left, right) => left.useId.localeCompare(right.useId, 'en')),
  });
}

const OPERATIONS: Readonly<
  Record<ServiceFeatureOperation, (context: FeatureOperationContext) => FeatureOperationOutcome>
> = {
  'service.offer': serviceOfferOperation,
  'service.order': serviceOrderOperation,
  'service.start': serviceStartOperation,
  'service.complete': serviceCompleteOperation,
  'service.confirm': serviceConfirmOperation,
  'service.dispute': serviceDisputeOperation,
  'service.use': serviceUseOperation,
  'service.read': serviceReadOperation,
};

export function runServiceFeatureOperation(
  operation: string,
  context: FeatureOperationContext,
): FeatureOperationOutcome | undefined {
  if (!isServiceFeatureOperation(operation)) return undefined;
  try {
    return OPERATIONS[operation](context);
  } catch (error) {
    return refuse(error instanceof Error ? error.message : `${operation}:failed`);
  }
}
