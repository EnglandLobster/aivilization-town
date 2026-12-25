/**
 * What else ends when somebody is gone from the town, dead, away for good or settled in another,
 * beside their body, job, trade and money (world events): they stop counting in groups, their
 * agreements end (those of somebody who moved to another town stand, and only their offers lapse;
 * a lease of a house of theirs goes with the house, and what they were owed goes the way the house
 * does), the rooms they rented are free again, and their own running
 * wake and reminders are over. A home their family goes on living in stays rented in their name. One set of effects for both, in the commit that takes them away.
 */
import {
  agreementsWithoutFirm,
  agreementsWithoutParty,
  applyAgreementEvents,
  debtClosedByEstate,
  offersWithoutParty,
  tenancyEnded,
} from '@aivilization/agreements';
import type { AgreementEvent } from '@aivilization/agreements';
import { applyGroupEvent, groupsWithoutDeceased, type GroupEvent } from '@aivilization/information';
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  civNeighbours,
  enterprisePartyId,
  isResidentPresent,
  livesInTown,
  readCivMigration,
  resolveAgentResidenceLocationId,
  serviceStateOf,
  townMailSentEvent,
  type HouseholdEstateSuccession,
  type EarnedWageLeftOwingPayload,
  type WorldEvent,
} from '@aivilization/world';
import { agreementRulesOf } from './agreements/agreementPolicy';
import { mergeStepEffects, settleTransfers, withSecurityReleases } from './agreements/settlement';
import { PUBLIC_CREDITOR } from './housing/publicRent';
import { familyOf } from './household/family';
import { householdEstateSuccession } from './household/householdRegistry';
import { leasesWithTitles } from './housing/leaseWithTitle';
import { tenanciesInForce } from './housing/residencePermit';
import { introduced } from './migration/people';
import { applyOpenSocietyEffects } from './state';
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

/** Whose what they had becomes, in the order the town recorded; none of `excludedIds`. */
export function successionOf(
  { household, households }: OpenSocietyState,
  residentId: string,
  excludedIds: readonly string[] = [],
): { readonly householdSuccession?: HouseholdEstateSuccession } {
  return household === undefined || households === undefined
    ? {}
    : {
        householdSuccession: {
          order: household.succession,
          ...householdEstateSuccession(households, residentId),
          excludedIds,
        },
      };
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
    /** Who comes into what was theirs, as into their house; nobody: the town. */
    readonly heirIds: readonly string[];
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
  if (agreements !== undefined) {
    const { graceMs } = agreementRulesOf(townDefinitionOf(manifest), {});
    const wagesBefore = Object.values(agreements.obligations).filter(
      ({ id, source }) => source.kind === 'wage' && /^W\d+$/u.test(id),
    ).length;
    const first = [
      ...passed,
      ...input.worldEvents
        .flatMap((event) => (event.type === 'EarnedWageLeftOwing' ? [event.payload] : []))
        .map((owing, index) => wageOwed(owing, wagesBefore + index + 1, at, graceMs)),
    ];
    agreements = applyAgreementEvents(agreements, first);
    agreementEvents.push(...first);
    // A firm that closed with its owner's estate: what it owed and was owed is theirs first.
    for (const event of input.worldEvents) {
      if (event.type !== 'ResidentEstateSettled') continue;
      const { residentId, closedEnterprises } = event.payload;
      for (const firmId of closedEnterprises) {
        const theirs = agreementsWithoutFirm(agreements, {
          partyId: enterprisePartyId(firmId),
          headId: residentId,
          divide: (amount) => [{ id: residentId, amount }],
          at,
        });
        agreements = applyAgreementEvents(agreements, theirs);
        agreementEvents.push(...theirs);
      }
    }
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
          .flatMap(([personId, cause]) => {
            const heirs = input.going
              .find(({ residentId }) => residentId === personId)!
              .heirIds.filter((id) => state.world.agents[id] !== undefined)
              .map((id) => ({
                ...introduced({ state, manifest }, id),
                townId: livesInTown(state.world, id) ?? federation.townId,
              }));
            return civNeighbours(federation).map((toTown) => ({
              personId,
              cause,
              ...(heirs.length === 0 ? {} : { heirs }),
              toTown,
            }));
          })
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
  const effects: OpenSocietyEffects = {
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
  if (agreements === undefined) return effects;
  return withSecurityReleases({
    state,
    manifest,
    requestId,
    before: input.going
      .filter(({ cause }) => cause !== 'lives-elsewhere')
      .reduce(
        (before, { residentId }) =>
          debtsPaidByEstate({ state, manifest, requestId, residentId, before }),
        effects,
      ),
  });
}

/** The pay a firm still owed somebody who is gone, as a debt of its own, due now. */
const wageOwed = (
  { enterpriseId, event }: EarnedWageLeftOwingPayload,
  number: number,
  at: number,
  graceMs: number,
): AgreementEvent => ({
  type: 'ObligationChanged',
  change: 'created',
  obligation: {
    id: `W${number}`,
    source: { kind: 'wage', id: event.claimId },
    debtorId: enterprisePartyId(enterpriseId),
    creditorId: event.actorId,
    content: { kind: 'money', amountCents: event.amountCents },
    dueAt: at,
    graceUntil: at + graceMs,
    status: 'open',
    createdAt: at,
  },
});

/**
 * What somebody dead owed people, firms and the town is paid by whoever inherited their money, up to
 * what each came into (the bank was paid before them, in the settlement), the earliest due first.
 * What that does not cover is over.
 */
function debtsPaidByEstate(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly requestId: string;
  readonly residentId: string;
  /** Their going, with what they were owed and what they rented settled. */
  readonly before: OpenSocietyEffects;
}): OpenSocietyEffects {
  const { state, manifest, requestId, residentId } = input;
  const inherited = (input.before.worldEvents ?? []).flatMap((event) =>
    event.type === 'ResidentEstateSettled' && event.payload.residentId === residentId
      ? event.payload.cash.flatMap(({ from, to, amount }) =>
          from.kind === 'estate' && (to.kind === 'resident' || to.kind === 'treasury')
            ? [{ id: to.kind === 'resident' ? to.id : PUBLIC_CREDITOR, left: Math.floor(amount) }]
            : [],
        )
      : [],
  );
  let effects = input.before;
  let running = applyOpenSocietyEffects(state, effects);
  const { obligations, openObligations } = running.agreements!;
  const debts = openObligations
    .map((id) => obligations[id]!)
    .filter(({ debtorId }) => debtorId === residentId)
    .sort((a, b) => a.dueAt - b.dueAt || a.id.localeCompare(b.id, 'en'));
  for (const debt of debts) {
    let owed = debt.content.kind === 'money' ? debt.content.amountCents : 0;
    let paid = 0;
    const transfers = inherited.flatMap((share) => {
      const amountCents = Math.min(owed, share.left);
      if (amountCents <= 0) return [];
      share.left -= amountCents;
      owed -= amountCents;
      paid += amountCents;
      return share.id === debt.creditorId
        ? []
        : [{ from: share.id, to: debt.creditorId, amountCents }];
    });
    const step: OpenSocietyEffects = {
      agreementEvents: debtClosedByEstate(running.agreements!, debt, paid, running.world.clock.now),
    };
    const settled =
      transfers.length === 0
        ? step
        : settleTransfers({
            state: running,
            manifest,
            ref: debt.id,
            reason: 'obligation',
            transfers,
            requestId: `${requestId}:estate-pays:${debt.id}`,
            before: step,
          });
    effects = mergeStepEffects(effects, settled);
    running = applyOpenSocietyEffects(running, settled);
  }
  return effects;
}
