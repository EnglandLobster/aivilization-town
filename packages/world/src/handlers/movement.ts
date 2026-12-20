import { mayEnterWorldPremises } from '../premisesAccess';
import type { CommandEnvelope } from '@aivilization/sim-core';
import { assertAgentMoveToPayload, assertAgentObserveLocationPayload } from '../commands';
import type { WorldEvent } from '../events';
import type { WorldProjection } from '../projection';
import {
  activeTransitFlows,
  countAgentsAtLocation,
  countTransitReservations,
  listAgentsAtLocation,
} from '../locationOccupancy';
import { resolveSpatialRoute, TOWN_SPATIAL_GRAPH_POLICY_VERSION } from '../spatial';
import { TOWN_WALKING_SPEED_M_PER_SECOND } from '../townRoadNetwork';
import type { EbikeTerms } from '../gen2Terms';
import type { handleAdvanceSimulationTimeCommand } from './timeAdvance';
import {
  makeAgentActivityTimeCommittedEvent,
  makeEvent,
  makeMemoryEvent,
  parsePayload,
  rejectCommand,
  resolveCommandAgent,
  stableUnique,
} from './shared';

/**
 * Whether an agent currently owns a usable electric bike: either an active durable lot of
 * `commodity` or an unactivated unit sitting in `agent.inventory` (e.g. just bought at a shop
 * counter via `orders.buy-now`).
 */
export function hasOwnedEbike(
  agent:
    | {
        readonly inventory?: Readonly<Record<string, number>>;
        readonly durableGoods?: readonly {
          readonly commodityName: string;
          readonly quantity: number;
          readonly expiresAt: number;
        }[];
      }
    | undefined,
  commodity: string,
  now: number,
): boolean {
  if (agent === undefined) return false;
  if (
    agent.durableGoods?.some(
      (lot) => lot.commodityName === commodity && lot.quantity > 0 && lot.expiresAt > now,
    ) === true
  )
    return true;
  return (agent.inventory?.[commodity] ?? 0) >= 1;
}

