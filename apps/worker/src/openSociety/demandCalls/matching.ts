/**
 * Objective demand-call routing (Industry S4). A demand call is shown to a resident only when
 * committed facts say they can supply it (they, or a firm they manage, hold a matching batch, or a
 * registered product definition can make one) or when an existing obligation/agreement gives them
 * an objective relation to the publisher. No scoring, ranking or model classification is used.
 */
import { matchesRequirement, type BatchProfile, type Requirement } from '@aivilization/industry';
import { enterpriseController, enterpriseMayOperate } from '@aivilization/enterprise';
import {
  industryStateOf,
  parseEnterprisePartyId,
  propertyRegistryOf,
  readW3CityProjection,
  registryStateOf,
  type TownDefinition,
  type WorldProjection,
} from '@aivilization/world';
import type { DemandCall } from '@aivilization/commerce';
import { townRepresentativeOf } from '../agreements/agreementPolicy';
import { legalCapacityOf } from '../lifeCourseV2/legalCapacity';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { demandCallPublisherName } from './brief';

export type MatchingSupply = {
  readonly definitionId: string;
  readonly coordinates: Readonly<Record<string, number>>;
  readonly quantity: number;
  readonly ownerKind: 'agent' | 'enterprise' | 'public';
  readonly ownerId: string;
  readonly enterpriseId?: string;
};

function pointCoordinates(
  definition: TownDefinition | undefined,
  definitionId: string,
): Readonly<Record<string, number>> | undefined {
  return definition?.industry?.useSpace.points.find((point) => point.definitionId === definitionId)
    ?.coordinates;
}

export function profileMeetsRequirement(
  requirement: Requirement,
  definitionId: string,
  coordinates: Readonly<Record<string, number>>,
): boolean {
  const profile: BatchProfile = {
    batchId: 'candidate',
    definitionId,
    ownerId: 'candidate',
    quantity: 1,
    coordinates,
    provenanceDepth: 1,
  };
  return matchesRequirement(requirement, profile);
}

/** Matching supplies held by one resident and the active firms they may act for. */
export function matchingSuppliesForActor(input: {
  readonly state: OpenSocietyState;
  readonly definition: TownDefinition | undefined;
  readonly actorId: string;
  readonly requirement: Requirement;
}): readonly MatchingSupply[] {
  const { state, definition, actorId, requirement } = input;
  const world: WorldProjection = state.world;
  const agent = world.agents[actorId];
  if (agent === undefined) return [];
  const out: MatchingSupply[] = [];
  for (const [definitionId, quantity] of Object.entries(agent.inventory).sort(([a], [b]) =>
    a.localeCompare(b, 'en'),
  )) {
    if (!(quantity > 0)) continue;
    const coordinates = pointCoordinates(definition, definitionId);
    if (coordinates === undefined) continue;
    if (!profileMeetsRequirement(requirement, definitionId, coordinates)) continue;
    out.push({ definitionId, coordinates, quantity, ownerKind: 'agent', ownerId: actorId });
  }
  for (const batch of Object.values(industryStateOf(world).batches)
    .filter(
      (entry) => entry.ownerKind === 'agent' && entry.ownerId === actorId && entry.quantity > 0,
    )
    .sort((a, b) => a.batchId.localeCompare(b.batchId, 'en'))) {
    if (!profileMeetsRequirement(requirement, batch.definitionId, batch.coordinates)) continue;
    out.push({
      definitionId: batch.definitionId,
      coordinates: batch.coordinates,
      quantity: batch.quantity,
      ownerKind: 'agent',
      ownerId: actorId,
    });
  }
  const enterprises = Object.values(world.enterprises)
    .filter(
      (enterprise) =>
        enterprise.status === 'active' && enterpriseMayOperate(enterprise, actorId, 'trade'),
    )
    .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'));
  for (const enterprise of enterprises) {
    for (const [definitionId, quantity] of Object.entries(enterprise.inventory).sort(([a], [b]) =>
      a.localeCompare(b, 'en'),
    )) {
      if (!(quantity > 0)) continue;
      const coordinates = pointCoordinates(definition, definitionId);
      if (coordinates === undefined) continue;
      if (!profileMeetsRequirement(requirement, definitionId, coordinates)) continue;
      out.push({
        definitionId,
        coordinates,
        quantity,
        ownerKind: 'enterprise',
        ownerId: enterprise.enterpriseId,
        enterpriseId: enterprise.enterpriseId,
      });
    }
    for (const batch of Object.values(industryStateOf(world).batches)
      .filter(
        (entry) =>
          entry.ownerKind === 'enterprise' &&
          entry.ownerId === enterprise.enterpriseId &&
          entry.quantity > 0,
      )
      .sort((a, b) => a.batchId.localeCompare(b.batchId, 'en'))) {
      if (!profileMeetsRequirement(requirement, batch.definitionId, batch.coordinates)) continue;
      out.push({
        definitionId: batch.definitionId,
        coordinates: batch.coordinates,
        quantity: batch.quantity,
        ownerKind: 'enterprise',
        ownerId: enterprise.enterpriseId,
        enterpriseId: enterprise.enterpriseId,
      });
    }
  }
  if (townRepresentativeOf(world) === actorId) {
    for (const [definitionId, quantity] of Object.entries(world.publicInventory ?? {}).sort(
      ([a], [b]) => a.localeCompare(b, 'en'),
    )) {
      if (!(quantity > 0)) continue;
      const coordinates = pointCoordinates(definition, definitionId);
      if (coordinates === undefined) continue;
      if (!profileMeetsRequirement(requirement, definitionId, coordinates)) continue;
      out.push({ definitionId, coordinates, quantity, ownerKind: 'public', ownerId: 'public' });
    }
  }
  return out;
}

