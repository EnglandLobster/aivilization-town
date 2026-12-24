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
  agreementParties,
  depositsHeld,
  tenancyEnded,
  type AgreementLeg,
} from '@aivilization/agreements';
import { refusal, type RefusalReason } from '@aivilization/sim-core';
import {
  conflictingUseRight,
  type ServiceAssetRef,
  type ServiceUseRightGrant,
} from '@aivilization/services';
import { enterpriseMayOperate } from '@aivilization/enterprise';
import {
  builtPlaces,
  enterprisePartyId,
  firmsOutOfTheirPlace,
  propertyRegistryOf,
  serviceStateOf,
  vacantShopfronts,
  type WorldEvent,
} from '@aivilization/world';
import { agreementRulesOf, townRepresentativeOf } from '../agreements/agreementPolicy';
import type { FeatureOperation } from '../featureCommandTool';
import {
  consentGate,
  envelopes,
  type FeatureOperationContext,
  type FeatureOperationOutcome,
} from '../featureOperations';
import { applyOpenSocietyEffects } from '../state';
import type { OpenSocietyState } from '../types';
import { homeBedsOf } from './homeBeds';
import { homesOfYard, holdsTitle } from './homeNames';
import { PUBLIC_CREDITOR } from './publicRent';
import { tenanciesInForce } from './residencePermit';

export const RENT_A_PLACE = 'place.rent';
export const END_A_LEASE = 'place.give_back';
export const RENTING_OPERATIONS: readonly FeatureOperation[] = [
  {
    name: RENT_A_PLACE,
    feature: 'service-orders-v1',
    description:
      'Let your place, or some beds of a home, to somebody, or rent theirs; the first rent is paid on acceptance.',
    payload:
      '{"counterpartyId": text, "tenantId": text, "asset": {"kind": "space"|"property", "id": text}, "from": time, "to": time, "price": yuan, "everyMs"?: number, "beds"?: number, "deposit"?: yuan, "note"?: text}',
  },
  {
    name: END_A_LEASE,
    feature: 'service-orders-v1',
    description:
      'End a lease between you and somebody before its time, and settle its deposit; both sign.',
    payload: '{"counterpartyId": text, "leaseId": text, "deposit": yuan, "note"?: text}',
  },
];

const refuse = (reason: RefusalReason): FeatureOperationOutcome => ({ kind: 'refused', reason });
const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Something to let: whose it is, as the account its rent goes to, and where on the map. */
type Holding = { readonly holderId: string; readonly locationId?: string };

/** What somebody may let of an asset: what is theirs, their firm's, or, for the mayor, the town's. */
function holdingOf(
  context: FeatureOperationContext,
  landlordId: string,
  asset: ServiceAssetRef,
): Holding | undefined {
  const { state, definition } = context;
  const { world } = state;
  /** The account behind a holder's name in a register, if this person answers for it. */
  const accountOf = (holderId: string): string | undefined => {
    if (holderId === landlordId) return holderId;
    if (holderId === PUBLIC_CREDITOR)
      return townRepresentativeOf(world) === landlordId ? holderId : undefined;
    const firm = world.enterprises[holderId];
    return firm !== undefined &&
      firm.status === 'active' &&
      (firm.ownerAgentId === landlordId || enterpriseMayOperate(firm, landlordId, 'trade'))
      ? enterprisePartyId(firm.enterpriseId)
      : undefined;
  };
  const places = [
    ...(definition.society.housing.assignment.permit?.homes ?? []),
    ...builtPlaces(world),
  ];
  // One house may be held by several families, each with a title to their part.
  const parcels = new Set([
    asset.id,
    ...places.filter((one) => one.locationId === asset.id).map(({ parcelId }) => parcelId),
  ]);
  const records = propertyRegistryOf(world).records;
  const titles = Object.values(records)
    .filter(
      (record) =>
        record.propertyId === asset.id ||
        (record.rightKind === 'building-title' && parcels.has(record.parcelId)),
    )
    .flatMap((record) => {
      const holderId = accountOf(record.holderId);
      if (holderId === undefined) return [];
      const locationId = places.find((one) => one.parcelId === record.parcelId)?.locationId;
      return [{ holderId, ...(locationId === undefined ? {} : { locationId }) }];
    });
  if (titles[0] !== undefined) return titles[0];
  if (asset.kind !== 'space') return undefined;
  const firm = Object.values(world.enterprises).find(
    (one) => one.status === 'active' && one.placeId === asset.id,
  );
  if (firm !== undefined) {
    const holderId = accountOf(firm.enterpriseId);
    return holderId === undefined ? undefined : { holderId, locationId: asset.id };
  }
  const leases = state.w1?.leases;
  const lease = leases?.leases[leases.currentLeaseByParcel[asset.id] ?? ''];
  if (lease !== undefined) {
    const holderId = accountOf(lease.lesseeId);
    return holderId === undefined ? undefined : { holderId };
  }
  // A shop of the town's that nobody is in and nobody has rented.
  const holderId = accountOf(PUBLIC_CREDITOR);
  return holderId !== undefined &&
    vacantShopfronts(world, context.policies.shopfronts ?? []).some(
      ({ placeId }) => placeId === asset.id,
    )
    ? { holderId, locationId: asset.id }
    : undefined;
}

