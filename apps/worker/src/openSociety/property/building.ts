/**
 * Having a building put up (`construction`). Whoever holds the parcel and the permit decides who
 * builds: a crew of their own, which the town runs as they decided here (money, wage, hands, whom
 * to buy from), or another firm, which buys and hires as it sees fit for a price both agreed. A
 * building left standing goes on the same way. Nobody is asked anything again until something is
 * missing (`siteSupply.ts`).
 */
import { BUY_FROM, type BuyFrom } from '@aivilization/enterprise';
import {
  parcelRightHolder,
  workLeftMs,
  type DevelopmentPermit,
  type LandUseClass,
} from '@aivilization/premises';
import type { AgreementLeg } from '@aivilization/agreements';
import { refusal, type RefusalReason } from '@aivilization/sim-core';
import {
  freeTreasuryCents,
  builtLocationId,
  enterprisePartyId,
  handleConstructionStart,
  handleConstructionTakeOver,
  industryUseSpaceConfigOf,
  listedParcels,
  permitsOf,
  planSiteCrew,
  propertyRegistryOf,
  siteOnParcel,
  w3PropertyStateOf,
  type ConstructionSite,
  type ConstructionStall,
  type WorldEvent,
  type W3PropertyFact,
  type WorldProjection,
  TOWN_PARTY,
} from '@aivilization/world';
import { townRepresentativeOf } from '../agreements/agreementPolicy';
import { publicMoneyToday } from '../publicInfra';
import {
  consentGate,
  envelopes,
  type FeatureOperationContext,
  type FeatureOperationOutcome,
  withOffer,
} from '../featureOperations';
import { outsidePortOf } from '../outside';
import { applyOpenSocietyEffects } from '../state';
import { isCount, isName, isPositive, nowOf, refuse } from './context';
import { houseTypeNamed, houseTypesOf } from './houseTypes';
import { publishedParcel } from './parcels';
import { materialsReach, supplySite } from './siteSupply';

/** The permit a parcel's holder may build on, if one is granted and not used. */
export function unusedPermit(
  world: WorldProjection,
  parcelId: string,
  applicantId: string,
): DevelopmentPermit | undefined {
  const used = w3PropertyStateOf(world).construction?.usedPermits ?? {};
  return Object.values(permitsOf(world)).find(
    (one) =>
      one.parcelId === parcelId &&
      one.applicantId === applicantId &&
      one.status === 'granted' &&
      used[one.permitId] === undefined,
  );
}

/**
 * Which house goes up on a parcel when somebody has one built there: the one that stands half
 * done, or the one the permit says, or the one they name. Another than is settled is refused.
 */
function houseFor(
  { definition, state: { world }, payload }: FeatureOperationContext,
  parcelId: string,
  principalId: string,
) {
  const no = (reason: RefusalReason) => ({ ok: false, reason }) as const;
  const wish = payload['houseType'];
  const asked = isName(wish) ? houseTypeNamed(definition, wish) : undefined;
  if (asked?.ok === false) return no(asked.reason);
  const standing = siteOnParcel(world, parcelId);
  const permit = unusedPermit(world, parcelId, principalId);
  const settledId = standing?.houseTypeId ?? permit?.houseTypeId;
  const settled = houseTypesOf(definition).find(({ houseTypeId }) => houseTypeId === settledId);
  if (settled !== undefined && asked !== undefined && asked.type !== settled)
    return no(refusal('construction:not-as-permitted', { permitted: settled.name }));
  return { ok: true, standing, permit, houseType: settled ?? asked?.type } as const;
}

/** One building stands on a parcel, so the parcel names it. */
const buildingIdOf = (parcelId: string) => `bldg:${parcelId}`;

