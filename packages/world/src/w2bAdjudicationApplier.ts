/**
 * The W2b adjudication family (Track E1): the Wave 0 seam.
 *
 * Wave 0 registers an empty applier so a later track fills only this file. It owns no event and
 * returns `undefined`, leaving every other family and every legacy replay unchanged.
 */
import { registerWorldEventApplier } from './applierRegistry';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';

export function applyW2bAdjudicationEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  void projection;
  void event;
  return undefined;
}

registerWorldEventApplier(applyW2bAdjudicationEvent);
