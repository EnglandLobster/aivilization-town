/**
 * What else ends when somebody is gone from the town, dead, away for good or settled in another,
 * beside their body, job, trade and money (world events): they stop counting in groups, their
 * agreements end (those of somebody who moved to another town stand, and only their offers lapse;
 * a lease of a house of theirs goes with the house), the rooms they rented are free again, and their own running
 * wake and reminders are over. A home their family goes on living in stays rented in their name. One set of effects for both, in the commit that takes them away.
 */
import {
  agreementsWithoutParty,
  applyAgreementEvents,
  offersWithoutParty,
  tenancyEnded,
} from '@aivilization/agreements';
import type { AgreementEvent } from '@aivilization/agreements';
import { applyGroupEvent, groupsWithoutDeceased, type GroupEvent } from '@aivilization/information';
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  civNeighbours,
  isResidentPresent,
  readCivMigration,
  resolveAgentResidenceLocationId,
  serviceStateOf,
  townMailSentEvent,
  type WorldEvent,
} from '@aivilization/world';
import { agreementRulesOf } from './agreements/agreementPolicy';
import { familyOf } from './household/family';
import { leasesWithTitles } from './housing/leaseWithTitle';
import { tenanciesInForce } from './housing/residencePermit';
import { townDefinitionOf } from './townDefinition';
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

const homeOf = (state: OpenSocietyState, id: string) => {
  const agent = state.world.agents[id];
  return agent === undefined
    ? undefined
    : (resolveAgentResidenceLocationId(state.world, agent) ?? undefined);
};

/** Whether family of theirs goes on living in the home they leave: then it stays rented for them. */
function familyStaysAt(
  state: OpenSocietyState,
  id: string,
  gone: ReadonlyMap<string, unknown>,
): boolean {
  const home = homeOf(state, id);
  return (
    home !== undefined &&
    familyOf(state, id).some((one) => !gone.has(one.id) && homeOf(state, one.id) === home)
  );
}

export function effectsOfGoing(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly requestId: string;
  readonly going: readonly {
    readonly residentId: string;
    readonly cause: NonNullable<ResidentRuntimeState['gone']>['cause'];
    /** Who comes into what was theirs. */
    readonly heirIds?: readonly string[];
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
  // The houses they had are somebody else's already, and the leases on them go along.
  const { agreementEvents: passed, freed } = leasesWithTitles(input, input.worldEvents);
  if (agreements !== undefined && passed.length > 0) {
    agreements = applyAgreementEvents(agreements, passed);
    agreementEvents.push(...passed);
  }
  for (const { residentId: id, cause, heirIds } of input.going) {
    const left = groupsWithoutDeceased(groups, id);
    groups = left.reduce(applyGroupEvent, groups);
    groupEvents.push(...left);
    if (agreements) {
      // Whoever moves to another town still owes and is owed what they signed for here.
      const add = (events: readonly AgreementEvent[]) => {
        agreements = applyAgreementEvents(agreements!, events);
        agreementEvents.push(...events);
      };
      // What they rented is given back, and their deposit due.
      if (cause !== 'lives-elsewhere' || !familyStaysAt(state, id, gone))
        for (const { agreementId } of tenanciesInForce(state, id))
          if (agreements.agreements[agreementId]!.status === 'accepted')
            add(
              tenancyEnded(agreements, {
                agreementId,
                at,
                by: 'party-gone',
                graceMs: agreementRulesOf(townDefinitionOf(manifest), {}).graceMs,
              }),
            );
      add(
        cause === 'lives-elsewhere'
          ? offersWithoutParty(agreements, id, at)
          : agreementsWithoutParty(agreements, id, at, heirIds),
      );
    }
  }
  const own = new Set(
    freed.map(({ payload }) => (payload as { readonly grantId: string }).grantId),
  );
  const rooms = Object.values(serviceStateOf(state.world).useRights)
    .filter(
      (right) =>
        right.status === 'active' &&
        (gone.has(right.customerId) || own.has(right.grantId)) &&
        !(
          gone.get(right.customerId) === 'lives-elsewhere' &&
          right.locationId === homeOf(state, right.customerId) &&
          familyStaysAt(state, right.customerId, gone)
        ),
    )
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
  // The other towns that know them hear of it; whoever does not, forgets it.
  const { federation, enabled } = readCivMigration(state.world) ?? {};
  const told =
    federation === undefined || enabled?.migration !== true
      ? []
      : [...gone]
          .filter(
            ([id, cause]) => cause !== 'lives-elsewhere' && isResidentPresent(state.world, id),
          )
          .flatMap(([personId, cause]) =>
            civNeighbours(federation).map((toTown) => ({ personId, cause, toTown })),
          )
          .map(({ toTown, ...payload }, index) =>
            townMailSentEvent({
              projection: state.world,
              federation,
              simulationId: manifest.simulationId,
              requestId: `${requestId}:gone`,
              nextSequence:
                state.worldSequence + input.worldEvents.length + rooms.length + index + 1,
              kind: 'people.gone',
              toTown,
              payload,
            }),
          );
  const residents = [...gone].flatMap(([id, cause]): ResidentRuntimeState[] => {
    const resident = state.residents[id];
    return resident === undefined ? [] : [{ ...resident, gone: { at, cause } }];
  });
  return {
    worldEvents: [...input.worldEvents, ...rooms, ...told],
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
  };
}
