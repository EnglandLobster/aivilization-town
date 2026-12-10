import { canonicalCognitiveExperiences } from './canonicalCognition';
import { canonicalMemoryExperiences } from './canonicalMemory';
import { principalReplayAuthority } from './principalCollectiveAuthority';
import {
  applyWorldEventWithPrincipalAuthority,
  beginProjectionDraft,
  endProjectionDraft,
} from '@aivilization/world';
import { assertResourceControlPolicy } from '@aivilization/authority';
import { applyCollectiveEvent, emptyCollectivesState } from '@aivilization/collaboration';
import { applySharedRecordsEvent, emptySharedRecordsState } from '@aivilization/information';
import { applyCoordinationEvent, emptyCoordinationState } from '@aivilization/collaboration';
import { applyCollaborationEvent, emptyCollaborationState } from '@aivilization/collaboration';
import {
  applyInformationEvent,
  applyCommunicationEvent,
  applyReviewEvent,
  emptyCommunicationState,
  emptyInformationState,
} from '@aivilization/information';
import { applyCognitiveEvent, type CognitiveEntry } from '@aivilization/memory';
import { applyOrderedProgramEffects } from './programTransactionReplay';
import { applyW1StateEvent, initialW1State } from './w1Runtime';
import { applyLifeCourseWorldEvent } from './lifeCourseV2/ledger';
import { initialLifeCourseStateFor } from './lifeCourseRuntime';
import { portDayOf, type PortDepthUsage } from '@aivilization/economy';
import { emptyPublicRegistries, recordPublicFacts } from './publicRegistries';
import { applyCommittedWorldEvent, initialBalanceOfPayments } from './boundary';
import { emptyTownArchive, recordArchiveFacts } from './townArchive';
import { emptyInPersonState } from './nearby/nearbyTypes';
import { derivePresenceAfter, presenceIndexFromResidents } from './nearby/nearbyIndex';
import { emptyFollowState } from './follow/followTypes';
import { emptyReviewStore } from './reviews/reviewTypes';
import { recordReviewFacts } from './facts/factIndex';
import { emptyHouseholdRegistry } from './household/householdTypes';
import { applyHouseholdEvents } from './household/householdRegistry';
import type {
  OpenSocietyCommit,
  OpenSocietyManifest,
  OpenSocietyState,
  OpenSocietyEffects,
  OpenSocietyW1State,
  ResidentExperience,
  ResidentIdentity,
  ResidentMemories,
  ResidentReminder,
  ResidentRuntimeState,
  ResidentTurn,
} from './types';

/**
 * Historical records imported with the manifest, per resident in manifest order: the first entries
 * of the resident history store, never part of a commit.
 */
export function initialExperiences(manifest: OpenSocietyManifest): ResidentExperience[] {
  const canonicalMemories = canonicalMemoryExperiences(manifest);
  const canonicalDocuments = canonicalCognitiveExperiences(manifest);
  return manifest.residents.flatMap((r) => [
    ...(canonicalMemories[r.id] ?? []),
    ...(canonicalDocuments[r.id] ?? []),
  ]);
}
/**
 * The authoritative interrupt clock: the same calendar and physiology facts `advanceTime` reads,
 * stored in the state so `planResidentRound` can never plan across a reflection or threshold with a
 * different day length.
 */
function initialInterruptClock(manifest: OpenSocietyManifest) {
  const policies = manifest.worldPolicies as {
    calendar?: {
      dayLengthMs: number;
      physiologicalDecay: { energyPerHour: number; satietyPerHour: number };
    };
    sleepDeprivation?: {
      energyThreshold: number;
      healthDecayPerSecond: number;
      minHealth: number;
    };
  };
  const calendar = policies.calendar;
  return {
    ...(manifest.policy.wakeGrid === undefined
      ? {}
      : { wakeGridQuantumMs: manifest.policy.wakeGrid.quantumMs }),
    ...(calendar === undefined
      ? {}
      : {
          dayLengthMs: calendar.dayLengthMs,
          physiology: {
            decay: {
              energyPerHour: calendar.physiologicalDecay.energyPerHour,
              satietyPerHour: calendar.physiologicalDecay.satietyPerHour,
            },
            ...(policies.sleepDeprivation === undefined
              ? {}
              : {
                  deprivation: {
                    energyThreshold: policies.sleepDeprivation.energyThreshold,
                    healthDecayPerSecond: policies.sleepDeprivation.healthDecayPerSecond,
                    minHealth: policies.sleepDeprivation.minHealth,
                  },
                }),
          },
        }),
  };
}
/**
 * Derived state that older snapshots did not carry (an interrupt clock is a pure projection of the
 * manifest's calendar and physiology). Normalising it on restore/verification keeps a genuine
 * pre-fix snapshot equal to a full replay instead of invalidating it.
 */
