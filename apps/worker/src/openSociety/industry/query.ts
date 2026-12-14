/**
 * Builds the pure trial-suggestion query from committed world facts for one owner (a resident's
 * own inventory or one enterprise they own). The menu and the start operation share this builder
 * so the suggestion id resolves against the same committed facts.
 */
import type { BatchProfile } from '@aivilization/industry';
import {
  demandCallStateOf,
  industryStateOf,
  masteryStateOf,
  type TownDefinition,
  type WorldProjection,
} from '@aivilization/world';
import { effectiveDemandCallStatus } from '@aivilization/commerce';
import { demandCallBriefLine, demandCallPublisherName } from '../demandCalls/brief';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import type {
  TrialSuggestionQuery,
  TrialSuggestionSiteFact,
  TrialSuggestionToolFact,
} from '@aivilization/industry';

export type IndustryOwnerContext = {
  readonly ownerId: string;
  readonly ownerKind: 'agent' | 'enterprise';
  readonly actorId: string;
  readonly query: TrialSuggestionQuery;
};

function pointOf(
  definition: TownDefinition,
  commodity: string,
): Readonly<Record<string, number>> | undefined {
  return definition.industry?.useSpace.points.find((point) => point.definitionId === commodity)
    ?.coordinates;
}

function marketPrice(world: WorldProjection, commodity: string): number | undefined {
  const pool = Object.values(world.marketPools).find((entry) => entry.commodity === commodity);
  if (pool === undefined || pool.commodityReserve <= 0) return undefined;
  const price = pool.currencyReserve / pool.commodityReserve;
  return Number.isFinite(price) && price >= 0 ? price : undefined;
}

