/**
 * Public land grants at the world boundary (W2a base debt `lease:grant-policy-required`, RFC W3
 * §4 D10, invariant 2).
 *
 * The grant, the price paid into the dedicated land fund and the grantee's registered use right are
 * one commit. The method is the definition's; the price is the town's share of what the ground
 * goes for (`landPrices.ts`). The land fund is a domestic account inside the money supply, so the grant moves an
 * existing balance and mints nothing.
 */
import { refusal } from '@aivilization/sim-core';
import {
  decideLandGrant,
  decidePropertyRegistration,
  newPropertyRecord,
  parcelRightHolder,
  type GrantableParcel,
  type ParcelOnOffer,
} from '@aivilization/premises';
import { TOWN_PARTY } from '../goodsAccounts';
import type { WorldProjection } from '../projection';
import type { LandGrantTerms } from '../w3Terms';
import { readTownRule } from '../townRules';
import { landCents, landPricesOf, landUseOf, spotOfParcel, townAsks } from '../landPrices';
import { landFundAccount, w3PropertyStateOf } from '../w3PropertyApplierState';
import {
  balancedTransaction,
  propertyPartyAccount,
  propertyPartyBalance,
  propertyRegistryOf,
  w3Accepted,
  w3Refused,
  type W3PropertyHandlerResult,
} from './property';

export const DEFAULT_LAND_FUND_ID = 'land-fund';
const DEFAULT_AUCTION_STEP_BPS = 1_000;
const DEFAULT_LISTING_WINDOW_MS = 24 * 60 * 60 * 1_000;

export function landFundIdOf(terms: LandGrantTerms): string {
  return terms.landFundAccountId ?? DEFAULT_LAND_FUND_ID;
}

/** What the town asks for a parcel now. */
export function pricedParcel(
  w: WorldProjection,
  { askBps, startBps, ...parcel }: ParcelOnOffer,
): GrantableParcel {
  const prices = landPricesOf(w);
  const spot = spotOfParcel(w, parcel.parcelId);
  if (prices === undefined || spot === undefined)
    throw new Error(`parcel-off-the-map:${parcel.parcelId}`);
  const going = landCents(prices, spot, landUseOf(parcel.use), parcel.areaSqm) * townAsks(w);
  const asked = (bps: number) => Math.max(1_000, Math.round((going * bps) / 1e7) * 1_000);
  return {
    ...parcel,
    floorPrice: asked(askBps),
    ...(startBps === undefined ? {} : { startingPrice: asked(startBps) }),
  };
}

/**
 * The parcels the town has on its list: all but the reserve lots the mayor has not released and
 * those it builds on itself.
 */
export function listedParcels(
  projection: WorldProjection,
  terms: LandGrantTerms,
): readonly GrantableParcel[] {
  const registry = propertyRegistryOf(projection);
  const released = Number(readTownRule(projection, 'land.releasedLots') ?? 0);
  return (terms.parcels ?? [])
    .filter(
      ({ parcelId, reserve }) =>
        (reserve === undefined || reserve <= released) &&
        !(['use-right', 'building-title'] as const).some(
          (right) => parcelRightHolder(registry, parcelId, right) === TOWN_PARTY,
        ),
    )
    .map((parcel) => pricedParcel(projection, parcel));
}

export function landAuctionSettings(terms: LandGrantTerms) {
  return {
    stepBps: terms.auctionStepBps ?? DEFAULT_AUCTION_STEP_BPS,
    listingWindowMs: terms.listingWindowMs ?? DEFAULT_LISTING_WINDOW_MS,
  };
}

/** One grant: price into the land fund, the use right registered to the grantee. */
export function handleLandGrant(input: {
  readonly projection: WorldProjection;
  readonly terms: LandGrantTerms;
  readonly grantId: string;
  readonly parcelId: string;
  readonly granteeId: string;
  readonly offer: number;
  readonly negotiatedConsent?: boolean;
  readonly at: number;
}): W3PropertyHandlerResult {
  const { projection, terms } = input;
  const parcel = listedParcels(projection, terms).find(
    (entry) => entry.parcelId === input.parcelId,
  );
  const balance = propertyPartyBalance(projection, input.granteeId);
  if (balance === undefined) return w3Refused(refusal('land-grant:unknown-grantee'));
  if (parcel?.method === 'homestead-allocation' && projection.agents[input.granteeId] === undefined)
    return w3Refused(refusal('land-grant:homestead-local-household-only'));
  const decision = decideLandGrant({
    grantId: input.grantId,
    parcel,
    methods: terms.methods,
    alreadyGranted: w3PropertyStateOf(projection).landGrants?.[input.parcelId] !== undefined,
    granteeId: input.granteeId,
    offer: input.offer,
    auction: landAuctionSettings(terms),
    ...(input.negotiatedConsent === undefined
      ? {}
      : { negotiatedConsent: input.negotiatedConsent }),
    at: input.at,
  });
  if (!decision.accepted) return w3Refused(decision.reason);
  const grant = decision.grant;
  if (balance + 1e-9 < grant.price) return w3Refused(refusal('land-grant:grantee-cannot-pay'));
  const fundId = landFundIdOf(terms);
  const record = newPropertyRecord({
    parcelId: grant.parcelId,
    rightKind: 'use-right',
    holderId: input.granteeId,
    at: input.at,
    ...(parcel?.useRightTermMs === undefined ? {} : { remainingTermMs: parcel.useRightTermMs }),
  });
  const registration = decidePropertyRegistration({
    state: propertyRegistryOf(projection),
    record,
  });
  if (!registration.accepted) return w3Refused(registration.reason);
  const transaction = balancedTransaction(input.grantId, `land-grant:${grant.method}`, [
    { account: propertyPartyAccount(projection, input.granteeId), amount: -grant.price },
    { account: landFundAccount(fundId), amount: grant.price },
  ]);
  if (transaction === undefined) return w3Refused('land-grant:price');
  return w3Accepted(
    [
      {
        type: 'LandGranted',
        payload: { grant, transaction, parcel: parcel!, landFundAccountId: fundId },
      },
      {
        type: 'PropertyRegistered',
        payload: {
          record,
          price: { price: grant.price, at: input.at, factId: grant.grantId },
        },
      },
    ],
    {
      grantId: grant.grantId,
      method: grant.method,
      price: grant.price,
      propertyId: record.propertyId,
    },
  );
}
