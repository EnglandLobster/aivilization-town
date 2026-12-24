/**
 * Public land grants (W2a base debt `lease:grant-policy-required`, RFC W3 §4 D10).
 *
 * The town grants public land through exactly one of four closed methods and the price always goes
 * to the dedicated land fund:
 *
 * - `judicial-auction`: a public descending ladder from the listed starting price, one step per
 *   listing window, never below the floor; the first acceptance takes it at the current ask;
 * - `listed-floor-price`: a published floor; any offer at or above it takes the parcel at the offer;
 * - `negotiated-lease`: a price the grantee and the competent office both consented to, never
 *   below the published floor;
 * - `homestead-allocation`: a local household's collective allocation of a home plot at the
 *   published small fee (not a market price), still needing the competent office's consent.
 *
 * The method and the prices are published parcel data, never a land-price score the code invents.
 * Pure decisions; no clock, randomness or I/O.
 */
import { roundCents } from '@aivilization/economy';
import { refusal, type RefusalReason } from '@aivilization/sim-core';
import {
  LAND_GRANT_METHODS,
  LAND_GRANT_VERSION,
  LAND_USE_CLASSES,
  assertLandGrant,
  type LandGrant,
  type LandGrantMethod,
  type LandUseClass,
} from '../permits/contracts';

/** One grantable public parcel, as the definition publishes it. */
export type GrantableParcel = {
  readonly parcelId: string;
  readonly areaSqm: number;
  readonly districtId: string;
  readonly use: LandUseClass;
  readonly method: LandGrantMethod;
  /** The published floor; the auction ladder stops here. */
  readonly floorPrice: number;
  /** The auction's starting ask (judicial auction only; defaults to the floor). */
  readonly startingPrice?: number;
  /** When the parcel was listed; the auction ladder counts windows from here. */
  readonly listedAt?: number;
  /** Not to be had until the town has released this many of its reserve lots. */
  readonly reserve?: number;
  /** The use right's term once granted; absent: open-ended. */
  readonly useRightTermMs?: number;
};

export type LandAuctionSettings = {
  readonly stepBps: number;
  readonly listingWindowMs: number;
};

export type LandGrantDecision =
  | { readonly accepted: true; readonly grant: LandGrant }
  | { readonly accepted: false; readonly reason: RefusalReason };

const refuse = (reason: RefusalReason): LandGrantDecision => ({ accepted: false, reason });

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

/** Throws `invalid-grantable-parcel:<detail>`. */
export function assertGrantableParcel(parcel: GrantableParcel): void {
  if (parcel === null || typeof parcel !== 'object' || Array.isArray(parcel))
    throw new Error('invalid-grantable-parcel:shape');
  if (!isName(parcel.parcelId) || !isName(parcel.districtId))
    throw new Error('invalid-grantable-parcel:identity');
  if (!Number.isFinite(parcel.areaSqm) || parcel.areaSqm <= 0)
    throw new Error('invalid-grantable-parcel:area');
  if (!(LAND_USE_CLASSES as readonly string[]).includes(parcel.use))
    throw new Error('invalid-grantable-parcel:use');
  if (!(LAND_GRANT_METHODS as readonly string[]).includes(parcel.method))
    throw new Error('invalid-grantable-parcel:method');
  if (!Number.isFinite(parcel.floorPrice) || parcel.floorPrice <= 0)
    throw new Error('invalid-grantable-parcel:floor');
  if (
    parcel.startingPrice !== undefined &&
    (!Number.isFinite(parcel.startingPrice) || parcel.startingPrice < parcel.floorPrice)
  )
    throw new Error('invalid-grantable-parcel:start');
  if (
    parcel.listedAt !== undefined &&
    (!Number.isSafeInteger(parcel.listedAt) || parcel.listedAt < 0)
  )
    throw new Error('invalid-grantable-parcel:listed-at');
  if (
    parcel.useRightTermMs !== undefined &&
    (!Number.isSafeInteger(parcel.useRightTermMs) || parcel.useRightTermMs <= 0)
  )
    throw new Error('invalid-grantable-parcel:term');
}

