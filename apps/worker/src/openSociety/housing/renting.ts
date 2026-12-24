/**
 * `place.rent`: the right to use somebody's place, or some of a home's beds, over a period. The
 * holder agrees through the consent gate of `agreements-v1`; the rent is a payment in the same
 * agreement. Breach and disputes stay with agreements and cases.
 */
import { refusal, type RefusalReason } from '@aivilization/sim-core';
import {
  conflictingUseRight,
  type ServiceAssetRef,
  type ServiceUseRightGrant,
} from '@aivilization/services';
import { enterpriseMayOperate } from '@aivilization/enterprise';
import {
  builtPlaces,
  parseEnterprisePartyId,
  propertyRegistryOf,
  serviceStateOf,
  type WorldProjection,
} from '@aivilization/world';
import { townRepresentativeOf } from '../agreements/agreementPolicy';
import type { FeatureOperation } from '../featureCommandTool';
import {
  consentGate,
  envelopes,
  type FeatureOperationContext,
  type FeatureOperationOutcome,
} from '../featureOperations';
import { homeBedsOf } from './homeBeds';

export const RENT_A_PLACE = 'place.rent';
export const RENTING_OPERATIONS: readonly FeatureOperation[] = [
  {
    name: RENT_A_PLACE,
    feature: 'service-orders-v1',
    description:
      'Rent a place, or some beds of a home, from whoever holds it; the rent is paid on acceptance.',
    payload:
      '{"counterpartyId": text, "asset": {"kind": "space"|"property", "id": text}, "from": time, "to": time, "price": yuan, "beds"?: number, "note"?: text}',
  },
];

const refuse = (reason: RefusalReason): FeatureOperationOutcome => ({ kind: 'refused', reason });
const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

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

/** The places that stand on a parcel: the opening's homes, and what residents have built. */
const parcelPlaces = (
  context: FeatureOperationContext,
): readonly { readonly parcelId: string; readonly locationId: string }[] => [
  ...(context.definition.society.housing.assignment.permit?.homes ?? []),
  ...builtPlaces(context.state.world),
];

function propertyAssetLocation(
  context: FeatureOperationContext,
  providerId: string,
  asset: ServiceAssetRef,
): { readonly locationId?: string } | undefined {
  const world = context.state.world;
  const registry = propertyRegistryOf(world);
  const places = parcelPlaces(context);
  const locationOfProperty = (parcelId: string) =>
    places.find((place) => place.parcelId === parcelId)?.locationId;
  const holder = (recordHolder: string) => controlsHolding(world, recordHolder, providerId);
  for (const home of places) {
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
    const locationId = locationOfProperty(direct.parcelId);
    return locationId === undefined ? {} : { locationId };
  }
  const byParcel = Object.values(registry.records).find(
    (entry) => entry.parcelId === asset.id && holder(entry.holderId),
  );
  if (byParcel !== undefined) {
    const locationId = locationOfProperty(byParcel.parcelId);
    return locationId === undefined ? {} : { locationId };
  }
  return undefined;
}

/** Where the asset is, when it is the landlord's to let. */
function lettable(
  context: FeatureOperationContext,
  landlordId: string,
  asset: ServiceAssetRef,
): { readonly locationId?: string } | undefined {
  const world = context.state.world;
  if (asset.kind === 'space') {
    const firm = Object.values(world.enterprises).find(
      (one) =>
        one.status === 'active' &&
        one.placeId === asset.id &&
        controlsHolding(world, one.enterpriseId, landlordId),
    );
    if (firm !== undefined) return { locationId: asset.id };
    const leases = context.state.w1?.leases;
    const leaseId = leases?.currentLeaseByParcel[asset.id];
    const lease = leaseId === undefined ? undefined : leases?.leases[leaseId];
    if (lease !== undefined && controlsHolding(world, lease.lesseeId, landlordId)) return {};
  }
  return propertyAssetLocation(context, landlordId, asset);
}

/** What is asked for, as the tenant wrote it. */
export type RentRequest = {
  readonly counterpartyId: string;
  readonly asset: ServiceAssetRef;
  readonly from: number;
  readonly to: number;
  readonly price: number;
  readonly beds?: number;
  readonly note?: string;
};

export function rentPlace(context: FeatureOperationContext): FeatureOperationOutcome {
  const { counterpartyId, asset, from, to, price, beds } = context.payload as Partial<RentRequest>;
  const world = context.state.world;
  const now = world.clock.now;
  if (typeof counterpartyId !== 'string' || !partyExists(world, counterpartyId))
    return refuse('rent:unknown-landlord');
  if (asset === undefined || !['space', 'property'].includes(asset.kind) || !asset.id)
    return refuse('rent:asset');
  if (!isTime(from) || !isTime(to) || to <= from) return refuse('rent:window');
  if (!isTime(price)) return refuse('rent:price');
  const customerId = context.actorId;
  const landlordId = enterpriseIdOfParty(world, counterpartyId) ?? counterpartyId;
  if (customerId === landlordId) return refuse(refusal('with-yourself'));

  const gate = consentGate(
    context,
    RENT_A_PLACE,
    counterpartyId,
    { customerId, counterpartyId, asset, from, to, price, ...(beds === undefined ? {} : { beds }) },
    price > 0
      ? [{ kind: 'pay' as const, from: customerId, to: counterpartyId, amountCents: price }]
      : [],
  );
  if (!gate.ready) return gate.outcome;

  if (to <= now) return refuse(refusal('service:use-right-window-past'));
  const place = lettable(context, landlordId, asset);
  if (place === undefined) return refuse(refusal('service:asset-not-providers'));
  const { locationId } = place;
  const isHome = locationId !== undefined && world.locations[locationId]?.kind === 'residence';
  if (beds !== undefined) {
    if (!isHome) return refuse(refusal('service:not-let-by-bed'));
    if (!Number.isSafeInteger(beds) || beds < 1)
      return refuse(refusal('service:beds-whole-number'));
  }
  const wanted = { asset, from, to, ...(beds === undefined ? {} : { capacityUnits: beds }) };
  const let_ = Object.values(serviceStateOf(world).useRights);
  const taken = conflictingUseRight(
    // A home is the same home by whichever name it is let.
    isHome
      ? let_
          .filter((right) => right.locationId === locationId)
          .map((right) => ({ ...right, asset }))
      : let_,
    wanted,
  );
  if (taken !== undefined)
    return refuse(
      refusal('service:already-let', { until: taken.to, beds: taken.capacityUnits ?? 0 }),
    );
  if (isHome) {
    // The whole of a home with a shop in it is worth renting without a bed.
    const needed =
      beds ?? (world.locations[locationId]!.activityAffinities.includes('work') ? 0 : 1);
    const free = homeBedsOf(context.state, context.definition).free(locationId, wanted, customerId);
    if (free < needed) return refuse(refusal('service:beds-short', { free, wanted: needed }));
  }
  const agreementId = context.agreementId ?? 'trial';
  const grant: ServiceUseRightGrant = {
    grantId: `let:${agreementId === 'trial' ? context.requestId : agreementId}`,
    agreementId,
    customerId,
    providerId: landlordId,
    ...wanted,
    priceCents: price,
    grantedAt: now,
    status: 'active',
    ...(locationId === undefined ? {} : { locationId }),
  };
  return {
    kind: 'commit',
    capability: 'feature.rent',
    effects: {
      worldEvents: envelopes(context, [{ type: 'ServiceUseRightGranted', payload: { grant } }]),
    },
    data: { grantId: grant.grantId, agreementId },
  };
}