export function handleAgentMoveToCommand(input: {
  readonly command: CommandEnvelope<'AgentMoveTo', unknown>;
  readonly projection: WorldProjection;
  /** ebike-mobility-v1: the town's bicycle terms when the command asks to ride (`reason: 'ebike'`). */
  readonly ebike?: EbikeTerms;
  readonly nextSequence: number;
}): WorldEvent[] {
  const agent = resolveCommandAgent(input.projection, input.command);
  const payloadResult = parsePayload(() => assertAgentMoveToPayload(input.command.payload));
  if (payloadResult.status === 'invalid') {
    return rejectCommand(input, 'AgentMoveTo', payloadResult.reason);
  }

  const payload = payloadResult.payload;
  const targetLocation = input.projection.locations[payload.targetLocationId];
  if (targetLocation === undefined) {
    return rejectCommand(
      input,
      'AgentMoveTo',
      `unknown target location ${payload.targetLocationId}`,
    );
  }
  if (!mayEnterWorldPremises(input.projection, agent.agentId, payload.targetLocationId))
    return rejectCommand(input, 'AgentMoveTo', 'premises-entry-not-authorized');
  if (agent.locationId === payload.targetLocationId) {
    return rejectCommand(input, 'AgentMoveTo', `agent already at ${payload.targetLocationId}`);
  }

  const destinationOccupancy = countAgentsAtLocation(
    input.projection.agents,
    payload.targetLocationId,
  );
  const destinationReservations = countTransitReservations(
    input.projection.transitByAgent,
    payload.targetLocationId,
  );
  const destinationCapacityUsage = destinationOccupancy + destinationReservations;
  if (targetLocation.capacity !== null && destinationCapacityUsage >= targetLocation.capacity) {
    return rejectCommand(
      input,
      'AgentMoveTo',
      `target location ${payload.targetLocationId} is at capacity ${targetLocation.capacity}`,
    );
  }
  const route = resolveSpatialRoute({
    locations: input.projection.locations,
    fromLocationId: agent.locationId,
    toLocationId: payload.targetLocationId,
    destinationOccupancy: destinationCapacityUsage,
    activeFlowByEdge: activeTransitFlows(input.projection.transitByAgent),
  });
  if (route === null) {
    return rejectCommand(
      input,
      'AgentMoveTo',
      `no route from ${agent.locationId ?? 'unplaced'} to ${payload.targetLocationId}`,
    );
  }
  // ebike-mobility-v1: a ride uses the same road route at the bicycle speed, and only a resident
  // with an active durable lot of the town's electric bike may take it. The walking duration is
  // scaled by the speed ratio; the route's congestion ratios still apply.
  const ride = payload.reason === 'ebike';
  let travelDurationSeconds = route.travelDurationSeconds;
  let baseTravelDurationSeconds = route.baseTravelDurationSeconds;
  let effectiveRoute = route;
  if (ride) {
    if (input.ebike === undefined)
      return rejectCommand(input, 'AgentMoveTo', 'ebike-movement-not-enabled');
    const hasBike = hasOwnedEbike(agent, input.ebike.commodity, input.projection.clock.now);
    if (!hasBike)
      return rejectCommand(input, 'AgentMoveTo', `ebike-not-owned:${input.ebike.commodity}`);
    const ratio = TOWN_WALKING_SPEED_M_PER_SECOND / input.ebike.speedMPerSecond;
    baseTravelDurationSeconds =
      route.baseTravelDurationSeconds === 0
        ? 0
        : Math.max(1, Math.ceil(route.baseTravelDurationSeconds * ratio));
    travelDurationSeconds =
      route.travelDurationSeconds === 0
        ? 0
        : Math.max(
            1,
            Math.ceil(
              route.baseTravelDurationSeconds *
                ratio *
                route.edgeCongestionMultiplier *
                route.destinationCongestionMultiplier,
            ),
          );
    effectiveRoute = {
      ...route,
      baseTravelDurationSeconds,
      travelDurationSeconds,
    };
  }
  const usesSpatialGraph =
    targetLocation.connections !== undefined ||
    (agent.locationId !== null &&
      input.projection.locations[agent.locationId]?.connections !== undefined);

  const events: WorldEvent[] = [];
  if (usesSpatialGraph && travelDurationSeconds > 0 && agent.locationId !== null) {
    events.push(
      makeEvent(input, events.length, 'AgentTravelStarted', {
        agentId: agent.agentId,
        fromLocationId: agent.locationId,
        toLocationId: payload.targetLocationId,
        routeLocationIds: effectiveRoute.locationIds,
        spatialPolicyVersion: TOWN_SPATIAL_GRAPH_POLICY_VERSION,
        baseTravelDurationSeconds,
        congestionMultiplier: effectiveRoute.congestionMultiplier,
        edgeCongestionMultiplier: effectiveRoute.edgeCongestionMultiplier,
        destinationCongestionMultiplier: effectiveRoute.destinationCongestionMultiplier,
        routeEdgeFlows: effectiveRoute.edgeFlows,
        travelDurationSeconds,
        departedAt: input.projection.clock.now,
        arrivesAt: input.projection.clock.now + travelDurationSeconds * 1000,
        reason: payload.reason ?? 'move',
      }),
    );
  } else {
    events.push(
      makeEvent(input, events.length, 'AgentLocationChanged', {
        agentId: agent.agentId,
        previousLocationId: agent.locationId,
        nextLocationId: payload.targetLocationId,
        reason: payload.reason ?? 'move',
        ...(usesSpatialGraph
          ? {
              spatialPolicyVersion: TOWN_SPATIAL_GRAPH_POLICY_VERSION,
              routeLocationIds: effectiveRoute.locationIds,
              baseTravelDurationSeconds,
              congestionMultiplier: effectiveRoute.congestionMultiplier,
              edgeCongestionMultiplier: effectiveRoute.edgeCongestionMultiplier,
              destinationCongestionMultiplier: effectiveRoute.destinationCongestionMultiplier,
              routeEdgeFlows: effectiveRoute.edgeFlows,
              travelDurationSeconds,
            }
          : {}),
      }),
    );
  }
  if (travelDurationSeconds > 0) {
    events.push(
      makeAgentActivityTimeCommittedEvent(input, events.length, {
        agentId: agent.agentId,
        activity: 'travel',
        commandType: 'AgentMoveTo',
        durationSeconds: travelDurationSeconds,
        settlementTiming: 'effects-at-completion',
      }),
    );
  }
  events.push(
    makeMemoryEvent(input, events.length, {
      summary:
        travelDurationSeconds === 0
          ? `Moved to ${targetLocation.name}.`
          : `${ride ? 'Started riding' : 'Started traveling'} to ${targetLocation.name}; arrival is due in ${travelDurationSeconds} seconds via ${effectiveRoute.locationIds.join(' -> ')}.`,
      status: 'succeeded',
      tags: [
        'move',
        payload.targetLocationId,
        targetLocation.kind,
        ...(ride ? ['ebike'] : []),
        ...(usesSpatialGraph ? [TOWN_SPATIAL_GRAPH_POLICY_VERSION] : []),
      ],
      consolidationHint: {
        kind: 'habit',
        patternKey: `move:${payload.targetLocationId}`,
        statement: usesSpatialGraph
          ? `Travels to ${targetLocation.name} when the current plan requires ${targetLocation.kind} activities; the route costs ${travelDurationSeconds} seconds under current congestion.`
          : `Moves to ${targetLocation.name} when the current plan requires ${targetLocation.kind} activities.`,
      },
    }),
  );
  return events;
}

