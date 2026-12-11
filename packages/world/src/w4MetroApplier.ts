/**
 * W4 block Ⅱ's world-event family: the fiscal ledger, tiered public services,
 * branches and district offices (16 types).
 *
 * Wave 0 registers the empty module once in `worldAppliers.ts` (`projection.ts` never moves); the
 * block fills it and adds no other import. Until then every event returns `undefined`, so no legacy
 * replay changes. Z2: the filled applier must still return `undefined` for every type outside
 * `W4_METRO_EVENT_TYPES`.
 */
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { registerWorldEventApplier } from './applierRegistry';

export function applyW4MetroEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  void projection;
  void event;
  return undefined;
}

registerWorldEventApplier(applyW4MetroEvent);
