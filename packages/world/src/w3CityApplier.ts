/**
 * W3 block Ⅲ's world-event family: districts, cross-district transit, diffusion, private carriage,
 * migrant labour, naturalization and subscriptions. Wave 0 registers the empty module; the block
 * fills it and adds no other import. Until then every event returns `undefined`.
 */
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { registerWorldEventApplier } from './applierRegistry';

export function applyW3CityEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  void projection;
  void event;
  return undefined;
}

registerWorldEventApplier(applyW3CityEvent);