export function normalizeOpenSocietyState(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
): OpenSocietyState {
  let next = state;
  if (manifest.policy.interrupts !== undefined && state.interruptClock === undefined)
    next = { ...next, interruptClock: initialInterruptClock(manifest) };
  // A W1 town's application ledgers are a fold of its journal; a snapshot from before they were
  // stored starts at the manifest's founding facts and the replay tail fills the rest.
  if (
    manifest.enabledW1Features !== undefined &&
    manifest.enabledW1Features.length > 0 &&
    next.w1 === undefined
  )
    next = { ...next, w1: initialW1State(manifest) };
  // A W1 snapshot written before the port's day roll kept a bare `portUsage`: it is the usage of
  // the snapshot's own simulated day, and the next trade's day roll decides from there.
  if (next.w1 !== undefined && (next.w1 as Partial<OpenSocietyW1State>).portDay === undefined) {
    const { portUsage, ...w1 } = next.w1 as OpenSocietyW1State & { portUsage?: PortDepthUsage };
    next = {
      ...next,
      w1: { ...w1, portDay: { day: portDayOf(next.world.clock.now), usage: portUsage ?? {} } },
    };
  }
  return next === state ? state : next;
}
export function initialOpenSocietyState(manifest: OpenSocietyManifest): OpenSocietyState {
  const historical = new Map<string, number>();
  for (const { ownerId } of initialExperiences(manifest))
    historical.set(ownerId, (historical.get(ownerId) ?? 0) + 1);
  if (
    manifest.groupControlPolicy &&
    (!manifest.communicationPolicy || !manifest.resourceControlPolicy)
  )
    throw new Error('group-control-requires-communication-and-resource-control');
  if (manifest.resourceControlPolicy) assertResourceControlPolicy(manifest.resourceControlPolicy);
  if (manifest.programConditionsPolicy && !manifest.societyKernelPolicy)
    throw new Error('program-conditions-require-coordination');
  if (manifest.programActionsPolicy && !manifest.societyKernelPolicy)
    throw new Error('program-actions-require-coordination');
  if (
    manifest.societyKernelPolicy &&
    manifest.societyKernelPolicy.version !== 'agent-driven-society-v1'
  )
    throw new Error('unsupported-society-kernel-policy');
  // resident-nearby-v1: every resident starts at their initial place at the town's opening instant.
  // The index is derived from these records, never stored independently, so replay reproduces it.
  const initialResidents: Readonly<Record<string, ResidentRuntimeState>> = Object.fromEntries(
    manifest.residents.map((resident) => {
      const locationId = manifest.initialWorld.agents[resident.id]?.locationId;
      return [
        resident.id,
        {
          actorId: resident.id,
          lastTurnOrdinal: 0,
          nextWakeAt: manifest.initialWorld.clock.now,
          wakeReason: 'free-activity',
          unreadMessageIds: [],
          ...(manifest.policy.nearby && locationId !== null && locationId !== undefined
            ? {
                presence: {
                  locationId,
                  arrivedAt: manifest.initialWorld.clock.now,
                },
              }
            : {}),
        } satisfies ResidentRuntimeState,
      ];
    }),
  );
  return {
    ...(manifest.policy.actionPlans ? { actionPlans: manifest.policy.actionPlans } : {}),
    ...(manifest.policy.body ? { body: manifest.policy.body } : {}),
    ...(manifest.policy.routines ? { routines: manifest.policy.routines } : {}),
    ...(manifest.policy.interrupts ? { interrupts: manifest.policy.interrupts } : {}),
    ...(manifest.policy.readableTime ? { readableTime: manifest.policy.readableTime } : {}),
    ...(manifest.policy.nearby
      ? { nearby: manifest.policy.nearby, inPerson: emptyInPersonState() }
      : {}),
    ...(manifest.policy.nearby
      ? { presenceIndex: presenceIndexFromResidents(initialResidents) }
      : {}),
    ...(manifest.policy.mood ? { mood: manifest.policy.mood } : {}),
    ...(manifest.policy.cityLedgers ? { cityLedgers: manifest.policy.cityLedgers } : {}),
    ...(manifest.policy.attestedReviews
      ? { attestedReviews: manifest.policy.attestedReviews, reviews: emptyReviewStore() }
      : {}),
    ...(manifest.policy.follow
      ? { follow: manifest.policy.follow, followEdges: emptyFollowState() }
      : {}),
    ...(manifest.policy.household
      ? { household: manifest.policy.household, households: emptyHouseholdRegistry() }
      : {}),
    ...(manifest.policy.interrupts ? { interruptClock: initialInterruptClock(manifest) } : {}),
    ...(manifest.governanceRollCallPolicy
      ? {
          governanceRollCall: {
            policy: manifest.governanceRollCallPolicy,
            state: { called: {}, recent: {} },
          },
        }
      : {}),
    ...(manifest.collectivesPolicy
      ? { collectives: emptyCollectivesState(manifest.collectivesPolicy) }
      : {}),
    ...(manifest.societyKernelPolicy
      ? {
          sharedRecords: emptySharedRecordsState(manifest.societyKernelPolicy.records),
          coordination: emptyCoordinationState(
            manifest.societyKernelPolicy.coordination,
            manifest.programConditionsPolicy,
            manifest.programActionsPolicy,
          ),
        }
      : {}),
    ...(manifest.publicRegistriesPolicy
      ? { publicRegistries: emptyPublicRegistries(manifest.publicRegistriesPolicy) }
      : {}),
    ...(manifest.townArchivePolicy
      ? { townArchive: emptyTownArchive(manifest.townArchivePolicy) }
      : {}),
    ...(manifest.balanceOfPaymentsPolicy
      ? {
          balanceOfPayments: initialBalanceOfPayments(manifest, manifest.balanceOfPaymentsPolicy),
        }
      : {}),
    ...(manifest.enabledW1Features === undefined || manifest.enabledW1Features.length === 0
      ? {}
      : { w1: initialW1State(manifest) }),
    ...(() => {
      const lifeCourse = initialLifeCourseStateFor(manifest);
      return lifeCourse === undefined ? {} : { lifeCourse };
    })(),
    revision: 0,
    worldSequence: 0,
    world: structuredClone(manifest.initialWorld),
    information: emptyInformationState(),
    ...(manifest.resourceControlPolicy
      ? { resourceControlPolicy: manifest.resourceControlPolicy }
      : {}),
    ...(manifest.communicationPolicy
      ? {
          communication: emptyCommunicationState(
            manifest.communicationPolicy,
            manifest.groupControlPolicy,
          ),
        }
      : {}),
    ...(manifest.collaborationPolicy
      ? { collaboration: emptyCollaborationState(manifest.collaborationPolicy) }
      : {}),
    cognition: {},
    memories: Object.fromEntries(
      [...historical].map(([ownerId, count]): [string, ResidentMemories] => [
        ownerId,
        { total: count, historical: count, recent: [] },
      ]),
    ),
    memoryWindow: manifest.policy.contextMemories,
    reminders: {},
    turns: {},
    actedOpportunities: 0,
    residents: initialResidents,
  };
}
export function applyOpenSocietyEffects(
  state: OpenSocietyState,
  effects: OpenSocietyEffects,
): OpenSocietyState {
  if (effects.worldSequenceThrough !== undefined) {
    const { worldSequenceThrough, ...recorded } = effects;
    const next = applyOpenSocietyEffects(state, recorded);
    if (!Number.isSafeInteger(worldSequenceThrough) || worldSequenceThrough < next.worldSequence)
      throw new Error('invalid-world-sequence-through');
    return { ...next, worldSequence: worldSequenceThrough };
  }
  if (effects.effectOrder !== undefined) {
    const working = applyOrderedProgramEffects(state, effects, applyUnorderedSocietyEffects);
    // UI and cognitive delivery metadata follows the complete atomic domain transition.
    return applyOpenSocietyEffects(working, {
      ...(effects.cityApps === undefined ? {} : { cityApps: effects.cityApps }),
      ...(effects.householdEvents ? { householdEvents: effects.householdEvents } : {}),
      ...(effects.experiences ? { experiences: effects.experiences } : {}),
      ...(effects.residents ? { residents: effects.residents } : {}),
      ...(effects.reminders ? { reminders: effects.reminders } : {}),
      ...(effects.turns ? { turns: effects.turns } : {}),
    });
  }
  if (
    effects.coordinationEvents?.some(
      (e) =>
        e.type === 'ProgramRunRecorded' &&
        (e.run.execution ||
          (e.run.status === 'succeeded' &&
            state.coordination?.programs[e.run.programId]?.actionPolicyVersion)),
    )
  )
    throw Error('program-ordered-transaction-required');
  return applyUnorderedSocietyEffects(state, effects);
}
function applyUnorderedSocietyEffects(
  state: OpenSocietyState,
  effects: OpenSocietyEffects,
): OpenSocietyState {
  let world = state.world;
  let balanceOfPayments = state.balanceOfPayments;
  const principalAuthority = principalReplayAuthority(state, effects);
  let worldSequence = state.worldSequence;
  // One copy-on-write draft for every world event in this commit: the first touch of a table
  // copies it, later events write into that copy, and the draft is dropped here. A rejection
  // discards it without touching the committed state or a snapshot (RFC W1 D15).
  const worldDraft = beginProjectionDraft();
  try {
    for (const event of effects.worldEvents ?? []) {
      if (event.sequence !== worldSequence + 1) throw new Error('world-event-sequence-gap');
      const before = world;
      world = applyWorldEventWithPrincipalAuthority(world, event, principalAuthority);
      worldSequence = event.sequence;
      if (balanceOfPayments !== undefined)
        balanceOfPayments = applyCommittedWorldEvent(balanceOfPayments, {
          event,
          before,
          after: world,
        });
    }
  } finally {
    endProjectionDraft(worldDraft);
  }
  // The W1 application ledgers are folds of the same committed facts the projection just applied.
  // A town without W1 features keeps `w1` absent and this loop changes nothing.
  let w1 = state.w1;
  if (w1 !== undefined)
    for (const event of effects.worldEvents ?? []) w1 = applyW1StateEvent(w1, event);
  // `life-course-v2` is the same kind of fold: the world projection owns the body/stage fields, the
  // application ledger owns pregnancies, guardianships, retirements and the population ledger.
  let lifeCourse = state.lifeCourse;
  if (lifeCourse !== undefined)
    for (const event of effects.worldEvents ?? [])
      lifeCourse = applyLifeCourseWorldEvent(lifeCourse, event);
  const information = (effects.informationEvents ?? []).reduce(
    applyInformationEvent,
    state.information,
  );
  let reviews = state.reviews;
  for (const event of effects.reviewEvents ?? []) {
    if (!reviews) throw new Error('reviews-not-enabled');
    reviews = applyReviewEvent(reviews, event);
  }
  let collectives = state.collectives;
  for (const event of effects.collectiveEvents ?? [])
    collectives = applyCollectiveEvent(collectives, event);
  let collaboration = state.collaboration;
  let sharedRecords = state.sharedRecords;
  for (const event of effects.sharedRecordsEvents ?? [])
    sharedRecords = applySharedRecordsEvent(sharedRecords, event);
  let coordination = state.coordination;
  for (const event of effects.coordinationEvents ?? [])
    coordination = applyCoordinationEvent(coordination, event);
  for (const event of effects.collaborationEvents ?? [])
    collaboration = applyCollaborationEvent(collaboration, event);
  let communication = state.communication;
  for (const event of effects.communicationEvents ?? [])
    communication = applyCommunicationEvent(communication, event);
  let households = state.households;
  if (effects.householdEvents?.length) {
    if (!households) throw new Error('household-events-without-household-state');
    households = applyHouseholdEvents(households, effects.householdEvents);
  }
  // Only active entries stay; every version, archived ones included, is in the history store.
  let cognition = state.cognition;
  if (effects.cognitiveEvents?.length) {
    const next = { ...cognition };
    for (const event of effects.cognitiveEvents) {
      const own: Record<string, CognitiveEntry> = applyCognitiveEvent(
        next[event.entry.ownerId] ?? {},
        event,
      );
      if (!event.entry.active) delete own[event.entry.key];
      next[event.entry.ownerId] = own;
    }
    cognition = next;
  }
  const memories = appendExperiences(state, effects.experiences ?? []);
  const residents = upsert(state.residents, effects.residents, (resident) => resident.actorId);
  let arrivedResidents = state.arrivedResidents;
  if (effects.arrivals?.length) {
    const added: Record<string, ResidentIdentity> = { ...arrivedResidents };
    for (const identity of effects.arrivals) {
      if (
        Object.hasOwn(added, identity.id) ||
        !residents[identity.id] ||
        state.residents[identity.id] ||
        !world.agents[identity.id]
      )
        throw Error('invalid-resident-arrival-effects');
      added[identity.id] = identity;
    }
    arrivedResidents = added;
    // Bounds sized for the population follow it (see societyKernelPolicy): they only grow.
    const population = Object.keys(residents).length;
    if (coordination && coordination.policy.maxDuePerAdvance < population)
      coordination = {
        ...coordination,
        policy: { ...coordination.policy, maxDuePerAdvance: population },
      };
    if (sharedRecords && sharedRecords.policy.maxRecords < population)
      sharedRecords = {
        ...sharedRecords,
        policy: { ...sharedRecords.policy, maxRecords: population },
      };
  }
  // resident-follow-v1: a follow change/read writes the complete edge/cursor record.
  let followEdges = state.followEdges;
  if (effects.followEdges !== undefined) {
    if (state.follow === undefined) throw Error('follow-edges-require-follow');
    followEdges = effects.followEdges;
  }
  // resident-nearby-v1: face-to-face statements are durable facts; their text stays in this table.
  let inPerson = state.inPerson;
  if (effects.inPersonStatements?.length) {
    if (inPerson === undefined) throw Error('in-person-statements-require-nearby');
    const statements = { ...inPerson.statements };
    for (const statement of effects.inPersonStatements) {
      if (statements[statement.id] !== undefined) throw Error('duplicate-in-person-statement');
      statements[statement.id] = statement;
    }
    inPerson = { ...inPerson, statements };
  }
  // resident-nearby-v1: the stay record follows committed movement, here in the reducer so replay
  // derives exactly the same `presence` and index as the live commit (never a runtime-only hook).
  const presence = derivePresenceAfter({ before: state, world, residents, effects });
  const finalResidents = presence?.residents ?? residents;
  return {
    ...state,
    ...(effects.cityApps === undefined ? {} : { cityApps: effects.cityApps }),
    ...(effects.governanceRollCall === undefined
      ? {}
      : {
          governanceRollCall: state.governanceRollCall
            ? { ...state.governanceRollCall, state: effects.governanceRollCall }
            : state.governanceRollCall,
        }),
    world,
    worldSequence,
    information,
    ...(reviews === state.reviews ? {} : { reviews }),
    ...(households ? { households } : {}),
    ...(communication ? { communication } : {}),
    ...(collaboration ? { collaboration } : {}),
    ...(collectives ? { collectives } : {}),
    ...(sharedRecords ? { sharedRecords } : {}),
    ...(coordination ? { coordination } : {}),
    cognition,
    memories,
    residents: finalResidents,
    ...(presence === undefined ? {} : { presenceIndex: presence.presenceIndex }),
    ...(followEdges === undefined ? {} : { followEdges }),
    ...(inPerson === undefined ? {} : { inPerson }),
    ...(arrivedResidents ? { arrivedResidents } : {}),
    ...(balanceOfPayments === undefined ? {} : { balanceOfPayments }),
    ...(w1 === undefined ? {} : { w1 }),
    ...(lifeCourse === state.lifeCourse ? {} : { lifeCourse }),
    reminders: pendingReminders(state.reminders, effects.reminders),
    ...referencedTurns(state, finalResidents, effects),
  };
}
/**
 * Merge changed entries into a keyed table. A commit that changes none keeps the same table: the
 * turn table alone grows by two entries per opportunity, and copying it on every commit was most
 * of the remaining replay time.
 */