/**
 * The auction's current ask at `at`: the start lowered by `stepBps` once per elapsed listing window,
 * never below the floor. Each step is a new public listing, so the ask is a function of time only.
 */
export function landAuctionAsk(
  parcel: GrantableParcel,
  settings: LandAuctionSettings,
  at: number,
): number {
  const start = parcel.startingPrice ?? parcel.floorPrice;
  const listedAt = parcel.listedAt ?? 0;
  if (at < listedAt) return start;
  const steps = Math.floor((at - listedAt) / settings.listingWindowMs);
  let ask = start;
  for (let step = 0; step < steps && ask > parcel.floorPrice; step += 1)
    ask = roundCents((ask * (10_000 - settings.stepBps)) / 10_000);
  return Math.max(parcel.floorPrice, ask);
}

/**
 * Decides one grant. `offer` is what the grantee pays: at least the current ask (auction), at least
 * the floor (listed), or the consented price, never below the floor (negotiated).
 */
export function decideLandGrant(input: {
  readonly grantId: string;
  readonly parcel: GrantableParcel | undefined;
  readonly methods: readonly LandGrantMethod[];
  readonly alreadyGranted: boolean;
  readonly granteeId: string;
  readonly offer: number;
  readonly auction: LandAuctionSettings;
  /** Negotiated lease / homestead allocation: the grantee and a competent office consented. */
  readonly negotiatedConsent?: boolean;
  readonly at: number;
}): LandGrantDecision {
  const { parcel } = input;
  if (parcel === undefined) return refuse(refusal('land-grant:unknown-parcel'));
  if (!input.methods.includes(parcel.method))
    return refuse(refusal('land-grant:method-not-allowed'));
  if (input.alreadyGranted) return refuse(refusal('land-grant:already-granted'));
  if (!isName(input.grantId)) return refuse('land-grant:grantId');
  if (!isName(input.granteeId)) return refuse('land-grant:grantee');
  if (!Number.isFinite(input.offer) || input.offer <= 0) return refuse('land-grant:offer');
  let price: number;
  switch (parcel.method) {
    case 'judicial-auction': {
      if (input.at < (parcel.listedAt ?? 0)) return refuse(refusal('land-grant:not-listed-yet'));
      const ask = landAuctionAsk(parcel, input.auction, input.at);
      // The ask is named in 元, as the grantee writes an offer.
      if (input.offer < ask) return refuse(refusal('land-grant:below-ask', { askCents: ask }));
      price = ask;
      break;
    }
    case 'listed-floor-price':
      if (input.offer + 1e-9 < parcel.floorPrice)
        return refuse(refusal('land-grant:below-ask', { askCents: parcel.floorPrice }));
      price = roundCents(input.offer);
      break;
    case 'negotiated-lease':
      if (input.negotiatedConsent !== true) return refuse('land-grant:negotiation-not-agreed');
      if (input.offer + 1e-9 < parcel.floorPrice)
        return refuse(refusal('land-grant:below-ask', { askCents: parcel.floorPrice }));
      price = roundCents(input.offer);
      break;
    case 'homestead-allocation':
      if (input.negotiatedConsent !== true) return refuse('land-grant:allocation-not-agreed');
      if (input.offer + 1e-9 < parcel.floorPrice)
        return refuse(refusal('land-grant:below-ask', { askCents: parcel.floorPrice }));
      // Collective allocation charges the published small fee, never a negotiated premium.
      price = roundCents(parcel.floorPrice);
      break;
  }
  const grant: LandGrant = {
    version: LAND_GRANT_VERSION,
    grantId: input.grantId,
    parcelId: parcel.parcelId,
    method: parcel.method,
    granteeId: input.granteeId,
    price,
    toLandFund: true,
    grantedAt: input.at,
  };
  assertLandGrant(grant);
  return { accepted: true, grant };
}
