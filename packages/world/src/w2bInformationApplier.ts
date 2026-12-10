/**
 * The W2b information-side world applier (A1 / K2 / L2 facts).
 *
 * Information-side families keep their state in the worker (`w2bStateAppliers.ts`), not in the
 * projection. Their events are still world events, so the projection must recognise and validate
 * them instead of rejecting an unknown type; this applier claims exactly those facts and returns
 * the projection unchanged. A legacy town never commits one, so its replay bytes do not move.
 */
import { registerWorldEventApplier } from './applierRegistry';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';

const INFORMATION_EVENT_TYPES: ReadonlySet<string> = new Set([
  'AttestationIssued',
  'AttestationRevoked',
  'AttestationReplied',
  'ContactAdded',
  'ContactRemoved',
  'IntroductionProposed',
  'IntroductionAccepted',
  'PlaceNoticePosted',
  'PlaceNoticeWithdrawn',
  'EncounterRecorded',
]);

export function applyW2bInformationEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  return INFORMATION_EVENT_TYPES.has(event.type) ? projection : undefined;
}

registerWorldEventApplier(applyW2bInformationEvent);
