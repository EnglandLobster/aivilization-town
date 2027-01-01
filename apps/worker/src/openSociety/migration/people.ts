/**
 * Who a traveller is, read here when they leave, and what they have not settled here once they live
 * elsewhere. Everything comes from the town's own registers: family, contacts, practice, agreements,
 * cases and the bank.
 */
import {
  agreementParties,
  paidBefore,
  unsignedIn,
  type Agreement,
  type AgreementLeg,
  type Obligation,
} from '@aivilization/agreements';
import { dueInstallment, outstandingLoanDebt } from '@aivilization/credit';
import type {
  AffairElsewhere,
  Expecting,
  KnownPerson,
  MigrantPerson,
  PaidBy,
} from '@aivilization/society';
import {
  isInTown,
  parseEnterprisePartyId,
  readCivMigration,
  strangersOf,
  tradesOf,
  type TownMailContext,
  type WorldCommandPolicies,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import { createEventEnvelope } from '@aivilization/sim-core';
import { personOfParty } from '../agreements/agreementPolicy';
import { termsText } from '../agreements/agreementViews';
import { activePartnershipsOf, kinOf } from '../household/householdRegistry';
import { familyOf, lineageOf } from '../household/family';
import { ageDaysOf } from '../lifeCourse/legalCapacity';
import { residentIdentity } from '../residentIdentity';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

type AffairPolicies = Pick<WorldCommandPolicies, 'credit' | 'calendar'>;
type Town = { readonly state: OpenSocietyState; readonly manifest: OpenSocietyManifest };

/** Whom somebody has in their contact book. */
const contactIdsOf = ({ w2b }: OpenSocietyState, id: string): readonly string[] =>
  Object.values(
    (w2b?.families['contacts']?.['entries'] ?? {}) as Readonly<
      Record<string, { readonly ownerId: string; readonly contactId: string }>
    >,
  )
    .filter((one) => one.ownerId === id)
    .map((one) => one.contactId);

function knownPerson({ state, manifest }: Town, id: string, townId: string): KnownPerson {
  const { genderOf, parentsOf, ageDaysOf } = lineageOf(state);
  const gender = genderOf(id);
  const parentIds = parentsOf(id);
  const ageDays = ageDaysOf(id);
  return {
    id,
    displayName: residentIdentity(state, manifest, id)?.displayName ?? id,
    townId: isInTown(state.world, id) ?? townId,
    ...(gender === undefined ? {} : { gender }),
    ...(parentIds.length === 0 ? {} : { parentIds }),
    ...(ageDays === undefined ? {} : { bornAt: state.world.clock.now - ageDays * DAY_MS }),
  };
}

/** How somebody is known to a town that has never heard of them. */
export const introduced = (town: Town, id: string): KnownPerson =>
  knownPerson(town, id, readCivMigration(town.state.world)!.federation!.townId);

export function migrantPersonOf(
  town: Town & { readonly toTown: string; readonly policies: AffairPolicies },
  actorId: string,
): MigrantPerson {
  const { state, manifest, toTown } = town;
  const { world } = state;
  const agent = world.agents[actorId]!;
  const identity = residentIdentity(state, manifest, actorId);
  const ageDays = ageDaysOf(state, actorId);
  const { townId } = readCivMigration(world)!.federation!;
  const me = knownPerson(town, actorId, townId);
  const [partnership] =
    state.households === undefined ? [] : activePartnershipsOf(state.households, actorId);
  const kin = state.households === undefined ? [] : kinOf(state.households, actorId);
  const contactIds = contactIdsOf(state, actorId).filter((id) => world.agents[id] !== undefined);
  const here = affairsHereOf(town, actorId);
  const affairs = {
    ...readCivMigration(world)?.people?.affairs[actorId],
    ...(here.length === 0 ? {} : { [townId]: here }),
  };
  const knows = [
    ...new Set([
      ...familyOf(state, actorId).map((one) => one.id),
      ...contactIds,
      ...here.flatMap((one) => ('withId' in one && one.withId ? [one.withId] : [])),
    ]),
  ]
    .filter((id) => id !== actorId && world.agents[id] !== undefined)
    .sort()
    .map((id) => knownPerson(town, id, townId));
  return {
    displayName: identity?.displayName ?? actorId,
    background: identity?.background ?? '',
    physiology: { ...agent.physiology },
    educationScore: agent.educationScore,
    ...(agent.educationLevel === undefined ? {} : { educationLevel: agent.educationLevel }),
    residentialTier: agent.residentialTier,
    ...(ageDays === undefined ? {} : { ageDays }),
    ...(state.lifeCourse?.retirements[actorId] === undefined ? {} : { retired: true as const }),
    ...(me.gender === undefined ? {} : { gender: me.gender }),
    ...(me.parentIds === undefined ? {} : { parentIds: me.parentIds }),
    practiceMs: Object.fromEntries(
      tradesOf(world, actorId).map(({ trade, hours }) => [trade, hours * HOUR_MS]),
    ),
    ...(partnership === undefined
      ? {}
      : {
          partnership: {
            id: partnership.id,
            memberIds: partnership.memberIds,
            since: partnership.since,
          },
        }),
    ...(kin.length === 0 ? {} : { kin }),
    ...(knows.length === 0 ? {} : { knows }),
    ...(contactIds.length === 0 ? {} : { contactIds }),
    ...(Object.keys(affairs).length === 0
      ? {}
      : {
          affairs: Object.fromEntries(Object.entries(affairs).filter(([town]) => town !== toTown)),
        }),
  };
}

/** The child somebody carries: it moves with her, and is born in the town she lives in by then. */
export function expectingOf(
  { lifeCourse }: OpenSocietyState,
  actorId: string,
): { readonly expecting?: Expecting } {
  const pregnancy = Object.values(lifeCourse?.pregnancies ?? {}).find(
    (one) => one.carryingPartnerId === actorId && one.status === 'expecting',
  );
  if (pregnancy === undefined) return {};
  const { version: _version, status: _status, startedAt: _startedAt, ...expecting } = pregnancy;
  void [_version, _status, _startedAt];
  return { expecting };
}

/**
 * Whether an offer is signed where it was made: whoever takes a job, a place or what lies on the
 * table there is there. What money and the lorry carry can be signed from anywhere.
 */
export const isSignedThere = ({ legs }: Pick<Agreement, 'legs'>): boolean =>
  legs.some(
    (leg) =>
      ['act', 'employ', 'habit', 'pledge'].includes(leg.kind) ||
      (leg.kind === 'deliver' && leg.due === undefined),
  );
const atOnce = (leg: AgreementLeg, personId: string): number =>
  leg.kind === 'pay' && leg.due === undefined && leg.from === personId
    ? leg.amountCents - paidBefore(leg)
    : 0;

/**
 * What somebody has not settled here: offers waiting for an answer, debts and claims in money,
 * goods and deeds still to come, bank loans, open cases, and what of theirs lies here.
 */
export function affairsHereOf(
  town: Town & { readonly policies: AffairPolicies },
  personId: string,
): readonly AffairElsewhere[] {
  const { state, manifest, policies } = town;
  const { credit } = policies;
  const { world, agreements } = state;
  const now = world.clock.now;
  const nameOf = (partyId: string): string => {
    const firm = parseEnterprisePartyId(partyId);
    if (firm !== undefined) return world.enterprises[firm]?.name ?? firm;
    return partyId === 'public'
      ? '镇公共账户'
      : (residentIdentity(state, manifest, partyId)?.displayName ?? partyId);
  };
  const withPerson = (partyId: string) =>
    world.agents[partyId] === undefined ? {} : { withId: partyId };
  const owed = (one: Obligation): readonly AffairElsewhere[] => {
    const { id, dueAt, debtorId, creditorId, content, priceCents } = one;
    const other = debtorId === personId ? creditorId : debtorId;
    if (debtorId !== personId && creditorId !== personId) return [];
    const between = { id, ...withPerson(other), withName: nameOf(other), dueAt };
    if (content.kind === 'goods')
      return [
        {
          kind: 'delivery',
          ...between,
          // Of a firm, in the person of its owner.
          withId: personOfParty(world, other),
          gives: debtorId === personId,
          commodity: content.commodity,
          quantity: content.quantity,
          priceCents: priceCents ?? 0,
        },
      ];
    if (content.kind === 'deed')
      return [
        {
          kind: 'deed',
          ...between,
          does: debtorId === personId,
          text: content.text,
          ...(priceCents === undefined ? {} : { priceCents }),
        },
      ];
    if (one.content.kind !== 'money') return [];
    const { amountCents } = one.content;
    if (creditorId === personId)
      return [{ kind: 'claim', id, withName: nameOf(debtorId), amountCents, dueAt }];
    if (debtorId !== personId) return [];
    return [
      {
        kind: 'debt',
        id,
        ...withPerson(creditorId),
        withName: nameOf(creditorId),
        amountCents,
        dueAt,
        ...(one.source.kind === 'case' ? { anyPart: true } : {}),
        // The court takes what a judgment gave whenever there is some; the rest waits for them.
        ...(one.status === 'defaulted' && one.source.kind !== 'case' ? { defaulted: true } : {}),
      },
    ];
  };
  const obligations = (agreements?.openObligations ?? []).flatMap((id) =>
    owed(agreements!.obligations[id]!),
  );
  const offers = (agreements?.openAgreements ?? []).flatMap((id): AffairElsewhere[] => {
    const one = agreements!.agreements[id]!;
    const mine = one.proposerId === personId;
    if (!mine && !unsignedIn(one).includes(personId)) return [];
    const others = agreementParties(one).filter((other) => other !== personId);
    const [first] = others;
    const paysCents = one.legs.reduce((sum, leg) => sum + atOnce(leg, personId), 0);
    return [
      {
        kind: 'offer',
        id,
        ...(others.length === 1 ? withPerson(first!) : {}),
        withName: others.map(nameOf).join('、'),
        text: one.text,
        terms: termsText(state, manifest, policies, one, personId),
        expiresAt: one.expiresAt,
        ...(mine ? { mine } : {}),
        ...(paysCents === 0 ? {} : { paysCents }),
        ...(isSignedThere(one) ? { signedThere: true } : {}),
      },
    ];
  });
  const goods = Object.fromEntries(
    Object.entries(world.agents[personId]?.inventory ?? {}).filter(([, held]) => held >= 0.01),
  );
  const lying: readonly AffairElsewhere[] =
    Object.keys(goods).length === 0 ? [] : [{ kind: 'left-there', id: 'left-there', goods }];
  const loans = Object.values(world.bank?.loans ?? {}).flatMap((loan): AffairElsewhere[] => {
    if (credit === undefined || loan.borrowerAgentId !== personId || loan.status !== 'active')
      return [];
    const dueAt = (Math.floor(now / credit.accrualCadenceMs) + 1) * credit.accrualCadenceMs;
    return [
      {
        kind: 'debt',
        id: `loan:${loan.loanId}@${dueAt}`,
        withName: '镇银行',
        amountCents: Math.ceil(dueInstallment(loan, credit, dueAt).due),
        wholeCents: Math.ceil(outstandingLoanDebt(loan)),
        dueAt,
      },
    ];
  });
  const cases = (agreements?.openCases ?? []).flatMap((id): AffairElsewhere[] => {
    const one = agreements!.cases[id]!;
    if (one.filerId !== personId && one.respondentId !== personId) return [];
    const role = one.filerId === personId ? 'filer' : 'respondent';
    return [
      {
        kind: 'case',
        id,
        role,
        withName: nameOf(role === 'filer' ? one.respondentId : one.filerId),
        claim: one.claim,
      },
    ];
  });
  return [...offers, ...obligations, ...loans, ...cases, ...lying].sort((a, b) =>
    a.id < b.id ? -1 : 1,
  );
}

/** Who paid somebody here after an instant, in their own words. */
export const paidByOf =
  ({ state, manifest }: Town) =>
  (personId: string, since: number): readonly PaidBy[] =>
    Object.values(state.world.residentCommerce?.receipts ?? {})
      .filter((one) => one.toId === personId && one.at >= since && one.fromId !== personId)
      .sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1))
      .map((one) => ({
        id: one.fromId,
        displayName: residentIdentity(state, manifest, one.fromId)?.displayName ?? one.fromId,
        amountCents: one.amount,
        note: one.note,
      }));

