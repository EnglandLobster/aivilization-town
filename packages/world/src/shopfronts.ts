/**
 * Where a firm may have its place of business, and what taking one means.
 *
 * - a building a resident put up: whoever holds it, or rents it for as long as the lease runs;
 * - an empty shop of the town's: anybody, on a lease from the town at what such a shop goes for there
 *   (`landPrices.ts`), the first month paid when it is signed. It is a lease like any other: the
 *   agreement and the use right are written where all of them are, by whoever carries this out. The
 *   mayor may let one to somebody in the town's name on terms of their own;
 * - the town's facilities (clinic, schools, offices, utilities, the market) are nobody's shop.
 *
 * Pure reads and plans.
 */
import { isEnterpriseOperational, type EnterpriseState } from '@aivilization/enterprise';
import type { ShopfrontTerms } from '@aivilization/premises';
import { parcelRightHolder } from '@aivilization/premises';
import { isLetByNumber, useRightCoversInstant } from '@aivilization/services';
import { refusal, type RefusalReason } from '@aivilization/sim-core';
import { enterprisePartyId, parseEnterprisePartyId } from './goodsAccounts';
import { propertyRegistryOf } from './handlers/property';
import type { WorldProjection } from './projection';
import { serviceStateOf } from './serviceProjection';
import { builtPlaces, workRoomAt } from './townFacilities';
import { shopRentCents } from './landPrices';

/** Who a firm is when it holds or rents a place: its owner, or the firm itself. */
const isParty = (firm: { readonly enterpriseId: string; readonly ownerAgentId: string }) => {
  const names = new Set([
    String(firm.ownerAgentId),
    firm.enterpriseId,
    enterprisePartyId(firm.enterpriseId),
  ]);
  return (id: string) => names.has(id);
};

/** The leases of a whole place that are not over: a lodger has a bed there, not the place. */
const leasesOfTheWhole = (w: WorldProjection, placeId: string) =>
  Object.values(serviceStateOf(w).useRights).filter(
    (grant) =>
      grant.status === 'active' &&
      grant.locationId === placeId &&
      !isLetByNumber(grant) &&
      // A firm that has closed is out of what it rented.
      w.enterprises[parseEnterprisePartyId(grant.customerId) ?? '']?.status !== 'closed',
  );

/** The one of them in force at an instant. */
export const tenancyAt = (w: WorldProjection, placeId: string, at: number) =>
  leasesOfTheWhole(w, placeId).find((grant) => useRightCoversInstant(grant, at));

/**
 * Whether a firm may be in a place somebody has let it or may let: undefined for the town's own places
 * nobody has rented, which a firm takes on a lease from the town.
 */
export function mayUseBuilding(
  w: WorldProjection,
  firm: { readonly enterpriseId: string; readonly ownerAgentId: string },
  placeId: string,
  at: number,
): boolean | undefined {
  const built = builtPlaces(w).find((one) => one.locationId === placeId);
  const isTheirs = isParty(firm);
  const tenancy = tenancyAt(w, placeId, at);
  if (built === undefined) {
    const lets = leasesOfTheWhole(w, placeId);
    if (lets.some((one) => one.to > at))
      return lets.some((one) => one.to > at && isTheirs(one.customerId));
    // Out of time just now, and in it on nothing else.
    return lets.some((one) => isTheirs(one.customerId)) ? false : undefined;
  }
  if (tenancy !== undefined && isTheirs(tenancy.customerId)) return true;
  // Who lets a shop is out of it; above a shop, a tenant only has the home.
  if (tenancy !== undefined && w.locations[placeId]?.kind !== 'residence') return false;
  const holderId = parcelRightHolder(propertyRegistryOf(w), built.parcelId, 'building-title');
  return holderId !== undefined && isTheirs(holderId);
}

export const firmAt = (w: WorldProjection, placeId: string): EnterpriseState | undefined =>
  Object.values(w.enterprises).find((firm) => firm.status !== 'closed' && firm.placeId === placeId);

/** The town's shops nobody is in and nobody has rented. */
export const vacantShopfronts = (
  w: WorldProjection,
  shopfronts: readonly ShopfrontTerms[],
): readonly ShopfrontTerms[] =>
  shopfronts.filter(
    ({ placeId }) =>
      firmAt(w, placeId) === undefined &&
      leasesOfTheWhole(w, placeId).every(({ to }) => to <= w.clock.now),
  );

export type PlacePlan =
  | { readonly accepted: false; readonly reason: RefusalReason }
  | {
      readonly accepted: true;
      /** The town's shop the firm takes a lease of, and what it goes for a month. */
      readonly shop?: ShopfrontTerms & { readonly rentCents: number };
    };

/** A firm taking a place of business: whether it may, and the lease it signs for it. */
export function planPlace(input: {
  readonly projection: WorldProjection;
  /** The town's shops to let; absent: a town without leases, where any workplace is free to use. */
  readonly shopfronts?: readonly ShopfrontTerms[];
  readonly firm: {
    readonly enterpriseId: string;
    readonly ownerAgentId: string;
    readonly balance: number;
    /** How many it employs or is hiring. */
    readonly hands: number;
  };
  readonly placeId: string;
  readonly at: number;
}): PlacePlan {
  const { projection: w, firm, placeId, at } = input;
  const refuse = (reason: RefusalReason): PlacePlan => ({ accepted: false, reason });
  if (!w.locations[placeId]?.activityAffinities.includes('work'))
    return refuse(refusal('not-a-workplace', { placeId }));
  const theirs = mayUseBuilding(w, firm, placeId, at);
  if (theirs === false) return refuse(refusal('place-not-yours', { placeId }));
  const shopfront = input.shopfronts?.find((one) => one.placeId === placeId);
  if (theirs === undefined && input.shopfronts !== undefined && shopfront === undefined)
    return refuse(refusal('place-is-public', { placeId }));
  const holder = firmAt(w, placeId);
  if (holder !== undefined) return refuse(refusal('place-held-by', { firmName: holder.name }));
  const holds = workRoomAt(w, placeId);
  if (holds !== undefined && firm.hands > holds)
    return refuse(refusal('workplace-too-small', { holds }));
  if (shopfront === undefined || theirs === true) return { accepted: true };
  const rentCents = shopRentCents(w, shopfront);
  return firm.balance < rentCents
    ? refuse(refusal('shop-rent-short', { rentCents, availableCents: firm.balance }))
    : { accepted: true, shop: { ...shopfront, rentCents } };
}

/** A firm settled in a place, or, without one, out of the place it had. */
export type EnterprisePlacedPayload = {
  readonly enterpriseId: string;
  readonly placeId?: string;
  readonly because: 'moved' | 'lease-ended';
  readonly at: number;
};

/** Firms whose lease on somebody's building has run out: they are out of it. */
export function firmsOutOfTheirPlace(
  w: WorldProjection,
  at: number,
): readonly EnterprisePlacedPayload[] {
  return Object.values(w.enterprises)
    .filter(
      (firm) =>
        isEnterpriseOperational(firm) &&
        firm.placeId !== undefined &&
        mayUseBuilding(w, firm, firm.placeId, at) === false,
    )
    .map((firm) => ({ enterpriseId: firm.enterpriseId, because: 'lease-ended', at }));
}
