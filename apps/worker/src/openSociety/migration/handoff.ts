/**
 * The town side of a person changing towns (W5 block Ⅱ, RFC W5 D5, D9): what a receiving town
 * commits besides the world fact. A newcomer becomes a full resident here (identity from the
 * person they brought, a runtime record due at once, a first-hand arrival memory that carries their
 * own memory summary); someone already known here is restored and woken. Nothing is read from the
 * town they left: everything comes from the journey the envelope carried.
 */
import type { MigrationJourney } from '@aivilization/society';
import type { WorldEvent } from '@aivilization/world';
import type {
  OpenSocietyEffects,
  OpenSocietyState,
  ResidentExperience,
  ResidentRuntimeState,
} from '../types';

const yuan = (cents: number): string => (cents / 100).toFixed(2);

/** A short summary of a resident's own recent experiences (their memory travels with them). */
export function memorySummaryOf(state: OpenSocietyState, actorId: string, limit = 5): string {
  const recent = state.memories[actorId]?.recent ?? [];
  return recent
    .slice(-limit)
    .map((experience) => experience.summary.replace(/\s+/gu, ' ').slice(0, 200))
    .join(' | ');
}

export function departureExperience(
  journey: MigrationJourney,
  requestId: string,
  at: number,
): ResidentExperience {
  const what = journey.returning
    ? `You set off home to ${journey.toTown}`
    : `You left for ${journey.toTown} to ${journey.mode === 'settle' ? 'settle there' : 'work there for a while (your registration stays here)'}`;
  return {
    id: `experience-departure-${journey.journeyId}`,
    ownerId: journey.actorId,
    at,
    kind: 'action',
    summary: `${what}, carrying ${yuan(journey.cashCents)} yuan in cash; the fare was ${yuan(journey.fareCents)} yuan. Your property, deposits and debts stay where they are.`,
    sourceIds: [requestId],
    people: [],
    provenance: 'firsthand',
  };
}

/** The receiving town's effects for an admitted journey (the world fact already built). */
export function arrivalEffects(input: {
  readonly state: OpenSocietyState;
  readonly journey: MigrationJourney;
  readonly event: WorldEvent;
  readonly requestId: string;
  readonly at: number;
}): OpenSocietyEffects {
  const { state, journey, at } = input;
  const known = state.residents[journey.actorId];
  const runtime: ResidentRuntimeState =
    known === undefined
      ? {
          actorId: journey.actorId,
          lastTurnOrdinal: 0,
          nextWakeAt: at,
          wakeReason: 'arrived-from-town',
          unreadMessageIds: [],
        }
      : { ...known, nextWakeAt: at, wakeReason: 'arrived-from-town' };
  const summary = journey.returning
    ? `You are back in ${journey.toTown} from ${journey.fromTown} with ${yuan(journey.cashCents)} yuan in cash.`
    : `You arrived in ${journey.toTown} from ${journey.fromTown} with ${yuan(journey.cashCents)} yuan in cash${journey.mode === 'sojourn' ? `; your registration stays in ${journey.fromTown}` : ''}.`;
  const memory =
    journey.memorySummary.length > 0 ? ` What you remember: ${journey.memorySummary}` : '';
  const experience: ResidentExperience = {
    id: `experience-arrival-${journey.journeyId}`,
    ownerId: journey.actorId,
    at,
    kind: 'observation',
    summary: `${summary}${memory}`,
    sourceIds: [input.requestId],
    people: [],
    provenance: 'firsthand',
  };
  const person = journey.person;
  return {
    worldEvents: [input.event],
    residents: [runtime],
    ...(known === undefined && person !== undefined
      ? {
          arrivals: [
            { id: journey.actorId, displayName: person.displayName, background: person.background },
          ],
        }
      : {}),
    experiences: [experience],
  };
}