/** A lease as either side offers it. */
export type RentRequest = {
  /** Who is asked: the landlord by a tenant, a tenant by the landlord. */
  readonly counterpartyId: string;
  readonly tenantId: string;
  readonly asset: ServiceAssetRef;
  readonly from: number;
  readonly to: number;
  /** For the whole time, or each time when there is an `everyMs`. */
  readonly price: number;
  readonly everyMs?: number;
  readonly beds?: number;
  /** Paid when it is signed, back when the lease is over. */
  readonly deposit?: number;
  readonly note?: string;
};

/** The payments a lease comes to: the first when it is signed, the others as its time goes on. */
function rentLegs(
  { from, to, price, everyMs, tenantId, deposit = 0 }: RentRequest,
  holderId: string,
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
  const more = everyMs === undefined ? 0 : Math.ceil((to - from) / everyMs) - 1;
  if (everyMs === undefined || more < 1) return [pay, ...kept];
  const due = from + everyMs;
  return [
    pay,
    { ...pay, due, ...(more === 1 ? {} : { repeat: { everyMs, count: more } }) },
    ...kept,
  ];
}

export function rentPlace(context: FeatureOperationContext): FeatureOperationOutcome {
  const request = context.payload as RentRequest;
  const { counterpartyId, tenantId, asset, from, to, price, everyMs, beds, deposit } = request;
  const world = context.state.world;
  const now = world.clock.now;
  if (world.agents[counterpartyId] === undefined) return refuse('rent:unknown-party');
  if (tenantId !== context.actorId && tenantId !== counterpartyId) return refuse('rent:tenant');
  if (asset === undefined || !['space', 'property'].includes(asset.kind) || !asset.id)
    return refuse('rent:asset');
  if (!isTime(from) || !isTime(to) || to <= from) return refuse('rent:window');
  if (!isTime(price) || (deposit !== undefined && !isTime(deposit))) return refuse('rent:price');
  if (everyMs !== undefined && !(isTime(everyMs) && everyMs > 0)) return refuse('rent:period');
  if (context.actorId === counterpartyId) return refuse(refusal('with-yourself'));
  const landlordId = tenantId === context.actorId ? counterpartyId : context.actorId;
  if (to <= now) return refuse(refusal('service:use-right-window-past'));
  const holding = holdingOf(context, landlordId, asset);
  if (holding === undefined)
    return refuse(
      refusal('rent:not-theirs-to-let', { landlordId, byYou: tenantId !== context.actorId }),
    );
  const { holderId, locationId } = holding;
  const legs = rentLegs(request, holderId);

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
      ...(everyMs === undefined ? {} : { everyMs }),
      ...(beds === undefined ? {} : { beds }),
      ...(deposit === undefined ? {} : { deposit }),
    },
    legs,
  );
  if (!gate.ready) return gate.outcome;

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
    .flatMap((tenantId) => tenanciesInForce(state, tenantId))
    .filter(({ agreementId }) => {
      const parties = agreementParties(agreements.agreements[agreementId]!);
      return parties.includes(a) && parties.includes(b);
    })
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
  // Out of the building it rented, a firm is out of its place too.
  return [
    ...over,
    ...envelopes(
      { ...context, state: without, requestId: `${requestId}:out` },
      firmsOutOfTheirPlace(without.world, at).map((payload) => ({
        type: 'EnterprisePlaced',
        payload,
      })),
    ),
  ];
}

/** What both sign when a lease ends early. */
export type EndLeaseRequest = {
  readonly counterpartyId: string;
  readonly leaseId: string;
  /** How much of the deposit goes back to the tenant. */
  readonly deposit: number;
  readonly note?: string;
};

export function endLease(context: FeatureOperationContext): FeatureOperationOutcome {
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
      agreementEvents: tenancyEnded(state.agreements, {
        agreementId: leaseId,
        at,
        by: 'agreed',
        graceMs: agreementRulesOf(definition, policies).graceMs,
      }),
    },
    data: { ended: leaseId },
  };
}
