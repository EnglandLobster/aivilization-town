/**
 * The town's shops, let by the same lease as anybody's place: an agreement whose rent falls due by
 * the month and is paid out of the firm's account, and the use right it gives (`renting.ts`). The
 * town asks what such a shop goes for there (`landPrices.ts`), and signs at once.
 *
 * A lease runs for three months at the rent it was signed at. Three days before its end it is written
 * on for three more at what the shop goes for by then, unless the tenant has given it up or owes
 * rent for it: so whoever says nothing keeps their shop, and reads what it will cost before it does.
 * A tenant may leave on any day; what was not yet due is not owed.
 */
import {
  endedEarly,
  proposeAgreement,
  respondToAgreement,
  type Agreement,
  type AgreementEvent,
  type AgreementLeg,
  type AgreementsState,
} from '@aivilization/agreements';
import { refusalCodeOf, refusal } from '@aivilization/sim-core';
import type { ServiceUseRightGrant } from '@aivilization/services';
import { ToolRefusal } from '../arguments';
import {
  agreementSettlementEvent,
  applyWorldEvent,
  enterprisePartyId,
  parseEnterprisePartyId,
  serviceStateOf,
  shopRentCents,
  type ShopfrontTerms,
  type TownDefinition,
  type WorldEvent,
  type WorldProjection,
  TOWN_PARTY,
} from '@aivilization/world';
import { nextAgreementId } from '../agreements/agreementIds';
import { mergeStepEffects } from '../agreements/settlement';
import { envelopes } from '../featureOperations';
import { applyOpenSocietyEffects } from '../state';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import { timeText } from '../units/humanUnits';
import { givenBack } from './renting';

const DAY_MS = 86_400_000;
const MONTH_MS = 30 * DAY_MS;
const MONTHS = 3;
/** So long before its end a lease is written on. */
const NOTICE_MS = 3 * DAY_MS;

type Lease = {
  readonly id: string;
  readonly enterpriseId: string;
  readonly placeId: string;
  readonly placeName: string;
  readonly rentCents: number;
  readonly from: number;
  readonly until: number;
  /** When the next month is due; the months before it were paid when it was signed. */
  readonly nextDueAt: number;
};

const yuan = (cents: number) => `${cents / 100} 元`;
const textOf = ({ placeName, rentCents }: Lease): string =>
  `向镇上租${placeName}做生意：每月 ${yuan(rentCents)}，每 30 天从店里账上付一次；租 3 个月，到期前没退就按当时行情续 3 个月；随时可以退租`;

/** The payments of a lease: the month it begins with, then every one until it ends. */
function legsOf({ enterpriseId, rentCents, from, until, nextDueAt }: Lease): AgreementLeg[] {
  const pay = {
    kind: 'pay' as const,
    from: enterprisePartyId(enterpriseId),
    to: TOWN_PARTY,
    amountCents: rentCents,
  };
  const count = Math.round((until - nextDueAt) / MONTH_MS);
  return [
    ...(nextDueAt > from ? [pay] : []),
    ...(count < 1
      ? []
      : [
          {
            ...pay,
            due: nextDueAt,
            ...(count === 1 ? {} : { repeat: { everyMs: MONTH_MS, count } }),
          },
        ]),
  ];
}

/** The lease as the agreement in force it is, and the right it gives; what is paid at once is not here. */
function signed(
  state: AgreementsState,
  definition: TownDefinition,
  lease: Lease,
  at: number,
): { readonly events: readonly AgreementEvent[]; readonly grant: ServiceUseRightGrant } {
  const terms = definition.gen2!.agreements!;
  const rules = {
    maxOpenProposals: Number.MAX_SAFE_INTEGER,
    defaultProposalMs: DAY_MS,
    maxProposalMs: 2 * NOTICE_MS,
    graceMs: terms.defaultGraceHours * 3_600_000,
    remedies: terms.remedies,
  };
  const party = enterprisePartyId(lease.enterpriseId);
  const legs = legsOf(lease);
  const fail = (reason: Parameters<typeof refusalCodeOf>[0]): never => {
    throw new Error(`town-lease:${lease.placeId}:${refusalCodeOf(reason)}`);
  };
  const proposed = proposeAgreement({
    state,
    rules,
    id: lease.id,
    at,
    proposerId: TOWN_PARTY,
    counterpartyIds: [party],
    templateId: 'rent',
    text: textOf(lease),
    legs,
  });
  if (!proposed.ok) return fail(proposed.reason);
  const accepted = respondToAgreement({
    state: {
      ...state,
      agreements: { ...state.agreements, [lease.id]: proposed.agreement },
    },
    rules,
    agreementId: lease.id,
    actorId: party,
    accept: true,
    at,
  });
  if (!accepted.ok) return fail(accepted.reason);
  return {
    events: [...proposed.events, ...accepted.events],
    grant: {
      grantId: `let:${lease.id}`,
      agreementId: lease.id,
      asset: { kind: 'space', id: lease.placeId },
      customerId: party,
      providerId: TOWN_PARTY,
      from: lease.from,
      to: lease.until,
      priceCents: legs.reduce(
        (sum, leg) => (leg.kind === 'pay' ? sum + leg.amountCents * (leg.repeat?.count ?? 1) : sum),
        0,
      ),
      grantedAt: at,
      status: 'active',
      locationId: lease.placeId,
    },
  };
}

