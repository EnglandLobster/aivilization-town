/**
 * W3 block Ⅲ's `feature.invoke` operations (RFC W3 §4 D11–D14): districts and their networks,
 * cross-district transit, field diffusion, private carriage, migrant labour, naturalization and
 * subscriptions.
 *
 * Each operation reads committed state, calls the owning domain decision through a `world` handler
 * and returns a stable refusal, a read, or the effects of one ordinary commit. Two-party acts
 * (commissioning a network expansion, consigning goods, hiring, renting, subscribing) use the shared
 * consent gate: each side's call records consent to the exact terms and the second matching call
 * performs the act. A malformed or unauthorized call is refused by name and commits nothing.
 *
 * The table is this block's own file (RFC W3 §8); the runtime's dispatch line is added by the final
 * merge (W3.F), so no hot file is edited here.
 */
import { W3_CITY_FEATURE_OPERATION_KEYS } from './w3OperationCatalog';
import { countyV3FamilyOpeningOfDefinition } from './countyV2Founding';
import { canReadAgreedCounterparty, decideSubscription } from '@aivilization/information';
import {
  decideNetworkExpansion,
  districtNetworkOf,
  FIELD_DIFFUSION_SCALE,
  rationDistrictSupply,
} from '@aivilization/premises';
import {
  decideNaturalization,
  measureNaturalizationClaim,
  migrantCandidateOf,
} from '@aivilization/society';
import {
  createDistrictMapPort,
  planCarriageAgreement,
  planCarriageDelivery,
  planCarrierQuote,
  planCrossDistrictLineChange,
  planCrossDistrictRide,
  planMigrantConsideration,
  planMigrantEmployment,
  planMigrantHousing,
  planMigrantRemittance,
  planMigrantWage,
  planNaturalization,
  readW3CityProjection,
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
import { migrantRoomServiceFacts } from './housing/migrantRentOrder';
import { evaluateMigrantArrivalGate } from './outsideNode';
import { migrantMarketFacts } from './marketFacts';
import type { OpenSocietyEffects } from './types';
import { g2Enabled } from './g2FeatureSelection';
import type { AgreementLeg } from '@aivilization/agreements';

type W3CityFeatureOperation = keyof typeof W3_CITY_FEATURE_OPERATION_KEYS;

/** The operation names, in table order. */
export const W3_CITY_OPERATION_NAMES: readonly string[] = Object.keys(
  W3_CITY_FEATURE_OPERATION_KEYS,
);

export function isW3CityFeatureOperation(name: string): name is W3CityFeatureOperation {
  return Object.hasOwn(W3_CITY_FEATURE_OPERATION_KEYS, name);
}

const refuse = (reason: string): FeatureOperationOutcome => ({ kind: 'refused', reason });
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

function areaOfDistrict(context: FeatureOperationContext, districtId: unknown): string | undefined {
  return context.definition.w3?.districts?.districts.find(
    (district) => district.districtId === districtId,
  )?.areaId;
}

function cargoOf(value: unknown): readonly { commodity: string; quantity: number }[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  const lines: { commodity: string; quantity: number }[] = [];
  for (const line of value) {
    if (line === null || typeof line !== 'object') return undefined;
    const { commodity, quantity } = line as Record<string, unknown>;
    if (!isName(commodity) || !isPositive(quantity)) return undefined;
    lines.push({ commodity, quantity });
  }
  return lines;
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

// --- carriage --------------------------------------------------------------------------------------

function carriageFleet(context: FeatureOperationContext): FeatureOperationOutcome {
  const carriage = cityOf(context).carriage;
  if (carriage === undefined) return refuse('carriage:not-founded');
  return read({
    vehicles: Object.values(carriage.vehicles).filter(
      (vehicle) => vehicle.ownerId === context.actorId,
    ),
    openQuotes: Object.values(carriage.quotes)
      .filter((entry) => entry.deliveredAt === undefined)
      .map((entry) => ({ ...entry.quote, departAt: entry.departAt, distanceM: entry.distanceM })),
  });
}

function carriageQuote(context: FeatureOperationContext): FeatureOperationOutcome {
  const terms = context.definition.w3?.carriage;
  if (terms === undefined) return refuse('carriage:not-defined');
  const p = context.payload;
  if (!isName(p['quoteId']) || !isName(p['vehicleId'])) return refuse('carriage:quote-identity');
  const fromAreaId = areaOfDistrict(context, p['fromDistrictId']);
  const toAreaId = areaOfDistrict(context, p['toDistrictId']);
  if (fromAreaId === undefined || toAreaId === undefined) return refuse('carriage:districts');
  if (!isAmount(p['pricePerTrip']) || !isPositive(p['capacityKg']))
    return refuse('carriage:quote-terms');
  if (p['capacityKg'] > terms.maximumCapacityKg) return refuse('carriage:capacity-above-clause');
  if (typeof p['departAt'] !== 'number' || !Number.isSafeInteger(p['departAt']))
    return refuse('carriage:departAt');
  if (p['standingOffer'] !== undefined && typeof p['standingOffer'] !== 'boolean')
    return refuse('carriage:standingOffer');
  const plan = planCarrierQuote({
    projection: context.state.world,
    districts: createDistrictMapPort(context.state.world, context.definition.w3?.districts),
    maximumTripDistanceM: terms.maximumTripDistanceM,
    carrierId: context.actorId,
    quoteId: p['quoteId'],
    vehicleId: p['vehicleId'],
    fromAreaId,
    toAreaId,
    pricePerTrip: p['pricePerTrip'],
    capacityKg: p['capacityKg'],
    departAt: p['departAt'],
    standingOffer: p['standingOffer'] ?? false,
  });
  if (!plan.accepted) return refuse(plan.reason);
  return worldCommit(
    context,
    'feature.carriage-quote',
    [{ type: 'CarrierQuotePosted', payload: plan.payload }],
    {
      quoteId: plan.payload.quote.quoteId,
      distanceM: plan.payload.distanceM,
    },
  );
}

function unitWeightOf(context: FeatureOperationContext) {
  const goods = context.definition.w1?.port.goods ?? [];
  return (commodity: string) => goods.find((good) => good.commodity === commodity)?.unitWeightKg;
}

function carriageAgree(context: FeatureOperationContext): FeatureOperationOutcome {
  const p = context.payload;
  const quoteId = p['quoteId'];
  const shipperId = p['shipperId'];
  const consigneeId = p['consigneeId'];
  const cargo = cargoOf(p['cargo']);
  if (!isName(quoteId) || !isName(shipperId) || !isName(consigneeId) || cargo === undefined)
    return refuse('carriage:agree-payload');
  const trip = cityOf(context).carriage?.quotes[quoteId];
  if (trip === undefined) return refuse(`carriage:unknown-quote:${quoteId}`);
  const carrierId = trip.quote.carrierId;
  if (context.actorId !== shipperId && context.actorId !== carrierId)
    return refuse('carriage:not-a-party');
  const counterparty = context.actorId === shipperId ? carrierId : shipperId;
  const terms = { quoteId, shipperId, consigneeId, cargo };
  const gate = consentGate(context, 'carriage.agree', counterparty, terms);
  if (!gate.ready) return gate.outcome;
  const plan = planCarriageAgreement({
    projection: context.state.world,
    agreementId: `${context.requestId}:consignment`,
    quoteId,
    shipperId,
    consigneeId,
    cargo,
    unitWeightKg: unitWeightOf(context),
  });
  if (!plan.accepted) return refuse(plan.reason);
  return worldCommit(
    context,
    'feature.carriage-agree',
    [{ type: 'CarriageAgreed', payload: plan.payload }],
    {
      agreementId: plan.payload.agreement.agreementId,
      weightKg: plan.payload.agreement.weightKg,
      price: plan.payload.agreement.price,
    },
  );
}

function carriageDeliver(context: FeatureOperationContext): FeatureOperationOutcome {
  const terms = context.definition.w3?.carriage;
  if (terms === undefined) return refuse('carriage:not-defined');
  const quoteId = context.payload['quoteId'];
  if (!isName(quoteId)) return refuse('carriage:quoteId');
  const plan = planCarriageDelivery({
    projection: context.state.world,
    quoteId,
    carrierId: context.actorId,
    maximumTripDistanceM: terms.maximumTripDistanceM,
  });
  if (!plan.accepted) return refuse(plan.reason);
  return worldCommit(
    context,
    'feature.carriage-deliver',
    [{ type: 'CarriageDelivered', payload: plan.payload }],
    {
      quoteId,
      deliveries: plan.payload.deliveries.length,
      fuel: plan.payload.fuel,
    },
  );
}

// --- migrant labour and naturalization ------------------------------------------------------------

function migrantBrief(context: FeatureOperationContext): FeatureOperationOutcome {
  const cohort = context.definition.w3?.migrantLabor;
  if (cohort === undefined) return refuse('migrant:not-defined');
  const visitorId = context.payload['visitorId'] ?? context.actorId;
  const city = cityOf(context);
  const candidate = isName(visitorId) ? migrantCandidateOf(cohort, visitorId) : undefined;
  const rents: Record<string, number[]> = {};
  for (const fact of Object.values(city.rents ?? {}))
    (rents[fact.districtId] ??= []).push(
      // Shown in yuan per m² (rents are recorded in cents).
      Math.round(fact.monthlyRent / fact.floorAreaM2) / 100,
    );
  const inTown = isName(visitorId) ? city.migrants?.[visitorId] : undefined;
  const anchorDistrict =
    inTown?.housing?.districtId ??
    (inTown === undefined
      ? undefined
      : inTown.placeId === undefined
        ? undefined
        : city.districts?.placeDistricts[inTown.placeId]);
  const market = migrantMarketFacts(context.state, context.manifest, anchorDistrict);
  // What residents have offered this person (work, a room), every still-open offer listed (soonest
  // expiry first), each accepted by calling its operation with the same payload: the offer's terms
  // govern. For room offers the brief also notes whether the migrant's current wallet covers the
  // rent, and how to send a counter-offer at their own price.
  const offers = Object.values(context.state.agreements?.agreements ?? {})
    .filter(
      (a) =>
        a.status === 'open' &&
        a.counterpartyId === visitorId &&
        a.expiresAt > context.state.world.clock.now,
    )
    .sort(
      (a, b) =>
        a.expiresAt - b.expiresAt || a.proposedAt - b.proposedAt || a.id.localeCompare(b.id, 'en'),
    )
    .flatMap((a) =>
      a.legs.flatMap((leg) => {
        if (leg.kind !== 'act') return [];
        const rentOffer =
          leg.operation === 'migrant.rent' && typeof leg.payload['monthlyRent'] === 'number';
        return [
          {
            agreementId: a.id,
            from: a.proposerId,
            text: a.text,
            accept: { operation: leg.operation, payload: leg.payload },
            ...(rentOffer && inTown !== undefined
              ? {
                  affordable: (leg.payload['monthlyRent'] as number) <= inTown.walletBalance + 1e-9,
                  counterOfferWith: {
                    operation: 'migrant.rent',
                    payload: {
                      visitorId: leg.payload['visitorId'],
                      landlordId: leg.payload['landlordId'],
                      placeId: leg.payload['placeId'],
                      floorAreaM2: leg.payload['floorAreaM2'],
                    },
                    note: 'To bargain, call migrant.rent with this payload plus your own monthlyRent (yuan, within walletBalance).',
                  },
                }
              : {}),
          },
        ];
      }),
    );
  const natConditions = context.definition.w3?.naturalization;
  const naturalization =
    isName(visitorId) &&
    inTown !== undefined &&
    inTown.residentId === undefined &&
    natConditions !== undefined
      ? (() => {
          const claim = measureNaturalizationClaim({
            claimId: `preview:${visitorId}`,
            applicantId: visitorId,
            facts: {
              arrivedAt: inTown.arrivedAt,
              ...(inTown.housing === undefined
                ? {}
                : {
                    housing: {
                      since: inTown.housing.since,
                      paidThrough: inTown.housing.paidThrough,
                    },
                  }),
              employmentSpans: inTown.employments.map((employment) => ({
                from: employment.from,
                ...(employment.to === undefined ? {} : { to: employment.to }),
              })),
              factRefs: inTown.factRefs,
            },
            at: context.state.world.clock.now,
          });
          const decision = decideNaturalization({
            claim,
            conditions: natConditions,
            offered: {},
          });
          return {
            eligible: decision.accepted,
            ...(decision.accepted ? {} : { missingReason: decision.reason }),
            residentDays: claim.residentDays,
            employedDays: claim.employedDays,
            lawfulHousing: claim.lawfulHousing,
            arrearsDays: claim.arrearsDays,
            conditions: {
              minimumResidentDays: natConditions.minimumResidentDays,
              minimumEmployedDays: natConditions.minimumEmployedDays,
              requiresLawfulHousing: natConditions.requiresLawfulHousing,
              maximumArrearsDays: natConditions.maximumArrearsDays,
            },
          };
        })()
      : undefined;
  return read({
    ...(candidate === undefined ? {} : { candidate }),
    ...(inTown === undefined
      ? {}
      : {
          inTown: {
            walletBalance: inTown.walletBalance,
            employers: inTown.employments
              .filter((e) => e.to === undefined)
              .map((e) => ({ employerId: e.employerId, wagePerDay: e.wagePerDay })),
            ...(inTown.housing === undefined ? {} : { housing: inTown.housing }),
          },
        }),
    ...(naturalization === undefined ? {} : { naturalization }),
    ...(offers.length === 0 ? {} : { offers }),
    rentsPerM2ByDistrict: rents,
    marketFacts: market.marketFacts,
    livingCost: market.livingCost,
    seriesPublished: city.seriesPublished ?? {},
    considerationsToday: city.considerations?.visitorIds.length ?? 0,
    dailyConsiderationCap: cohort.dailyConsiderationCap,
  });
}

function migrantConsider(context: FeatureOperationContext): FeatureOperationOutcome {
  const cohort = context.definition.w3?.migrantLabor;
  if (cohort === undefined) return refuse('migrant:not-defined');
  const decision = context.payload['decision'];
  if (decision !== 'come' && decision !== 'stay-away') return refuse('migrant:decision');
  // Only the candidate's own light session answers for the candidate.
  if (migrantCandidateOf(cohort, context.actorId) === undefined)
    return refuse('migrant:actor-not-a-candidate');
  const arrival =
    cohort.arrivalPlaceId ??
    cityOf(context).districts?.gateways[
      context.definition.w3?.districts?.townCentreDistrictId ?? ''
    ];
  if (arrival === undefined) return refuse('migrant:no-arrival-place');
  if (decision === 'come') {
    const gate = evaluateMigrantArrivalGate(context.state, context.manifest);
    if (!gate.allowed) return refuse(gate.reason);
  }
  const plan = planMigrantConsideration({
    projection: context.state.world,
    cohort,
    visitorId: context.actorId,
    came: decision === 'come',
    arrivalPlaceId: arrival,
  });
  if (!plan.accepted) return refuse(plan.reason);
  return worldCommit(
    context,
    'feature.migrant-consider',
    [
      { type: 'MigrantConsidered', payload: plan.payload.considered },
      ...(plan.payload.access === undefined
        ? []
        : [{ type: 'MigrantAccessGranted', payload: plan.payload.access }]),
    ],
    { came: plan.payload.considered.came, visitorId: context.actorId },
  );
}

function migrantHire(context: FeatureOperationContext): FeatureOperationOutcome {
  const p = context.payload;
  const visitorId = p['visitorId'];
  const employerId = p['employerId'];
  const wagePerDay = p['wagePerDay'];
  if (!isName(visitorId) || !isName(employerId) || !isWhole(wagePerDay))
    return refuse('migrant:hire-payload');
  if (context.actorId !== visitorId && context.actorId !== employerId)
    return refuse('migrant:not-a-party');
  // The feature payload boundary has already read the day wage in 元 into whole cents.
  const wagePerDayCents = roundCents(wagePerDay);
  if (!Number.isSafeInteger(wagePerDayCents) || wagePerDayCents <= 0)
    return refuse('migrant:hire-payload');
  const recurring = g2Enabled(context.manifest, 'recurring-payments-v1');
  const dayMs = 86_400_000;
  const extraLegs: readonly AgreementLeg[] = recurring
    ? [
        {
          kind: 'pay-every',
          from: employerId,
          to: visitorId,
          amountCents: wagePerDayCents,
          everyMs: dayMs,
          // The offer lapses within a day, so acceptance is before this first payday.
          start: context.state.world.clock.now + dayMs,
        },
      ]
    : [];
  const gate = consentGate(
    context,
    'migrant.hire',
    context.actorId === visitorId ? employerId : visitorId,
    { visitorId, employerId, wagePerDay },
    extraLegs,
  );
  if (!gate.ready) return gate.outcome;
  const plan = planMigrantEmployment({
    projection: context.state.world,
    visitorId,
    employerId,
    contractId: `${context.requestId}:employment`,
    wagePerDay: wagePerDayCents,
  });
  if (!plan.accepted) return refuse(plan.reason);
  return worldCommit(
    context,
    'feature.migrant-hire',
    [{ type: 'MigrantEmployed', payload: plan.payload }],
    { contractId: plan.payload.contractId },
  );
}

function migrantPay(context: FeatureOperationContext): FeatureOperationOutcome {
  if (g2Enabled(context.manifest, 'recurring-payments-v1')) return refuse('migrant:pay-retired');
  const visitorId = context.payload['visitorId'];
  const days = context.payload['days'];
  if (!isName(visitorId) || !isWhole(days)) return refuse('migrant:pay-payload');
  const plan = planMigrantWage({
    projection: context.state.world,
    visitorId,
    employerId: context.actorId,
    days,
    paymentId: context.requestId,
  });
  if (!plan.accepted) return refuse(plan.reason);
  return worldCommit(
    context,
    'feature.migrant-pay',
    [{ type: 'MigrantWagePaid', payload: plan.payload }],
    {
      amount: plan.payload.amount,
    },
  );
}

/**
 * A migrant gets one light session per simulated day; a room offer has to remain open across the
 * next wake even when the landlord proposed it right at a day boundary. Keep it for three days.
 */
const MIGRANT_RENT_OFFER_TTL_MS = 3 * 86_400_000;

function migrantRent(context: FeatureOperationContext): FeatureOperationOutcome {
  const p = context.payload;
  const visitorId = p['visitorId'];
  const landlordId = p['landlordId'];
  const placeId = p['placeId'];
  const monthlyRent = p['monthlyRent'];
  const floorAreaM2 = p['floorAreaM2'];
  if (
    !isName(visitorId) ||
    !isName(landlordId) ||
    !isName(placeId) ||
    !isWhole(monthlyRent) ||
    !isPositive(floorAreaM2)
  )
    return refuse('migrant:rent-payload');
  if (context.actorId !== visitorId && context.actorId !== landlordId)
    return refuse('migrant:not-a-party');
  // Let landlords propose rent without upfront wallet rejection: the migrant sees the offer in
  // their brief and decides whether to accept, ignore, or send a counter-offer at their own price.
  // Accounting conservation is still enforced by `planMigrantHousing` upon actual acceptance.
  const gate = consentGate(
    context,
    'migrant.rent',
    context.actorId === visitorId ? landlordId : visitorId,
    { visitorId, landlordId, placeId, monthlyRent, floorAreaM2 },
    [],
    ['migrant:rent-unaffordable'],
    context.state.world.clock.now + MIGRANT_RENT_OFFER_TTL_MS,
  );
  if (!gate.ready) return gate.outcome;
  const plan = planMigrantHousing({
    projection: context.state.world,
    visitorId,
    landlordId,
    placeId,
    monthlyRent,
    floorAreaM2,
    paymentId: context.requestId,
  });
  if (!plan.accepted) return refuse(plan.reason);
  const now = context.state.world.clock.now;
  const previousPaidThrough = readW3CityProjection(context.state.world)?.migrants?.[visitorId]
    ?.housing?.paidThrough;
  const paidFrom =
    previousPaidThrough !== undefined && previousPaidThrough > now ? previousPaidThrough : now;
  const facts: { readonly type: string; readonly payload: unknown }[] = [
    { type: 'MigrantHoused', payload: plan.payload },
  ];
  const serviceOrders = (context.manifest.enabledIndustryFeatures ?? []).includes(
    'service-orders-v1',
  );
  if (serviceOrders && context.agreementId !== undefined) {
    const trial = context.agreementId === 'trial';
    if (!trial) {
      const conflict = conflictingUseRight(
        Object.values(serviceStateOf(context.state.world).useRights),
        {
          asset: { kind: 'room', id: placeId },
          from: paidFrom,
          to: plan.payload.paidThrough,
        },
      );
      if (conflict !== undefined) return refuse(`service:use-right-conflict:${conflict.grantId}`);
    }
    facts.push(
      ...migrantRoomServiceFacts({
        visitorId,
        landlordId,
        placeId,
        monthlyRent,
        from: paidFrom,
        to: plan.payload.paidThrough,
        at: now,
        orderId: `so:${trial ? context.requestId : context.agreementId}`,
        ...(trial ? {} : { agreementId: context.agreementId }),
        evidenceFactId: `${context.requestId}:MigrantHoused:0`,
      }),
    );
  }
  return worldCommit(context, 'feature.migrant-rent', facts, {
    paidThrough: plan.payload.paidThrough,
    ...(serviceOrders && context.agreementId !== undefined
      ? {
          orderId: `so:${context.agreementId === 'trial' ? context.requestId : context.agreementId}`,
        }
      : {}),
  });
}

function migrantRemit(context: FeatureOperationContext): FeatureOperationOutcome {
  const amount = context.payload['amount'];
  if (!isWhole(amount)) return refuse('migrant:remit-payload');
  const plan = planMigrantRemittance({
    projection: context.state.world,
    visitorId: context.actorId,
    amount,
    paymentId: context.requestId,
  });
  if (!plan.accepted) return refuse(plan.reason);
  return worldCommit(
    context,
    'feature.migrant-remit',
    [{ type: 'MigrantRemitted', payload: plan.payload }],
    {
      amount,
    },
  );
}

function naturalizationClaim(context: FeatureOperationContext): FeatureOperationOutcome {
  const conditions = context.definition.w3?.naturalization;
  if (conditions === undefined) return refuse('naturalization:not-defined');
  const plan = planNaturalization({
    projection: context.state.world,
    visitorId: context.actorId,
    claimId: `${context.requestId}:claim`,
    conditions,
    offered: context.payload,
  });
  if (!plan.accepted) return refuse(plan.reason);
  const residentId = plan.registered.residentId;
  if (context.state.residents[residentId] !== undefined)
    return refuse('naturalization:already-a-resident');
  const occupation =
    context.definition.w3?.migrantLabor === undefined
      ? undefined
      : migrantCandidateOf(context.definition.w3.migrantLabor, context.actorId)?.occupation;
  const at = context.state.world.clock.now;
  // W3.F: the registered migrant becomes a full open-society resident in the same commit, through
  // the ordinary arrival effects (identity, runtime record, first experience), so live commit and
  // replay admit them identically and no copy path or projection code changes.
  return worldCommit(
    context,
    'feature.naturalization-claim',
    [
      { type: 'NaturalizationClaimed', payload: plan.claimed },
      { type: 'NaturalizationRegistered', payload: plan.registered },
    ],
    { residentId, claim: plan.claimed.claim },
    {
      arrivals: [
        {
          id: residentId,
          // The cohort records a trade, not a name; a resident id is never a name.
          displayName: occupation === undefined ? '新落户居民' : '新落户的' + occupation,
          background:
            occupation === undefined
              ? 'Came to town as a migrant worker and registered as a resident.'
              : `Came to town as a migrant worker (${occupation}) and registered as a resident.`,
        },
      ],
      residents: [
        {
          actorId: residentId,
          lastTurnOrdinal: 0,
          nextWakeAt: at,
          wakeReason: 'naturalized',
          unreadMessageIds: [],
        },
      ],
      experiences: [
        {
          id: `experience-naturalized-${residentId}`,
          ownerId: residentId,
          at,
          kind: 'observation',
          summary:
            'You met every published condition and are now registered as a resident of this town.',
          sourceIds: [context.requestId],
          people: [],
          provenance: 'firsthand',
        },
      ],
    },
  );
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
  'carriage.fleet': carriageFleet,
  'carriage.quote': carriageQuote,
  'carriage.agree': carriageAgree,
  'carriage.deliver': carriageDeliver,
  'migrant.brief': migrantBrief,
  'migrant.consider': migrantConsider,
  'migrant.hire': migrantHire,
  'migrant.pay': migrantPay,
  'migrant.rent': migrantRent,
  'migrant.remit': migrantRemit,
  'naturalization.claim': naturalizationClaim,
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
  if (!(context.manifest.enabledW3Features ?? []).includes(feature))
    return refuse('feature-not-enabled');
  // S6: generation-2 towns with unified service orders use `service.order` (relocate) instead of
  // the independent carriage quote/consign/deliver operations; generation-1 towns keep them.
  if (
    operation.startsWith('carriage.') &&
    (context.manifest.enabledIndustryFeatures ?? []).includes('service-orders-v1')
  )
    return refuse('carriage:replaced-by-service-order');
  return HANDLERS[operation](context);
}
