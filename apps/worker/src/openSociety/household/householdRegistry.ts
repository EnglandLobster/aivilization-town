import { refusal } from '@aivilization/sim-core';
import type {
  HouseholdAgreement,
  HouseholdEvent,
  HouseholdKin,
  HouseholdPartnership,
  HouseholdProposal,
  HouseholdRegistryState,
} from './householdTypes';

/**
 * The household registry is a pure event-sourced state: every decision is recorded as one
 * `HouseholdEvent` and replay only applies those facts. No clock, world read or automatic choice is
 * made here, so a town replays byte for byte.
 *
 * Evidence level: `脚本`.
 */

const active = (s: { status: string }) => s.status === 'active';
const contains = (ids: readonly string[], id: string) => ids.includes(id);
const sameIds = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && [...a].sort().every((id, i) => id === [...b].sort()[i]);

export function sortedPair(a: string, b: string): readonly [string, string] {
  return a < b ? [a, b] : [b, a];
}

export function activePartnershipsOf(
  state: HouseholdRegistryState,
  residentId: string,
): readonly HouseholdPartnership[] {
  return Object.values(state.partnerships)
    .filter((p) => p.status === 'active' && contains(p.memberIds, residentId))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function activeKinOf(
  state: HouseholdRegistryState,
  residentId: string,
): readonly HouseholdKin[] {
  return Object.values(state.kin)
    .filter((k) => k.status === 'active' && contains(k.memberIds, residentId))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function activePartnersOf(
  state: HouseholdRegistryState,
  residentId: string,
  /** Optional current eligibility (for the living partner limit); absent keeps historical facts. */
  eligible: (id: string) => boolean = () => true,
): string[] {
  return [
    ...new Set(
      activePartnershipsOf(state, residentId).flatMap((p) =>
        p.memberIds.filter((id) => id !== residentId && eligible(id)),
      ),
    ),
  ].sort();
}

export function activeKinIdsOf(state: HouseholdRegistryState, residentId: string): string[] {
  return [
    ...new Set(
      activeKinOf(state, residentId).flatMap((k) => k.memberIds.filter((id) => id !== residentId)),
    ),
  ].sort();
}

function householdOf(
  state: HouseholdRegistryState,
  id: string,
): HouseholdPartnership | HouseholdKin | undefined {
  return state.partnerships[id] ?? state.kin[id];
}

export function membersOfHousehold(
  state: HouseholdRegistryState,
  householdId: string,
): readonly string[] | undefined {
  return householdOf(state, householdId)?.memberIds;
}

export function agreementsOf(
  state: HouseholdRegistryState,
  residentId: string,
): readonly HouseholdAgreement[] {
  return Object.values(state.agreements)
    .filter((a) => contains(a.memberIds, residentId))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function isRegisteredFamily(state: HouseholdRegistryState, a: string, b: string): boolean {
  return (
    activePartnershipsOf(state, a).some((p) => contains(p.memberIds, b)) ||
    activeKinOf(state, a).some((k) => contains(k.memberIds, b))
  );
}

function fail(reason: string): never {
  throw Error(reason);
}

function assertProposal(p: HouseholdProposal) {
  if (
    p.revision !== 1 ||
    p.status !== 'pending' ||
    p.proposerId === p.counterpartId ||
    !p.id ||
    !p.proposerId ||
    !p.counterpartId ||
    !Number.isSafeInteger(p.at) ||
    p.at < 0 ||
    (p.kind !== 'partnership' && p.kind !== 'kin')
  )
    fail('invalid-household-proposal');
}

function assertPartnership(p: HouseholdPartnership) {
  if (
    p.revision !== 1 ||
    p.status !== 'active' ||
    p.memberIds.length !== 2 ||
    p.memberIds[0] >= p.memberIds[1] ||
    !p.id ||
    !p.memberIds[0] ||
    !p.memberIds[1] ||
    !Number.isSafeInteger(p.since) ||
    p.since < 0
  )
    fail('invalid-household-partnership');
}

function assertKin(k: HouseholdKin) {
  if (
    k.revision !== 1 ||
    k.status !== 'active' ||
    k.memberIds.length < 2 ||
    new Set(k.memberIds).size !== k.memberIds.length ||
    !k.id ||
    !Number.isSafeInteger(k.registeredAt) ||
    k.registeredAt < 0
  )
    fail('invalid-household-kin');
}

function assertAgreement(a: HouseholdAgreement, members: readonly string[]) {
  if (
    a.revision !== 1 ||
    a.status !== 'proposed' ||
    a.memberIds.length < 2 ||
    new Set(a.memberIds).size !== a.memberIds.length ||
    a.signedBy.length !== 1 ||
    !contains(a.memberIds, a.signedBy[0]!) ||
    a.memberIds.some((id) => !contains(members, id)) ||
    !a.id ||
    !Number.isSafeInteger(a.signedAt) ||
    a.signedAt < 0 ||
    (a.kind !== 'cost-share' && a.kind !== 'care' && a.kind !== 'payment-limit')
  )
    fail('invalid-household-agreement');
  for (const value of Object.values(a.terms))
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
      fail('invalid-household-terms');
}

/**
 * Applies one household fact. Every branch only accepts the exact next revision; a rejected
 * packet throws and the whole journal commit is refused.
 */
export function applyHouseholdEvent(
  state: HouseholdRegistryState,
  event: HouseholdEvent,
): HouseholdRegistryState {
  switch (event.type) {
    case 'HouseholdProposed': {
      const p = event.proposal;
      assertProposal(p);
      if (state.proposals[p.id]) fail('household-proposal-already-exists');
      if (
        Object.values(state.proposals).some(
          (x) =>
            x.status === 'pending' &&
            x.kind === p.kind &&
            ((x.proposerId === p.proposerId && x.counterpartId === p.counterpartId) ||
              (x.proposerId === p.counterpartId && x.counterpartId === p.proposerId)),
        )
      )
        fail('household-proposal-already-pending');
      return { ...state, proposals: { ...state.proposals, [p.id]: p } };
    }
    case 'HouseholdProposalWithdrawn': {
      const p = state.proposals[event.proposalId];
      if (!p) fail('household-proposal-not-found');
      if (p.status !== 'pending' || p.revision !== event.previousRevision)
        fail(refusal('household-proposal-revision-conflict'));
      if (p.proposerId !== event.actorId) fail('household-proposer-only-withdraw');
      return {
        ...state,
        proposals: {
          ...state.proposals,
          [p.id]: { ...p, status: 'withdrawn' },
        },
      };
    }
    case 'HouseholdPartnershipAccepted': {
      const p = state.proposals[event.proposalId];
      if (!p || p.kind !== 'partnership') fail('household-partnership-proposal-not-found');
      if (p.status !== 'pending' || p.revision !== event.proposalRevision)
        fail(refusal('household-proposal-revision-conflict'));
      if (p.counterpartId !== event.actorId) fail('household-counterpart-only-accepts');
      assertPartnership(event.partnership);
      if (
        !sameIds(event.partnership.memberIds, [p.proposerId, p.counterpartId]) ||
        event.partnership.since !== event.at ||
        event.partnership.id !== `partnership-${p.id}`
      )
        fail('household-partnership-source-mismatch');
      if (state.partnerships[event.partnership.id]) fail('household-partnership-already-exists');
      if (
        activePartnershipsOf(state, p.proposerId).some((x) =>
          contains(x.memberIds, p.counterpartId),
        )
      )
        fail('household-partnership-already-active');
      return {
        ...state,
        proposals: { ...state.proposals, [p.id]: { ...p, status: 'accepted' } },
        partnerships: {
          ...state.partnerships,
          [event.partnership.id]: event.partnership,
        },
      };
    }
    case 'HouseholdKinAccepted': {
      const p = state.proposals[event.proposalId];
      if (!p || p.kind !== 'kin') fail('household-kin-proposal-not-found');
      if (p.status !== 'pending' || p.revision !== event.proposalRevision)
        fail(refusal('household-proposal-revision-conflict'));
      if (p.counterpartId !== event.actorId) fail('household-counterpart-only-accepts');
      assertKin(event.kin);
      if (
        !sameIds(event.kin.memberIds, [p.proposerId, p.counterpartId]) ||
        event.kin.registeredAt !== event.at ||
        event.kin.id !== `kin-${p.id}`
      )
        fail('household-kin-source-mismatch');
      if (state.kin[event.kin.id]) fail('household-kin-already-exists');
      return {
        ...state,
        proposals: { ...state.proposals, [p.id]: { ...p, status: 'accepted' } },
        kin: { ...state.kin, [event.kin.id]: event.kin },
      };
    }
    case 'HouseholdPartnershipEnded': {
      const p = state.partnerships[event.partnershipId];
      if (!p || !active(p)) fail('household-partnership-not-active');
      if (p.revision !== event.previousRevision)
        fail(refusal('household-partnership-revision-conflict'));
      if (!contains(p.memberIds, event.actorId)) fail('household-member-only-ends');
      const expected = Object.values(state.agreements)
        .filter((a) => a.status !== 'ended' && a.householdId === p.id)
        .map((a) => a.id)
        .sort();
      if (!sameIds(expected, event.agreementIds)) fail('household-end-agreement-set-mismatch');
      const agreements = { ...state.agreements };
      for (const id of expected) agreements[id] = { ...agreements[id]!, status: 'ended' };
      return {
        ...state,
        partnerships: {
          ...state.partnerships,
          [p.id]: { ...p, status: 'ended', endedAt: event.at, endedBy: event.actorId },
        },
        agreements,
      };
    }
    case 'HouseholdKinEnded': {
      const k = state.kin[event.kinId];
      if (!k || !active(k)) fail('household-kin-not-active');
      if (k.revision !== event.previousRevision) fail(refusal('household-kin-revision-conflict'));
      if (!contains(k.memberIds, event.actorId)) fail('household-member-only-ends');
      const expected = Object.values(state.agreements)
        .filter((a) => a.status !== 'ended' && a.householdId === k.id)
        .map((a) => a.id)
        .sort();
      if (!sameIds(expected, event.agreementIds)) fail('household-end-agreement-set-mismatch');
      const agreements = { ...state.agreements };
      for (const id of expected) agreements[id] = { ...agreements[id]!, status: 'ended' };
      return {
        ...state,
        kin: {
          ...state.kin,
          [k.id]: { ...k, status: 'ended', endedAt: event.at, endedBy: event.actorId },
        },
        agreements,
      };
    }
    case 'HouseholdAgreementProposed': {
      const a = event.agreement;
      const household = householdOf(state, a.householdId);
      if (!household || !active(household)) fail('household-agreement-needs-active-household');
      assertAgreement(a, household.memberIds);
      if (state.agreements[a.id]) fail('household-agreement-already-exists');
      return { ...state, agreements: { ...state.agreements, [a.id]: a } };
    }
    case 'HouseholdAgreementSigned': {
      const a = state.agreements[event.agreementId];
      if (!a) fail(refusal('household-agreement-not-found'));
      if (a.status !== 'proposed' || a.revision !== event.previousRevision)
        fail(refusal('household-agreement-revision-conflict'));
      if (!contains(a.memberIds, event.actorId)) fail('household-member-only-signs');
      if (contains(a.signedBy, event.actorId)) fail('household-member-already-signed');
      const signedBy = [...a.signedBy, event.actorId].sort();
      const next = {
        ...a,
        revision: a.revision + 1,
        signedBy,
        status: (a.memberIds.every((id) => signedBy.includes(id))
          ? 'active'
          : 'proposed') as HouseholdAgreement['status'],
      };
      return { ...state, agreements: { ...state.agreements, [a.id]: next } };
    }
    case 'HouseholdAgreementEnded': {
      const a = state.agreements[event.agreementId];
      if (!a) fail(refusal('household-agreement-not-found'));
      if (a.revision !== event.previousRevision)
        fail(refusal('household-agreement-revision-conflict'));
      if (!contains(a.memberIds, event.actorId)) fail('household-member-only-ends');
      if (event.reason === 'member-ended' && a.status !== 'active')
        fail('household-agreement-not-active');
      return {
        ...state,
        agreements: { ...state.agreements, [a.id]: { ...a, status: 'ended' } },
      };
    }
    case 'HouseholdAgreementSettled': {
      const x = event.settlement;
      const a = state.agreements[x.agreementId];
      if (!a || a.status !== 'active' || a.kind !== 'cost-share')
        fail('household-cost-share-not-active');
      if (a.householdId !== x.householdId) fail('household-settlement-household-mismatch');
      if (x.kind !== undefined && x.kind !== a.kind) fail('household-settlement-kind-mismatch');
      if (x.period !== (state.settledPeriods?.[a.id] ?? 0))
        fail('household-settlement-period-conflict');
      if (state.settlements?.[x.id]) fail('household-settlement-already-recorded');
      const lines = new Map(x.lines.map((l) => [l.memberId, l]));
      if (
        lines.size !== a.memberIds.length ||
        a.memberIds.some((id) => !lines.has(id)) ||
        x.lines.some(
          (l) =>
            !a.memberIds.includes(l.memberId) ||
            ![l.due, l.paid, l.unpaid].every((n) => Number.isFinite(n) && n >= 0) ||
            Math.abs(l.paid + l.unpaid - l.due) > 1e-9,
        )
      )
        fail('household-settlement-lines-mismatch');
      return {
        ...state,
        settledPeriods: { ...(state.settledPeriods ?? {}), [a.id]: x.period + 1 },
        settlements: { ...(state.settlements ?? {}), [x.id]: x },
      };
    }
    case 'HouseholdCareEpisodeObserved': {
      if (!state.partnerships && !state.kin) fail('household-care-episode-state-missing');
      const previous = state.careEpisodes?.[event.patientId];
      if ((previous?.active ?? false) === event.active)
        fail('household-care-episode-not-a-transition');
      const next = {
        sequence:
          event.active && !(previous?.active ?? false)
            ? (previous?.sequence ?? 0) + 1
            : (previous?.sequence ?? 0),
        active: event.active,
      };
      return {
        ...state,
        careEpisodes: { ...(state.careEpisodes ?? {}), [event.patientId]: next },
      };
    }
    case 'HouseholdCarePaymentRecorded': {
      const x = event.payment;
      if (!(x.amount > 0)) fail('invalid-household-care-payment');
      if (state.carePayments?.[x.id]) fail('household-care-payment-already-recorded');
      if (x.agreementId !== undefined) {
        const a = state.agreements[x.agreementId];
        if (!a || a.status !== 'active' || a.kind !== 'payment-limit')
          fail('household-payment-limit-not-active');
        if (!contains(a.memberIds, x.payerId) || !contains(a.memberIds, x.patientId))
          fail('household-care-payment-members-mismatch');
        if (x.reason === 'agreement') {
          if (x.period === undefined || x.period !== (state.settledPeriods?.[a.id] ?? 0))
            fail('household-care-payment-period-conflict');
          return {
            ...state,
            settledPeriods: { ...(state.settledPeriods ?? {}), [a.id]: x.period + 1 },
            carePayments: { ...(state.carePayments ?? {}), [x.id]: x },
          };
        }
        if (x.period !== undefined) fail('household-voluntary-payment-has-no-period');
      } else if (x.period !== undefined) fail('household-voluntary-payment-has-no-period');
      return {
        ...state,
        carePayments: { ...(state.carePayments ?? {}), [x.id]: x },
      };
    }
    default:
      fail('unknown-household-event');
  }
}

export function applyHouseholdEvents(
  state: HouseholdRegistryState,
  events: readonly HouseholdEvent[],
): HouseholdRegistryState {
  return events.reduce(applyHouseholdEvent, state);
}
