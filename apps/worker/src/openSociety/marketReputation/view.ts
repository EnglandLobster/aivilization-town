/**
 * Pure read-side objective market reputation & promo feed projection.
 *
 * Redline (owner decision 2026-12-15): ZERO artificial algorithmic scoring, averaging, rating, or
 * ranking of merchants. Every field here is a verbatim fact or exact count from committed state:
 * - `recentSalesCount`: count of non-cancelled/non-refunded orders in the last 7 days.
 * - `reviewCount`, `starCounts`, `starRange`: per-level counts and observed min/max from actual
 *   consumer reviews (`attested-reviews-v1` + legacy `market-street-v1`).
 * - `latestReviews`: up to 2 newest verbatim consumer review excerpts.
 * - `latestPromo`: newest public board post within 48h authored by the seller owner or mentioning
 *   the seller's name/ID.
 * - `hotPromosAndMovers`: newest public board posts (chronological) and highest-volume local
 *   goods (exact `recentSalesCount` desc).
 */
import { canReadSpace } from '@aivilization/information';
import { commerceFreedomStateOf, type WorldCommandPolicies } from '@aivilization/world';
import { cardOfferId } from './commerceFreedomBridge';
import { remainingCardValue } from '@aivilization/commerce';
import { reviewEntries, type ReviewEntry } from '../reviews/reviewAdapters';
import { walkMinutesTo } from '../aiNative/travelFacts';
import { kitchenOf } from '../household/family';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import {
  centsToYuan,
  DAY_MS_DEFAULT,
  formatTownTime,
  placeNameOf,
  residentNameOf,
} from '../aiNative/selfHeal';
import { liveOfferAvailable } from '../aiNative/executors/shared';

export const SEVEN_DAYS_MS = 7 * 86_400_000;
export const FORTY_EIGHT_HOURS_MS = 48 * 3_600_000;

const MAX_REVIEW_EXCERPT_CHARS = 120;
const MAX_PROMO_EXCERPT_CHARS = 140;
const MAX_LATEST_REVIEWS = 2;
const MAX_HOT_PROMOS = 6;
const MAX_TOP_MOVERS = 6;

export type StarLevelCounts = {
  readonly '1': number;
  readonly '2': number;
  readonly '3': number;
  readonly '4': number;
  readonly '5': number;
  readonly unstarred: number;
};

export type ReviewExcerpt = {
  readonly id: string;
  readonly authorId: string;
  readonly authorName: string;
  readonly stars: number | null;
  readonly text: string;
  readonly at: string;
};

export type PromoDigest = {
  readonly postId: string;
  readonly spaceId: string;
  readonly title: string;
  readonly excerpt: string;
  readonly authorId: string;
  readonly authorName: string;
  readonly postedAt: string;
};

export type SellerReputationFacts = {
  readonly recentSalesCount: number;
  readonly reviewCount: number;
  readonly starCounts: StarLevelCounts;
  readonly starRange: { readonly min: number; readonly max: number } | null;
  readonly latestReviews: readonly ReviewExcerpt[];
  readonly latestPromo: PromoDigest | null;
};

export type HotPromoEntry = PromoDigest & {
  readonly sellerId?: string;
  readonly sellerName?: string;
};

export type TopMoverEntry = {
  readonly commodity: string;
  readonly sellerId: string;
  readonly sellerName: string;
  readonly recentSalesCount: number;
  readonly latestUnitPriceYuan: number;
  readonly availableNow: number;
  readonly inStock: boolean;
  readonly offerId?: string;
};

export type HotPromosAndMovers = {
  readonly recentPromos: readonly HotPromoEntry[];
  readonly topMovers: readonly TopMoverEntry[];
};

export type MerchantHighlight = {
  readonly sellerId: string;
  readonly sellerName: string;
  readonly recentSalesCount: number;
  readonly reviewCount: number;
  readonly starCounts: StarLevelCounts;
  readonly starRange: { readonly min: number; readonly max: number } | null;
  readonly latestReviews: readonly ReviewExcerpt[];
  readonly latestPromo: PromoDigest | null;
};

