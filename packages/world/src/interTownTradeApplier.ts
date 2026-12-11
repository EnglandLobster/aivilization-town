/**
 * W5 block Ⅰ's world-event applier (W5 Wave 0 seam, RFC W5 §5 S4).
 *
 * `worldAppliers.ts` imports this module once. Wave 0 registers an empty applier: it returns
 * `undefined` for every type, so no replay changes and `projection.ts` never moves. Block Ⅰ
 * fills only this file, and still returns `undefined` for every type outside
 * `INTER_TOWN_TRADE_EVENT_TYPES` (Z2).
 */
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { registerWorldEventApplier } from './applierRegistry';

export function applyInterTownTradeEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  void projection;
  void event;
  return undefined;
}

registerWorldEventApplier(applyInterTownTradeEvent);
