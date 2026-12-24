/**
 * Somebody from outside moves in (`outside-candidates-v1`), and when those who did get the vote
 * (`voting-qualification-v1`). One fact makes a whole resident: a body at the town's gate, with
 * their own savings (new money from outside, by exactly that amount), no home and no job. From then
 * on nothing here knows them from anybody else; only the vote waits for its conditions.
 */
import { createMoneyTransfer, economicAccount } from '@aivilization/economy';
import type { AccountingTransaction } from '@aivilization/economy';
import { asAgentId, asLocationId } from '@aivilization/sim-core';
import {
  candidateSerialsOfDay,
  outsideCandidate,
  outsideCandidateId,
  recognizeInitialQualification,
  type OutsideCandidate,
  type OutsideCandidatesTerms,
  type QualificationOrigin,
} from '@aivilization/society';
import type { WorldProjection } from '../projection';
import { cowSet } from '../projectionDraft';
import { livesInTown } from '../civPresence';
import { readCivMigration } from './migration';
import { withPractice } from '../workPractice';
import { applyCityTransaction, readW3CityProjection, writeW3CityProjection } from './districts';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** A person outside thought about the town and gave their answer. */
export type OutsiderAnsweredPayload = {
  readonly candidateId: string;
  readonly came: boolean;
  readonly at: number;
};

export type ResidentMovedInPayload = {
  readonly residentId: string;
  readonly displayName: string;
  readonly occupation: string;
  /** What they have worked at before, in the town's one book of practice. */
  readonly practice?: { readonly trade: string; readonly hours: number };
  readonly ageDays: number;
  readonly placeId: string;
  readonly educationScore: number;
  readonly qualificationOrigin?: QualificationOrigin;
  /** Their savings, from outside into their own account; absent without any. */
  readonly transaction?: AccountingTransaction;
  readonly at: number;
};

/** One count, at a day's end, of what the vote of those who moved here still waits for. */
export type VotingStandingsCountedPayload = {
  readonly at: number;
  readonly standings: readonly {
    readonly residentId: string;
    readonly employedDays: number;
    /** They meet the conditions from now on. */
    readonly votes: boolean;
  }[];
};

/** What the town keeps about somebody who moved here, beside the resident they are. */
export type NewcomerRecord = {
  readonly arrivedAt: number;
  readonly occupation: string;
  readonly employedDays: number;
  readonly votesSince?: number;
};

const dayOf = (at: number) => Math.floor(at / DAY_MS);

/** The people who may be asked today and have not answered yet. */
export function outsidersToAsk(
  projection: WorldProjection,
  terms: OutsideCandidatesTerms,
  takenNames: () => ReadonlySet<string>,
): readonly OutsideCandidate[] {
  const day = dayOf(projection.clock.now);
  if (projection.clock.now - day * DAY_MS < terms.askedFromHour * HOUR_MS) return [];
  const asked = readW3CityProjection(projection)?.outsidersAsked;
  const open = candidateSerialsOfDay(terms, day).filter((serial) => {
    const id = outsideCandidateId(terms, serial);
    return (
      !(asked?.day === day && asked.candidateIds.includes(id)) &&
      projection.agents[id] === undefined &&
      projection.residentExits?.records[id] === undefined
    );
  });
  if (open.length === 0) return [];
  const taken = takenNames();
  return open.map((serial) => outsideCandidate(terms, serial, taken));
}

/** The body, the schooling and the money of somebody who decided to come, as one fact. */
export function movedInPayload(
  projection: WorldProjection,
  terms: OutsideCandidatesTerms,
  candidate: OutsideCandidate,
  requestId: string,
  /** The hours somebody who lived off a trade has in it (the opening's own hands' too). */
  practisedHours = 0,
): ResidentMovedInPayload {
  const at = projection.clock.now;
  const authority = projection.educationAuthority;
  return {
    residentId: candidate.id,
    displayName: candidate.displayName,
    occupation: candidate.occupation,
    ...(practisedHours > 0 ? { practice: { trade: candidate.trade, hours: practisedHours } } : {}),
    ageDays: candidate.ageDays,
    placeId: terms.arrivalPlaceId,
    educationScore: candidate.educationScore,
    ...(authority === undefined
      ? {}
      : {
          qualificationOrigin: recognizeInitialQualification({
            educationScore: candidate.educationScore,
            at,
            mode: 'scenario',
            policy: authority.institution,
          }),
        }),
    ...(candidate.savings === 0
      ? {}
      : {
          transaction: createMoneyTransfer({
            transactionId: `${requestId}:savings`,
            reason: 'moved-in-with-savings',
            from: economicAccount('external', 'outside-town'),
            to: economicAccount('agent', candidate.id),
            amount: candidate.savings,
          }),
        }),
    at,
  };
}