type Input = {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly requestId: string;
};

/** A firm takes a shop of the town's: the first month paid now, the use of it from now on. */
export function townShopLet(
  input: Input & {
    readonly enterpriseId: string;
    readonly shop: ShopfrontTerms & { readonly rentCents: number };
  },
): OpenSocietyEffects {
  const { state, manifest, requestId, enterpriseId, shop } = input;
  const { world, agreements } = state;
  if (agreements === undefined || manifest.townDefinition === undefined)
    throw new Error('town-lease-without-agreements');
  const { now } = world.clock;
  const { events, grant } = signed(
    agreements,
    manifest.townDefinition,
    {
      id: nextAgreementId(agreements),
      enterpriseId,
      placeId: shop.placeId,
      placeName: nameOf(world, shop.placeId),
      rentCents: shop.rentCents,
      from: now,
      until: now + MONTHS * MONTH_MS,
      nextDueAt: now + MONTH_MS,
    },
    now,
  );
  // What a firm that was here before had, and let on to its guests, is over.
  const stale = Object.values(serviceStateOf(world).useRights).filter(
    ({ status, locationId, to }) => status === 'active' && locationId === shop.placeId && to > now,
  );
  const over = stale.flatMap(({ agreementId }) =>
    agreements.agreements[agreementId]?.status === 'accepted'
      ? endedEarly(agreements, {
          agreementId,
          at: now,
          by: 'party-gone',
          graceMs: manifest.townDefinition!.gen2!.agreements!.defaultGraceHours * 3_600_000,
        })
      : [],
  );
  const facts = envelopes(input, [
    ...stale.map(({ grantId }) => ({
      type: 'ServiceUseRightExpired',
      payload: { grantId, at: now },
    })),
    { type: 'ServiceUseRightGranted', payload: { grant } },
  ]);
  const paid = agreementSettlementEvent({
    projection: world,
    ref: grant.agreementId,
    reason: 'agreement-leg',
    transfers: [{ from: grant.customerId, amount: shop.rentCents }],
    requestId: `${requestId}:first-month`,
    simulationId: manifest.simulationId,
    nextSequence: state.worldSequence + facts.length + 1,
  });
  if (!paid.accepted)
    throw new ToolRefusal(
      refusal('shop-rent-short', {
        rentCents: shop.rentCents,
        availableCents: world.enterprises[enterpriseId]?.balance ?? 0,
      }),
    );
  return { worldEvents: [...facts, paid.event], agreementEvents: [...over, ...events] };
}

const nameOf = (world: WorldProjection, placeId: string) =>
  world.locations[placeId]?.name ?? placeId;

/** A lease of the town's shop in force, with its firm and place. */
export type TownShopLease = {
  readonly agreement: Agreement;
  readonly right: ServiceUseRightGrant;
  readonly enterpriseId: string;
  readonly placeId: string;
};
export function townShopLeases(state: OpenSocietyState): readonly TownShopLease[] {
  const { agreements = {} } = state.agreements ?? {};
  return Object.values(serviceStateOf(state.world).useRights).flatMap((right) => {
    const enterpriseId = parseEnterprisePartyId(right.customerId);
    const agreement = agreements[right.agreementId];
    return right.status === 'active' &&
      right.providerId === TOWN_PARTY &&
      enterpriseId !== undefined &&
      right.locationId !== undefined &&
      agreement?.status === 'accepted'
      ? [{ agreement, right, enterpriseId, placeId: right.locationId }]
      : [];
  });
}

/** Whether rent for it was not paid within its grace and is still owed. */
export const owesRent = (state: OpenSocietyState, agreementId: string): boolean =>
  Object.values(state.agreements?.obligations ?? {}).some(
    ({ source, status }) =>
      source.kind === 'agreement' && source.id === agreementId && status === 'defaulted',
  );

/** What a town's shop goes for a month now; undefined: it is none of those the town lets. */
export function shopRentNow(
  world: WorldProjection,
  definition: TownDefinition | undefined,
  placeId: string,
): number | undefined {
  const shop = definition?.w1?.land.shopfronts?.find((one) => one.placeId === placeId);
  return shop === undefined ? undefined : shopRentCents(world, shop);
}