function addPartyResident(state: OpenSocietyState, partyId: string, out: Set<string>): void {
  if (partyId === 'public') {
    const representative = townRepresentativeOf(state.world);
    if (representative !== undefined) out.add(representative);
    return;
  }
  if (state.world.agents[partyId] !== undefined) {
    out.add(partyId);
    return;
  }
  const enterpriseId =
    parseEnterprisePartyId(partyId) ??
    (state.world.enterprises[partyId] !== undefined ? partyId : undefined);
  if (enterpriseId === undefined) return;
  const enterprise = state.world.enterprises[enterpriseId];
  if (enterprise === undefined || enterprise.status !== 'active') return;
  if (state.world.agents[enterprise.ownerAgentId] !== undefined) out.add(enterprise.ownerAgentId);
  const controller = enterpriseController(enterprise);
  if (controller.kind === 'resident' && state.world.agents[controller.id] !== undefined)
    out.add(controller.id);
}

function serviceProviderResidents(state: OpenSocietyState, call: DemandCall): ReadonlySet<string> {
  const out = new Set<string>();
  const effect = call.serviceEffect;
  if (effect === undefined) return out;
  const world = state.world;
  const add = (partyId: string | undefined) => {
    if (partyId !== undefined) addPartyResident(state, partyId, out);
  };
  if (effect.kind === 'transform-state') {
    // Repair and contract building are handwork any adult resident can offer to do.
    for (const id of Object.keys(state.residents).sort((a, b) => a.localeCompare(b, 'en')))
      if (
        state.residents[id]?.deceased === undefined &&
        world.agents[id] !== undefined &&
        legalCapacityOf(state, id) === 'full'
      )
        out.add(id);
  } else if (effect.kind === 'relocate') {
    const carriage = readW3CityProjection(world)?.carriage;
    for (const vehicle of Object.values(carriage?.vehicles ?? {})) add(vehicle.ownerId);
  } else if (effect.kind === 'use-right') {
    const asset = effect.asset;
    if (asset.kind === 'durable-batch' || asset.kind === 'equipment') {
      const durable = world.materials?.processV2?.durableBatches[asset.id];
      if (durable !== undefined) add(durable.ownerId);
      const batch = industryStateOf(world).batches[asset.id];
      if (batch !== undefined) add(batch.ownerId);
      const firm = world.enterprises[asset.id];
      if (firm !== undefined) add(firm.enterpriseId);
      if (asset.kind === 'equipment' && asset.id.endsWith(':equipment'))
        add(asset.id.slice(0, -':equipment'.length));
    } else {
      const building = world.premises?.buildings[asset.id];
      if (building !== undefined) add(building.ownerId);
      const firms = Object.values(world.enterprises).filter(
        (firm) =>
          firm.status === 'active' && (firm.placeId === asset.id || firm.enterpriseId === asset.id),
      );
      for (const firm of firms) add(firm.enterpriseId);
      const registry = propertyRegistryOf(world);
      for (const record of Object.values(registry.records))
        if (
          record.propertyId === asset.id ||
          record.parcelId === asset.id ||
          record.holderId === asset.id
        )
          add(record.holderId);
      const leaseId = state.w1?.leases.currentLeaseByParcel[asset.id];
      const lease = leaseId === undefined ? undefined : state.w1?.leases.leases[leaseId];
      if (lease !== undefined) add(lease.lesseeId);
    }
  } else if (effect.kind === 'knowledge-access') {
    const artifact = effect.artifact;
    if (artifact.kind === 'product-definition') {
      const products = industryStateOf(world).products;
      const record = products.definitions[artifact.id];
      if (record !== undefined) add(record.registrantId);
      for (const key of Object.keys(products.holdings))
        if (key.endsWith(`/${artifact.id}`)) add(key.slice(0, -`/${artifact.id}`.length));
    } else {
      const registry = registryStateOf(world)?.registry;
      const record = registry?.records[artifact.id];
      if (record !== undefined) add(record.registrantId);
      for (const key of Object.keys(registry?.holdings ?? {}))
        if (key.endsWith(`/${artifact.id}`)) add(key.slice(0, -`/${artifact.id}`.length));
    }
  } else if (effect.kind === 'catering') {
    if (effect.service === 'restaurant') {
      for (const firm of Object.values(world.enterprises))
        if (firm.status === 'active' && firm.industryTag === 'catering') add(firm.enterpriseId);
    } else {
      for (const id of Object.keys(state.residents).sort((a, b) => a.localeCompare(b, 'en')))
        if (
          state.residents[id]?.deceased === undefined &&
          world.agents[id]?.job !== null &&
          typeof world.agents[id]?.job === 'string' &&
          world.agents[id].job.includes('厨')
        )
          out.add(id);
    }
  }
  return out;
}

