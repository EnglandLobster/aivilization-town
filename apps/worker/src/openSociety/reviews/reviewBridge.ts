import { numberArg, stringArg } from '../arguments';
import type { ToolExecution } from '../informationTools';
import type { OpenSocietyState } from '../types';
import { executeReviewTool } from './reviewTools';

/** A buyer's word on their completed order: one of the facts a review may be written of. */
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
    if (!order || order.buyerId !== actorId || order.status !== 'completed') return undefined;
    return executeReviewTool(state, actorId, 'reviews.attach', {
      kind: 'order',
      sourceId: orderId,
      content: stringArg(args, 'content'),
      ...(args.stars === undefined ? {} : { stars: numberArg(args, 'stars') }),
    });
  }
  return undefined;
}
