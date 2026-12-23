/**
 * What else ends when somebody is gone from the town, dead, away for good or settled in another,
 * beside their body, job, trade and money (world events): they stop counting in groups, their
 * agreements end, the rooms they rented are free again, and their own running
 * wake and reminders are over. One set of effects for both, in the commit that takes them away.
 */
import { agreementsWithoutParty, applyAgreementEvents } from '@aivilization/agreements';
import type { AgreementEvent } from '@aivilization/agreements';
import { applyGroupEvent, groupsWithoutDeceased, type GroupEvent } from '@aivilization/information';
import { createEventEnvelope } from '@aivilization/sim-core';
import { serviceStateOf, type WorldEvent } from '@aivilization/world';
import { withAddressedWakes } from './attention';
import type {
  OpenSocietyEffects,
  OpenSocietyManifest,
  OpenSocietyState,
  ResidentRuntimeState,
} from './types';

/** Money they owe that has fallen due, or that they have already failed to pay. */
export function dueDebtOf(
  state: OpenSocietyState,
  residentId: string,
): { readonly id: string; readonly amountCents: number } | undefined {
  const now = state.world.clock.now;
  for (const one of Object.values(state.agreements?.obligations ?? {}))
    if (
      one.debtorId === residentId &&
      one.content.kind === 'money' &&
      (one.status === 'defaulted' || (one.status === 'open' && one.dueAt <= now))
    )
      return { id: one.id, amountCents: one.content.amountCents };
  return undefined;
}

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
  let { groups, agreements } = state;
  const groupEvents: GroupEvent[] = [];
  const agreementEvents: AgreementEvent[] = [];
  for (const id of gone.keys()) {
    const left = groupsWithoutDeceased(groups, id);
    groups = left.reduce(applyGroupEvent, groups);
    groupEvents.push(...left);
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
      ...(groupEvents.length ? { groupEvents } : {}),
      ...(agreementEvents.length ? { agreementEvents } : {}),
    },
    'system',
    at,
  );
}