/** The site as this firm will build on it: a new one, or the one that was left standing. */
function openSite(
  context: FeatureOperationContext,
  enterpriseId: string,
  dueAt: number | undefined,
  /** Whose building it will be. */
  principalId: string = context.actorId,
):
  | { readonly ok: true; readonly facts: readonly W3PropertyFact[]; readonly site: SiteHead }
  | { readonly ok: false; readonly outcome: FeatureOperationOutcome } {
  const { definition, payload: p } = context;
  const world = context.state.world;
  const no = (reason: Parameters<typeof refuse>[0]) =>
    ({ ok: false, outcome: refuse(reason) }) as const;
  const law = definition.w2?.builtStock;
  if (law === undefined || definition.w3?.constructionLedger === undefined)
    return no('feature-not-defined');
  if (!isName(p['parcelId'])) return no('construction:parcelId');
  const parcel = publishedParcel(definition, p['parcelId']);
  if (parcel === undefined) return no(refusal('construction:unknown-parcel'));
  const at = nowOf(context);
  const due = dueAt === undefined ? {} : { dueAt };
  const house = houseFor(context, parcel.parcelId, principalId);
  if (!house.ok) return no(house.reason);
  const { standing, permit, houseType } = house;
  if (standing !== undefined) {
    const over = handleConstructionTakeOver({
      projection: world,
      site: standing,
      actorId: principalId,
      enterpriseId,
      ...due,
      at,
    });
    return over.accepted ? { ok: true, facts: over.facts, site: standing } : no(over.reason);
  }
  // What the town has built is ordered by the very office that grants permits.
  const permitTerms = principalId === TOWN_PARTY ? undefined : definition.w3.permits;
  if (houseType === undefined) {
    const holder = parcelRightHolder(propertyRegistryOf(world), parcel.parcelId, 'use-right');
    return no(
      permitTerms === undefined
        ? refusal('house-type:missing')
        : holder === principalId
          ? refusal('construction:permit-required')
          : refusal('construction:parcel-not-held'),
    );
  }
  const useSpace = industryUseSpaceConfigOf(definition.industry);
  const buildingId = buildingIdOf(parcel.parcelId);
  const started = handleConstructionStart({
    projection: world,
    law,
    ...(permitTerms === undefined ? {} : { permitTerms }),
    ...(permit === undefined ? {} : { permitId: permit.permitId }),
    processId: `build:${parcel.parcelId}`,
    buildingId,
    parcel,
    principalId,
    enterpriseId,
    ...due,
    houseType,
    ...(useSpace === undefined ? {} : { useSpace }),
    at,
  });
  if (!started.accepted) return no(started.reason);
  return { ok: true, facts: started.facts, site: started.facts[0]!.payload as SiteHead };
}
type SiteHead = Pick<ConstructionSite, 'processId' | 'parcelId' | 'place' | 'workMs'>;

/** The land the town still has to give, and what it is meant for. */
const listedUse = (
  { state, definition }: FeatureOperationContext,
  parcelId: unknown,
): LandUseClass | undefined => {
  const terms = definition.w3?.landGrant;
  return terms === undefined
    ? undefined
    : listedParcels(state.world, terms).find((one) => one.parcelId === parcelId)?.use;
};

/**
 * For whom somebody orders a building: themselves, or the town, where whoever answers for it orders
 * one on land the town has given to nobody or builds on already.
 */
function orderedFor(context: FeatureOperationContext): string {
  const { state, actorId, payload } = context;
  if (townRepresentativeOf(state.world) !== actorId) return actorId;
  const holder = parcelRightHolder(
    propertyRegistryOf(state.world),
    String(payload['parcelId']),
    'use-right',
  );
  return holder === TOWN_PARTY ||
    (holder === undefined && listedUse(context, payload['parcelId']) !== undefined)
    ? TOWN_PARTY
    : actorId;
}

/** The facts of a start, and the first look at what the site needs. */
function begin(
  context: FeatureOperationContext,
  processId: string,
  facts: readonly W3PropertyFact[],
): FeatureOperationOutcome {
  const { state, manifest, requestId } = context;
  const opened = envelopes(context, facts);
  const running = applyOpenSocietyEffects(state, { worldEvents: opened });
  const supplied = supplySite({
    world: running.world,
    manifest,
    site: w3PropertyStateOf(running.world).construction!.open[processId]!,
    port: outsidePortOf(state, manifest),
    requestId: `${requestId}:site`,
    nextSequence: running.worldSequence + 1,
    at: nowOf(context),
  });
  const site = w3PropertyStateOf(supplied.world).construction!.open[processId]!;
  return {
    kind: 'commit',
    capability: 'feature.building-start',
    effects: { worldEvents: [...opened, ...supplied.events] },
    data: {
      enterpriseId: site.enterpriseId,
      placeId: site.place.locationId,
      houseName: site.houseName,
      hours: workLeftMs(site) / 3_600_000,
      coveredPercent: materialsReach(supplied.world, site),
      ...spendCents(supplied.events),
      cashCents: supplied.world.enterprises[site.enterpriseId]!.balance,
      ...(site.stall === undefined ? {} : { stall: site.stall }),
    } satisfies BuildingBegun,
  };
}

/** What a start tells whoever ordered it. */
export type BuildingBegun = {
  readonly enterpriseId: string;
  readonly placeId: string;
  readonly houseName: string;
  /** People's time still to go into it. */
  readonly hours: number;
  /** How far the building gets on the material the firm has now. */
  readonly coveredPercent: number;
  readonly townCents: number;
  readonly portCents: number;
  /** Ordered in the other towns, with the freight. */
  readonly nextDoorCents: number;
  /** What the crew has left of the money it was given. */
  readonly cashCents: number;
  readonly stall?: ConstructionStall;
};

