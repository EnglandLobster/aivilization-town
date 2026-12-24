/**
 * The town side of a person changing towns (W5 block Ⅱ, RFC W5 D5, D9): what a receiving town
 * commits besides the world fact. A newcomer becomes a full resident here (identity from the
 * person they brought, a runtime record due at once, a first-hand arrival memory that carries their
 * own memory summary); someone already known here is restored and woken. Nothing is read from the
 * town they left: everything comes from the journey the envelope carried.
 */
import type { CognitiveEvent } from '@aivilization/memory';
import type { MigrantNotebookPage, MigrationJourney } from '@aivilization/society';
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  applyWorldEvent,
  civTownText,
  type TownMailContext,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import { lineageOfKnown } from '../household/family';
import { peopleKnownEffects } from './people';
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
  world: WorldProjection,
  journey: MigrationJourney,
  requestId: string,
  at: number,
): ResidentExperience {
  const town = civTownText(world, journey.toTown);
  const what = journey.returning
    ? `我动身回${town}的家`
    : journey.mode === 'settle'
      ? `我动身搬去${town}`
      : `我坐车去${town}，家还在这里`;
  return {
    id: `experience-departure-${journey.journeyId}`,
    ownerId: journey.actorId,
    at,
    kind: 'action',
    summary: `${what}，随身带了 ${yuan(journey.cashCents)} 元，车费 ${yuan(journey.fareCents)} 元。${
      journey.mode === 'settle' && !journey.returning
        ? '手里的东西都带上了，这边的工作辞了。这边没了结的欠账照旧：我欠的到期从我手里汇过去，欠我的还了会汇来。'
        : '别的东西、欠账和工作都原样留着。'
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

/** The receiving town's effects for an arrival (the world fact already built). */
export function arrivalEffects(input: {
  readonly state: OpenSocietyState;
  readonly journey: MigrationJourney;
  readonly event: WorldEvent;
  readonly context: Omit<TownMailContext, 'federation'> & {
    readonly federation: { readonly townId: string };
  };
}): OpenSocietyEffects {
  const { state, journey, event, context } = input;
  const { person, actorId } = journey;
  const { requestId } = context;
  const at = state.world.clock.now;
  const recorded = state.residents[actorId];
  const runtime: ResidentRuntimeState =
    recorded === undefined
      ? {
          actorId,
          lastTurnOrdinal: 0,
          nextWakeAt: at,
          wakeReason: 'arrived-from-town',
          unreadMessageIds: [],
        }
      : { ...backInTown(recorded), nextWakeAt: at, wakeReason: 'arrived-from-town' };
  const [from, here] = [journey.fromTown, journey.toTown].map((town) =>
    civTownText(state.world, town),
  );
  const summary = journey.returning
    ? `我从${from}回到了${here}，随身有 ${yuan(journey.cashCents)} 元。`
    : `我从${from}到了${here}，随身有 ${yuan(journey.cashCents)} 元${journey.mode === 'sojourn' ? `，家还在${from}；回去就 go_to(destination="${journey.fromTown}")` : ''}。`;
  const memory = journey.memorySummary.length > 0 ? `我还记得：${journey.memorySummary}` : '';
  const experience: ResidentExperience = {
    id: `experience-arrival-${journey.journeyId}`,
    ownerId: actorId,
    at,
    kind: 'observation',
    summary: `${summary}${memory}`,
    sourceIds: [requestId],
    people: [],
    provenance: 'firsthand',
  };
  const notebook = notebookEvents(state, journey, at);
  const { gender, parentIds = [], partnership, kin = [], knows = [], contactIds = [] } = person;
  const projection = applyWorldEvent(state.world, event);
  const known = peopleKnownEffects(
    { ...context, projection, nextSequence: context.nextSequence + 1 },
    knows,
    context.federation.townId,
  );
  const worldEvents = [event, ...(known.worldEvents ?? [])];
  const fact = <TType extends string, TPayload>(type: TType, payload: TPayload) =>
    createEventEnvelope({
      id: `${requestId}:${type}:${worldEvents.length}`,
      simulationId: context.simulationId,
      commandId: requestId,
      type,
      occurredAt: at,
      sequence: context.nextSequence + worldEvents.length,
      payload,
    }) as unknown as WorldEvent;
  if (state.w2b?.families['contacts'] !== undefined)
    for (const contactId of contactIds)
      if (projection.agents[contactId] !== undefined || knows.some(({ id }) => id === contactId))
        worldEvents.push(
          fact('ContactAdded', {
            ownerId: actorId,
            contactId,
            source: 'opening-relation',
            sourceFactId: requestId,
            addedAt: at,
          }),
        );
  // Back where the same pregnancy is on the books already, it goes on there.
  const { expecting } = person;
  if (
    expecting !== undefined &&
    state.lifeCourse !== undefined &&
    state.lifeCourse.pregnancies[expecting.pregnancyId] === undefined
  )
    // Due while they were on the road, it is born as soon as they are here.
    worldEvents.push(
      fact('PregnancyStarted', { ...expecting, at, dueAt: Math.max(expecting.dueAt, at + 1) }),
    );
  if (person.guardianId !== undefined && state.lifeCourse !== undefined)
    worldEvents.push(
      fact('GuardianshipEstablished', {
        residentId: actorId,
        at,
        change: 'guardianship-established' as const,
        guardianId: person.guardianId,
        wardId: actorId,
        ...succeededGuardian(state, actorId),
      }),
    );
  const { displayName } = person;
  const me = { id: actorId, displayName, townId: journey.toTown, parentIds };
  const lineage = lineageOfKnown([
    { ...me, ...(gender === undefined ? {} : { gender }) },
    ...knows,
  ]);
  return {
    worldEvents,
    residents: [runtime, ...(known.residents ?? [])],
    ...(notebook.length === 0 ? {} : { cognitiveEvents: notebook }),
    arrivals: [
      ...(recorded === undefined || recorded.gone?.cause === 'lives-elsewhere'
        ? [{ id: actorId, displayName: person.displayName, background: person.background }]
        : []),
      ...(known.arrivals ?? []),
    ],
    ...(state.households === undefined
      ? {}
      : {
          householdEvents: [
            {
              type: 'HouseholdFamilyCame' as const,
              residentId: actorId,
              lineage,
              kin,
              ...(partnership === undefined
                ? {}
                : { partnership: { ...partnership, status: 'active' as const } }),
              at,
            },
          ],
        }),
    experiences: [experience],
  };
}

/** Whom the child's guardian takes over from here, when this town had another down for them. */
function succeededGuardian(state: OpenSocietyState, wardId: string) {
  const before = state.lifeCourse?.guardianships.records[wardId];
  return before === undefined ? {} : { succeeds: before.guardianId };
}
