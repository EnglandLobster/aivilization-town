/**
 * W3 block Ⅲ's `feature.invoke` operations (RFC W3 §4 D11–D14): districts and their networks,
 * cross-district transit, field diffusion, private carriage, leaving the town and
 * subscriptions.
 *
 * Each operation reads committed state, calls the owning domain decision through a `world` handler
 * and returns a stable refusal, a read, or the effects of one ordinary commit. Two-party acts
 * (commissioning a network expansion, consigning goods, subscribing) use the shared
 * consent gate: each side's call records consent to the exact terms and the second matching call
 * performs the act. A malformed or unauthorized call is refused by name and commits nothing.
 *
 * The table is this block's own file (RFC W3 §8); the runtime's dispatch line is added by the final
 * merge (W3.F), so no hot file is edited here.
 */
import { refusal, type RefusalReason } from '@aivilization/sim-core';
import { W3_CITY_FEATURE_OPERATION_KEYS } from './w3OperationCatalog';
import { countyV3FamilyOpeningOfDefinition } from './countyG2Founding';
import { canReadAgreedCounterparty, decideSubscription } from '@aivilization/information';
import {
  decideNetworkExpansion,
  districtNetworkOf,
  FIELD_DIFFUSION_SCALE,
  rationDistrictSupply,
} from '@aivilization/premises';
import {
  createDistrictMapPort,
  leavingTownBlocker,
  planCrossDistrictLineChange,
  planCrossDistrictRide,
  readW3CityProjection,
  townDepartureEvents,
  serviceStateOf,
  utilityNetworkLedgerOf,
  type W3CityProjectionState,
} from '@aivilization/world';
import { createMoneyTransfer, economicAccount, roundCents } from '@aivilization/economy';
import { conflictingUseRight } from '@aivilization/services';
import {
  consentGate,
  envelopes,
  type FeatureOperationContext,
  type FeatureOperationOutcome,
} from './featureOperations';
import { readSubscriptionsFamily } from './city/cityState';
import { effectsOfGoing } from './gone';
import type { OpenSocietyEffects } from './types';
import type { AgreementLeg } from '@aivilization/agreements';

type W3CityFeatureOperation = keyof typeof W3_CITY_FEATURE_OPERATION_KEYS;

export function isW3CityFeatureOperation(name: string): name is W3CityFeatureOperation {
  return Object.hasOwn(W3_CITY_FEATURE_OPERATION_KEYS, name);
}

const refuse = (reason: RefusalReason): FeatureOperationOutcome => ({ kind: 'refused', reason });
const read = (data: unknown): FeatureOperationOutcome => ({ kind: 'read', data });
const commit = (
  capability: string,
  effects: OpenSocietyEffects,
  data: unknown,
): FeatureOperationOutcome => ({ kind: 'commit', capability, effects, data });

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;
const isPositive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;
/** A price or amount of money: whole cents (`money-cents-v1`), zero allowed. */
const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const isWhole = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

const cityOf = (context: FeatureOperationContext): W3CityProjectionState =>
  readW3CityProjection(context.state.world) ?? {};

const worldCommit = (
  context: FeatureOperationContext,
  capability: string,
  facts: readonly { readonly type: string; readonly payload: unknown }[],
  data: unknown,
  extra: OpenSocietyEffects = {},
) => commit(capability, { ...extra, worldEvents: envelopes(context, facts) }, data);

/** The opening's public body or elected mayor whose staff publish the town's public parameters. */
function isPublicOfficial(context: FeatureOperationContext, actorId = context.actorId): boolean {
  const mayor =
    context.state.world.publicGovernance?.authority.offices?.seats['mayor']?.holder?.residentId;
  if (mayor !== undefined && mayor === actorId) return true;
  const employerId = context.definition.w3?.transit?.governingEmployerId;
  if (employerId === undefined) return false;
  const opening = countyV3FamilyOpeningOfDefinition(context.definition);
  return (
    opening?.publicEmployers
      .find((employer) => employer.id === employerId)
      ?.employeeIds.includes(actorId) ?? false
  );
}

// --- districts and networks ----------------------------------------------------------------------

