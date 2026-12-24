import type { ToolExecution } from '../informationTools';
import type { OpenSocietyState } from '../types';

/** A buyer's word on their completed order: one of the facts a review may be written of. */
export function executeUnifiedOrderReview(
  state: OpenSocietyState,
  actorId: string,
  name: string,
  args: Readonly<Record<string, unknown>>,
): ToolExecution | undefined {
  if (state.attestedReviews === undefined || state.reviews === undefined) return undefined;
  const orders = state.world.residentCommerce?.orders;
  return undefined;
}
