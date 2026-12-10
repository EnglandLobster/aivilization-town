/**
 * W3 block Ⅱ's world-event family: composite artifacts, patents, formats, permits, land grants,
 * property and mortgages. Wave 0 registers the empty module; the block fills it and adds no other
 * import. Until then every event returns `undefined`.
 */
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { registerWorldEventApplier } from './applierRegistry';

export function applyW3PropertyEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  void projection;
  void event;
  return undefined;
}

registerWorldEventApplier(applyW3PropertyEvent);