function districtMap(context: FeatureOperationContext): FeatureOperationOutcome {
  const city = cityOf(context);
  const plan = city.districts;
  if (plan === undefined) return refuse('districts:not-founded');
  const placeId = context.payload['placeId'];
  if (placeId !== undefined && !isName(placeId)) return refuse('districts:placeId');
  const here = context.state.world.agents[context.actorId]?.locationId ?? undefined;
  const port = createDistrictMapPort(context.state.world, context.definition.w3?.districts);
  const target = placeId ?? here ?? undefined;
  return read({
    districts: plan.districtIds.map((districtId) => ({
      districtId,
      gatewayPlaceId: plan.gateways[districtId],
      places: Object.entries(plan.placeDistricts)
        .filter(([, id]) => id === districtId)
        .map(([id]) => id),
    })),
    ...(target === undefined
      ? {}
      : { placeId: target, districtId: port.districtOfPlace({ placeId: target }) ?? null }),
    distances: (context.definition.w3?.districts?.distances ?? []).map((entry) => ({ ...entry })),
    networks: city.networks ?? {},
    seriesPublished: city.seriesPublished ?? {},
  });
}

/** The district a connection's account sits in (its household's home or its firm's place). */
function connectionDistrict(
  context: FeatureOperationContext,
  accountId: string,
): string | undefined {
  const plan = cityOf(context).districts;
  const opening = countyV3FamilyOpeningOfDefinition(context.definition);
  const place =
    opening?.households.find((household) => household.householdId === accountId)
      ?.residenceLocationId ??
    opening?.enterprises.find((enterprise) => enterprise.id === accountId)?.placeId;
  return place === undefined ? undefined : plan?.placeDistricts[place];
}

function utilityRation(context: FeatureOperationContext): FeatureOperationOutcome {
  const law = context.definition.w3?.districts?.utilityLaw;
  if (law === undefined) return refuse('utility:district-law-not-defined');
  const districtId = context.payload['districtId'];
  const carrier = context.payload['carrier'];
  if (!isName(districtId)) return refuse('utility:districtId');
  if (!isName(carrier)) return refuse('utility:carrier');
  const network = districtNetworkOf(law, districtId, carrier);
  const capacity = cityOf(context).networks?.[`${districtId}/${carrier}`]?.capacityPerDay;
  if (network === undefined || capacity === undefined)
    return refuse(`utility:no-network:${districtId}/${carrier}`);
  const ledger = utilityNetworkLedgerOf(context.state.world);
  const demands = Object.values(ledger?.connections ?? {})
    .filter(
      (connection) =>
        connection.carrier === carrier &&
        connection.activeAt !== undefined &&
        connectionDistrict(context, connection.accountId) === districtId,
    )
    .sort((left, right) => left.connectionId.localeCompare(right.connectionId, 'en'))
    .map((connection) => ({
      connectionId: connection.connectionId,
      requested: law.demandPerConnectionPerDay,
      priorityKey: connection.customerKind,
    }));
  const result = rationDistrictSupply({
    law,
    capacityPerDay: capacity,
    lossBps: network.lossBps,
    demands,
  });
  return read({ districtId, carrier, capacityPerDay: capacity, rule: law.rationing, ...result });
}

