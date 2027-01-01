/**
 * `place.rent`: the right to use somebody's place, or some of a home's beds, over a period. Either
 * of the two may offer it, whoever has the place to let or whoever wants it: it is the same lease.
 * The other one agrees through the consent gate of `agreements-v1`; the rent is a payment in the same
 * agreement, to whoever holds the place: a resident, their firm, or the town, whose places the mayor
 * lets and whose rent goes to the treasury. Breach and disputes stay with agreements and cases.
 *
 * A deposit is two more payments of the same agreement: to the holder when it is signed, and back to
 * the tenant when the lease is over. `place.give_back` ends a lease before its time; what of the
 * deposit goes back is in what both sign, and where they do not agree a judge says.
 */
import {
  agreementPassed,
  depositsHeld,
  endedEarly,
  type AgreementLeg,
} from '@aivilization/agreements';
import { refusal, type RefusalReason } from '@aivilization/sim-core';
import {
  conflictingUseRight,
  isLetByNumber,
  type ServiceAssetRef,
  type ServiceUseRightGrant,
} from '@aivilization/services';
import {
  BUILDERS_PARTY,
  builtPlaces,
  enterprisePartyId,
  firmAt,
  firmsOutOfTheirPlace,
  tenancyAt,
  type EnterprisePlacedPayload,
  parseEnterprisePartyId,
  serviceStateOf,
  type WorldEvent,
  TOWN_PARTY,
} from '@aivilization/world';
import { agreementRulesOf, partyIdsFor } from '../agreements/agreementPolicy';
import {
  consentGate,
  envelopes,
  withOffer,
  type FeatureOperationContext,
  type FeatureOperationOutcome,
} from '../featureOperations';
import { applyOpenSocietyEffects } from '../state';
import { residentIdentity } from '../residentIdentity';
import type { OpenSocietyEffects, OpenSocietyState } from '../types';
import { homeBedsOf } from './homeBeds';
import { homesOfYard, holdsTitle, propertyName } from './homeNames';
import { innkeeperOf, ownersOf, wholeLeasesOf } from './holding';
import { END_A_LEASE, RENT_A_PLACE } from './rentingCatalog';
import { tenanciesInForce } from './residencePermit';

const refuse = (reason: RefusalReason): FeatureOperationOutcome => ({ kind: 'refused', reason });
/** What somebody, a firm, the town or a place is called in what is said about a lease. */
function partyName(
  {
    state,
    manifest,
    definition,
  }: Pick<FeatureOperationContext, 'state' | 'manifest' | 'definition'>,
  id: string,
): string {
  if (id === TOWN_PARTY) return '镇上';
  if (id === BUILDERS_PARTY) return '开发商';
  const firm = state.world.enterprises[parseEnterprisePartyId(id) ?? ''];
  if (firm !== undefined) return `「${firm.name}」`;
  if (state.world.agents[id] !== undefined)
    return `${residentIdentity(state, manifest, id)?.displayName ?? id}（${id}）`;
  return state.world.locations[id]?.name ?? propertyName(state.world, definition, id);
}

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** A lease as either side offers it. */
export type RentRequest = {
  /** Who is asked: the landlord by a tenant, a tenant by the landlord. */
  readonly counterpartyId: string;
  /** The account that rents: one of the two, or a firm one of them runs. */
  readonly tenantId: string;
  readonly asset: ServiceAssetRef;
  readonly from: number;
  /** A whole number of periods later: each is paid for at its beginning, and no part of one. */
  readonly to: number;
  readonly everyMs: number;
  /** For each period. */
  readonly price: number;
  readonly beds?: number;
  /** Paid when it is signed, back when the lease is over. */
  readonly deposit?: number;
  readonly note?: string;
};

