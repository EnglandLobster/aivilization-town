import { createEventEnvelope } from '@aivilization/sim-core';
import {
  assertOpenLaborPolicy,
  openHousingUpgrade,
  type OpenLaborPolicy,
} from '@aivilization/society';
import type { WorldProjection } from './projection';
import type { WorldEvent } from './events';
import type { WorldCommandPolicies } from './agentActions';

/**
 * open-labor-v1 is enabled before public employment and public housing, so that the initial public
 * terms those institutions record are already the open ones.
 */
export function enableOpenLaborEvent(input: {
  readonly projection: WorldProjection;
  readonly policy: OpenLaborPolicy;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
}): WorldEvent {
  assertActivation(input.projection, input.policy);
  return createEventEnvelope({
    id: input.requestId,
    simulationId: input.simulationId,
    sequence: input.nextSequence,
    occurredAt: input.projection.clock.now,
    type: 'ResidentOpenLaborEnabled',
    payload: { policy: { ...input.policy } },
  });
}
function assertActivation(w: WorldProjection, policy: OpenLaborPolicy) {
  assertOpenLaborPolicy(policy);
  if (w.openLabor) throw Error('open-labor-already-enabled');
  if (w.publicEmployment || w.publicHousing)
    throw Error('open-labor-precedes-public-employment-and-housing');
}
export function applyOpenLaborProjection(
  w: WorldProjection,
  e: WorldEvent,
): WorldProjection | undefined {
  if (e.type !== 'ResidentOpenLaborEnabled') return undefined;
  assertActivation(w, e.payload.policy);
  if (e.occurredAt !== w.clock.now) throw Error('invalid-open-labor-activation-time');
  return { ...w, openLabor: { ...e.payload.policy } };
}
/** Housing upgrades keep their price and goods and lose the education minimum. */
export function openLaborWorldPolicies(
  w: WorldProjection,
  policies: WorldCommandPolicies,
): WorldCommandPolicies {
  if (!w.openLabor || !policies.residentialTierUpgrade) return policies;
  return {
    ...policies,
    residentialTierUpgrade: openHousingUpgrade(policies.residentialTierUpgrade),
  };
}
