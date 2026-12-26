/**
 * Setting out for a place. The way is found once, when somebody leaves (`packages/traffic`): on foot,
 * on their own electric bicycle, or by bus with the walks and the wait that belong to it, by the
 * streets as they are this hour. The seat and the fare are taken there and then, and they are under
 * way until the time that was found is over.
 */
import {
  asLocationId,
  refusal,
  type CommandEnvelope,
  type RefusalReason,
} from '@aivilization/sim-core';
import { bestWay, EMPTY_ROADS, waysBetween, type Purpose, type Way } from '@aivilization/traffic';
import { assertAgentMoveToPayload } from '../commands';
import type { WorldEvent } from '../events';
import type { EbikeTerms } from '../gen2Terms';
import { countAgentsAtLocation, countTransitReservations } from '../locationOccupancy';
import { standingRoomOf, type WorldProjection } from '../projection';
import { busFare, trafficOf } from '../traffic';
import {
  makeAgentActivityTimeCommittedEvent,
  makeEvent,
  makeMemoryEvent,
  parsePayload,
  rejectCommand,
  resolveCommandAgent,
} from './shared';
import type { handleAdvanceSimulationTimeCommand } from './timeAdvance';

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

/** Why nobody more can set off for a place: as many are there, or on the way, as it has room for. */
export function placeFull(projection: WorldProjection, placeId: string): RefusalReason | undefined {
  const location = projection.locations[placeId];
  const room = location === undefined ? null : standingRoomOf(location);
  const id = asLocationId(placeId);
  const coming =
    countAgentsAtLocation(projection.agents, id) +
    countTransitReservations(projection.transitByAgent, id);
  return room !== null && coming >= room ? refusal('place-full', { placeId, room }) : undefined;
}

/** Every way a resident has to get to a place now, from where they are or from another place. */
export function waysFor(
  projection: WorldProjection,
  input: {
    readonly agentId: string;
    readonly to: string;
    readonly from?: string;
    readonly at?: number;
    readonly ebike?: EbikeTerms | undefined;
  },
): readonly Way[] {
  const traffic = trafficOf(projection);
  const agent = projection.agents[input.agentId];
  const from = input.from ?? agent?.locationId ?? undefined;
  const [here, there] = [from, input.to].map((id) =>
    id === undefined ? undefined : traffic?.streets.doors[id],
  );
  if (traffic === undefined || here === undefined || there === undefined) return [];
  const { now } = projection.clock;
  return waysBetween(traffic, {
    from: here,
    to: there,
    at: input.at ?? now,
    ebike: input.ebike !== undefined && hasOwnedEbike(agent, input.ebike.commodity, now),
  });
}

/** What somebody goes to a place for, as far as the place and their life tell. */
export function purposeOfGoing(w: WorldProjection, agentId: string, to: string): Purpose {
  const agent = w.agents[agentId];
  const place = w.locations[to];
  const works = Object.values(w.enterprises).some(
    ({ status, placeId, ownerAgentId, employeeAgentIds }) =>
      status === 'active' &&
      placeId === to &&
      (ownerAgentId === agentId || employeeAgentIds.some((id) => id === agentId)),
  );
  if (agent?.residenceLocationId === to) return 'home';
  const post = agent?.job ?? undefined;
  const labor = w.publicLabor?.configuration;
  if (works || (post !== undefined && labor?.occupationPlaces?.[post]?.includes(to) === true))
    return 'work';
  if (place?.kind === 'education') return 'school';
  if (place?.kind === 'healthcare') return 'care';
  if (place?.kind === 'food') return 'meal';
  if (place?.kind === 'market') return 'shopping';
  if (place?.kind === 'residence') return 'visit';
  return 'errand';
}