export type SellerReputationIndex = {
  readonly bySellerKey: ReadonlyMap<string, SellerReputationFacts>;
  readonly hotPromosAndMovers: HotPromosAndMovers;
  readonly merchantHighlights: readonly MerchantHighlight[];
};

function excerptOf(raw: string, maxChars: number): string {
  const collapsed = raw.replace(/\s+/gu, ' ').trim();
  if (collapsed.length <= maxChars) return collapsed;
  return `${collapsed.slice(0, Math.max(1, maxChars - 1))}…`;
}

function emptyStars(): StarLevelCounts {
  return { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0, unstarred: 0 };
}

function dayMsOf(_manifest: OpenSocietyManifest, policies?: WorldCommandPolicies): number {
  return policies?.calendar?.dayLengthMs ?? DAY_MS_DEFAULT;
}

type SellerMeta = {
  readonly key: string;
  readonly sellerId: string;
  readonly sellerName: string;
  readonly ownerAgentId: string;
  readonly enterpriseId?: string;
};

function collectActiveSellers(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
): readonly SellerMeta[] {
  const byKey = new Map<string, SellerMeta>();
  for (const ent of Object.values(state.world.enterprises)) {
    if (ent.status !== 'active') continue;
    const key = `enterprise:${ent.enterpriseId}`;
    byKey.set(key, {
      key,
      sellerId: key,
      sellerName: ent.name,
      ownerAgentId: ent.ownerAgentId ?? '',
      enterpriseId: ent.enterpriseId,
    });
  }
  for (const offer of Object.values(state.world.residentCommerce?.offers ?? {})) {
    if (!offer.active) continue;
    if (offer.sellerAccount?.kind === 'enterprise') {
      const entId = offer.sellerAccount.id;
      const key = `enterprise:${entId}`;
      if (!byKey.has(key)) {
        const ent = state.world.enterprises[entId];
        byKey.set(key, {
          key,
          sellerId: key,
          sellerName: ent?.name ?? entId,
          ownerAgentId: ent?.ownerAgentId ?? offer.sellerId,
          enterpriseId: entId,
        });
      }
      continue;
    }
    if (!byKey.has(offer.sellerId)) {
      byKey.set(offer.sellerId, {
        key: offer.sellerId,
        sellerId: offer.sellerId,
        sellerName: residentNameOf(state, offer.sellerId, manifest),
        ownerAgentId: offer.sellerId,
      });
    }
  }
  const freedom = commerceFreedomStateOf(state.world);
  if (freedom !== undefined) {
    for (const venue of Object.values(freedom.venues.venues)) {
      if (!venue.active) continue;
      const payee = freedom.venuePayees[venue.venueId];
      if (payee?.kind === 'enterprise') {
        const key = `enterprise:${payee.id}`;
        if (!byKey.has(key)) {
          const ent = state.world.enterprises[payee.id];
          byKey.set(key, {
            key,
            sellerId: key,
            sellerName: ent?.name ?? payee.id,
            ownerAgentId: ent?.ownerAgentId ?? venue.ownerId,
            enterpriseId: payee.id,
          });
        }
      } else if (!byKey.has(venue.ownerId)) {
        byKey.set(venue.ownerId, {
          key: venue.ownerId,
          sellerId: venue.ownerId,
          sellerName: residentNameOf(state, venue.ownerId, manifest),
          ownerAgentId: venue.ownerId,
        });
      }
    }
  }
  return [...byKey.values()].sort((a, b) => a.key.localeCompare(b.key, 'en'));
}

