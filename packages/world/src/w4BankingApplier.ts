/**
 * W4 block Ⅰ's world-event family: commercial banks, the liquidity window,
 * deposit insurance, bank resolution and pledge enforcement (27 types).
 *
 * Wave 0 registers the empty module once in `worldAppliers.ts` (`projection.ts` never moves); the
 * block fills it and adds no other import. Until then every event returns `undefined`, so no legacy
 * replay changes. Z2: the filled applier must still return `undefined` for every type outside
 * `W4_BANKING_EVENT_TYPES`.
 */
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { registerWorldEventApplier } from './applierRegistry';

export function applyW4BankingEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  void projection;
  void event;
  return undefined;
}

registerWorldEventApplier(applyW4BankingEvent);