function utilityExpand(context: FeatureOperationContext): FeatureOperationOutcome {
  const law = context.definition.w3?.districts?.utilityLaw;
  if (law === undefined) return refuse('utility:district-law-not-defined');
  const districtId = context.payload['districtId'];
  const carrier = context.payload['carrier'];
  const contractorId = context.payload['contractorId'];
  if (!isName(districtId) || !isName(carrier) || !isName(contractorId))
    return refuse('utility:expand-payload');
  const network = districtNetworkOf(law, districtId, carrier);
  const capacity = cityOf(context).networks?.[`${districtId}/${carrier}`]?.capacityPerDay;
  if (network === undefined || capacity === undefined)
    return refuse(`utility:no-network:${districtId}/${carrier}`);
  // The official commissions; the contractor (any resident) agrees to the same terms.
  const official = isPublicOfficial(context);
  if (!official && context.actorId !== contractorId) return refuse('utility:expand-not-authorized');
  const commissioner = context.payload['commissionedBy'];
  const commissionerId = official ? context.actorId : isName(commissioner) ? commissioner : '';
  if (!official && !isPublicOfficial(context, commissionerId))
    return refuse('utility:expand-commissioner-not-official');
  const terms = {
    districtId,
    carrier,
    contractorId,
    commissionedBy: commissionerId,
    contractPrice: network.expansion.contractPrice,
  };
  const gate = consentGate(
    context,
    'utility.expand',
    official ? contractorId : commissionerId,
    terms,
  );
  if (!gate.ready) return gate.outcome;
  const contractor = context.state.world.agents[contractorId];
  if (contractor === undefined) return refuse('utility:unknown-contractor');
  const decision = decideNetworkExpansion({
    network,
    capacityBefore: capacity,
    contractorStock: contractor.inventory,
    payerBalance: context.state.world.treasury ?? 0,
  });
  if (!decision.accepted) return refuse(decision.reason);
  const at = context.state.world.clock.now;
  return worldCommit(
    context,
    'feature.utility-expand',
    [
      {
        type: 'UtilityNetworkExpanded',
        payload: {
          districtId,
          carrier,
          capacityBefore: decision.capacityBefore,
          capacityAfter: decision.capacityAfter,
          contractorId,
          commissionedBy: commissionerId,
          materials: decision.materials.map((line) => ({ ...line })),
          ...(decision.contractPrice > 0
            ? {
                transaction: createMoneyTransfer({
                  transactionId: `${context.requestId}:network-expansion`,
                  reason: 'public-network-expansion-contract',
                  from: economicAccount('treasury', 'public-treasury'),
                  to: economicAccount('agent', contractorId),
                  amount: decision.contractPrice,
                }),
              }
            : {}),
          at,
        },
      },
    ],
    { districtId, carrier, capacityAfter: decision.capacityAfter },
  );
}

// --- transit ---------------------------------------------------------------------------------------

function transitLines(context: FeatureOperationContext): FeatureOperationOutcome {
  const transit = cityOf(context).transit;
  if (transit === undefined) return refuse('transit:not-founded');
  return read({
    lines: Object.values(transit.lines).map((line) => ({ ...line })),
    governedBy: context.definition.w3?.transit?.governingEmployerId ?? null,
  });
}

function transitRide(context: FeatureOperationContext): FeatureOperationOutcome {
  const lineId = context.payload['lineId'];
  if (!isName(lineId)) return refuse('transit:lineId');
  const plan = planCrossDistrictRide({
    projection: context.state.world,
    lineId,
    riderId: context.actorId,
    rideId: `${context.requestId}:ride`,
  });
  if (!plan.accepted) return refuse(plan.reason);
  return worldCommit(
    context,
    'feature.transit-ride',
    [{ type: 'TransitRideBooked', payload: plan.payload }],
    {
      rideId: plan.payload.rideId,
      departureAt: plan.payload.departureAt,
      fare: plan.payload.fare,
    },
  );
}

function transitSet(context: FeatureOperationContext): FeatureOperationOutcome {
  const lineId = context.payload['lineId'];
  if (!isName(lineId)) return refuse('transit:lineId');
  const headwayMs = context.payload['headwayMs'];
  const fare = context.payload['farePerSegment'];
  if (headwayMs !== undefined && !isWhole(headwayMs)) return refuse('transit:headwayMs');
  if (fare !== undefined && !isAmount(fare)) return refuse('transit:farePerSegment');
  if (!isPublicOfficial(context)) return refuse('transit:not-a-public-official');
  const plan = planCrossDistrictLineChange({
    projection: context.state.world,
    lineId,
    publishedBy: context.actorId,
    ...(headwayMs === undefined ? {} : { headwayMs: headwayMs }),
    ...(fare === undefined ? {} : { farePerSegment: fare }),
  });
  if (!plan.accepted) return refuse(plan.reason);
  return worldCommit(
    context,
    'feature.transit-set',
    [{ type: 'TransitLineOpened', payload: plan.payload }],
    {
      line: plan.payload.line,
    },
  );
}

// --- diffusion -------------------------------------------------------------------------------------

function diffusionRead(context: FeatureOperationContext): FeatureOperationOutcome {
  const state = cityOf(context).diffusion;
  if (state === undefined) return refuse('diffusion:not-founded');
  const units = (values: Readonly<Record<string, number>>) =>
    Object.fromEntries(
      Object.entries(values).map(([node, value]) => [node, value / FIELD_DIFFUSION_SCALE]),
    );
  const sum = (values: Readonly<Record<string, number>>) =>
    Object.values(values).reduce((total, value) => total + value, 0);
  return read({
    readings: units(state.readings),
    daySources: units(state.daySources),
    settledThrough: state.settledThrough,
    totals: {
      readings: sum(state.readings) / FIELD_DIFFUSION_SCALE,
      sources: sum(state.daySources) / FIELD_DIFFUSION_SCALE,
    },
  });
}

