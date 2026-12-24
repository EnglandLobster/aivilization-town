import { refusal } from '@aivilization/sim-core';
import { residencePermitBasis, type ResidencePermitPort } from '../residencePermit';
import { evaluateResidenceChange, type ResidentialAssignmentPolicy } from '@aivilization/society';
import type { CommandEnvelope } from '@aivilization/sim-core';
import { assertAgentChooseResidencePayload } from '../commands';
import type { WorldEvent } from '../events';
import {
  resolveAgentResidenceLocationId,
  resolveResidentialOccupancy,
  type WorldProjection,
} from '../projection';
import {
  makeEvent,
  makeMemoryEvent,
  parsePayload,
  rejectCommand,
  resolveCommandAgent,
} from './shared';

export function handleAgentChooseResidenceCommand(input: {
  readonly command: CommandEnvelope<'AgentChooseResidence', unknown>;
  readonly projection: WorldProjection;
  readonly policy: ResidentialAssignmentPolicy;
  readonly nextSequence: number;
  /** residence-permit-v1: the tenancies and registered family the world does not keep. */
  readonly residencePermit?: ResidencePermitPort;
  /** Whether a bed there is left for them, beside those let to others who have yet to move in. */
  readonly bedFor?: (agentId: string, locationId: string) => boolean;
}): WorldEvent[] {
  const agent = resolveCommandAgent(input.projection, input.command);
  const payloadResult = parsePayload(() =>
    assertAgentChooseResidencePayload(input.command.payload),
  );
  if (payloadResult.status === 'invalid') {
    return rejectCommand(input, 'AgentChooseResidence', payloadResult.reason);
  }
  const residence = input.projection.locations[payloadResult.payload.locationId];
  if (residence === undefined || residence.kind !== 'residence') {
    return rejectCommand(input, 'AgentChooseResidence', refusal('not-a-home'));
  }
  // residence-permit-v1: a home needs a right to live there, on every path that asks for one.
  if (
    input.policy.permit !== undefined &&
    residencePermitBasis({
      projection: input.projection,
      terms: input.policy.permit,
      agentId: agent.agentId,
      locationId: residence.locationId,
      ...(input.residencePermit === undefined ? {} : { port: input.residencePermit }),
    }) === undefined
  )
    return rejectCommand(
      input,
      'AgentChooseResidence',
      refusal(
        'residence-not-permitted: no title to a home here, no tenancy in force here and no registered family living here',
      ),
    );
  if (agent.locationId !== residence.locationId) {
    return rejectCommand(
      input,
      'AgentChooseResidence',
      refusal('home-change-at-place', { placeId: residence.locationId }),
    );
  }
  const decision = evaluateResidenceChange({
    previousResidenceLocationId: resolveAgentResidenceLocationId(input.projection, agent),
    target: {
      locationId: residence.locationId,
      capacity: residence.capacity,
      occupied: resolveResidentialOccupancy(input.projection, residence.locationId),
    },
    policy: input.policy,
  });
  if (decision.status === 'rejected') {
    return rejectCommand(input, 'AgentChooseResidence', decision.reason);
  }
  if (input.bedFor?.(agent.agentId, residence.locationId) === false)
    return rejectCommand(input, 'AgentChooseResidence', refusal('residence-beds-let'));
  return [
    makeEvent(input, 0, 'AgentResidenceChanged', {
      agentId: agent.agentId,
      previousResidenceLocationId: decision.previousResidenceLocationId,
      nextResidenceLocationId: decision.nextResidenceLocationId,
      capacityAtDecision: decision.capacity,
      occupancyBefore: decision.occupancyBefore,
      occupancyAfter: decision.occupancyAfter,
      reason: 'agent-choice',
      policyVersion: decision.policyVersion,
    }),
    makeMemoryEvent(input, 1, {
      summary: `Chose ${residence.name} as home.`,
      status: 'succeeded',
      tags: ['residence', residence.locationId],
    }),
  ];
}