/** The leases that end within days and go on: written now, at what the shop goes for now. */
export function townLeasesWrittenOn(input: Input): OpenSocietyEffects | undefined {
  const { state, manifest } = input;
  const definition = manifest.townDefinition;
  if (definition?.gen2?.agreements === undefined) return undefined;
  const { now } = state.world.clock;
  const leases = townShopLeases(state);
  const last = new Map<string, number>();
  for (const { placeId, right } of leases)
    last.set(placeId, Math.max(last.get(placeId) ?? 0, right.to));
  let running = state;
  let effects: OpenSocietyEffects | undefined;
  for (const { agreement, right, enterpriseId, placeId } of leases) {
    if (right.to <= now || right.to - now > NOTICE_MS || right.to < last.get(placeId)!) continue;
    const firm = state.world.enterprises[enterpriseId];
    const rentCents = shopRentNow(state.world, definition, placeId);
    if (firm?.status !== 'active' || firm.placeId !== placeId || rentCents === undefined) continue;
    if (owesRent(state, agreement.id)) continue;
    const { events, grant } = signed(
      running.agreements!,
      definition,
      {
        id: nextAgreementId(running.agreements!),
        enterpriseId,
        placeId,
        placeName: nameOf(state.world, placeId),
        rentCents,
        from: right.to,
        until: right.to + MONTHS * MONTH_MS,
        nextDueAt: right.to,
      },
      now,
    );
    const step: OpenSocietyEffects = {
      worldEvents: envelopes(
        { ...input, state: running, requestId: `${input.requestId}:${placeId}` },
        [{ type: 'ServiceUseRightGranted', payload: { grant } }],
      ),
      agreementEvents: events,
    };
    effects = mergeStepEffects(effects ?? {}, step);
    running = applyOpenSocietyEffects(running, step);
  }
  return effects;
}

/** A firm gives its shop back: it is out of it now, and owes what had fallen due and no more. */
export function townShopGivenBack(
  input: Input & { readonly enterpriseId: string; readonly placeId?: string },
): OpenSocietyEffects | undefined {
  const { state, enterpriseId, placeId } = input;
  const { now } = state.world.clock;
  let running = state;
  let effects: OpenSocietyEffects | undefined;
  const leases = townShopLeases(state).filter(
    (one) =>
      one.enterpriseId === enterpriseId && (placeId === undefined || one.placeId === placeId),
  );
  // The one that follows first: without it the firm is out when the one in force ends.
  for (const { agreement } of [...leases].sort((a, b) => b.right.from - a.right.from)) {
    const step: OpenSocietyEffects = {
      worldEvents: givenBack(
        { ...input, state: running, requestId: `${input.requestId}:${agreement.id}` },
        agreement.id,
      ),
      agreementEvents: endedEarly(running.agreements!, {
        agreementId: agreement.id,
        at: now,
        by: 'agreed',
        graceMs: 0,
      }),
    };
    effects = mergeStepEffects(effects ?? {}, step);
    running = applyOpenSocietyEffects(running, step);
  }
  return effects;
}

/** The leases a town opens with, signed on their own days before it, at what the shops go for. */
export function openingTownLeases(
  world: WorldProjection,
  definition: TownDefinition | undefined,
  state: AgreementsState,
): readonly { readonly events: readonly AgreementEvent[]; readonly grant: ServiceUseRightGrant }[] {
  if (definition?.gen2?.agreements === undefined) return [];
  return (definition.gen2.tenure?.townLeases ?? []).map(
    ({ enterpriseId, placeId, firstDueAt, until }) =>
      signed(
        state,
        definition,
        {
          id: `g2-tl-${enterpriseId}`,
          enterpriseId,
          placeId,
          placeName: nameOf(world, placeId),
          rentCents: shopRentNow(world, definition, placeId)!,
          from: 0,
          until,
          nextDueAt: firstDueAt,
        },
        0,
      ),
  );
}

/** The use of their shops, as the world has it when the town opens. */
export function foundTownLeases(
  world: WorldProjection,
  definition: TownDefinition,
  state: AgreementsState,
): WorldProjection {
  return openingTownLeases(world, definition, state).reduce(
    (next, { grant }, index) =>
      applyWorldEvent(next, {
        id: `seed-town-lease:${grant.locationId}`,
        simulationId: 'manifest-seed',
        type: 'ServiceUseRightGranted',
        sequence: index + 1,
        occurredAt: next.clock.now,
        payload: { grant },
      } as unknown as WorldEvent),
    world,
  );
}

/** What a firm's shop costs and until when, in a line for whoever runs it; none it has of the town. */
export function shopRentLine(state: OpenSocietyState, enterpriseId: string): string | undefined {
  const leases = townShopLeases(state).filter((one) => one.enterpriseId === enterpriseId);
  const [first] = [...leases].sort((a, b) => a.right.from - b.right.from);
  if (first === undefined) return undefined;
  const { world, agreements } = state;
  const day = (at: number) => timeText(at, DAY_MS);
  const rents = Object.values(agreements!.obligations)
    .filter(
      ({ source, status }) =>
        status === 'open' && leases.some(({ agreement }) => agreement.id === source.id),
    )
    .sort((a, b) => a.dueAt - b.dueAt);
  const pays = first.agreement.legs.find((leg) => leg.kind === 'pay');
  const rentCents = pays?.kind === 'pay' ? pays.amountCents : 0;
  return `铺面：${world.enterprises[enterpriseId]?.name}用的${nameOf(world, first.placeId)}（${first.placeId}）是向镇上租的，每月 ${yuan(rentCents)}，每 30 天从店里账上自动付一次，下次 ${day(rents[0]?.dueAt ?? first.right.to)}；租到 ${day(first.right.to)}，不退就按当时行情续 3 个月；约定 ${first.agreement.id}`;
}
