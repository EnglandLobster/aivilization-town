/**
 * What else ends when somebody is gone from the town, dead, away for good or settled in another,
 * beside their body, job, trade and money (world events): they stop counting in groups, their
 * agreements end (those of somebody who moved to another town stand, and only their offers lapse;
 * a lease of a house of theirs goes with the house, and what they were owed goes the way the house
 * does), the rooms they rented are free again, and their own running
 * wake and reminders are over. A home their family goes on living in stays rented in their name. One set of effects for both, in the commit that takes them away.
 */
import {
  agreementPassed,
  agreementsWithoutFirm,
  agreementsWithoutParty,
  applyAgreementEvents,
  debtClosedByEstate,
  offersWithoutParty,
  endedEarly,
} from '@aivilization/agreements';
import type { AgreementEvent } from '@aivilization/agreements';
import { applyGroupEvent, groupsWithoutDeceased, type GroupEvent } from '@aivilization/information';
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  affairsElsewhereOf,
  certificateEscrow,
  publicServiceBalance,
  civNeighbours,
  enterprisePartyId,
  livesInTown,
  readCivMigration,
  resolveAgentResidenceLocationId,
  serviceStateOf,
  townMailSentEvent,
  visitorsHomeOf,
  type HouseholdEstateSuccession,
  type EarnedWageLeftOwingPayload,
  type WorldEvent,
  TOWN_PARTY,
} from '@aivilization/world';
import { agreementRulesOf } from './agreements/agreementPolicy';
import { mergeStepEffects, settleTransfers, withSecurityReleases } from './agreements/settlement';
import { familyOf } from './household/family';
import { householdEstateSuccession } from './household/householdRegistry';
import { leasesWithTitles } from './housing/leaseWithTitle';
import { leasesWithFirm } from './housing/renting';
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

type Going = {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly requestId: string;
  readonly going: readonly {
    readonly residentId: string;
    readonly cause: NonNullable<ResidentRuntimeState['gone']>['cause'];
    /** Who comes into what was theirs, as into their house; nobody: the town. */
    readonly heirIds: readonly string[];
    /** The towns to tell; absent: whom this town tells of its own accord. */
    readonly tells?: readonly string[];
  }[];
  /** The world facts of their going, before these effects. */
  readonly worldEvents: readonly WorldEvent[];
};

