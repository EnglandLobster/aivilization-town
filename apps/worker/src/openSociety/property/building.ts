/**
 * Having a building put up (`construction`). Whoever holds the parcel and the permit decides who
 * builds: a crew of their own, which the town runs as they decided here (money, wage, hands, whom
 * to buy from), or another firm, which buys and hires as it sees fit for a price both agreed. A
 * building left standing goes on the same way. Nobody is asked anything again until something is
 * missing (`siteSupply.ts`).
 */
import { BUY_FROM, type BuyFrom } from '@aivilization/enterprise';
import {
  buildingFloors,
  parcelRightHolder,
  workLeftMs,
  type DevelopmentPermit,
  type LandUseClass,
} from '@aivilization/premises';
import type { AgreementLeg } from '@aivilization/agreements';
import { refusal } from '@aivilization/sim-core';
import {
  builtLocationId,
  DEFAULT_MIN_FLOOR_AREA_SQM,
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
} from '@aivilization/world';
import { townRepresentativeOf } from '../agreements/agreementPolicy';
import { PUBLIC_CREDITOR } from '../housing/publicRent';
import { publicMoneyToday } from '../publicInfra';
import {
  consentGate,
  envelopes,
  type FeatureOperationContext,
  type FeatureOperationOutcome,
} from '../featureOperations';
import { outsidePortOf } from '../outside';
import { applyOpenSocietyEffects } from '../state';
import { isCount, isName, isPositive, nowOf, refuse } from './context';
import { BUILDING_OF, publishedParcel } from './land';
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
  const standing = siteOnParcel(world, parcel.parcelId);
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
  const permitTerms = principalId === PUBLIC_CREDITOR ? undefined : definition.w3.permits;
  const permit = unusedPermit(world, parcel.parcelId, principalId);
  // What is built, and how much of it, is what the permit says.
  const use: LandUseClass =
    permit?.use ?? permitTerms?.defaultUse ?? listedUse(context, parcel.parcelId) ?? 'residential';
  const areaSqm = p['floorAreaSqm'] ?? permit?.floorAreaSqm ?? DEFAULT_MIN_FLOOR_AREA_SQM;
  if (!isPositive(areaSqm)) return no('construction:floorAreaSqm');
  const spec = law.specs.find((one) => one.specId === (p['specId'] ?? law.specs[0]?.specId));
  if (spec === undefined) return no(refusal('construction:unknown-spec'));
  const floors = buildingFloors(areaSqm, BUILDING_OF[use].use, spec);
  if (floors === undefined) return no(refusal('construction:floor-area-above-spec'));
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
    specId: spec.specId,
    floors,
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
  return holder === PUBLIC_CREDITOR ||
    (holder === undefined && listedUse(context, payload['parcelId']) !== undefined)
    ? PUBLIC_CREDITOR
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
      hours: workLeftMs(site) / 3_600_000,
      coveredPercent: materialsReach(supplied.world, site),
      ...spendCents(supplied.events),
      ...(site.stall === undefined ? {} : { stall: site.stall }),
    } satisfies BuildingBegun,
  };
}

/** What a start tells whoever ordered it. */
export type BuildingBegun = {
  readonly enterpriseId: string;
  readonly placeId: string;
  /** People's time still to go into it. */
  readonly hours: number;
  /** How far the building gets on the material the firm has now. */
  readonly coveredPercent: number;
  readonly townCents: number;
  readonly portCents: number;
  readonly stall?: ConstructionStall;
};

/** What a site's purchases came to, in town and at the port. */
function spendCents(events: readonly WorldEvent[]) {
  let townCents = 0;
  let portCents = 0;
  for (const event of events)
    if (event.type === 'ResidentCommerceCommitted')
      for (const one of event.payload.transactions)
        townCents += one.entries.reduce((sum, { amount }) => sum + Math.max(0, amount), 0);
    else if (event.type === 'PortTradeSettled') portCents += event.payload.total;
  return { townCents, portCents };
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
export function buildingContract(context: FeatureOperationContext): FeatureOperationOutcome {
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
  if (payerId === PUBLIC_CREDITOR && context.agreementId === undefined) {
    // What the officer in charge may order with the town's money: no more than it has, and in
    // advance no more than may leave the treasury today.
    const treasuryCents = Math.max(0, Math.floor(state.world.treasury ?? 0));
    const today = publicMoneyToday(state.world);
    const advanceCents =
      today === undefined ? treasuryCents : Math.max(0, today.capCents - today.paidCents);
    if (price > treasuryCents || advance > advanceCents)
      return refuse(refusal('construction:town-money-short', { treasuryCents, advanceCents }));
  }
  const legs: readonly AgreementLeg[] = [
    ...(advance > 0
      ? [{ kind: 'pay' as const, from: payerId, to: builder, amountCents: advance }]
      : []),
    {
      kind: 'deed',
      from: builder,
      to: payerId,
      text: `在 ${parcelId} 把楼盖好：材料和人工都由「${firm.name}」负责`,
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