// --- leaving the town ------------------------------------------------------------------------------

function leaveTown(context: FeatureOperationContext): FeatureOperationOutcome {
  const { state, manifest, actorId, requestId } = context;
  const terms = context.definition.w3?.outsideCandidates;
  if (terms === undefined) return refuse(refusal('feature-not-enabled'));
  const blocked = leavingTownBlocker({
    projection: state.world,
    residentId: actorId,
    gatePlaceId: terms.arrivalPlaceId,
    wardIds: Object.keys(state.lifeCourse?.guardianships.records ?? {}).filter(
      (id) =>
        state.lifeCourse?.guardianships.records[id]?.guardianId === actorId &&
        state.world.agents[id] !== undefined,
    ),
  });
  if (blocked !== undefined) return refuse(blocked);
  const now = state.world.clock.now;
  const cash = state.world.agents[actorId]?.balance ?? 0;
  const debt = Object.values(state.agreements?.obligations ?? {}).find(
    (one) =>
      one.debtorId === actorId &&
      (one.status === 'defaulted' || (one.status === 'open' && one.dueAt <= now)) &&
      one.content.kind === 'money' &&
      one.content.amountCents <= cash,
  );
  if (debt !== undefined) return refuse(refusal('leave-town:debt-due', { obligationId: debt.id }));
  const worldEvents = townDepartureEvents({
    projection: state.world,
    simulationId: manifest.simulationId,
    requestId,
    nextSequence: state.worldSequence + 1,
    residentId: actorId,
  });
  const settled = worldEvents.find((event) => event.type === 'ResidentEstateSettled');
  const taken = settled?.type === 'ResidentEstateSettled' ? settled.payload.takenOut : undefined;
  return {
    kind: 'commit',
    capability: 'feature.town-leave',
    effects: effectsOfGoing({
      state,
      manifest,
      requestId,
      going: [{ residentId: actorId, cause: 'left-town' }],
      worldEvents,
    }),
    data: {
      takenCents: taken?.entries.find((entry) => entry.amount > 0)?.amount ?? 0,
    },
  };
}

// --- subscriptions --------------------------------------------------------------------------------

function subscriptionsOf(context: FeatureOperationContext) {
  return readSubscriptionsFamily(context.state.w3?.families.subscriptions);
}

function subscriptionOpen(context: FeatureOperationContext): FeatureOperationOutcome {
  const bounds = context.definition.w3?.subscriptions;
  if (bounds === undefined) return refuse('subscription:not-defined');
  const p = context.payload;
  const publisherId = p['publisherId'];
  const subscriberId = p['subscriberId'];
  const feePerPeriod = p['feePerPeriod'];
  const periodMs = p['periodMs'];
  const periods = p['periods'];
  if (
    !isName(publisherId) ||
    !isName(subscriberId) ||
    !isAmount(feePerPeriod) ||
    !isWhole(periodMs) ||
    !isWhole(periods)
  )
    return refuse('subscription:open-payload');
  if (context.actorId !== publisherId && context.actorId !== subscriberId)
    return refuse('subscription:not-a-party');
  const gate = consentGate(
    context,
    'subscription.open',
    context.actorId === publisherId ? subscriberId : publisherId,
    { publisherId, subscriberId, feePerPeriod, periodMs, periods },
  );
  if (!gate.ready) return gate.outcome;
  const subscriber = context.state.world.agents[subscriberId];
  if (subscriber === undefined || context.state.world.agents[publisherId] === undefined)
    return refuse('subscription:unknown-party');
  const decision = decideSubscription({
    subscriptionId: `${context.requestId}:subscription`,
    publisherId,
    subscriberId,
    feePerPeriod,
    periodMs,
    periods,
    at: context.state.world.clock.now,
    bounds,
    subscriberBalance: subscriber.balance,
  });
  if (!decision.accepted) return refuse(decision.reason);
  return worldCommit(
    context,
    'feature.subscription-open',
    [
      {
        type: 'SubscriptionOpened',
        payload: {
          terms: decision.terms,
          ...(decision.totalFee > 0
            ? {
                transaction: createMoneyTransfer({
                  transactionId: `${decision.terms.subscriptionId}:fee`,
                  reason: 'subscription-fee',
                  from: economicAccount('agent', subscriberId),
                  to: economicAccount('agent', publisherId),
                  amount: decision.totalFee,
                }),
              }
            : {}),
        },
      },
    ],
    { subscriptionId: decision.terms.subscriptionId, endsAt: decision.terms.endsAt },
  );
}

