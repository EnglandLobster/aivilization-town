/**
 * What else ends when somebody is gone from the town, dead or by their own decision, beside their
 * body, job, trade and money (world events): they stop counting in collectives, groups and open
 * proposals, their agreements end, the rooms they rented are free again, and their own running
 * wake and reminders are over. One set of effects for both, in the commit that takes them away.
 */
import { agreementsWithoutParty, applyAgreementEvents } from '@aivilization/agreements';
import {
  applyCollaborationEvent,
  applyCollectiveEvent,
  applyCoordinationEvent,
  collectivesWithoutDeceased,
  coordinationWithoutDeceased,
  proposalsWithoutDeceased,
  type CollaborationEvent,
  type CollectiveEvent,
  type CoordinationEvent,
} from '@aivilization/collaboration';
import type { AgreementEvent } from '@aivilization/agreements';
import {
  applyCommunicationEvent,
  groupsWithoutDeceased,
  type CommunicationEvent,
} from '@aivilization/information';
import { createEventEnvelope } from '@aivilization/sim-core';
import { serviceStateOf, type WorldEvent } from '@aivilization/world';
import { withAddressedWakes } from './attention';
import type {
  OpenSocietyEffects,
  OpenSocietyManifest,
  OpenSocietyState,
  ResidentRuntimeState,
} from './types';

export function effectsOfGoing(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly requestId: string;
  readonly going: readonly {
    readonly residentId: string;
    readonly cause: NonNullable<ResidentRuntimeState['gone']>['cause'];
  }[];
  /** The world facts of their going, before these effects. */
  readonly worldEvents: readonly WorldEvent[];
}): OpenSocietyEffects {
  const { state, manifest, requestId } = input;
  const at = state.world.clock.now;
  const gone = new Map(input.going.map(({ residentId, cause }) => [residentId, cause]));
  let { collectives, coordination, collaboration, communication, agreements } = state;
  const collectiveEvents: CollectiveEvent[] = [];
  const coordinationEvents: CoordinationEvent[] = [];
  const collaborationEvents: CollaborationEvent[] = [];
  const communicationEvents: CommunicationEvent[] = [];
  const agreementEvents: AgreementEvent[] = [];
  for (const id of gone.keys()) {
    if (collectives) {
      const changed = collectivesWithoutDeceased(collectives, id);
      collectives = changed.reduce(applyCollectiveEvent, collectives);
      collectiveEvents.push(...changed);
    }
    if (coordination) {
      const changed = coordinationWithoutDeceased(coordination, id, at);
      coordination = changed.reduce(applyCoordinationEvent, coordination);
      coordinationEvents.push(...changed);
    }
    if (collaboration) {
      const changed = proposalsWithoutDeceased(collaboration, id, at);
      collaboration = changed.reduce(applyCollaborationEvent, collaboration);
      collaborationEvents.push(...changed);
    }
    if (communication) {
      const changed = groupsWithoutDeceased(communication, id, at);
      communication = changed.reduce(applyCommunicationEvent, communication);
      communicationEvents.push(...changed);
    }
    if (agreements) {
      const changed = agreementsWithoutParty(agreements, id, at);
      agreements = applyAgreementEvents(agreements, changed);
      agreementEvents.push(...changed);
    }
  }
  const rooms = Object.values(serviceStateOf(state.world).useRights)
    .filter((right) => right.status === 'active' && gone.has(right.customerId))
    .sort((a, b) => a.grantId.localeCompare(b.grantId, 'en'))
    .map(({ grantId }, index) =>
      createEventEnvelope({
        id: `${requestId}:room-freed:${grantId}`,
        simulationId: manifest.simulationId,
        type: 'ServiceUseRightExpired' as const,
        occurredAt: at,
        sequence: state.worldSequence + input.worldEvents.length + index + 1,
        payload: { grantId, at },
      }),
    );
  const residents = [...gone].flatMap(([id, cause]): ResidentRuntimeState[] => {
    const resident = state.residents[id];
    return resident === undefined ? [] : [{ ...resident, gone: { at, cause } }];
  });
  return withAddressedWakes(
    state,
    manifest.policy,
    {
      worldEvents: [...input.worldEvents, ...rooms],
      residents,
      turns: residents.flatMap(({ activeTurnId }) => {
        const turn = activeTurnId === undefined ? undefined : state.turns[activeTurnId];
        return turn?.status === 'running' ? [{ ...turn, status: 'completed' as const }] : [];
      }),
      reminders: Object.values(state.reminders)
        .filter((reminder) => gone.has(reminder.ownerId) && !reminder.done)
        .map((reminder) => ({ ...reminder, done: true })),
      ...(collectiveEvents.length ? { collectiveEvents } : {}),
      ...(coordinationEvents.length ? { coordinationEvents } : {}),
      ...(collaborationEvents.length ? { collaborationEvents } : {}),
      ...(communicationEvents.length ? { communicationEvents } : {}),
      ...(agreementEvents.length ? { agreementEvents } : {}),
    },
    'system',
    at,
  );
}