function summarizeReviews(
  entries: readonly ReviewEntry[],
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  dayMs: number,
): Pick<SellerReputationFacts, 'reviewCount' | 'starCounts' | 'starRange' | 'latestReviews'> {
  const counts = { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0, unstarred: 0 };
  let minStar: number | undefined;
  let maxStar: number | undefined;
  for (const entry of entries) {
    if (entry.stars === undefined) {
      counts.unstarred += 1;
    } else {
      const k = String(entry.stars) as '1' | '2' | '3' | '4' | '5';
      counts[k] += 1;
      if (minStar === undefined || entry.stars < minStar) minStar = entry.stars;
      if (maxStar === undefined || entry.stars > maxStar) maxStar = entry.stars;
    }
  }
  const latestReviews: ReviewExcerpt[] = entries.slice(0, MAX_LATEST_REVIEWS).map((entry) => ({
    id: entry.id,
    authorId: entry.authorId,
    authorName: residentNameOf(state, entry.authorId, manifest),
    stars: entry.stars ?? null,
    text: excerptOf(entry.content, MAX_REVIEW_EXCERPT_CHARS),
    at: formatTownTime(entry.at, dayMs),
  }));
  return {
    reviewCount: entries.length,
    starCounts: counts,
    starRange:
      minStar === undefined || maxStar === undefined ? null : { min: minStar, max: maxStar },
    latestReviews,
  };
}

/**
 * Resolve which seller key an order belongs to (enterprise takes precedence over owner agent ID so
 * two firms owned by one resident stay strictly separated).
 */
function orderSellerKey(order: {
  readonly sellerId: string;
  readonly sellerAccount?: { readonly kind: string; readonly id: string };
}): string {
  return order.sellerAccount?.kind === 'enterprise'
    ? `enterprise:${order.sellerAccount.id}`
    : order.sellerId;
}