export function industryOwnerContexts(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly definition: TownDefinition;
  readonly actorId: string;
}): readonly IndustryOwnerContext[] {
  const terms = input.definition.industry;
  if (terms === undefined) return [];
  const world = input.state.world;
  const industry = industryStateOf(world);
  const agentId = input.actorId;
  const actor = world.agents[agentId];
  if (actor === undefined) return [];
  const now = world.clock.now;
  const enterprises = Object.values(world.enterprises)
    .filter((enterprise) => enterprise.status === 'active' && enterprise.ownerAgentId === agentId)
    .sort((left, right) => left.enterpriseId.localeCompare(right.enterpriseId, 'en'));
  const owners: {
    readonly ownerId: string;
    readonly ownerKind: 'agent' | 'enterprise';
    readonly inventory: Readonly<Record<string, number>>;
    readonly enterpriseId?: string;
  }[] = [
    { ownerId: agentId, ownerKind: 'agent', inventory: actor.inventory },
    ...enterprises.map((enterprise) => ({
      ownerId: enterprise.enterpriseId,
      ownerKind: 'enterprise' as const,
      inventory: enterprise.inventory,
      enterpriseId: enterprise.enterpriseId,
    })),
  ];
  const offeredOffers = Object.values(world.residentCommerce?.offers ?? {})
    .filter((offer) => offer.active && offer.kind === 'goods' && offer.maxQuantity > 0)
    .map((offer) => {
      const coordinates = pointOf(input.definition, offer.commodity);
      return {
        offerId: offer.id,
        sellerId: offer.sellerId,
        definitionId: offer.commodity,
        quantity: offer.maxQuantity,
        unitPriceCents: offer.unitPrice,
        ...(offer.placeId === undefined ? {} : { locationId: offer.placeId }),
        ...(coordinates === undefined ? {} : { coordinates }),
      };
    });
  const prices: Record<string, number> = {};
  for (const point of terms.useSpace.points) {
    const price = marketPrice(world, point.definitionId);
    if (price !== undefined) prices[point.definitionId] = Math.round(price);
  }
  for (const offer of offeredOffers) {
    const existing = prices[offer.definitionId];
    if (existing === undefined || offer.unitPriceCents < existing)
      prices[offer.definitionId] = Math.round(offer.unitPriceCents);
  }
  const demandState = demandCallStateOf(world);
  const openDemandCalls = Object.values(demandState.calls)
    .filter((call) => {
      const status = effectiveDemandCallStatus(call, now);
      return (status === 'open' || status === 'partially-filled') && call.deadline > now;
    })
    .sort(
      (left, right) =>
        left.publishedAt - right.publishedAt ||
        left.demandCallId.localeCompare(right.demandCallId, 'en'),
    )
    .map((call) => ({
      demandCallId: call.demandCallId,
      publisherId: call.publisherId,
      publisherName: demandCallPublisherName(input.state, input.manifest, call),
      locationId: call.locationId,
      deadline: call.deadline,
      requirement: call.requirement,
      quantity: Math.max(0, call.quantity - call.filledQuantity),
      ...(call.budget.maxTotalCents === undefined
        ? {}
        : { maxBudgetCents: call.budget.maxTotalCents }),
      briefLine: demandCallBriefLine(input.state, input.manifest, call, now),
    }));
  const mastery =
    actor.job === null
      ? 0.5
      : (masteryStateOf(world)?.readings[`${agentId}/${actor.job}`]?.mastery ?? 0.5);
  const location = actor.locationId === null ? undefined : world.locations[actor.locationId];
  const sites: TrialSuggestionSiteFact[] = [];
  if (location !== undefined) {
    sites.push({
      siteId: String(location.locationId),
      facilityKind: 'workplace',
      locationId: String(location.locationId),
      usable: true,
      slots: 1,
    });
  }
  return owners.map((owner) => {
    const batches: BatchProfile[] = [];
    for (const [definitionId, quantity] of Object.entries(owner.inventory).sort(([left], [right]) =>
      left.localeCompare(right, 'en'),
    )) {
      if (!(quantity > 0)) continue;
      const coordinates = pointOf(input.definition, definitionId);
      if (coordinates === undefined) continue;
      batches.push({
        batchId: `inv:${owner.ownerId}:${definitionId}`,
        definitionId,
        ownerId: owner.ownerId,
        quantity,
        coordinates,
        provenanceDepth: 1,
      });
    }
    for (const batch of Object.values(industry.batches)
      .filter((entry) => entry.ownerId === owner.ownerId && entry.quantity > 0)
      .sort((left, right) => left.batchId.localeCompare(right.batchId, 'en'))) {
      batches.push({
        batchId: batch.batchId,
        definitionId: batch.definitionId,
        ownerId: batch.ownerId,
        quantity: batch.quantity,
        coordinates: batch.coordinates,
        provenanceDepth: batch.provenanceDepth,
      });
    }
    const tools: TrialSuggestionToolFact[] = [];
    for (const batch of batches) {
      const capabilities = Object.fromEntries(
        Object.entries(batch.coordinates).filter(
          ([dimensionId, value]) => dimensionId.startsWith('cap.') && value > 0,
        ),
      );
      if (Object.keys(capabilities).length === 0) continue;
      const worn = industry.toolDurability[batch.batchId];
      const baseDurability =
        batch.coordinates['durability'] !== undefined && batch.coordinates['durability'] > 0
          ? batch.coordinates['durability']
          : 1;
      tools.push({
        batchId: batch.batchId,
        definitionId: batch.definitionId,
        capabilities,
        durability: worn ?? baseDurability,
        ownerId: owner.ownerId,
        ...(owner.enterpriseId === undefined ? {} : { enterpriseId: owner.enterpriseId }),
      });
    }
    const query: TrialSuggestionQuery = {
      actorId: agentId,
      ...(owner.enterpriseId === undefined ? {} : { enterpriseId: owner.enterpriseId }),
      space: terms.useSpace,
      methods: terms.methods,
      inventories: [
        {
          source: owner.ownerKind === 'agent' ? 'own-inventory' : 'enterprise-inventory',
          ownerId: owner.ownerId,
          ...(owner.enterpriseId === undefined ? {} : { enterpriseId: owner.enterpriseId }),
          batches,
        },
      ],
      tools,
      sites,
      openDemandCalls,
      acquaintanceOffers: offeredOffers,
      materialPricesCents: prices,
      workerProficiency: mastery,
      now,
    };
    return { ownerId: owner.ownerId, ownerKind: owner.ownerKind, actorId: agentId, query };
  });
}
