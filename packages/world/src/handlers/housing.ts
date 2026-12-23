import { refusal } from '@aivilization/sim-core';
import { mayResideWorldPremises, premisesAtLocation } from '../premisesAccess';
import { residencePermitBasis, type ResidencePermitPort } from '../residencePermit';
import {
  evaluateHousingConstruction,
  evaluateResidenceChange,
  type HousingConstructionPolicy,
  type ResidentialAssignmentPolicy,
} from '@aivilization/society';
import type { CommandEnvelope } from '@aivilization/sim-core';
import { assertAgentBuildHousingPayload, assertAgentChooseResidencePayload } from '../commands';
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
  if (!mayResideWorldPremises(input.projection, agent.agentId, residence.locationId))
    return rejectCommand(input, 'AgentChooseResidence', 'premises-residence-not-authorized');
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

export function handleAgentBuildHousingCommand(input: {
  readonly command: CommandEnvelope<'AgentBuildHousing', unknown>;
  readonly projection: WorldProjection;
  readonly policy: HousingConstructionPolicy;
  /** Application-supplied simulation-wide population for read-only dry runs. */
  readonly housingPopulation?: number;
  readonly nextSequence: number;
}): WorldEvent[] {
  const builder = resolveCommandAgent(input.projection, input.command);
  const payloadResult = parsePayload(() => assertAgentBuildHousingPayload(input.command.payload));
  if (payloadResult.status === 'invalid') {
    return rejectCommand(input, 'AgentBuildHousing', payloadResult.reason);
  }
  const location = input.projection.locations[payloadResult.payload.locationId];
  if (location === undefined) {
    return rejectCommand(
      input,
      'AgentBuildHousing',
      `unknown housing location ${payloadResult.payload.locationId}`,
    );
  }
  if (premisesAtLocation(input.projection, location.locationId))
    return rejectCommand(input, 'AgentBuildHousing', 'use-material-backed-construction');
  if (location.kind !== 'residence') {
    return rejectCommand(input, 'AgentBuildHousing', refusal('not-a-home'));
  }
  if (location.capacity === null) {
    return rejectCommand(
      input,
      'AgentBuildHousing',
      `location ${location.locationId} already has unlimited capacity`,
    );
  }
  if (builder.locationId !== location.locationId) {
    return rejectCommand(
      input,
      'AgentBuildHousing',
      `builder must be at housing location ${location.locationId}`,
    );
  }
  const residentialLocations = Object.values(input.projection.locations).filter(
    (candidate) => candidate.kind === 'residence',
  );
  if (residentialLocations.some((candidate) => candidate.capacity === null)) {
    return rejectCommand(
      input,
      'AgentBuildHousing',
      'town already has unlimited residential capacity',
    );
  }
  const totalResidentialCapacity = residentialLocations.reduce(
    (total, candidate) => total + (candidate.capacity ?? 0),
    0,
  );
  const population = input.housingPopulation ?? Object.keys(input.projection.agents).length;
  const decision = evaluateHousingConstruction({
    locationCapacity: location.capacity,
    totalResidentialCapacity,
    population,
    builderInventory: builder.inventory,
    policy: input.policy,
  });
  if (decision.status === 'rejected') {
    return rejectCommand(input, 'AgentBuildHousing', `${decision.reason}: ${decision.detail}`);
  }

  const inventoryEvents = Object.entries(decision.consumedInventory)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([itemName, quantity], index) =>
      makeEvent(input, index, 'InventoryChanged', {
        agentId: builder.agentId,
        itemName,
        delta: -quantity,
        reason: 'housing-construction-material',
      }),
    );
  const constructionOffset = inventoryEvents.length;
  return [
    ...inventoryEvents,
    makeEvent(input, constructionOffset, 'HousingCapacityExpanded', {
      builderAgentId: builder.agentId,
      locationId: location.locationId,
      previousCapacity: decision.previousCapacity,
      nextCapacity: decision.nextCapacity,
      addedCapacity: decision.addedCapacity,
      populationAtDecision: decision.population,
      townResidentialCapacityAtDecision: decision.totalResidentialCapacity,
      occupancyRatioAtDecision: decision.occupancyRatio,
      consumedInventory: decision.consumedInventory,
      policyVersion: decision.policyVersion,
    }),
    makeMemoryEvent(input, constructionOffset + 1, {
      summary: `Expanded ${location.name} by ${decision.addedCapacity} housing slots.`,
      status: 'succeeded',
      tags: ['housing-construction', location.locationId, String(decision.addedCapacity)],
    }),
  ];
}