export function handleAgentObserveLocationCommand(input: {
  readonly command: CommandEnvelope<'AgentObserveLocation', unknown>;
  readonly projection: WorldProjection;
  readonly nextSequence: number;
}): WorldEvent[] {
  const agent = resolveCommandAgent(input.projection, input.command);
  const payloadResult = parsePayload(() =>
    assertAgentObserveLocationPayload(input.command.payload),
  );
  if (payloadResult.status === 'invalid') {
    return rejectCommand(input, 'AgentObserveLocation', payloadResult.reason);
  }

  if (agent.locationId === null) {
    return rejectCommand(input, 'AgentObserveLocation', 'agent location is unknown');
  }
  const location = input.projection.locations[agent.locationId];
  if (location === undefined) {
    return rejectCommand(
      input,
      'AgentObserveLocation',
      `unknown current location ${agent.locationId}`,
    );
  }

  const observedAgentIds = listAgentsAtLocation(input.projection.agents, agent.locationId)
    .filter((candidate) => candidate.agentId !== agent.agentId)
    .map((candidate) => candidate.agentId)
    .sort((left, right) => left.localeCompare(right));
  const focus = payloadResult.payload.focus;
  const nearbySummary =
    observedAgentIds.length === 0 ? 'no agents nearby' : `${observedAgentIds.join(', ')} nearby`;

  return [
    makeEvent(input, 0, 'LocationObserved', {
      agentId: agent.agentId,
      locationId: location.locationId,
      locationName: location.name,
      observedAgentIds,
      activityAffinities: [...location.activityAffinities],
      ...(focus === undefined ? {} : { focus }),
    }),
    makeMemoryEvent(input, 1, {
      kind: 'observation',
      summary: `Observed ${location.name} with ${nearbySummary}.${
        focus === undefined ? '' : ` Focus: ${focus}.`
      }`,
      status: 'observed',
      tags: stableUnique([
        'observe',
        location.locationId,
        location.kind,
        ...location.activityAffinities,
        ...observedAgentIds,
      ]),
    }),
  ];
}

export function appendCompletedTravelArrivals(input: {
  readonly input: Parameters<typeof handleAdvanceSimulationTimeCommand>[0];
  readonly events: WorldEvent[];
  readonly nextSimulationTime: number;
}): void {
  const completed = Object.values(input.input.projection.transitByAgent ?? {})
    .filter((transit) => transit.arrivesAt <= input.nextSimulationTime)
    .sort((left, right) =>
      left.arrivesAt === right.arrivesAt
        ? left.agentId.localeCompare(right.agentId)
        : left.arrivesAt - right.arrivesAt,
    );
  for (const transit of completed) {
    input.events.push(
      makeEvent(input.input, input.events.length, 'AgentLocationChanged', {
        agentId: transit.agentId,
        previousLocationId: transit.fromLocationId,
        nextLocationId: transit.toLocationId,
        reason: 'travel-arrival',
        spatialPolicyVersion: transit.spatialPolicyVersion,
        routeLocationIds: transit.routeLocationIds,
        baseTravelDurationSeconds: transit.baseTravelDurationSeconds,
        congestionMultiplier: transit.congestionMultiplier,
        ...(transit.edgeCongestionMultiplier === undefined
          ? {}
          : { edgeCongestionMultiplier: transit.edgeCongestionMultiplier }),
        ...(transit.destinationCongestionMultiplier === undefined
          ? {}
          : { destinationCongestionMultiplier: transit.destinationCongestionMultiplier }),
        ...(transit.routeEdgeFlows === undefined
          ? {}
          : { routeEdgeFlows: transit.routeEdgeFlows.map((edge) => ({ ...edge })) }),
        travelDurationSeconds: transit.travelDurationSeconds,
      }),
    );
  }
}
