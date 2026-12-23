import type { MarketReview, Offer } from '@aivilization/commerce';
import { reviewNumber, reviewsOfSubject } from '@aivilization/information';
import { numberArg, stringArg, ToolRefusal } from './arguments';
import { commerceRegistryPage, placeReadEffects } from './publicRegistries';
import { bandCountsOf, reviewEntries } from './reviews/reviewAdapters';
import type { OpenSocietyEffects, OpenSocietyState } from './types';

/**
 * The reviews of my own sales posted since I last read them, newest first: addressed to me, so they
 * are shown when I wake. They do not wake me: nothing in a review waits on me.
 *
 * With `attested-reviews-v1` on, the same list also carries the unified reviews about this resident
 * (they are the same kind of addressed fact); the legacy `market-street-v1` records stay where they
 * are and are never copied. The cursor is one count over the merged list, so the old town keeps its
 * exact legacy order and digits.
 */
export function newReviewsOfMe(
  state: OpenSocietyState,
  actorId: string,
  limit: number,
): readonly { readonly id: string; readonly at: number }[] {
  const m = state.world.residentCommerce?.market;
  const r = state.publicRegistries;
  if (!m || !r) return [];
  const own = m.bySeller[actorId]?.reviews ?? [];
  const legacy = own
    .map((id) => m.reviews[`review-${id}`]!)
    .filter((review) => review !== undefined);
  if (state.reviews === undefined) {
    const seen = r.cursors[actorId]?.['reviews-of-me'] ?? 0;
    const out: MarketReview[] = [];
    for (let i = own.length - 1; i >= seen && out.length < limit; i--)
      out.push(m.reviews[`review-${own[i]!}`]!);
    return out;
  }
  // Unread first, in commit order (legacy records were committed before unified ones; each store
  // numbers its records monotonically). Only after selecting the unread set do we apply the display
  // order, so review 10 arriving at the same instant as review 9 is not skipped by a count cursor.
  const commitOrder = [
    ...legacy.map((review) => ({
      id: review.id,
      at: review.at,
      order: Number.parseInt(review.id.replace(/^review-/u, ''), 10) || 0,
    })),
    ...reviewsOfSubject(state.reviews, actorId)
      .map((review) => ({ id: review.id, at: review.at, order: reviewNumber(review.id) }))
      .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id, 'en')),
  ];
  const seen = r.cursors[actorId]?.['reviews-of-me'] ?? 0;
  return commitOrder
    .slice(seen)
    .sort((a, b) => b.at - a.at || a.order - b.order || a.id.localeCompare(b.id, 'en'))
    .slice(0, limit);
}
