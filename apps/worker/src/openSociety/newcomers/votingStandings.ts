/**
 * At each midnight, what the vote of those who moved here still waits for (`voting-qualification-v1`):
 * one more day at work, a home, no old debts. Counted from the town's records, never claimed.
 */
import {
  qualifiesToVote,
  type VotingFacts,
  type VotingQualificationTerms,
} from '@aivilization/society';
import {
  newcomersOf,
  readW3CityProjection,
  residencePermitBasis,
  type VotingStandingsCountedPayload,
  type WorldCommandPolicies,
} from '@aivilization/world';
import { residencePermitPort } from '../housing/residencePermit';
import type { OpenSocietyState } from '../types';

const DAY_MS = 86_400_000;

/** Whether somebody has a home here: their own, rented, or their family's. */
function hasHome(
  state: OpenSocietyState,
  residentId: string,
  policies: Pick<WorldCommandPolicies, 'residentialAssignment'>,
): boolean {
  const locationId = state.world.agents[residentId]?.residenceLocationId;
  if (locationId == null) return false;
  const terms = policies.residentialAssignment?.permit;
  if (terms === undefined) return true;
  const port = residencePermitPort(state, policies);
  return (
    residencePermitBasis({
      projection: state.world,
      terms,
      agentId: residentId,
      locationId,
      ...(port === undefined ? {} : { port }),
    }) !== undefined
  );
}

const atWork = ({ world }: OpenSocietyState, id: string): boolean =>
  (world.agents[id]?.job ?? null) !== null ||
  Object.values(world.enterprises).some(
    (firm) =>
      firm.status === 'active' &&
      (String(firm.ownerAgentId) === id || firm.employeeAgentIds.map(String).includes(id)),
  );

/** Where somebody who moved here stands now; undefined: not one of them, or gone. */
export function votingFactsOf(
  state: OpenSocietyState,
  residentId: string,
  policies: Pick<WorldCommandPolicies, 'residentialAssignment'>,
): VotingFacts | undefined {
  const newcomer = newcomersOf(state.world)[residentId];
  if (newcomer === undefined || state.world.agents[residentId] === undefined) return undefined;
  const now = state.world.clock.now;
  const owed = Object.values(state.agreements?.obligations ?? {}).filter(
    (one) => one.debtorId === residentId && one.status === 'defaulted',
  );
  return {
    residentDays: Math.floor((now - newcomer.arrivedAt) / DAY_MS),
    employedDays: newcomer.employedDays,
    hasHome: hasHome(state, residentId, policies),
    arrearsDays: Math.floor(Math.max(0, ...owed.map((one) => now - one.dueAt)) / DAY_MS),
  };
}

const waiting = (state: OpenSocietyState): boolean =>
  Object.entries(newcomersOf(state.world)).some(
    ([id, newcomer]) => newcomer.votesSince === undefined && state.world.agents[id] !== undefined,
  );

/** The next midnight, while somebody here waits for the vote. */
export const nextVotingCount = (state: OpenSocietyState): number | undefined =>
  waiting(state) ? (Math.floor(state.world.clock.now / DAY_MS) + 1) * DAY_MS : undefined;

/** The count of a midnight; undefined when nobody here is waiting for the vote. */
export function votingStandings(
  state: OpenSocietyState,
  terms: VotingQualificationTerms,
  policies: Pick<WorldCommandPolicies, 'residentialAssignment'>,
): VotingStandingsCountedPayload | undefined {
  const now = state.world.clock.now;
  if (now % DAY_MS !== 0 || readW3CityProjection(state.world)?.votingCountedAt === now)
    return undefined;
  const standings = Object.entries(newcomersOf(state.world))
    .filter(([, newcomer]) => newcomer.votesSince === undefined)
    .sort(([a], [b]) => a.localeCompare(b, 'en'))
    .flatMap(([residentId]) => {
      const facts = votingFactsOf(state, residentId, policies);
      if (facts === undefined) return [];
      const employedDays = facts.employedDays + (atWork(state, residentId) ? 1 : 0);
      return [
        { residentId, employedDays, votes: qualifiesToVote({ ...facts, employedDays }, terms) },
      ];
    });
  return standings.length === 0 ? undefined : { at: now, standings };
}