/** Whether an actor can objectively supply this service demand (used by menus). */
export function canSupplyServiceDemand(input: {
  readonly state: OpenSocietyState;
  readonly actorId: string;
  readonly call: DemandCall;
}): boolean {
  return serviceProviderResidents(input.state, input.call).has(input.actorId);
}

function relatedResidents(state: OpenSocietyState, call: DemandCall): ReadonlySet<string> {
  const parties = new Set<string>();
  const publisher = call.publisherId;
  const publisherAccountId =
    call.publisherAccount?.kind === 'enterprise'
      ? `enterprise:${call.publisherAccount.id}`
      : call.publisherAccount?.kind === 'public'
        ? 'public'
        : undefined;
  const addRelated = (other: string | undefined): void => {
    if (other === undefined || other === publisher || other === publisherAccountId) return;
    if (parseEnterprisePartyId(other) !== undefined || other === 'public') return;
    if (state.world.agents[other] !== undefined) parties.add(other);
  };
  const isPublisher = (id: string) =>
    id === publisher || (publisherAccountId !== undefined && id === publisherAccountId);
  const agreements = state.agreements;
  for (const id of agreements?.openObligations ?? []) {
    const obligation = agreements!.obligations[id]!;
    if (isPublisher(obligation.debtorId)) addRelated(obligation.creditorId);
    if (isPublisher(obligation.creditorId)) addRelated(obligation.debtorId);
  }
  for (const agreement of Object.values(agreements?.agreements ?? {})) {
    if (agreement.status !== 'open') continue;
    if (isPublisher(agreement.proposerId)) addRelated(agreement.counterpartyId);
    if (isPublisher(agreement.counterpartyId)) addRelated(agreement.proposerId);
  }
  return parties;
}

