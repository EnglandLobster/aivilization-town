/**
 * The town side of a person changing towns (W5 block Ⅱ, RFC W5 D5, D9): what a receiving town
 * commits besides the world fact. A newcomer becomes a full resident here (identity from the
 * person they brought, a runtime record due at once, a first-hand arrival memory that carries their
 * own memory summary); someone already known here is restored and woken. Nothing is read from the
 * town they left: everything comes from the journey the envelope carried.
 */
import type { CognitiveEvent } from '@aivilization/memory';
import type { MigrantNotebookPage, MigrationJourney } from '@aivilization/society';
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

/**
 * The traveller's own notebook (active notes, beliefs, goals and person pages), by key: what they
 * take with them (W5.F). Their words only; the evidence ids name records of the town they leave.
 */
export function notebookOf(state: OpenSocietyState, actorId: string): MigrantNotebookPage[] {
  return Object.values(state.cognition[actorId] ?? {})
    .filter((entry) => entry.active)
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .map((entry) => ({
      key: entry.key,
      kind: entry.kind,
      statement: entry.statement,
      confidence: entry.confidence,
      evidenceIds: entry.evidenceIds,
      revision: entry.revision,
      ...(entry.pinned === undefined ? {} : { pinned: entry.pinned }),
      ...(entry.people === undefined ? {} : { people: entry.people }),
    }));
}

/**
 * The notebook the traveller arrives with, written as theirs here: every carried page replaces the
 * page of the same key, and a page this town still held from an earlier stay that the traveller no
 * longer keeps is archived. A revision never goes back, so a later edit here continues from it.
 */
function notebookEvents(
  state: OpenSocietyState,
  journey: MigrationJourney,
  at: number,
): CognitiveEvent[] {
  const carried = journey.notebook;
  if (carried === undefined) return [];
  const held = state.cognition[journey.actorId] ?? {};
  const keys = new Set(carried.map((page) => page.key));
  const events: CognitiveEvent[] = carried.map((page) => ({
    type: 'PersonalCognitionUpdated',
    entry: {
      ownerId: journey.actorId,
      key: page.key,
      kind: page.kind,
      statement: page.statement,
      confidence: page.confidence,
      evidenceIds: page.evidenceIds,
      revision: Math.max(page.revision, (held[page.key]?.revision ?? 0) + 1),
      updatedAt: at,
      active: true,
      ...(page.pinned === undefined ? {} : { pinned: page.pinned }),
      ...(page.people === undefined ? {} : { people: page.people }),
    },
  }));
  for (const entry of Object.values(held).sort((a, b) => (a.key < b.key ? -1 : 1)))
    if (entry.active && !keys.has(entry.key))
      events.push({
        type: 'PersonalCognitionUpdated',
        entry: { ...entry, revision: entry.revision + 1, updatedAt: at, active: false },
      });
  return events;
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
    summary: `${what}, carrying ${yuan(journey.cashCents)} yuan in cash; the fare was ${yuan(journey.fareCents)} yuan. ${
      journey.mode === 'settle' && !journey.returning
        ? 'You took the goods you had with you and left your job, your groups and your agreements behind.'
        : 'What you own, owe and work at stays where it is.'
    }`,
    sourceIds: [requestId],
    people: [],
    provenance: 'firsthand',
  };
}

/** Somebody who had moved away for good is one of the town again. */
function backInTown({ gone: _gone, ...resident }: ResidentRuntimeState): ResidentRuntimeState {
  void _gone;
  return resident;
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
  const recorded = state.residents[journey.actorId];
  const runtime: ResidentRuntimeState =
    recorded === undefined
      ? {
          actorId: journey.actorId,
          lastTurnOrdinal: 0,
          nextWakeAt: at,
          wakeReason: 'arrived-from-town',
          unreadMessageIds: [],
        }
      : { ...backInTown(recorded), nextWakeAt: at, wakeReason: 'arrived-from-town' };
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
  const notebook = notebookEvents(state, journey, at);
  return {
    worldEvents: [input.event],
    residents: [runtime],
    ...(notebook.length === 0 ? {} : { cognitiveEvents: notebook }),
    ...(recorded === undefined && person !== undefined
      ? {
          arrivals: [
            { id: journey.actorId, displayName: person.displayName, background: person.background },
          ],
        }
      : {}),
    experiences: [experience],
  };
}