/** Build the complete objective seller reputation and promo index for one viewer. */
export function buildSellerReputationIndex(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  viewerId: string,
  policies?: WorldCommandPolicies,
): SellerReputationIndex {
  const now = state.world.clock.now;
  const dayMs = dayMsOf(manifest, policies);
  const salesCutoff = now - SEVEN_DAYS_MS;
  const promoCutoff = now - FORTY_EIGHT_HOURS_MS;

  const sellers = collectActiveSellers(state, manifest);
  const sellerByKey = new Map(sellers.map((s) => [s.key, s]));
  const sellersByOwner = new Map<string, SellerMeta[]>();
  for (const seller of sellers) {
    if (seller.ownerAgentId === '') continue;
    const list = sellersByOwner.get(seller.ownerAgentId) ?? [];
    list.push(seller);
    sellersByOwner.set(seller.ownerAgentId, list);
  }

  // 1. Objective 7-day sales counts from real non-cancelled/non-refunded orders.
  const salesBySeller = new Map<string, number>();
  const movers = new Map<
    string,
    {
      readonly commodity: string;
      readonly sellerId: string;
      readonly sellerName: string;
      count: number;
      latestAt: number;
      latestUnitPriceCents: number;
      offerId?: string;
    }
  >();

  const orders = Object.values(state.world.residentCommerce?.orders ?? {});
  for (const order of orders) {
    if (order.status === 'cancelled' || order.status === 'refunded') continue;
    if (order.at < salesCutoff) continue;
    const key = orderSellerKey(order);
    salesBySeller.set(key, (salesBySeller.get(key) ?? 0) + 1);
    const moverKey = `${key}|${order.commodity}`;
    const existing = movers.get(moverKey);
    const sellerName =
      sellerByKey.get(key)?.sellerName ??
      (order.sellerAccount?.kind === 'enterprise'
        ? (state.world.enterprises[order.sellerAccount.id]?.name ?? order.sellerAccount.id)
        : residentNameOf(state, order.sellerId, manifest));
    const unitPriceCents =
      order.quantity > 0 ? Math.round(order.total / order.quantity) : order.total;
    if (existing === undefined) {
      movers.set(moverKey, {
        commodity: order.commodity,
        sellerId: key,
        sellerName,
        count: 1,
        latestAt: order.at,
        latestUnitPriceCents: unitPriceCents,
        ...(order.offerId === undefined ? {} : { offerId: order.offerId }),
      });
    } else {
      existing.count += 1;
      if (order.at >= existing.latestAt) {
        existing.latestAt = order.at;
        existing.latestUnitPriceCents = unitPriceCents;
        if (order.offerId !== undefined) existing.offerId = order.offerId;
      }
    }
  }

  // Also include custom-venue bookings in 7-day sales counts.
  const freedom = commerceFreedomStateOf(state.world);
  if (freedom !== undefined) {
    for (const [venueId, bookings] of Object.entries(freedom.venues.bookings)) {
      const venue = freedom.venues.venues[venueId];
      if (venue === undefined) continue;
      const payee = freedom.venuePayees[venueId];
      const key = payee?.kind === 'enterprise' ? `enterprise:${payee.id}` : venue.ownerId;
      for (const booking of bookings) {
        if (booking.bookedAt < salesCutoff) continue;
        salesBySeller.set(key, (salesBySeller.get(key) ?? 0) + 1);
      }
    }
  }

  // 2. Real consumer reviews (`attested-reviews-v1` + legacy `market-street-v1`), zero averaging.
  const reviewsBySeller = new Map<string, ReviewEntry[]>();
  const allReviews = reviewEntries(state, viewerId);
  const allOrdersById = state.world.residentCommerce?.orders ?? {};
  for (const entry of allReviews) {
    let targetKeys: string[] = [];
    if (entry.fact.kind === 'order') {
      const ord = allOrdersById[entry.fact.sourceId];
      if (ord !== undefined) {
        targetKeys = [orderSellerKey(ord)];
      }
    }
    if (targetKeys.length === 0) {
      if (sellerByKey.has(entry.subjectId)) {
        targetKeys = [entry.subjectId];
      } else {
        const owned = sellersByOwner.get(entry.subjectId) ?? [];
        if (owned.length === 1) {
          targetKeys = [owned[0]!.key];
        } else {
          targetKeys = owned.map((s) => s.key);
        }
      }
    }
    for (const key of targetKeys) {
      const list = reviewsBySeller.get(key) ?? [];
      list.push(entry);
      reviewsBySeller.set(key, list);
    }
  }

  // 3. Public board posts within the last 48h (pure chronological order, zero keyword gating).
  const readablePublicSpaces = new Set(
    Object.values(state.information.spaces)
      .filter((space) => space.visibility === 'public' && canReadSpace(space, viewerId))
      .map((space) => space.id),
  );
  const recentDocs = Object.values(state.information.documents)
    .filter(
      (doc) =>
        !doc.deleted &&
        // The boards' own guides are not anyone's promotion.
        state.residents[doc.authorId] !== undefined &&
        readablePublicSpaces.has(doc.spaceId) &&
        doc.updatedAt >= promoCutoff,
    )
    .sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id, 'en'));

  const promoBySeller = new Map<string, PromoDigest>();
  const recentPromos: HotPromoEntry[] = [];

  for (const doc of recentDocs) {
    const title = excerptOf(doc.title ?? doc.content, 60);
    const excerpt = excerptOf(doc.content, MAX_PROMO_EXCERPT_CHARS);
    const digest: PromoDigest = {
      postId: doc.id,
      spaceId: doc.spaceId,
      title,
      excerpt,
      authorId: doc.authorId,
      authorName: residentNameOf(state, doc.authorId, manifest),
      postedAt: formatTownTime(doc.updatedAt, dayMs),
    };
    const haystack = `${doc.title ?? ''} ${doc.content}`.toLowerCase();
    // Attribute to author's own firm (preferring exact name/id mention when owning multiple) or
    // to any active enterprise explicitly named in the post.
    const ownedByAuthor = sellersByOwner.get(doc.authorId) ?? [];
    const matchedSellers: SellerMeta[] = [];
    if (ownedByAuthor.length > 0) {
      const mentionedOwned = ownedByAuthor.filter(
        (s) =>
          (s.sellerName !== '' && haystack.includes(s.sellerName.toLowerCase())) ||
          (s.enterpriseId !== undefined && haystack.includes(s.enterpriseId.toLowerCase())),
      );
      if (mentionedOwned.length > 0) {
        matchedSellers.push(...mentionedOwned);
      } else {
        // Default to enterprise first if author owns a single firm alongside personal offers.
        const singleEnterprise = ownedByAuthor.filter((s) => s.enterpriseId !== undefined);
        matchedSellers.push(...(singleEnterprise.length === 1 ? singleEnterprise : ownedByAuthor));
      }
    }
    for (const s of matchedSellers) {
      if (!promoBySeller.has(s.key)) promoBySeller.set(s.key, digest);
    }
    if (recentPromos.length < MAX_HOT_PROMOS) {
      const primarySeller = matchedSellers[0];
      recentPromos.push({
        ...digest,
        ...(primarySeller === undefined
          ? {}
          : {
              sellerId: primarySeller.sellerId,
              sellerName: primarySeller.sellerName,
            }),
      });
    }
  }

  // 4. Assemble per-seller objective reputation facts.
  const bySellerKey = new Map<string, SellerReputationFacts>();
  const allKeys = new Set<string>([
    ...sellers.map((s) => s.key),
    ...salesBySeller.keys(),
    ...reviewsBySeller.keys(),
    ...promoBySeller.keys(),
  ]);
  for (const key of [...allKeys].sort((a, b) => a.localeCompare(b, 'en'))) {
    const revSummary = summarizeReviews(reviewsBySeller.get(key) ?? [], state, manifest, dayMs);
    bySellerKey.set(key, {
      recentSalesCount: salesBySeller.get(key) ?? 0,
      ...revSummary,
      latestPromo: promoBySeller.get(key) ?? null,
    });
  }

  // 5. Top movers strictly sorted by objective 7-day completed order count.
  // Only expose `offerId` when it points to a currently active offer with live available stock
  // so residents never waste calls on sold-out or replaced offers.
  const allOffersList = Object.values(state.world.residentCommerce?.offers ?? {});
  const resolveLiveOfferInfo = (
    sellerKey: string,
    commodity: string,
    preferredOfferId: string | undefined,
  ): { readonly offerId?: string; readonly availableNow: number } => {
    const matching = allOffersList.filter((o) => {
      if (!o.active || o.commodity !== commodity) return false;
      const key =
        o.sellerAccount?.kind === 'enterprise' ? `enterprise:${o.sellerAccount.id}` : o.sellerId;
      return key === sellerKey;
    });
    const availableNow = matching.reduce((sum, o) => sum + liveOfferAvailable(state, o), 0);
    if (preferredOfferId !== undefined) {
      const pref = state.world.residentCommerce?.offers[preferredOfferId];
      if (pref !== undefined && liveOfferAvailable(state, pref) > 0) {
        return { offerId: pref.id, availableNow };
      }
    }
    const fallback = matching
      .filter((o) => liveOfferAvailable(state, o) > 0)
      .sort((a, b) => a.unitPrice - b.unitPrice || a.id.localeCompare(b.id, 'en'))[0];
    return fallback === undefined ? { availableNow } : { offerId: fallback.id, availableNow };
  };
  const topMovers: TopMoverEntry[] = [...movers.values()]
    .sort(
      (a, b) =>
        b.count - a.count ||
        a.commodity.localeCompare(b.commodity, 'zh') ||
        a.sellerId.localeCompare(b.sellerId, 'en'),
    )
    .slice(0, MAX_TOP_MOVERS)
    .map((m) => {
      const { offerId: liveOfferId, availableNow } = resolveLiveOfferInfo(
        m.sellerId,
        m.commodity,
        m.offerId,
      );
      return {
        commodity: m.commodity,
        sellerId: m.sellerId,
        sellerName: m.sellerName,
        recentSalesCount: m.count,
        latestUnitPriceYuan: centsToYuan(m.latestUnitPriceCents),
        availableNow,
        inStock: availableNow > 0,
        ...(liveOfferId === undefined ? {} : { offerId: liveOfferId }),
      };
    });

  // 6. Merchant highlights for `query(board)`: sellers with at least one sales/review/promo fact.
  const merchantHighlights: MerchantHighlight[] = sellers
    .map((s) => {
      const facts = bySellerKey.get(s.key);
      if (facts === undefined) return undefined;
      if (facts.recentSalesCount === 0 && facts.reviewCount === 0 && facts.latestPromo === null) {
        return undefined;
      }
      return {
        sellerId: s.sellerId,
        sellerName: s.sellerName,
        recentSalesCount: facts.recentSalesCount,
        reviewCount: facts.reviewCount,
        starCounts: facts.starCounts,
        starRange: facts.starRange,
        latestReviews: facts.latestReviews,
        latestPromo: facts.latestPromo,
      };
    })
    .filter((entry): entry is MerchantHighlight => entry !== undefined)
    .sort(
      (a, b) =>
        b.recentSalesCount - a.recentSalesCount ||
        b.reviewCount - a.reviewCount ||
        a.sellerId.localeCompare(b.sellerId, 'en'),
    );

  return {
    bySellerKey,
    hotPromosAndMovers: { recentPromos, topMovers },
    merchantHighlights,
  };
}