/** Objective recipients of a published demand call, sorted by resident id. */
export function matchDemandCallRecipients(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly definition: TownDefinition | undefined;
  readonly call: DemandCall;
}): readonly string[] {
  const { state, definition, call } = input;
  const recipients = new Set<string>(relatedResidents(state, call));
  if (call.serviceEffect !== undefined) {
    for (const residentId of serviceProviderResidents(state, call)) {
      if (residentId === call.publisherId) continue;
      if (state.world.agents[residentId] === undefined) continue;
      recipients.add(residentId);
    }
    return [...recipients].sort((a, b) => a.localeCompare(b, 'en'));
  }
  const publisherAccount = call.publisherAccount;
  if (publisherAccount?.kind !== 'public') {
    const publicHasSupply = Object.entries(state.world.publicInventory ?? {}).some(
      ([definitionId, quantity]) => {
        if (!(quantity > 0)) return false;
        const coordinates = pointCoordinates(definition, definitionId);
        return (
          coordinates !== undefined &&
          profileMeetsRequirement(call.requirement, definitionId, coordinates)
        );
      },
    );
    const representative = townRepresentativeOf(state.world);
    if (publicHasSupply && representative !== undefined && representative !== call.publisherId)
      recipients.add(representative);
  }
  const isPublisherSupply = (supply: MatchingSupply): boolean => {
    if (supply.ownerKind === 'agent' && supply.ownerId === call.publisherId) return true;
    if (
      supply.ownerKind === 'enterprise' &&
      publisherAccount?.kind === 'enterprise' &&
      supply.ownerId === publisherAccount.id
    )
      return true;
    if (supply.ownerKind === 'public' && publisherAccount?.kind === 'public') return true;
    return false;
  };
  const consider = (supplies: readonly MatchingSupply[], residentIds: readonly string[]) => {
    if (!supplies.some((supply) => !isPublisherSupply(supply))) return;
    for (const residentId of residentIds) {
      if (residentId === call.publisherId) continue;
      if (state.world.agents[residentId] === undefined) continue;
      recipients.add(residentId);
    }
  };
  const world = state.world;
  for (const agent of Object.values(world.agents).sort((a, b) =>
    a.agentId.localeCompare(b.agentId, 'en'),
  )) {
    if (agent.agentId === call.publisherId) continue;
    const supplies = matchingSuppliesForActor({
      state,
      definition,
      actorId: agent.agentId,
      requirement: call.requirement,
    });
    consider(supplies, [agent.agentId]);
  }
  // A held enterprise batch routes to its owner/manager even when the manager holds nothing in
  // their own name; `matchingSuppliesForActor` above already covers managers who may act for it.
  for (const enterprise of Object.values(world.enterprises).sort((a, b) =>
    a.enterpriseId.localeCompare(b.enterpriseId, 'en'),
  )) {
    if (enterprise.status !== 'active') continue;
    const owner = enterprise.ownerAgentId;
    if (owner === call.publisherId) continue;
    if (state.world.agents[owner] === undefined) continue;
    const supplies = matchingSuppliesForActor({
      state,
      definition,
      actorId: owner,
      requirement: call.requirement,
    }).filter(
      (supply) => supply.ownerKind === 'enterprise' && supply.ownerId === enterprise.enterpriseId,
    );
    consider(supplies, [owner]);
  }
  return [...recipients].sort((a, b) => a.localeCompare(b, 'en'));
}

export function demandCallPublisherParty(call: DemandCall): string {
  if (call.publisherAccount?.kind === 'enterprise') return `enterprise:${call.publisherAccount.id}`;
  if (call.publisherAccount?.kind === 'public') return 'public';
  return call.publisherId;
}

export function demandOfferSupplierParty(offer: {
  readonly supplierId: string;
  readonly supplierAccount?: DemandCall['publisherAccount'];
}): string {
  if (offer.supplierAccount?.kind === 'enterprise') return `enterprise:${offer.supplierAccount.id}`;
  if (offer.supplierAccount?.kind === 'public') return 'public';
  return offer.supplierId;
}

export function demandCallLabel(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  call: DemandCall,
): string {
  return demandCallPublisherName(state, manifest, call);
}