function subscriptionPost(context: FeatureOperationContext): FeatureOperationOutcome {
  const body = context.payload['body'];
  if (!isName(body) || body.length > 2_000) return refuse('subscription:post-body');
  if (context.state.world.agents[context.actorId] === undefined)
    return refuse('subscription:unknown-author');
  return worldCommit(
    context,
    'feature.subscription-post',
    [
      {
        type: 'SubscriberPostPublished',
        payload: {
          postId: `${context.requestId}:post`,
          authorId: context.actorId,
          body,
          visibility: 'agreed-counterparty',
          at: context.state.world.clock.now,
        },
      },
    ],
    { postId: `${context.requestId}:post` },
  );
}

function subscriptionRead(context: FeatureOperationContext): FeatureOperationOutcome {
  const publisherId = context.payload['publisherId'];
  if (!isName(publisherId)) return refuse('subscription:publisherId');
  const family = subscriptionsOf(context);
  const at = context.state.world.clock.now;
  const records = Object.values(family.subscriptions);
  if (
    !canReadAgreedCounterparty({
      authorId: publisherId,
      readerId: context.actorId,
      at,
      subscriptions: records,
    })
  ) {
    const had = records.some(
      (record) =>
        record.terms.publisherId === publisherId && record.terms.subscriberId === context.actorId,
    );
    return refuse(had ? 'subscription:expired' : 'subscription:not-subscribed');
  }
  return read({
    publisherId,
    posts: Object.values(family.posts)
      .filter((post) => post.authorId === publisherId)
      .sort((left, right) => left.at - right.at || left.postId.localeCompare(right.postId, 'en')),
  });
}

function subscriptionEnd(context: FeatureOperationContext): FeatureOperationOutcome {
  const subscriptionId = context.payload['subscriptionId'];
  if (!isName(subscriptionId)) return refuse('subscription:subscriptionId');
  const record = subscriptionsOf(context).subscriptions[subscriptionId];
  if (record === undefined) return refuse(`subscription:unknown:${subscriptionId}`);
  if (context.actorId !== record.terms.publisherId && context.actorId !== record.terms.subscriberId)
    return refuse('subscription:not-a-party');
  const at = context.state.world.clock.now;
  if (record.endedAt !== undefined || at >= record.terms.endsAt)
    return refuse('subscription:already-ended');
  return worldCommit(
    context,
    'feature.subscription-end',
    [{ type: 'SubscriptionEnded', payload: { subscriptionId, at, endedBy: context.actorId } }],
    { subscriptionId },
  );
}

const HANDLERS: Readonly<
  Record<W3CityFeatureOperation, (context: FeatureOperationContext) => FeatureOperationOutcome>
> = {
  'district.map': districtMap,
  'utility.ration': utilityRation,
  'utility.expand': utilityExpand,
  'transit-line.list': transitLines,
  'transit-line.board': transitRide,
  'transit-line.set': transitSet,
  'diffusion.read': diffusionRead,
  'town.leave': leaveTown,
  'subscription.open': subscriptionOpen,
  'subscription.post': subscriptionPost,
  'subscription.read': subscriptionRead,
  'subscription.end': subscriptionEnd,
};

/**
 * Runs one block-Ⅲ operation, or returns `undefined` for a name this block does not own. A key the
 * town's manifest did not enable is refused by name; nothing commits.
 */
export function runW3CityFeatureOperation(
  operation: string,
  context: FeatureOperationContext,
): FeatureOperationOutcome | undefined {
  if (!isW3CityFeatureOperation(operation)) return undefined;
  const feature = W3_CITY_FEATURE_OPERATION_KEYS[operation];
  if (context.manifest.townDefinition?.w3 === undefined)
    return refuse(refusal('feature-not-enabled'));
  void feature;
  return HANDLERS[operation](context);
}
