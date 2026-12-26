import {
  startResidentRest,
  interruptResidentRest,
  type ResidentialPhysiologyCapPolicy,
  RESIDENT_REST_POLICY,
} from '@aivilization/society';
import {
  createEventEnvelope,
  refusal,
  refusalCodeOf,
  type CommandEnvelope,
} from '@aivilization/sim-core';
import { assertResidentRestTimeCompatibility } from './residentRestTime';
import type { WorldCommandPolicies } from './agentActions';
import { assertAgentSleepPayload } from './commands';
import { RESIDENT_ACTIVITY_PROGRESS_VERSION, type WorldEvent } from './events';
import type { WorldProjection } from './projection';
import {
  makeEvent,
  makeMemoryEvent,
  parsePayload,
  rejectCommand,
  resolveCommandAgent,
  resolveRecoveryMaximum,
} from './handlers/shared';
import { resolveSleepRecoveryMultiplier } from './handlers/physiology';

export function handleElapsedSleep(input: {
  readonly command: CommandEnvelope<'AgentSleep', unknown>;
  readonly projection: WorldProjection;
  readonly energyRecoveryPerSecond: number;
  readonly maxEnergy: number;
  readonly residentialPhysiologyCaps?: ResidentialPhysiologyCapPolicy;
  readonly sleepRecoveryMultipliers?: Readonly<Record<number, number>>;
  readonly nextSequence: number;
}): WorldEvent[] {
  const state = input.projection.residentRest;
  if (!state) return rejectCommand(input, 'AgentSleep', 'resident-rest-not-enabled');
  const agent = resolveCommandAgent(input.projection, input.command);
  if (input.projection.transitByAgent?.[agent.agentId] !== undefined)
    return rejectCommand(input, 'AgentSleep', refusal('agent-in-transit'));
  const parsed = parsePayload(() => assertAgentSleepPayload(input.command.payload));
  if (parsed.status === 'invalid') return rejectCommand(input, 'AgentSleep', parsed.reason);
  const cap = resolveRecoveryMaximum({
    agent,
    policy: input.residentialPhysiologyCaps,
    fallback: input.maxEnergy,
    field: 'maxEnergy',
  });
  if (cap.status === 'rejected') return rejectCommand(input, 'AgentSleep', cap.reason);
  const recoveryMultiplier = resolveSleepRecoveryMultiplier(
    agent.residentialTier,
    input.sleepRecoveryMultipliers,
  );
  const decision = startResidentRest({
    state,
    actorId: agent.agentId,
    id: `${input.command.id}:rest`,
    locationId: agent.locationId ?? '',
    at: input.projection.clock.now,
    durationMs: parsed.payload.durationSeconds * 1000,
    energyPerSecond: input.energyRecoveryPerSecond * recoveryMultiplier,
    maximum: cap.value,
  });
  if (!decision.accepted) return rejectCommand(input, 'AgentSleep', decision.reason);
  const event = decision.events[0]!;
  return [
    makeEvent(input, 0, 'ResidentRestSessionChanged', {
      previousRevision: event.previousRevision,
      session: event.session,
    }),
    makeEvent(input, 1, 'AgentActivityTimeCommitted', {
      agentId: agent.agentId,
      activity: 'sleep',
      commandType: 'AgentSleep',
      policyVersion: RESIDENT_ACTIVITY_PROGRESS_VERSION,
      settlementTiming: 'effects-during-activity',
      startedAt: event.session.startedAt,
      availableAt: event.session.until,
      durationSeconds: parsed.payload.durationSeconds,
    }),
    makeMemoryEvent(input, 2, {
      summary: `Started sleeping until ${event.session.until}; recovery depends on elapsed time.`,
      status: 'succeeded',
      tags: ['sleep-started'],
    }),
  ];
}

/** Explicit exception to the generic busy rejection, with exact ownership and reservation checks. */
export function handleStopResidentRest(input: {
  readonly command: CommandEnvelope<'AgentStopRest', unknown>;
  readonly projection: WorldProjection;
  readonly nextSequence: number;
}): WorldEvent[] {
  const state = input.projection.residentRest,
    payload = input.command.payload;
  if (!state) return rejectCommand(input, 'AgentStopRest', 'resident-rest-not-enabled');
  if (
    !payload ||
    typeof payload !== 'object' ||
    Array.isArray(payload) ||
    Object.keys(payload).sort().join(',') !== 'expectedRevision,id' ||
    !('id' in payload) ||
    typeof payload.id !== 'string' ||
    !('expectedRevision' in payload) ||
    typeof payload.expectedRevision !== 'number'
  )
    return rejectCommand(input, 'AgentStopRest', 'invalid-rest-interruption-payload');
  const actor = resolveCommandAgent(input.projection, input.command);
  const decision = interruptResidentRest({
    state,
    actorId: actor.agentId,
    id: payload.id,
    expectedRevision: payload.expectedRevision,
    at: input.projection.clock.now,
  });
  if (!decision.accepted) return rejectCommand(input, 'AgentStopRest', decision.reason);
  const event = decision.events[0]!,
    session = event.session;
  const reservation = input.projection.activityTimeByAgent[actor.agentId];
  if (
    !reservation ||
    reservation.policyVersion !== RESIDENT_ACTIVITY_PROGRESS_VERSION ||
    reservation.commandType !== 'AgentSleep' ||
    reservation.startedAt !== session.startedAt ||
    reservation.availableAt !== session.until
  )
    return rejectCommand(input, 'AgentStopRest', 'rest-interruption-reservation-mismatch');
  return [
    makeEvent(input, 0, 'ResidentRestSessionChanged', {
      previousRevision: event.previousRevision,
      session,
    }),
    makeMemoryEvent(input, 1, {
      summary: `Personally stopped sleeping after ${session.elapsedMs / 1000} seconds.`,
      status: 'succeeded',
      tags: ['sleep-interrupted'],
    }),
  ];
}

/** The sleep of somebody who is taken out of where they lie is over; none where they are awake. */
export function residentRestBroken(input: {
  readonly projection: WorldProjection;
  readonly actorId: string;
}): Extract<WorldEvent, { readonly type: 'ResidentRestSessionChanged' }>['payload'] | undefined {
  const { projection: w, actorId } = input;
  const id = w.residentRest?.activeByActor[actorId];
  if (id === undefined) return undefined;
  const session = w.residentRest!.sessions[id]!;
  const decision = interruptResidentRest({
    state: w.residentRest!,
    actorId,
    id,
    expectedRevision: session.revision,
    at: w.clock.now,
  });
  if (!decision.accepted) throw new Error(`rest-not-broken:${refusalCodeOf(decision.reason)}`);
  const { previousRevision, session: broken } = decision.events[0]!;
  return { previousRevision, session: broken };
}