export function applyOutsiderAnswered(
  projection: WorldProjection,
  { candidateId, at }: OutsiderAnsweredPayload,
): WorldProjection {
  const city = readW3CityProjection(projection) ?? {};
  const day = dayOf(at);
  const before = city.outsidersAsked?.day === day ? city.outsidersAsked.candidateIds : [];
  return writeW3CityProjection(projection, {
    ...city,
    outsidersAsked: { day, candidateIds: [...before, candidateId] },
  });
}

export function applyResidentMovedIn(
  projection: WorldProjection,
  payload: ResidentMovedInPayload,
): WorldProjection {
  const { residentId, placeId, qualificationOrigin: origin, transaction, at } = payload;
  if (
    projection.agents[residentId] !== undefined ||
    projection.residentExits?.records[residentId] !== undefined ||
    projection.locations[placeId] === undefined ||
    at !== projection.clock.now
  )
    throw new Error(`invalid-moving-in:${residentId}`);
  const agentId = asAgentId(residentId);
  const housed: WorldProjection = {
    ...projection,
    agents: cowSet('agents', projection.agents, agentId, {
      agentId,
      locationId: asLocationId(placeId),
      residenceLocationId: null,
      physiology: { energy: 100, satiety: 100, health: 100 },
      educationScore: payload.educationScore,
      ...(origin === undefined
        ? {}
        : { educationLevel: origin.level, qualificationOrigin: origin }),
      balance: 0,
      residentialTier: 1,
      job: null,
      inventory: {},
    }),
  };
  const paid =
    transaction === undefined
      ? housed
      : applyCityTransaction(housed, transaction, 'ResidentMovedIn');
  const { practice } = payload;
  const practised =
    practice === undefined
      ? paid
      : withPractice(paid, residentId, practice.trade, practice.hours * HOUR_MS);
  const city = readW3CityProjection(practised) ?? {};
  return writeW3CityProjection(practised, {
    ...city,
    newcomers: {
      ...city.newcomers,
      [residentId]: { arrivedAt: at, occupation: payload.occupation, employedDays: 0 },
    },
  });
}

export function applyVotingStandingsCounted(
  projection: WorldProjection,
  { at, standings }: VotingStandingsCountedPayload,
): WorldProjection {
  const city = readW3CityProjection(projection) ?? {};
  if (at !== projection.clock.now || at <= (city.votingCountedAt ?? -1))
    throw new Error('invalid-voting-standings:at');
  const newcomers = { ...city.newcomers };
  for (const { residentId, employedDays, votes } of standings) {
    const before = newcomers[residentId];
    if (before === undefined || before.votesSince !== undefined)
      throw new Error(`invalid-voting-standing:${residentId}`);
    newcomers[residentId] = { ...before, employedDays, ...(votes ? { votesSince: at } : {}) };
  }
  return writeW3CityProjection(projection, { ...city, newcomers, votingCountedAt: at });
}

/** Whoever moved here later, by ID; people here since the founding or born here are not in it. */
export function newcomersOf(projection: WorldProjection): Readonly<Record<string, NewcomerRecord>> {
  return readW3CityProjection(projection)?.newcomers ?? {};
}

/** Whether a resident in town has the vote (and may stand): a guest votes at home. */
export function mayVote(projection: WorldProjection, residentId: string): boolean {
  if (!Object.hasOwn(projection.agents, residentId)) return false;
  if (livesInTown(projection, residentId) !== undefined) return false;
  if (readCivMigration(projection)?.sojourners[residentId] !== undefined) return false;
  const newcomer = newcomersOf(projection)[residentId];
  return newcomer === undefined || newcomer.votesSince !== undefined;
}