/** Look up objective reputation facts for a seller ID (returning zero-count facts if none yet). */
export function sellerReputationFor(
  index: SellerReputationIndex,
  sellerKey: string,
): SellerReputationFacts {
  return (
    index.bySellerKey.get(sellerKey) ?? {
      recentSalesCount: 0,
      reviewCount: 0,
      starCounts: emptyStars(),
      starRange: null,
      latestReviews: [],
      latestPromo: null,
    }
  );
}

/** Active custom in-person venues formatted for `query(market)`. */
export function buildCustomVenueRows(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly actorId: string;
  readonly index: SellerReputationIndex;
  readonly target?: string;
  readonly place?: string;
}): readonly Record<string, unknown>[] {
  const { state, manifest, policies, actorId, index, target, place } = input;
  const freedom = commerceFreedomStateOf(state.world);
  if (freedom === undefined) return [];
  const now = state.world.clock.now;
  const home = [actorId, ...kitchenOf(state, actorId)];
  const targetLower = target?.trim().toLowerCase();
  const placeLower = place?.trim().toLowerCase();
  const ctx = { state, manifest, policies, actorId };
  const rows: Record<string, unknown>[] = [];
  const venues = Object.values(freedom.venues.venues).sort((a, b) =>
    a.venueId.localeCompare(b.venueId, 'en'),
  );
  for (const venue of venues) {
    if (!venue.active) continue;
    const payee = freedom.venuePayees[venue.venueId];
    const ent = payee?.kind === 'enterprise' ? state.world.enterprises[payee.id] : undefined;
    const placeId = ent?.placeId ?? venue.premisesId;
    const placeName = placeNameOf(state, placeId);
    if (
      targetLower !== undefined &&
      targetLower !== '' &&
      !venue.venueId.toLowerCase().includes(targetLower) &&
      !venue.serviceLabel.toLowerCase().includes(targetLower) &&
      !(ent?.name.toLowerCase().includes(targetLower) ?? false)
    ) {
      continue;
    }
    if (
      placeLower !== undefined &&
      placeLower !== '' &&
      !placeId.toLowerCase().includes(placeLower) &&
      !placeName.toLowerCase().includes(placeLower) &&
      !venue.premisesId.toLowerCase().includes(placeLower)
    ) {
      continue;
    }
    const sellerId = payee?.kind === 'enterprise' ? `enterprise:${payee.id}` : venue.ownerId;
    const sellerName = ent?.name ?? residentNameOf(state, venue.ownerId, manifest);
    const activeBookings = (freedom.venues.bookings[venue.venueId] ?? []).filter(
      (b) => b.slotStart <= now && now < b.slotStart + b.stayMs,
    );
    const seatsTaken = new Set(activeBookings.map((b) => b.seat)).size;
    const seatsAvailable = Math.max(0, venue.capacity - seatsTaken);
    const paidAhead = Object.values(freedom.venues.tickets).filter(
      (one) => one.venueId === venue.venueId && home.includes(one.buyerId),
    ).length;
    const isMine =
      venue.ownerId === actorId || (payee?.kind === 'enterprise' && ent?.ownerAgentId === actorId);
    const walkMin =
      state.world.locations[placeId] === undefined ? undefined : walkMinutesTo(ctx, placeId);
    rows.push({
      channel: 'venue',
      venueId: venue.venueId,
      serviceLabel: venue.serviceLabel,
      sellerId,
      sellerName,
      premisesId: venue.premisesId,
      placeId,
      placeName,
      ...(walkMin === undefined ? {} : { walkMin }),
      unitPriceYuan: centsToYuan(venue.unitPrice),
      capacity: venue.capacity,
      seatsTaken,
      seatsAvailable,
      ...(paidAhead === 0 ? {} : { paidAheadAtHome: paidAhead }),
      isMine,
      reputation: sellerReputationFor(index, sellerId),
    });
  }
  return rows;
}

