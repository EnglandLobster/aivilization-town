/**
 * A resident leaves the town for good, by their own decision (`town-departure-v1`). What was open
 * with them closes the way it closes with somebody who died (their job, their open dealings, what
 * they owe, as far as their money goes); the difference is whose the rest is: theirs, so the money
 * and the goods leave the town with them. Whoever still holds something nobody else can hold for
 * them (a firm, a home or land, an office, a child in their care) settles that first.
 */
import {
  asAgentId,
  createEventEnvelope,
  refusal,
  RefusedError,
  type RefusalReason,
} from '@aivilization/sim-core';
import { heldBySeveral } from '@aivilization/enterprise';
import type { WorldEvent } from '../events';
import type { WorldProjection } from '../projection';
import { applyWorldEvent } from '../projection';
import { prepareResidentEstateSettlement } from '../residentEstate';
import { prepareResidentGoing } from '../residentVitality';
import { w3PropertyStateOf } from '../w3PropertyApplierState';
import { officesHeldBy } from './migration';

export const TOWN_DEPARTURE_VERSION = 'town-departure-v1' as const;

/** Why this resident cannot leave now; undefined: they can. */
export function leavingTownBlocker(input: {
  readonly projection: WorldProjection;
  readonly residentId: string;
  readonly gatePlaceId: string;
  readonly wardIds: readonly string[];
}): RefusalReason | undefined {
  const { projection: w, residentId: id } = input;
  if (input.wardIds.length > 0) return refusal('leave-town:ward', { wardId: input.wardIds[0]! });
  if (officesHeldBy(w, id).length > 0) return refusal('leave-town:office-held');
  // A firm held with others goes on with them (`sharesTakenOut`).
  const firm = Object.values(w.enterprises).find(
    (one) => one.status !== 'closed' && String(one.ownerAgentId) === id && !heldBySeveral(one),
  );
  if (firm !== undefined)
    return refusal('leave-town:owns-firm', { enterpriseId: firm.enterpriseId });
  const title = Object.values(w3PropertyStateOf(w).property?.records ?? {}).find(
    (record) =>
      record.holderId === id || record.shares?.some((share) => share.holderId === id) === true,
  );
  if (title !== undefined)
    return refusal('leave-town:owns-property', { propertyId: title.propertyId });
  if (w.agents[id]?.locationId !== input.gatePlaceId)
    return refusal('leave-town:not-at-gate', { placeId: input.gatePlaceId });
  return undefined;
}

/** The whole departure as one atomic batch, ending with the settlement of what they had. */
export function townDepartureEvents(input: {
  readonly projection: WorldProjection;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
  readonly residentId: string;
}): readonly WorldEvent[] {
  const { projection, simulationId, requestId, nextSequence, residentId } = input;
  const at = projection.clock.now;
  const going = prepareResidentGoing({
    projection,
    simulationId,
    requestId,
    nextSequence,
    agentId: residentId,
    departure: (sequence) =>
      createEventEnvelope({
        id: `${requestId}:left`,
        simulationId,
        sequence,
        occurredAt: at,
        type: 'AgentEmigrated' as const,
        payload: {
          agentId: asAgentId(residentId),
          cause: 'own-decision',
          emigratedAt: at,
          policyVersion: TOWN_DEPARTURE_VERSION,
          estate: {
            burnedCurrency: 0,
            inventoryByCommodity: {},
            depositForfeited: 0,
            writtenOffLoanIds: [],
          },
        },
      }),
  });
  if (!going.accepted) throw new RefusedError(going.reason);
  return [
    ...going.events,
    ...prepareResidentEstateSettlement({
      projection: going.events.reduce(applyWorldEvent, projection),
      residentId,
      simulationId,
      requestId,
      nextSequence: nextSequence + going.events.length,
    }),
  ];
}
