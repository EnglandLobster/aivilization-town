import { refusal, type RefusalReason } from '@aivilization/sim-core';
import { reviewId, type MarketReview } from './marketStreet';
import type { CommerceCommand, CommerceDecision, CommercePorts, CommerceState } from './model';

/**
 * market-street-v1 reviews. Only the buyer of an order the public register records as completed
 * may review it, once; the seller may reply once. A review is text: it moves no money or goods and
 * changes nothing but itself. Stars are the reviewer's own and optional.
 */
export function decideMarketReview(
  s: CommerceState,
  a: string,
  at: number,
  c: Extract<CommerceCommand, { type: `reviews.${string}` }>,
  ports: CommercePorts,
): CommerceDecision {
  const no = (reason: RefusalReason): CommerceDecision => ({ accepted: false, reason });
  const m = s.market;
  if (!m) return no('market-street-not-enabled');
  const yes = (type: 'MarketReviewPosted' | 'MarketReviewReplied', review: MarketReview) => ({
    accepted: true as const,
    events: [{ type, review }],
    transactions: [],
    stockTransfers: [],
  });
  const text = (v: string, max: number) => v.trim().length > 0 && v.length <= max;
  if (c.type === 'reviews.post') {
    const o = s.orders[c.orderId];
    if (!o || o.buyerId !== a) return no(refusal('only-the-buyer-of-this-order-may-review-it'));
    if (Object.hasOwn(m.reviewByOrder, o.id)) return no('order-already-reviewed');
    const line = ports.registerLine?.(c.registerLineId);
    if (
      !line ||
      line.kind !== 'order-completed' ||
      line.orderId !== o.id ||
      line.buyerId !== a ||
      line.sellerId !== o.sellerId
    )
      return no(refusal('order-not-completed-in-the-register'));
    if (c.stars !== undefined && (!Number.isSafeInteger(c.stars) || c.stars < 1 || c.stars > 5))
      return no('stars-must-be-1-to-5');
    if (!text(c.content, m.policy.maxReviewChars)) return no('review-text-required-within-limit');
    const n = m.totalReviews + 1;
    return yes('MarketReviewPosted', {
      id: reviewId(n),
      n,
      orderId: o.id,
      registerLineId: line.id,
      reviewerId: a,
      sellerId: o.sellerId,
      offerId: o.offerId,
      kind: o.kind,
      commodity: o.commodity,
      ...(o.placeId === undefined ? {} : { placeId: o.placeId }),
      ...(c.stars === undefined ? {} : { stars: c.stars as 1 | 2 | 3 | 4 | 5 }),
      content: c.content,
      at,
    });
  }
  const r = m.reviews[c.reviewId];
  if (!r) return no('review-not-found');
  if (r.sellerId !== a) return no('only-the-seller-may-reply');
  if (r.reply !== undefined) return no('review-already-replied');
  if (!text(c.content, m.policy.maxReplyChars)) return no('reply-text-required-within-limit');
  return yes('MarketReviewReplied', { ...r, reply: { content: c.content, at } });
}
