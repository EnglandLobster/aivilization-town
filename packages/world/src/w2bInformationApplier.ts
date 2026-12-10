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
import { applyW2bInformationFactEvent } from './w2bInformationFacts';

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
  if (!INFORMATION_EVENT_TYPES.has(event.type)) return undefined;
  // Contact, introduction, notice and encounter facts get their structural checks here; the
  // attestation facts are checked by the information aggregate in the worker fold.
  return applyW2bInformationFactEvent(projection, event) ?? projection;
}

registerWorldEventApplier(applyW2bInformationEvent);
