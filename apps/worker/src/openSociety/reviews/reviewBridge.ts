import { reviewById } from '@aivilization/information';
import { numberArg, stringArg } from '../arguments';
import type { ToolExecution } from '../informationTools';
import type { OpenSocietyState } from '../types';
import { executeReviewTool } from './reviewTools';

/**
 * `orders.review` and `orders.reply` under `attested-reviews-v1`: the market app keeps its familiar
 * commands, but writes and reads the one unified record. When the policy is off this returns
 * `undefined` and the untouched `market-street-v1` path runs exactly as before.
 *
 * `orders.review` keeps its historical contract (the buyer of a completed order); the wider
 * fact-kind eligibility is reached through `reviews.attach`. A reply to an old, uncopied
 * `market-street-v1` review still falls through to the legacy commerce path.
 */
export function executeUnifiedOrderReview(
  state: OpenSocietyState,
  actorId: string,
  name: string,
  args: Readonly<Record<string, unknown>>,
): ToolExecution | undefined {
  if (state.attestedReviews === undefined || state.reviews === undefined) return undefined;
  const orders = state.world.residentCommerce?.orders;
  if (name === 'orders.review') {
    const orderId = stringArg(args, 'orderId');
    const order = orders?.[orderId];
    // Not the historical buyer or not completed: leave it to the legacy refusal, unchanged.
    if (!order || order.buyerId !== actorId || order.status !== 'completed') return undefined;
    return executeReviewTool(state, actorId, 'reviews.attach', {
      kind: 'order',
      sourceId: orderId,
      content: stringArg(args, 'content'),
      ...(args.stars === undefined ? {} : { stars: numberArg(args, 'stars') }),
    });
  }
  if (name === 'orders.reply' || name === 'orders.review-reply') {
    const reviewId = stringArg(args, 'reviewId');
    if (!reviewById(state.reviews, reviewId)) return undefined;
    return executeReviewTool(state, actorId, 'reviews.reply', {
      reviewId,
      content: stringArg(args, 'content'),
    });
  }
  return undefined;
}