/** Active bundles and actor-visible prepaid cards formatted for `query(market)`. */
export function buildBundleAndCardViews(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies?: WorldCommandPolicies;
  readonly actorId: string;
  readonly target?: string;
}): {
  readonly bundles: readonly Record<string, unknown>[];
  readonly prepaidCards: readonly Record<string, unknown>[];
} {
  const { state, manifest, policies, actorId, target } = input;
  const freedom = commerceFreedomStateOf(state.world);
  if (freedom === undefined) return { bundles: [], prepaidCards: [] };
  const dayMs = dayMsOf(manifest, policies);
  const targetLower = target?.trim().toLowerCase();

  const bundles: Record<string, unknown>[] = [];
  for (const bundle of Object.values(freedom.bundles.bundles).sort((a, b) =>
    a.bundleId.localeCompare(b.bundleId, 'en'),
  )) {
    if (!bundle.active) continue;
    if (
      targetLower !== undefined &&
      targetLower !== '' &&
      !bundle.bundleId.toLowerCase().includes(targetLower) &&
      !bundle.serviceText.toLowerCase().includes(targetLower) &&
      !bundle.items.some((i) => i.commodity.toLowerCase().includes(targetLower))
    ) {
      continue;
    }
    const sellerId =
      bundle.sellerAccount?.kind === 'enterprise'
        ? `enterprise:${bundle.sellerAccount.id}`
        : bundle.sellerId;
    const sellerName =
      bundle.sellerAccount?.kind === 'enterprise'
        ? (state.world.enterprises[bundle.sellerAccount.id]?.name ?? bundle.sellerAccount.id)
        : residentNameOf(state, bundle.sellerId, manifest);
    const cardOffer = freedom.cardOffers[bundle.bundleId];
    bundles.push({
      bundleId: bundle.bundleId,
      sellerId,
      sellerName,
      serviceText: bundle.serviceText,
      items: bundle.items,
      priceYuan: centsToYuan(bundle.price),
      ...(cardOffer === undefined
        ? {}
        : {
            cardOffer: {
              offerId: cardOfferId(bundle.bundleId),
              totalUses: cardOffer.totalUses,
              priceYuan: centsToYuan(cardOffer.price),
              validityDays: Math.max(1, Math.round(cardOffer.validityMs / 86_400_000)),
            },
          }),
    });
  }

  const prepaidCards: Record<string, unknown>[] = [];
  for (const card of Object.values(freedom.bundles.cards).sort((a, b) =>
    a.cardId.localeCompare(b.cardId, 'en'),
  )) {
    const isHolder = card.buyerId === actorId;
    const isSeller =
      card.sellerId === actorId ||
      (card.sellerAccount?.kind === 'enterprise' &&
        state.world.enterprises[card.sellerAccount.id]?.ownerAgentId === actorId);
    if (!isHolder && !isSeller) continue;
    const bundleId = freedom.cardBundles[card.cardId] ?? '';
    const bundle = freedom.bundles.bundles[bundleId];
    if (
      targetLower !== undefined &&
      targetLower !== '' &&
      !card.cardId.toLowerCase().includes(targetLower) &&
      !bundleId.toLowerCase().includes(targetLower) &&
      !(bundle?.serviceText.toLowerCase().includes(targetLower) ?? false)
    ) {
      continue;
    }
    prepaidCards.push({
      cardId: card.cardId,
      bundleId,
      role: isHolder ? 'buyer' : 'seller',
      serviceText: bundle?.serviceText ?? '',
      totalUses: card.totalUses,
      remainingUses: card.remainingUses,
      priceYuan: centsToYuan(card.price),
      remainingValueYuan: centsToYuan(remainingCardValue(card)),
      status: card.status,
      expiresAt: formatTownTime(card.expiresAt, dayMs),
    });
  }

  return { bundles, prepaidCards };
}