export function effectsOfGoing(input: Going): OpenSocietyEffects {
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
  // A firm they ran goes on with somebody else in charge: so do the contracts of its staff.
  if (agreements !== undefined)
    for (const event of input.worldEvents) {
      if (event.type !== 'EnterprisePartnersChanged') continue;
      const { enterpriseId, managerAgentId } = event.payload;
      for (const { id, status, legs } of Object.values(agreements.agreements)) {
        const job = legs.find((leg) => leg.kind === 'employ' && leg.enterpriseId === enterpriseId);
        if (status !== 'accepted' || job?.kind !== 'employ' || !gone.has(job.from)) continue;
        const toId = String(managerAgentId);
        const leaving = (partyId: string) => partyId !== job.to;
        const contract =
          job.to === toId
            ? []
            : agreementPassed(agreements, { agreementId: id, leaving, toId, at });
        agreements = applyAgreementEvents(agreements, contract);
        agreementEvents.push(...contract);
      }
    }
  // And so does the shop they had rented for it.
  const kept: WorldEvent[] = [];
  if (agreements !== undefined)
    for (const event of input.worldEvents) {
      if (event.type !== 'EnterprisePartnersChanged') continue;
      const { enterpriseId } = event.payload;
      const leftBy = String(state.world.enterprises[enterpriseId]?.ownerAgentId);
      if (!gone.has(leftBy)) continue;
      const lease = leasesWithFirm(
        { state: { ...state, agreements }, manifest, requestId: `${requestId}:${enterpriseId}` },
        { enterpriseId, leftBy },
      );
      kept.push(...(lease.worldEvents ?? []));
      agreements = applyAgreementEvents(agreements, lease.agreementEvents ?? []);
      agreementEvents.push(...(lease.agreementEvents ?? []));
    }
  const keptGrants = new Set(
    kept.flatMap((one) => (one.type === 'ServiceUseRightPassed' ? [one.payload.grantId] : [])),
  );
  const keptLeases = new Set(
    [...keptGrants].map((id) => serviceStateOf(state.world).useRights[id]!.agreementId),
  );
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
      // Offers cannot outlive their seller. Partnership exits already paid out
      // the share on the enterprise ledger. A policy passes intact like a secured claim.
      const certs = agreements.certificates;
      if (certs) {
        for (const ask of Object.values(certs.asks))
          if (ask.status === 'open' && ask.sellerId === id)
            add([
              {
                type: 'CertificateAskChanged',
                change: 'withdrawn',
                ask: { ...ask, status: 'withdrawn' },
              },
            ]);
        for (const s of Object.values(certs.series)) {
          if (s.status !== 'open') continue;
          const departs = s.issuerId === id;
          const lots = s.lots.flatMap((lot) => {
            if (lot.holderId !== id) return [lot];
            if (
              s.kind === 'share' &&
              input.worldEvents.some(
                (e) =>
                  e.type === 'EnterprisePartnersChanged' &&
                  e.payload.enterpriseId === s.enterpriseId,
              )
            )
              return [];
            if (cause === 'lives-elsewhere') return [lot];
            return [{ ...lot, holderId: heirIds[0] ?? TOWN_PARTY, since: at }];
          });
          if (departs || s.lots.some((l) => l.holderId === id))
            add([
              {
                type: 'CertificateChanged',
                change: 'passed',
                certificate: { ...s, lots, ...(departs ? { offerUntil: at } : {}) },
              },
            ]);
        }
      }
      // What they rented is given back, and their deposit due.
      if (cause !== 'lives-elsewhere' || !familyStaysAt(state, id, gone))
        for (const { agreementId } of tenanciesInForce(state, id))
          if (
            !keptLeases.has(agreementId) &&
            agreements.agreements[agreementId]!.status === 'accepted'
          )
            add(
              endedEarly(agreements, {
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
        !keptGrants.has(right.grantId) &&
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
        sequence: state.worldSequence + input.worldEvents.length + kept.length + index + 1,
        payload: { grantId, at },
      }),
    );
  const residents = [...gone].flatMap(([id, cause]): ResidentRuntimeState[] => {
    const resident = state.residents[id];
    return resident === undefined ? [] : [{ ...resident, gone: { at, cause } }];
  });
  const effects: OpenSocietyEffects = {
    worldEvents: [
      ...input.worldEvents,
      ...kept.map((event, index) => ({
        ...event,
        sequence: state.worldSequence + input.worldEvents.length + index + 1,
      })),
      ...rooms,
    ],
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
  const paid =
    agreements === undefined
      ? effects
      : withSecurityReleases({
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
  return mergeStepEffects(paid, otherTownsTold(input, applyOpenSocietyEffects(state, paid)));
}

/** The other towns that know them hear that they are gone, after any money that goes there. */
function otherTownsTold(input: Going, running: OpenSocietyState): OpenSocietyEffects {
  const { state, manifest, requestId } = input;
  const { federation, enabled } = readCivMigration(state.world) ?? {};
  if (federation === undefined || enabled?.migration !== true) return {};
  const letters = input.going
    .filter(({ cause }) => cause !== 'lives-elsewhere')
    .flatMap(({ residentId: personId, cause, heirIds, tells }) => {
      const home = visitorsHomeOf(state.world, personId);
      const heirs = heirIds
        .filter((id) => state.world.agents[id] !== undefined)
        .map((id) => ({
          ...introduced({ state, manifest }, id),
          townId: livesInTown(state.world, id) ?? federation.townId,
        }));
      // Whoever was only here for a while: their own town knows whom to tell.
      return (tells ?? (home === undefined ? civNeighbours(federation) : [home])).map((toTown) => ({
        toTown,
        payload: { personId, cause, ...(heirs.length === 0 ? {} : { heirs }) },
      }));
    });
  return letters.length === 0
    ? {}
    : {
        worldEvents: letters.map((letter, index) =>
          townMailSentEvent({
            projection: running.world,
            federation,
            simulationId: manifest.simulationId,
            requestId: `${requestId}:gone`,
            nextSequence: running.worldSequence + index + 1,
            kind: 'people.gone',
            ...letter,
          }),
        ),
      };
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
 * What somebody dead owed people, firms and the town, here and in other towns, is paid by whoever
 * inherited their money, up to what each came into (the bank here was paid before them, in the
 * settlement), the earliest due first. Money for another town goes there as theirs, and that town
 * pays with it (`migration/mail.ts`). What all of it does not cover is over. Where they were only
 * out for a while, what is left once the debts of that town are paid goes home, to the town that
 * settles their estate.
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
            ? [{ id: to.kind === 'resident' ? to.id : TOWN_PARTY, left: Math.floor(amount) }]
            : [],
        )
      : [],
  );
  /** So much of a debt, from each heir as far as their share goes. */
  const from = (cents: number) =>
    inherited.flatMap((share) => {
      const amountCents = Math.min(cents, share.left);
      if (amountCents <= 0) return [];
      share.left -= amountCents;
      cents -= amountCents;
      return [{ from: share.id, amountCents }];
    });
  let effects = input.before;
  let running = applyOpenSocietyEffects(state, effects);
  const { obligations, openObligations } = running.agreements!;
  const here = openObligations
    .map((id) => obligations[id]!)
    .filter(({ debtorId }) => debtorId === residentId)
    .map((debt) => ({ id: debt.id, dueAt: debt.dueAt, debt }));
  const home = visitorsHomeOf(state.world, residentId);
  const elsewhere =
    home !== undefined
      ? []
      : affairsElsewhereOf(state.world, residentId).flatMap(({ townId, affair, moneySent }) =>
          affair.kind === 'debt' && !moneySent
            ? [{ id: affair.id, dueAt: affair.dueAt, townId, affair }]
            : [],
        );
  const toSend = new Map<string, Map<string, number>>();
  const send = (townId: string, payerId: string, cents: number) => {
    const byPayer = toSend.get(townId) ?? new Map<string, number>();
    toSend.set(townId, byPayer.set(payerId, (byPayer.get(payerId) ?? 0) + cents));
  };
  for (const one of [...here, ...elsewhere].sort(
    (a, b) => a.dueAt - b.dueAt || a.id.localeCompare(b.id, 'en'),
  )) {
    if ('affair' in one) {
      const { amountCents, wholeCents = amountCents } = one.affair;
      for (const part of from(wholeCents)) send(one.townId, part.from, part.amountCents);
      continue;
    }
    const { debt } = one;
    const due = debt.content.kind === 'money' ? debt.content.amountCents : 0;
    const series =
      debt.source.kind === 'certificate'
        ? running.agreements!.certificates?.series[debt.source.id]
        : undefined;
    const escrow = certificateEscrow(debt.source.id);
    const pledged = series
      ? Math.min(
          due,
          series.kind === 'bond' ? series.depositCents : due,
          publicServiceBalance(running.world, escrow),
        )
      : 0;
    const parts = [
      ...(pledged ? [{ from: escrow, amountCents: pledged, what: 'claim' as const }] : []),
      ...from(due - pledged),
    ];
    const paid = parts.reduce((sum, { amountCents }) => sum + amountCents, 0);
    const transfers = parts
      .filter((part) => part.from !== debt.creditorId)
      .map((part) => ({ ...part, to: debt.creditorId }));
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
  if (home !== undefined) for (const { id, left } of inherited) if (left > 0) send(home, id, left);
  const { federation } = readCivMigration(state.world) ?? {};
  for (const [toTown, byPayer] of toSend)
    for (const [fromId, amountCents] of byPayer) {
      const mail: OpenSocietyEffects = {
        worldEvents: [
          townMailSentEvent({
            projection: running.world,
            federation: federation!,
            simulationId: manifest.simulationId,
            requestId: `${requestId}:estate`,
            nextSequence: running.worldSequence + 1,
            kind: 'people.money',
            toTown,
            payload: { personId: residentId, amountCents, fromId },
          }),
        ],
      };
      effects = mergeStepEffects(effects, mail);
      running = applyOpenSocietyEffects(running, mail);
    }
  return effects;
}