/** The records of people this town did not know, and what goes with them: a name, no life here. */
export function peopleKnownEffects(
  context: Omit<TownMailContext, 'federation'>,
  known: readonly KnownPerson[],
  townId: string,
): OpenSocietyEffects {
  const strangers = strangersOf(context.projection, known, townId);
  if (strangers.length === 0) return {};
  const at = context.projection.clock.now;
  const event: WorldEvent = createEventEnvelope({
    id: `${context.requestId}:PeopleElsewhereKnown`,
    simulationId: context.simulationId,
    commandId: context.requestId,
    type: 'PeopleElsewhereKnown' as const,
    occurredAt: at,
    sequence: context.nextSequence,
    payload: { people: strangers, at },
  });
  return {
    worldEvents: [event],
    ...namesOf(strangers, at),
  };
}

/** The identities and records of people who live elsewhere. */
export const namesOf = (people: readonly KnownPerson[], at: number) => ({
  arrivals: people.map(({ id, displayName }) => ({ id, displayName, background: '' })),
  residents: people.map(({ id }) => ({
    actorId: id,
    lastTurnOrdinal: 0,
    nextWakeAt: at,
    wakeReason: 'lives-elsewhere',
    unreadMessageIds: [],
    gone: { at, cause: 'lives-elsewhere' as const },
  })),
});