function upsert<T>(
  table: Readonly<Record<string, T>>,
  changed: readonly T[] | undefined,
  key: (entry: T) => string,
): Readonly<Record<string, T>> {
  if (!changed?.length) return table;
  return { ...table, ...Object.fromEntries(changed.map((entry) => [key(entry), entry])) };
}
/**
 * Pending reminders by ID. A reminder that is done (fired or cancelled) leaves the state; it and
 * every earlier version stay readable in the resident history store.
 */
function pendingReminders(
  table: OpenSocietyState['reminders'],
  changed: readonly ResidentReminder[] | undefined,
): OpenSocietyState['reminders'] {
  if (!changed?.length) return table;
  const next = { ...table };
  for (const reminder of changed)
    if (reminder.done) delete next[reminder.id];
    else next[reminder.id] = reminder;
  return next;
}
const acted = (turn: ResidentTurn | undefined) =>
  turn !== undefined && turn.status !== 'running' && !turn.requeued ? 1 : 0;
/** The turn ids a table holds for one resident; built once per table object. */
const turnsByActor = new WeakMap<object, ReadonlyMap<string, readonly string[]>>();
function turnIdsOf(
  turns: Readonly<Record<string, ResidentTurn>>,
  actorId: string,
): readonly string[] {
  const cached = turnsByActor.get(turns);
  if (cached !== undefined) return cached.get(actorId) ?? [];
  const grouped = new Map<string, string[]>();
  for (const [id, turn] of Object.entries(turns)) {
    const ids = grouped.get(turn.actorId);
    if (ids === undefined) grouped.set(turn.actorId, [id]);
    else ids.push(id);
  }
  turnsByActor.set(turns, grouped);
  return grouped.get(actorId) ?? [];
}
/**
 * Merges changed turns, counts acted opportunities, and drops every turn its resident no longer
 * refers to (as `activeTurnId` or `lastFinishedTurnId`), so the table holds at most two turns per
 * resident. Only a resident's active turn is ever changed, so a dropped turn never comes back.
 * A changed resident's own ids come from the per-resident index, never a scan of the whole table.
 */
