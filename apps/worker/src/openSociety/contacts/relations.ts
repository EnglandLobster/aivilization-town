/**
 * Whose contacts people have because of what they are to each other.
 *
 * Family, an owner and those who work for them, all who signed an agreement and whoever took over a
 * side of it, a landlord and their tenant: each has the other's, from the opening for those who
 * open so, and from the moment it comes about for the rest. Everybody else has to be asked.
 */
import type { AgreementEvent, AgreementsState, Obligation } from '@aivilization/agreements';
import {
  CONTACT_BOOK_VERSION,
  withContact,
  type ContactBookState,
  type ContactSource,
} from '@aivilization/information';
import {
  parseEnterprisePartyId,
  readStateOwnedState,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import { insidersOf } from '@aivilization/enterprise';
import { familyOf } from '../household/family';
import type { HouseholdEvent } from '../household/householdTypes';
import type { OpenSocietyState } from '../types';

type Tie = {
  readonly between: readonly [string, string];
  readonly source: Extract<ContactSource, 'family' | 'employment' | 'agreement' | 'tenancy'>;
  readonly factId: string;
};

/** The person one reaches at a party: themselves, or who runs the firm. */
const personOf = (w: WorldProjection, partyId: string): string => {
  const { [parseEnterprisePartyId(partyId) ?? partyId]: firm } = w.enterprises;
  return firm?.ownerAgentId ?? partyId;
};

const staffTies = (w: WorldProjection, enterpriseId: string): readonly Tie[] => {
  const firm = w.enterprises[enterpriseId];
  return (firm?.employeeAgentIds ?? []).map((id) => ({
    between: [firm!.ownerAgentId, id],
    source: 'employment',
    factId: `employment:${enterpriseId}`,
  }));
};

function worldTies(state: OpenSocietyState, event: WorldEvent): readonly Tie[] {
  const { world } = state;
  switch (event.type) {
    case 'EnterpriseMemberJoined': {
      const { enterpriseId, agentId } = event.payload;
      return staffTies(world, enterpriseId).filter(({ between }) => between[1] === agentId);
    }
    // Partners can reach each other, and whoever runs the firm now its staff.
    case 'EnterprisePartnersChanged': {
      const { enterpriseId } = event.payload;
      const holders = insidersOf(world.enterprises[enterpriseId]!);
      return [
        ...holders.flatMap((id, index) =>
          holders.slice(index + 1).map(
            (other): Tie => ({
              between: [id, other],
              source: 'employment',
              factId: `partners:${enterpriseId}`,
            }),
          ),
        ),
        ...staffTies(world, enterpriseId),
      ];
    }
    // The town may have put somebody else in charge of a firm of its own.
    case 'ResidentPublicGovernanceCommitted':
      return Object.keys(readStateOwnedState(world)?.enterprises ?? {}).flatMap((id) =>
        staffTies(world, id),
      );
    case 'LeaseSigned':
    case 'LeaseTransferred': {
      const { leaseId, lessorId, lesseeId } = event.payload;
      return [{ between: [lessorId, lesseeId], source: 'tenancy', factId: leaseId }];
    }
    case 'ResidentBorn': {
      const { residentId, partnerIds = [] } = event.payload;
      const family = partnerIds.flatMap((id) => [id, ...familyOf(state, id).map((one) => one.id)]);
      return familyTies([residentId], family, `birth:${residentId}`);
    }
    default:
      return [];
  }
}

const familyTies = (
  these: readonly string[],
  those: readonly string[],
  factId: string,
): readonly Tie[] =>
  these.flatMap((a) => those.map((b): Tie => ({ between: [a, b], source: 'family', factId })));

function householdTies(state: OpenSocietyState, event: HouseholdEvent): readonly Tie[] {
  if (event.type !== 'HouseholdPartnershipStarted') return [];
  const { id, memberIds } = event.partnership;
  const [a, b] = memberIds.map((one) => [one, ...familyOf(state, one).map((kin) => kin.id)]);
  return [...familyTies([memberIds[0]!], b!, id), ...familyTies([memberIds[1]!], a!, id)];
}

const pairs = (ids: readonly string[]) =>
  ids.flatMap((id, index) => ids.slice(index + 1).map((other) => [id, other] as const));

const debtTie = ({ debtorId, creditorId, source }: Obligation): Tie => ({
  between: [debtorId, creditorId],
  source: 'agreement',
  factId: source.id,
});

/** An agreement ties all who signed it; so does taking over a side of what is owed by it. */
function agreementTies(event: AgreementEvent): readonly Tie[] {
  if (event.type === 'AgreementChanged' && event.change === 'accepted') {
    const { id, proposerId, counterpartyIds } = event.agreement;
    return pairs([proposerId, ...counterpartyIds]).map(
      (between): Tie => ({ between, source: 'agreement', factId: id }),
    );
  }
  return event.type === 'ObligationChanged' &&
    event.change === 'assigned' &&
    event.obligation.source.kind === 'agreement'
    ? [debtTie(event.obligation)]
    : [];
}

function tied(
  book: ContactBookState,
  w: WorldProjection,
  ties: readonly Tie[],
  at: number,
): ContactBookState {
  let next = book;
  for (const { between, source, factId } of ties) {
    const [a, b] = between.map((party) => personOf(w, party));
    // The town, its bank and whoever is outside have a counter, not a contact.
    if (a === b || w.agents[a!] === undefined || w.agents[b!] === undefined) continue;
    for (const [ownerId, contactId] of [
      [a!, b!],
      [b!, a!],
    ] as const)
      next = withContact(next, {
        version: CONTACT_BOOK_VERSION,
        ownerId,
        contactId,
        source,
        sourceFactId: factId,
        addedAt: at,
      });
  }
  return next;
}

/** The ties a town opens with, besides its households. */
export function withOpeningTies(
  book: ContactBookState,
  w: WorldProjection,
  agreements: AgreementsState,
): ContactBookState {
  const owed = Object.values(agreements.obligations)
    .filter(({ source }) => source.kind === 'agreement' || source.kind === 'opening')
    .map(debtTie);
  const staff = Object.keys(w.enterprises).flatMap((id) => staffTies(w, id));
  return tied(book, w, [...staff, ...owed], w.clock.now);
}

/** The state after a commit, with the contacts that came with what it made of people. */
export function withNewTies(
  state: OpenSocietyState,
  effects: {
    readonly worldEvents?: readonly WorldEvent[];
    readonly householdEvents?: readonly HouseholdEvent[];
    readonly agreementEvents?: readonly AgreementEvent[];
  },
): OpenSocietyState {
  const contacts = state.w2b?.families['contacts'];
  if (contacts === undefined) return state;
  const ties = [
    ...(effects.worldEvents ?? []).flatMap((event) => worldTies(state, event)),
    ...(effects.householdEvents ?? []).flatMap((event) => householdTies(state, event)),
    ...(effects.agreementEvents ?? []).flatMap(agreementTies),
  ];
  if (ties.length === 0) return state;
  const book = contacts as unknown as ContactBookState;
  const next = tied(book, state.world, ties, state.world.clock.now);
  if (next === book) return state;
  return { ...state, w2b: { families: { ...state.w2b!.families, contacts: next } } };
}