/** What a site's purchases came to, in town and at the port. */
function spendCents(events: readonly WorldEvent[]) {
  let townCents = 0;
  let portCents = 0;
  let nextDoorCents = 0;
  for (const event of events)
    if (event.type === 'ResidentCommerceCommitted')
      for (const one of event.payload.transactions)
        townCents += one.entries.reduce((sum, { amount }) => sum + Math.max(0, amount), 0);
    else if (event.type === 'PortTradeSettled') portCents += event.payload.total;
    else if (event.type === 'InterTownOrderPlaced')
      nextDoorCents += event.payload.order.goodsCents + event.payload.order.freightCents;
  return { townCents, portCents, nextDoorCents };
}

/** A crew of the holder's own: their money, their wage, their hands, and whom they buy from. */
export function buildingStart(context: FeatureOperationContext): FeatureOperationOutcome {
  const { payload: p, state, actorId } = context;
  const { budget, wagePerDay, hands, buyFrom } = p;
  if (!isPositive(budget)) return refuse('construction:budget');
  if (!isPositive(wagePerDay)) return refuse('construction:wagePerDay');
  if (hands !== 0 && !isCount(hands)) return refuse('construction:hands');
  if (!(BUY_FROM as readonly unknown[]).includes(buyFrom)) return refuse('construction:buyFrom');
  const enterpriseId = `crew-${String(p['parcelId'])}-${state.worldSequence + 1}`;
  const opened = openSite(context, enterpriseId, undefined);
  if (!opened.ok) return opened.outcome;
  const crew = planSiteCrew({
    projection: state.world,
    policy: context.definition.enterprise.firms,
    site: opened.site,
    enterpriseId,
    ownerId: actorId,
    budget,
    dailyWage: wagePerDay,
    hands,
    buyFrom: buyFrom as BuyFrom,
    at: nowOf(context),
  });
  if (!crew.accepted) return refuse(crew.reason);
  return begin(context, opened.site.processId, [...opened.facts, ...crew.facts]);
}

/**
 * Another firm builds it for a price: an agreement like any other. What is paid in advance is
 * paid when its owner accepts, the rest once the holder confirms the building is there.
 */
export function buildingContract(asked: FeatureOperationContext): FeatureOperationOutcome {
  const context = withOffer(asked);
  const { payload: p, state, actorId } = context;
  const { enterpriseId, price, due } = p;
  const advance = p['amount'] ?? 0;
  if (!isName(enterpriseId)) return refuse('construction:enterpriseId');
  const firm = state.world.enterprises[enterpriseId];
  if (firm === undefined || firm.status !== 'active') return refuse(refusal('enterprise-closed'));
  if (firm.ownerAgentId === actorId) return refuse(refusal('construction:own-firm'));
  if (!isPositive(price)) return refuse('construction:price');
  if (typeof advance !== 'number' || advance < 0 || advance >= price)
    return refuse(refusal('construction:advance-below-price'));
  if (typeof due !== 'number') return refuse('construction:due');
  const parcelId = String(p['parcelId']);
  const builder = enterprisePartyId(enterpriseId);
  const payerId = orderedFor(context);
  // Asked when it is offered: by the time it is accepted the advance is on its way.
  if (payerId === TOWN_PARTY && context.agreementId === undefined) {
    // What the officer in charge may order with the town's money: no more than it has, and in
    // advance no more than may leave the treasury today.
    const treasuryCents = Math.floor(freeTreasuryCents(state.world));
    const today = publicMoneyToday(state.world);
    const advanceCents =
      today === undefined ? treasuryCents : Math.max(0, today.capCents - today.paidCents);
    if (price > treasuryCents || advance > advanceCents)
      return refuse(refusal('construction:town-money-short', { treasuryCents, advanceCents }));
  }
  const house = houseFor(context, parcelId, payerId);
  if (!house.ok) return refuse(house.reason);
  const houseName = house.standing?.houseName ?? house.houseType?.name;
  if (houseName === undefined)
    return refuse(
      refusal(payerId === actorId ? 'construction:permit-required' : 'house-type:missing'),
    );
  const legs: readonly AgreementLeg[] = [
    ...(advance > 0
      ? [{ kind: 'pay' as const, from: payerId, to: builder, amountCents: advance }]
      : []),
    {
      kind: 'deed',
      from: builder,
      to: payerId,
      text: `在 ${parcelId} 把「${houseName}」盖好：材料和人工都由「${firm.name}」负责`,
      placeId: builtLocationId(buildingIdOf(parcelId)),
      priceCents: price - advance,
      due,
    },
  ];
  const gate = consentGate(context, 'building.contract', firm.ownerAgentId, p, legs);
  if (!gate.ready) return gate.outcome;
  const opened = openSite(context, enterpriseId, due, payerId);
  return opened.ok ? begin(context, opened.site.processId, opened.facts) : opened.outcome;
}