export function handleAgentMoveToCommand(input: {
  readonly command: CommandEnvelope<'AgentMoveTo', unknown>;
  readonly projection: WorldProjection;
  readonly ebike?: EbikeTerms;
  readonly nextSequence: number;
}): WorldEvent[] {
  const { projection } = input;
  const agent = resolveCommandAgent(projection, input.command);
  const parsed = parsePayload(() => assertAgentMoveToPayload(input.command.payload));
  if (parsed.status === 'invalid') return rejectCommand(input, 'AgentMoveTo', parsed.reason);
  const { targetLocationId: to, by, maxFareCents, reason = 'move' } = parsed.payload;
  const target = projection.locations[to];
  if (target === undefined)
    return rejectCommand(input, 'AgentMoveTo', `unknown target location ${to}`);
  if (agent.locationId === to) return rejectCommand(input, 'AgentMoveTo', `agent already at ${to}`);
  const full = placeFull(projection, to);
  if (full !== undefined) return rejectCommand(input, 'AgentMoveTo', full);
  const moved = (events: readonly WorldEvent[], seconds: number): WorldEvent[] => [
    ...events,
    makeMemoryEvent(input, events.length, {
      summary:
        seconds === 0
          ? `Moved to ${target.name}.`
          : `Set out for ${target.name}; arrival is due in ${seconds} seconds.`,
      status: 'succeeded',
      tags: ['move', to, target.kind],
      consolidationHint: {
        kind: 'habit',
        patternKey: `move:${to}`,
        statement: `Goes to ${target.name} for ${target.kind} activities.`,
      },
    }),
  ];
  const arrivedAtOnce = () =>
    moved(
      [
        makeEvent(input, 0, 'AgentLocationChanged', {
          agentId: agent.agentId,
          previousLocationId: agent.locationId,
          nextLocationId: to,
          reason,
        }),
      ],
      0,
    );
  const traffic = trafficOf(projection);
  if (traffic === undefined || agent.locationId === null) return arrivedAtOnce();

  if (by === 'ebike') {
    if (input.ebike === undefined)
      return rejectCommand(input, 'AgentMoveTo', 'ebike-movement-not-enabled');
    if (!hasOwnedEbike(agent, input.ebike.commodity, projection.clock.now))
      return rejectCommand(input, 'AgentMoveTo', refusal('ebike-unavailable'));
  }
  const ways = waysFor(projection, { agentId: agent.agentId, to, ebike: input.ebike });
  const way = bestWay(traffic, ways, {
    ...(by === undefined ? {} : { by }),
    maxCents: Math.min(maxFareCents ?? Infinity, agent.balance),
  });
  if (way === undefined) return rejectCommand(input, 'AgentMoveTo', noWay(ways, by, agent.balance));
  if (way.seconds === 0) return arrivedAtOnce();
  const { now } = projection.clock;
  // The same way on empty streets, by which it is known what the others on them cost.
  const usual = bestWay(
    traffic,
    waysBetween(
      { ...traffic, roads: EMPTY_ROADS },
      {
        from: traffic.streets.doors[agent.locationId]!,
        to: traffic.streets.doors[to]!,
        at: now,
        ebike: way.by === 'ebike',
      },
    ),
    { by: way.by },
  );
  return moved(
    [
      makeEvent(input, 0, 'AgentTravelStarted', {
        agentId: agent.agentId,
        fromLocationId: agent.locationId,
        toLocationId: to,
        by: way.by,
        purpose: purposeOfGoing(projection, agent.agentId, to),
        legs: way.legs,
        usualSeconds: usual?.seconds ?? way.seconds,
        travelDurationSeconds: way.seconds,
        departedAt: now,
        arrivesAt: now + way.seconds * 1000,
        ...(way.runs.length === 0 ? {} : { runs: way.runs }),
        ...(way.cents === 0
          ? {}
          : { fare: busFare(`${input.command.id}:fare`, agent.agentId, way.cents) }),
        reason,
      }),
      makeAgentActivityTimeCommittedEvent(input, 1, {
        agentId: agent.agentId,
        activity: 'travel',
        commandType: 'AgentMoveTo',
        durationSeconds: way.seconds,
        settlementTiming: 'effects-at-completion',
      }),
    ],
    way.seconds,
  );
}

/** Why somebody cannot go the way they want. */
export function noWay(
  ways: readonly Way[],
  by: Way['by'] | undefined,
  balance: number,
): RefusalReason {
  const wanted = ways.find((way) => way.by === by);
  if (wanted !== undefined)
    return wanted.cents > balance
      ? refusal('balance-short', { requiredCents: wanted.cents, availableCents: balance })
      : refusal('bus-fare-above', { fareCents: wanted.cents });
  return refusal(by === 'bus' ? 'no-bus-there-now' : 'route-unavailable');
}

export function appendCompletedTravelArrivals(input: {
  readonly input: Parameters<typeof handleAdvanceSimulationTimeCommand>[0];
  readonly events: WorldEvent[];
  readonly nextSimulationTime: number;
}): void {
  const arrived = Object.values(input.input.projection.transitByAgent ?? {})
    .filter(({ arrivesAt }) => arrivesAt <= input.nextSimulationTime)
    .sort((a, b) => a.arrivesAt - b.arrivesAt || a.agentId.localeCompare(b.agentId));
  for (const { agentId, fromLocationId, toLocationId, travelDurationSeconds } of arrived)
    input.events.push(
      makeEvent(input.input, input.events.length, 'AgentLocationChanged', {
        agentId,
        previousLocationId: fromLocationId,
        nextLocationId: toLocationId,
        reason: 'travel-arrival',
        travelDurationSeconds,
      }),
    );
}