/** The payments a lease comes to: one for each period, when it begins; for one begun already, at once. */
function rentLegs(
  { from, to, price, everyMs, tenantId, deposit = 0 }: RentRequest,
  holderId: string,
  now: number,
): readonly AgreementLeg[] {
  const kept: readonly AgreementLeg[] =
    deposit === 0
      ? []
      : [
          {
            kind: 'pay',
            from: tenantId,
            to: holderId,
            amountCents: deposit,
            deposit: 'given',
          },
          {
            kind: 'pay',
            from: holderId,
            to: tenantId,
            amountCents: deposit,
            due: to,
            deposit: 'returned',
          },
        ];
  if (price === 0) return kept;
  const pay = { kind: 'pay' as const, from: tenantId, to: holderId, amountCents: price };
  const more = Math.round((to - from) / everyMs) - 1;
  return [
    from > now ? { ...pay, due: from, orAtSigning: true } : pay,
    ...(more < 1
      ? []
      : [
          {
            ...pay,
            due: from + everyMs,
            ...(more === 1 ? {} : { repeat: { everyMs, count: more } }),
          },
        ]),
    ...kept,
  ];
}

export function rentPlace(asked: FeatureOperationContext): FeatureOperationOutcome {
  const context = withOffer(asked);
  const request = context.payload as RentRequest;
  const { counterpartyId, tenantId, asset, from, to, price, everyMs, beds, deposit } = request;
  const world = context.state.world;
  const now = world.clock.now;
  if (world.agents[counterpartyId] === undefined && counterpartyId !== BUILDERS_PARTY)
    return refuse('rent:unknown-party');
  if (context.actorId === counterpartyId) return refuse(refusal('with-yourself'));
  const { state, definition } = context;
  const rentsFor = (personId: string) => partyIdsFor(state, personId).includes(tenantId);
  if (!rentsFor(context.actorId) && !rentsFor(counterpartyId) && tenantId !== counterpartyId)
    return refuse('rent:tenant');
  const byTenant = rentsFor(context.actorId);
  const landlordId = byTenant ? counterpartyId : context.actorId;
  if (asset === undefined || !['space', 'property'].includes(asset.kind) || !asset.id)
    return refuse('rent:asset');
  if (!isTime(from) || !isTime(to) || to <= from) return refuse('rent:window');
  if (!isTime(price) || (deposit !== undefined && !isTime(deposit))) return refuse('rent:price');
  if (!isTime(everyMs) || everyMs === 0 || (to - from) % everyMs !== 0)
    return refuse('rent:period');
  if (to <= now) return refuse(refusal('service:use-right-window-past'));
  const called = (partyId: string) => partyName(context, partyId);
  const innkeeper = beds === undefined ? undefined : innkeeperOf(world, asset.id);
  const letters =
    innkeeper === undefined
      ? ownersOf(world, definition, context.policies.shopfronts ?? [], asset)
      : [innkeeper];
  const [first] = letters;
  if (first === undefined) return refuse(refusal('rent:not-to-let', { place: called(asset.id) }));
  const letter = letters.find(({ personId }) => personId === landlordId);
  const { holderId, locationId } = letter ?? first;
  const isHome = locationId !== undefined && world.locations[locationId]?.kind === 'residence';
  const wanted = { asset, from, to, ...(beds === undefined ? {} : { capacityUnits: beds }) };
  // Why it cannot be had comes before whom to ask for it.
  const let_ = Object.values(serviceStateOf(world).useRights);
  const taken = conflictingUseRight(
    // A place is the same place by whichever name it is let.
    locationId !== undefined
      ? let_
          .filter((right) => right.locationId === locationId)
          .map((right) => ({ ...right, asset }))
      : let_,
    { ...wanted, providerId: holderId },
  );
  if (taken !== undefined)
    return refuse(
      innkeeperOf(world, asset.id)?.holderId === taken.customerId
        ? refusal('rent:by-the-bed', { place: called(asset.id) })
        : refusal('service:already-let', {
            until: taken.to,
            beds: taken.capacityUnits ?? 0,
            tenant: called(taken.customerId),
          }),
    );
  if (letter === undefined)
    return refuse(
      refusal('rent:held-by', {
        holders: [...new Set(letters.map((one) => called(one.holderId)))],
        signs: first.personId === first.holderId ? null : called(first.personId),
        byYou: !byTenant,
      }),
    );
  const legs = rentLegs(request, holderId, now);

  const gate = consentGate(
    context,
    RENT_A_PLACE,
    counterpartyId,
    {
      tenantId,
      counterpartyId,
      asset,
      from,
      to,
      price,
      everyMs,
      ...(beds === undefined ? {} : { beds }),
      ...(deposit === undefined ? {} : { deposit }),
    },
    legs,
  );
  if (!gate.ready) return gate.outcome;

  if (beds !== undefined) {
    if (!isHome) return refuse(refusal('service:not-let-by-bed'));
    if (!Number.isSafeInteger(beds) || beds < 1)
      return refuse(refusal('service:beds-whole-number'));
  }
  if (isHome) {
    // Beds of a yard are for all its homes: one family cannot let the others' with its own.
    const others = homesOfYard(world, context.definition, locationId).filter(
      ({ record }) => !holdsTitle(world, record, landlordId),
    );
    if (beds === undefined && others.length > 0)
      return refuse(
        refusal('rent:yard-is-shared', {
          homes: others.length + 1,
          free: homeBedsOf(context.state, context.definition).free(locationId, wanted, tenantId),
        }),
      );
    // The whole of a home with a shop in it is worth renting without a bed.
    const needed =
      beds ?? (world.locations[locationId]!.activityAffinities.includes('work') ? 0 : 1);
    const free = homeBedsOf(context.state, context.definition).free(locationId, wanted, tenantId);
    if (free < needed) return refuse(refusal('service:beds-short', { free, wanted: needed }));
  }
  const agreementId = context.agreementId ?? 'trial';
  const grant: ServiceUseRightGrant = {
    grantId: `let:${agreementId === 'trial' ? context.requestId : agreementId}`,
    agreementId,
    customerId: tenantId,
    providerId: holderId,
    ...wanted,
    priceCents: legs.reduce(
      (sum, leg) =>
        leg.kind === 'pay' && leg.deposit === undefined
          ? sum + leg.amountCents * (leg.repeat?.count ?? 1)
          : sum,
      0,
    ),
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

/** A lease in force between two people, whichever of them has the place. */
export function leasesBetween(
  state: OpenSocietyState,
  a: string,
  b: string,
): readonly {
  readonly leaseId: string;
  readonly placeId?: string;
  readonly depositCents: number;
}[] {
  const agreements = state.agreements;
  if (agreements === undefined) return [];
  const rights = Object.values(serviceStateOf(state.world).useRights);
  return [a, b]
    .flatMap((personId) =>
      partyIdsFor(state, personId).flatMap((tenantId) =>
        tenanciesInForce(state, tenantId).filter(
          ({ landlordId, holderId }) =>
            landlordId === (personId === a ? b : a) &&
            // A firm gives the town's shop back by itself (`townLeases.ts`).
            !(holderId === TOWN_PARTY && parseEnterprisePartyId(tenantId) !== undefined),
        ),
      ),
    )
    .map(({ agreementId }) => {
      const placeId = rights.find((right) => right.agreementId === agreementId)?.locationId;
      return {
        leaseId: agreementId,
        ...(placeId === undefined ? {} : { placeId }),
        depositCents: depositsHeld(agreements, agreementId).reduce(
          (sum, { content }) => sum + content.amountCents,
          0,
        ),
      };
    });
}

/** The place, or the beds, a lease that is over gave the use of. */
export function givenBack(
  context: Pick<FeatureOperationContext, 'state' | 'manifest' | 'requestId'>,
  leaseId: string,
): readonly WorldEvent[] {
  const { state, requestId } = context;
  const at = state.world.clock.now;
  const right = Object.values(serviceStateOf(state.world).useRights).find(
    (one) => one.agreementId === leaseId && one.status === 'active',
  );
  if (right === undefined) return [];
  const over = envelopes(context, [
    { type: 'ServiceUseRightExpired', payload: { grantId: right.grantId, at } },
  ]);
  const without = applyOpenSocietyEffects(state, { worldEvents: over });
  // In the town's own shop no title says whose it is now: whoever trades there without a lease is out.
  const placeId = right.locationId;
  const firm =
    placeId === undefined || isLetByNumber(right) ? undefined : firmAt(state.world, placeId);
  const isLeft =
    firm !== undefined &&
    builtPlaces(state.world).every(({ locationId }) => locationId !== placeId) &&
    tenancyAt(without.world, placeId!, at) === undefined;
  const out: readonly EnterprisePlacedPayload[] = [
    ...firmsOutOfTheirPlace(without.world, at),
    ...(isLeft ? [{ enterpriseId: firm.enterpriseId, because: 'lease-ended' as const, at }] : []),
  ];
  // Out of the building it rented, a firm is out of its place too.
  return [
    ...over,
    ...envelopes(
      { ...context, state: without, requestId: `${requestId}:out` },
      out.map((payload) => ({ type: 'EnterprisePlaced', payload })),
    ),
  ];
}

/**
 * A firm goes on with somebody else in charge: the shop its head had rented for it in their own name
 * is the firm's to rent from then on, on the terms it had, and the landlord stays who they are. A
 * lease in the firm's own name changes nothing.
 */
export function leasesWithFirm(
  { state, requestId, manifest }: Pick<FeatureOperationContext, 'state' | 'manifest' | 'requestId'>,
  { enterpriseId, leftBy }: { readonly enterpriseId: string; readonly leftBy: string },
): OpenSocietyEffects {
  const { world, agreements } = state;
  const at = world.clock.now;
  const placeId = world.enterprises[enterpriseId]?.placeId;
  if (placeId === undefined || agreements === undefined) return {};
  const toId = enterprisePartyId(enterpriseId);
  const theirs = wholeLeasesOf(world, placeId, at).filter(
    ({ customerId, agreementId }) =>
      customerId === leftBy && agreements.agreements[agreementId]?.status === 'accepted',
  );
  if (theirs.length === 0) return {};
  return {
    worldEvents: envelopes(
      { state, manifest, requestId: `${requestId}:lease` },
      theirs.map(({ grantId }) => ({
        type: 'ServiceUseRightPassed',
        payload: { grantId, toId, at },
      })),
    ),
    agreementEvents: theirs.flatMap(({ agreementId }) =>
      agreementPassed(agreements, { agreementId, leaving: (id) => id === leftBy, toId, at }),
    ),
  };
}

/** What both sign when a lease ends early. */
export type EndLeaseRequest = {
  readonly counterpartyId: string;
  readonly leaseId: string;
  /** How much of the deposit goes back to the tenant. */
  readonly deposit: number;
  readonly note?: string;
};

export function endLease(asked: FeatureOperationContext): FeatureOperationOutcome {
  const context = withOffer(asked);
  const { counterpartyId, leaseId, deposit } = context.payload as EndLeaseRequest;
  const { state, definition, policies } = context;
  const lease = leasesBetween(state, context.actorId, counterpartyId).find(
    (one) => one.leaseId === leaseId,
  );
  if (state.agreements === undefined || lease === undefined)
    return refuse(refusal('rent:no-lease-between-you'));
  if (!isTime(deposit) || deposit > lease.depositCents)
    return refuse(refusal('rent:deposit-above-held', { heldCents: lease.depositCents }));
  const [held] = depositsHeld(state.agreements, leaseId);
  const gate = consentGate(
    context,
    END_A_LEASE,
    counterpartyId,
    { counterpartyId, leaseId, deposit },
    held === undefined || deposit === 0
      ? []
      : [
          {
            kind: 'pay',
            from: held.debtorId,
            to: held.creditorId,
            amountCents: deposit,
            deposit: 'returned',
          },
        ],
  );
  if (!gate.ready) return gate.outcome;
  const at = state.world.clock.now;
  const back = givenBack(context, leaseId);
  return {
    kind: 'commit',
    capability: 'feature.end-lease',
    effects: {
      ...(back.length === 0 ? {} : { worldEvents: back }),
      agreementEvents: endedEarly(state.agreements, {
        agreementId: leaseId,
        at,
        by: 'agreed',
        graceMs: agreementRulesOf(definition, policies).graceMs,
      }),
    },
    data: { ended: leaseId },
  };
}
