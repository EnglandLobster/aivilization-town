/**
 * W3 block Ⅰ's world-event family: custody, insolvency, claims, covenants, the constitution and
 * public debt. Wave 0 registers the empty module so `projection.ts` never changes; the block fills
 * its own applier and adds no other import. Until then every event returns `undefined`.
 */
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { registerWorldEventApplier } from './applierRegistry';

export function applyW3InstitutionEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  void projection;
  void event;
  return undefined;
}

registerWorldEventApplier(applyW3InstitutionEvent);