function referencedTurns(
  state: OpenSocietyState,
  residents: OpenSocietyState['residents'],
  effects: OpenSocietyEffects,
): Pick<OpenSocietyState, 'turns' | 'actedOpportunities'> {
  let turns = state.turns;
  let actedOpportunities = state.actedOpportunities;
  // Copied on the first change only: most commits change no turn.
  const writable = (): Record<string, ResidentTurn> =>
    turns === state.turns ? (turns = { ...state.turns }) : turns;
  for (const turn of effects.turns ?? []) {
    actedOpportunities += acted(turn) - acted(turns[turn.id]);
    writable()[turn.id] = turn;
  }
  const changedActors = new Set((effects.residents ?? []).map(({ actorId }) => actorId));
  const candidates = [
    ...(effects.turns ?? []).map((turn) => turn.id),
    ...[...changedActors].flatMap((actorId) => turnIdsOf(state.turns, actorId)),
  ];
  for (const id of candidates) {
    const turn = id === undefined ? undefined : turns[id];
    if (turn === undefined) continue;
    const owner = residents[turn.actorId];
    if (owner?.activeTurnId !== turn.id && owner?.lastFinishedTurnId !== turn.id)
      delete writable()[turn.id];
  }
  return { turns, actedOpportunities };
}
/**
 * Counts each owner's new experiences and keeps the newest `memoryWindow` that are not historical
 * records. IDs must be unique per owner: this checks one commit's own experiences; the resident
 * history store checks them against every earlier one before the journal accepts a commit.
 */
