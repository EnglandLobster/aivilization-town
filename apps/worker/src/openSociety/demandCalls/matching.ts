/**
 * Objective demand-call routing (Industry S4). A demand call is shown to a resident only when
 * committed facts say they can supply it (they, or a firm they manage, hold a matching batch, or a
 * registered product definition can make one) or when an existing obligation/agreement gives them
 * an objective relation to the publisher. No scoring, ranking or model classification is used.
 */
import { matchesRequirement, type BatchProfile, type Requirement } from '@aivilization/industry';
import { enterpriseMayOperate } from '@aivilization/enterprise';
import {
  industryStateOf,
  parseEnterprisePartyId,
  type TownDefinition,
  type WorldProjection,
} from '@aivilization/world';
import type { DemandCall } from '@aivilization/commerce';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { demandCallPublisherName } from './brief';

export type MatchingSupply = {
  readonly definitionId: string;
  readonly coordinates: Readonly<Record<string, number>>;
  readonly quantity: number;
  readonly ownerKind: 'agent' | 'enterprise';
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
  return out;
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
  const publisherAccount = call.publisherAccount;
  const isPublisherSupply = (supply: MatchingSupply): boolean => {
    if (supply.ownerKind === 'agent' && supply.ownerId === call.publisherId) return true;
    if (
      supply.ownerKind === 'enterprise' &&
      publisherAccount?.kind === 'enterprise' &&
      supply.ownerId === publisherAccount.id
    )
      return true;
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