function appendExperiences(
  state: OpenSocietyState,
  added: readonly ResidentExperience[],
): OpenSocietyState['memories'] {
  const current = state.memories;
  if (!added.length) return current;
  const byOwner = new Map<string, ResidentExperience[]>();
  const fresh = new Set<string>();
  for (const experience of added) {
    const key = JSON.stringify([experience.ownerId, experience.id]);
    if (fresh.has(key)) throw new Error('duplicate-experience-id');
    fresh.add(key);
    const items = byOwner.get(experience.ownerId);
    if (items) items.push(experience);
    else byOwner.set(experience.ownerId, [experience]);
  }
  const next = { ...current };
  for (const [ownerId, items] of byOwner) {
    const existing = current[ownerId];
    const kept = items.filter((entry) => !entry.canonicalSource && !entry.canonicalDocument);
    next[ownerId] = {
      total: (existing?.total ?? 0) + items.length,
      historical: (existing?.historical ?? 0) + items.length - kept.length,
      recent: [...(existing?.recent ?? []), ...kept].slice(-state.memoryWindow),
    };
  }
  return next;
}

export function applyOpenSocietyCommit(
  state: OpenSocietyState,
  commit: OpenSocietyCommit,
): OpenSocietyState {
  if (commit.sequence !== state.revision + 1) throw new Error('journal-sequence-gap');
  const next = applyOpenSocietyEffects(state, commit);
  const recorded = recordArchiveFacts(state, recordPublicFacts(state, next, commit), commit);
  return {
    ...recordReviewFacts(state, recorded, commit),
    revision: commit.sequence,
  };
}
