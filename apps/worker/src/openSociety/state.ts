import { applyAgreementEvents } from '@aivilization/agreements';
import { appendAgreementEventHistory } from './agreementEventHistory';
import { foundingHabitDrafts } from './routines/foundingHabits';
import { foundingAgreementsState } from './gen2/openingObligations';
import { g2Enabled } from './g2FeatureSelection';
import { openingWakeAt } from './scheduling/wakeWindow';
import { canonicalCognitiveExperiences } from './canonicalCognition';
import { canonicalMemoryExperiences } from './canonicalMemory';
import { principalReplayAuthority } from './principalCollectiveAuthority';
import {
  applyWorldEventPrecisely,
  createProjectionDraft,
  withPreciseBatchNarrowing,
  withProjectionDraft,
  type ProjectionDraft,
} from '@aivilization/world';
import { assertResourceControlPolicy } from '@aivilization/authority';
import { engineV3Switch, withEngineV3, type ScaleEngineV3Switches } from './scaleEngine/policy';
import {
  createLineageTables,
  overlayChanges,
  overlayDraftsOn,
  overlayTable,
  withOverlayDrafts,
  type LineageTables,
} from '@aivilization/sim-core';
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
import { applyW2bStateEvent } from './w2bStateAppliers';
import { initialW2bState } from './w2bFounding';
import { applyW3StateEvent, initialW3State } from './w3StateAppliers';
import type { InterruptFilterPreferences } from '@aivilization/society';
import { applyLifeCourseWorldEvent } from './lifeCourseV2/ledger';
import { applyGen2StateEvent, initialGen2State } from './gen2/earnings';
import {
  applyTownStatsBulletinPublished,
  applyTownStatsWorldEvent,
  initialTownStatsState,
} from './gen2/townStats';
import { initialLifeCourseStateFor } from './lifeCourseRuntime';
import { portDayOf, type PortDepthUsage } from '@aivilization/economy';
import { emptyPublicRegistries, recordPublicFacts } from './publicRegistries';
import { applyCommittedWorldEvent, initialBalanceOfPayments } from './boundary';
import { foldOutsideBopWorldEvent } from './outsideNode/bopFold';
import { emptyTownArchive, recordArchiveFacts } from './townArchive';
import { emptyInPersonState } from './nearby/nearbyTypes';
import {
  derivePresenceAfter,
  presenceIndexFromResidents,
  presenceTransitsBefore,
} from './nearby/nearbyIndex';
import { emptyFollowState } from './follow/followTypes';
import { emptyAppointmentsState } from './appointments/appointmentTypes';
import { foldTieredHistory } from './tieredHistory/tieredHistory';
import { emptyReviewStore } from './reviews/reviewTypes';
import { recordReviewFacts } from './facts/factIndex';
import { emptyHouseholdRegistry } from './household/householdTypes';
import { applyHouseholdEvents } from './household/householdRegistry';
import { applyActivityEvent, emptyActivityState } from '@aivilization/society';
import { foldActivityWorldEvents } from './renqing/renqingState';
import { emptyLedgerState, foldLedgerWorldEvents, normalizeLedgerState } from './ledger/ledger';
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
  // Likewise a W2b town's information-side state starts at the manifest's opening book.
  if (next.w2b === undefined) {
    const w2b = initialW2bState(manifest);
    if (w2b !== undefined) next = { ...next, w2b };
  }
  if (next.w3 === undefined) {
    const w3 = initialW3State(manifest);
    if (w3 !== undefined) next = { ...next, w3 };
  }
  // ledger-v1 snapshots stored one flat money/goods record; normalize to the chunked ledger-v2
  // pages so old snapshots verify equal to a fresh replay without changing any entry semantics.
  if (next.ledger !== undefined) {
    const ledger = normalizeLedgerState(next.ledger);
    if (ledger !== next.ledger) next = { ...next, ledger };
  }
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
          // wake-window-v1: the first wakes are spread over the opening by the town's seed.
          nextWakeAt:
            manifest.policy.wakeWindow === undefined || manifest.policy.wakeGrid === undefined
              ? manifest.initialWorld.clock.now
              : openingWakeAt({
                  opening: manifest.initialWorld.clock.now,
                  seed: manifest.seed,
                  actorId: resident.id,
                  window: manifest.policy.wakeWindow,
                  quantumMs: manifest.policy.wakeGrid.quantumMs,
                }),
          wakeReason: 'free-activity',
          unreadMessageIds: [],
          // A generation-2 county town: the opening contract's working hours, as a draft habit the
          // resident may confirm (founding habit drafts, never running unconfirmed).
          ...(() => {
            if (
              manifest.policy.routines === undefined ||
              (!g2Enabled(manifest, 'habit-v2') && !g2Enabled(manifest, 'habit-v3'))
            )
              return {};
            const drafts = foundingHabitDrafts(
              manifest.townDefinition,
              resident.id,
              manifest.initialWorld.locations,
            );
            return drafts.length === 0 ? {} : { routines: drafts };
          })(),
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
    ...(manifest.policy.appointments ? { appointments: emptyAppointmentsState() } : {}),
    ...(g2Enabled(manifest, 'agreements-v1')
      ? { agreements: foundingAgreementsState(manifest.townDefinition) }
      : {}),
    ...((g2Enabled(manifest, 'habit-v2') || g2Enabled(manifest, 'habit-v3')) &&
    manifest.townDefinition?.gen2?.habits !== undefined
      ? { habitTerms: manifest.townDefinition.gen2.habits }
      : {}),
    ...(g2Enabled(manifest, 'childhood-v1') &&
    manifest.townDefinition?.gen2?.childhood !== undefined
      ? { childhood: manifest.townDefinition.gen2.childhood }
      : {}),
    ...(manifest.townDefinition?.gen2?.ebikes === undefined
      ? {}
      : { ebikes: manifest.townDefinition.gen2.ebikes }),
    ...(manifest.townDefinition?.gen2?.renqing !== undefined &&
    g2Enabled(manifest, 'renqing-customs-v1')
      ? { activity: emptyActivityState(), ledger: emptyLedgerState() }
      : {}),
    ...(g2Enabled(manifest, 'affordance-menu-v1') &&
    manifest.townDefinition?.gen2?.affordances !== undefined
      ? { affordanceMenu: manifest.townDefinition.gen2.affordances }
      : {}),
    ...(manifest.policy.tieredHistory
      ? {
          tieredHistory: {
            version: 'tiered-history-v1' as const,
            dayLengthMs: manifest.rhythm?.dayLengthMs ?? 86_400_000,
            horizonDays: manifest.policy.tieredHistory.monthDays,
            days: {},
          },
        }
      : {}),
    ...(manifest.policy.household
      ? {
          household: manifest.policy.household,
          households: manifest.initialHouseholds ?? emptyHouseholdRegistry(),
        }
      : {}),
    ...(manifest.policy.interrupts ? { interruptClock: initialInterruptClock(manifest) } : {}),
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
    // W2b information side: seeded from the manifest only when a W2b information feature is on;
    // every other town keeps `w2b` absent and its bytes unchanged.
    ...(() => {
      const w2b = initialW2bState(manifest);
      return w2b === undefined ? {} : { w2b };
    })(),
    ...(() => {
      const w3 = initialW3State(manifest);
      return w3 === undefined ? {} : { w3 };
    })(),
    ...(() => {
      const lifeCourse = initialLifeCourseStateFor(manifest);
      return lifeCourse === undefined ? {} : { lifeCourse };
    })(),
    ...(() => {
      const gen2 = initialGen2State(manifest);
      return gen2 === undefined ? {} : { gen2 };
    })(),
    ...(() => {
      const townStats = initialTownStatsState(manifest);
      return townStats === undefined ? {} : { townStats };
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
/**
 * Applies one commit's effects. The state it starts from is never written: every table the commit
 * changes is copied on its first write into one copy-on-write draft that spans the whole commit,
 * ordered packets included (RFC W2a D15(f)). Before, each ordered packet opened its own draft, so
 * a time advance holding one event per resident copied every table it touched once per event:
 * O(population²) per advance.
 */
export function applyOpenSocietyEffects(
  state: OpenSocietyState,
  effects: OpenSocietyEffects,
): OpenSocietyState {
  return applyEffectsInDraft(state, effects, createProjectionDraft(), undefined);
}
/**
 * The journal's chain of committed states, which carries its `turns` and `memories` tables from
 * one commit to the next instead of copying them whole (RFC W2a D15(f)). Both hold an entry per
 * resident and nearly every commit changes one or two entries, so copying them was O(population)
 * per commit. Nothing reads either table through the state a commit started from.
 *
 * Only the journal holds a lineage: the chain of states it commits (or replays) in order. A commit
 * applied through a lineage never writes such a table while it is being applied: it records its
 * changes and the lineage writes them into the table on `accept`, which the journal calls once the
 * commit is accepted. A rejected commit calls `discard`, so the table is exactly as it was, key
 * order included. Changes are written in the order a copy would have received them, so entries
 * and key order are the ones copying produces, and snapshot bytes do not change.
 *
 * What this changes for readers: a state the journal has superseded shares these two tables with
 * the newer state, so read them from the journal's current state, never from a state kept across a
 * commit. Every other table is still copied on the commit's first write.
 */
/**
 * `scale-engine-v2` E1 (RFC W4 §10): the per-resident world tables a lineage writes in place across
 * commits. They are the tables nearly every commit touches (bodies, activities, study and rest
 * sessions, mood) and that no reader of the state a commit started from consults once the commit is
 * applied (`recordPublicFacts`, `recordArchiveFacts` and `recordReviewFacts` read other slices).
 */
const LINEAGE_IN_PLACE_TABLES = [
  'agents',
  'activityTimeByAgent',
  'moodByAgent',
  'residentStudy.process.sessions',
  'residentStudy.process.activeByActor',
  'residentRest.sessions',
  'residentRest.activeByActor',
] as const;

export class CommitLineage {
  readonly #owned = new WeakSet<object>();
  /** E1: world tables written in place across commits; absent keeps the W2a S2 behaviour. */
  #world: LineageTables | undefined;
  /**
   * Turns on E1 for this lineage. A commit applied afterwards writes the lineage's world tables in
   * place, so the state it started from is no longer intact: a commit that fails while being
   * applied leaves this lineage unusable (`poisoned`), and its owner must reopen from the journal.
   */
  enableWorldInPlace(keys: readonly string[] = LINEAGE_IN_PLACE_TABLES): void {
    this.#world ??= createLineageTables(keys);
  }
  /** The draft lineage of a commit applied through this lineage (E1), if enabled. */
  get worldTables(): LineageTables | undefined {
    return this.#world;
  }
  /** Whether a failed commit may have written the previous state's tables (E1 only). */
  get writesInPlace(): boolean {
    return this.#world !== undefined;
  }
  #pending: {
    readonly table: Record<string, unknown>;
    readonly changes: readonly KeyChange<unknown>[];
    readonly write: (
      table: Record<string, unknown>,
      changes: readonly KeyChange<unknown>[],
    ) => void;
  }[] = [];
  /** Whether `table` is one this lineage made and may write in place. */
  owns(table: object): boolean {
    return this.#owned.has(table);
  }
  /** A table the lineage's commit just made (a first copy): later commits write it in place. */
  adopt(table: object): void {
    this.#owned.add(table);
  }
  /** Records the changes the commit being applied makes to a table this lineage owns. */
  defer<T>(
    table: Readonly<Record<string, T>>,
    changes: readonly KeyChange<T>[],
    write: (table: Record<string, T>, changes: readonly KeyChange<T>[]) => void = writeKeyChanges,
  ): void {
    this.#pending.push({
      table,
      changes,
      write: write as (
        table: Record<string, unknown>,
        changes: readonly KeyChange<unknown>[],
      ) => void,
    });
  }
  /**
   * `table` as the commit being applied has changed it so far: itself, or a copy holding the
   * changes already recorded for it (no commit shape records two changes of one table today).
   */
  current<T>(table: Readonly<Record<string, T>>): Readonly<Record<string, T>> {
    const earlier = this.#pending.filter((entry) => entry.table === table);
    if (!earlier.length) return table;
    const copy = { ...table } as Record<string, T>;
    for (const entry of earlier) writeKeyChanges(copy, entry.changes as readonly KeyChange<T>[]);
    return copy;
  }
  /** Writes the applied commit's changes into the tables it shares with the previous state. */
  accept(): void {
    const pending = this.#pending;
    this.#pending = [];
    for (const { table, changes, write } of pending) write(table, changes);
  }
  /** Drops the applied commit's changes: the tables stay as the previous state had them. */
  discard(): void {
    this.#pending = [];
  }
  /** Before a commit is applied: the previous one must have been accepted or discarded. */
  assertSettled(): void {
    if (this.#pending.length) throw new Error('commit-lineage-unsettled');
  }
}
/** One change to a keyed table, in the order a commit makes it: an entry written or removed. */
type KeyChange<T> = { readonly id: string; readonly value: T | undefined };
/** Writes `changes` into `table` in order: the same writes a copy of the table receives. */
function writeKeyChanges<T>(table: Record<string, T>, changes: readonly KeyChange<T>[]): void {
  for (const { id, value } of changes)
    if (value === undefined) delete table[id];
    else table[id] = value;
}
/**
 * The changed entries of a table a lineage may own: recorded for `accept` when the lineage owns
 * the table, otherwise written into a copy the lineage adopts (or a plain copy without one).
 */
function changedTable<T>(
  table: Readonly<Record<string, T>>,
  changes: readonly KeyChange<T>[],
  lineage: CommitLineage | undefined,
  write: (table: Record<string, T>, changes: readonly KeyChange<T>[]) => void = writeKeyChanges,
): Readonly<Record<string, T>> {
  if (!changes.length) return table;
  if (lineage?.owns(table)) {
    lineage.defer(table, changes, write);
    return table;
  }
  // scale-engine-v3 E3: a preview reads the table through an overlay holding only these changes.
  const copy: Record<string, T> =
    lineage === undefined && overlayDraftsOn() ? overlayTable(table) : { ...table };
  write(copy, changes);
  lineage?.adopt(copy);
  return copy;
}
function applyEffectsInDraft(
  state: OpenSocietyState,
  effects: OpenSocietyEffects,
  draft: ProjectionDraft,
  lineage: CommitLineage | undefined,
): OpenSocietyState {
  if (effects.worldSequenceThrough !== undefined) {
    const { worldSequenceThrough, ...recorded } = effects;
    const next = applyEffectsInDraft(state, recorded, draft, lineage);
    if (!Number.isSafeInteger(worldSequenceThrough) || worldSequenceThrough < next.worldSequence)
      throw new Error('invalid-world-sequence-through');
    return { ...next, worldSequence: worldSequenceThrough };
  }
  if (effects.effectOrder !== undefined) {
    const working = applyOrderedProgramEffects(state, effects, (packetState, packet) =>
      applyUnorderedSocietyEffects(packetState, packet, draft, lineage, true),
    );
    // UI and cognitive delivery metadata follows the complete atomic domain transition.
    return applyEffectsInDraft(
      working,
      {
        ...(effects.cityChannels === undefined ? {} : { cityChannels: effects.cityChannels }),
        ...(effects.householdEvents ? { householdEvents: effects.householdEvents } : {}),
        ...(effects.agreementEvents ? { agreementEvents: effects.agreementEvents } : {}),
        ...(effects.experiences ? { experiences: effects.experiences } : {}),
        ...(effects.residents ? { residents: effects.residents } : {}),
        ...(effects.reminders ? { reminders: effects.reminders } : {}),
        ...(effects.turns ? { turns: effects.turns } : {}),
      },
      draft,
      lineage,
    );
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
  return applyUnorderedSocietyEffects(state, effects, draft, lineage);
}
/**
 * W5.F (scale-engine-v3 E5): the residents copies one commit's ordered packets made, by the
 * commit's draft. A copy belongs to its commit alone, so a later packet of the same commit may
 * write it in place; the next commit has a new draft and copies again.
 */
const residentCopies = new WeakMap<ProjectionDraft, WeakSet<object>>();
function residentCopiesOf(draft: ProjectionDraft): WeakSet<object> {
  let owned = residentCopies.get(draft);
  if (owned === undefined) residentCopies.set(draft, (owned = new WeakSet()));
  return owned;
}
function applyUnorderedSocietyEffects(
  state: OpenSocietyState,
  effects: OpenSocietyEffects,
  draft: ProjectionDraft,
  lineage: CommitLineage | undefined,
  /** One packet of an ordered commit (more follow it in the same apply). */
  orderedPacket = false,
): OpenSocietyState {
  let world = state.world;
  let balanceOfPayments = state.balanceOfPayments;
  let outsideBop = state.outsideBop;
  let townStats = state.townStats;
  const principalAuthority = principalReplayAuthority(state, effects);
  let worldSequence = state.worldSequence;
  // resident-nearby-v1 reads the journeys in flight when this packet starts. The commit's draft
  // may write the transit table in place below, so the arrival instants are read first.
  const transits = presenceTransitsBefore(state, effects);
  // The commit's one copy-on-write draft is visible to world reducers only here: the first touch
  // of a table in the commit copies it, every later event (in this packet or a later one) writes
  // into that copy. A rejection discards the draft without touching the committed state or a
  // snapshot (RFC W1 D15).
  if (effects.worldEvents?.length)
    withProjectionDraft(draft, () => {
      for (const event of effects.worldEvents ?? []) {
        if (event.sequence !== worldSequence + 1) throw new Error('world-event-sequence-gap');
        const before = world;
        // scale-engine-v3 E4: a declared resident-keyed event writes only its own entries.
        world = applyWorldEventPrecisely(world, event, principalAuthority);
        worldSequence = event.sequence;
        if (balanceOfPayments !== undefined)
          balanceOfPayments = applyCommittedWorldEvent(balanceOfPayments, {
            event,
            before,
            after: world,
          });
        outsideBop = foldOutsideBopWorldEvent(outsideBop, {
          event,
          before,
          after: world,
        });
        if (townStats !== undefined)
          townStats = applyTownStatsWorldEvent(townStats, {
            event,
            before,
            after: world,
          });
      }
    });
  if (effects.townStatsBulletin !== undefined) {
    if (townStats === undefined) throw new Error('town-stats-not-enabled');
    townStats = applyTownStatsBulletinPublished(townStats, effects.townStatsBulletin);
  }
  // The W1 application ledgers are folds of the same committed facts the projection just applied.
  // A town without W1 features keeps `w1` absent and this loop changes nothing.
  let w1 = state.w1;
  if (w1 !== undefined)
    for (const event of effects.worldEvents ?? []) w1 = applyW1StateEvent(w1, event);
  // `life-course-v2` is the same kind of fold: the world projection owns the body/stage fields, the
  // application ledger owns pregnancies, guardianships, retirements and the population ledger.
  let gen2 = state.gen2;
  if (gen2 !== undefined)
    for (const event of effects.worldEvents ?? []) gen2 = applyGen2StateEvent(gen2, event);
  let lifeCourse = state.lifeCourse;
  if (lifeCourse !== undefined)
    for (const event of effects.worldEvents ?? [])
      lifeCourse = applyLifeCourseWorldEvent(lifeCourse, event);
  // W2b.2 seam: the information-side families fold the same committed events here, never in the
  // world projection. A town without these features keeps `w2b` absent and this loop does nothing.
  let w2b = state.w2b;
  if (w2b !== undefined)
    for (const event of effects.worldEvents ?? []) w2b = applyW2bStateEvent(w2b, event);
  // W3 information-side families fold the same committed events here. A town without these
  // features keeps `w3` absent and this loop does nothing.
  let w3 = state.w3;
  if (w3 !== undefined)
    for (const event of effects.worldEvents ?? []) w3 = applyW3StateEvent(w3, event);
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
  let activity = state.activity;
  if (activity !== undefined) {
    activity = foldActivityWorldEvents(activity, effects.worldEvents, world, households);
    if (effects.activityEvents?.length) {
      for (const event of effects.activityEvents) activity = applyActivityEvent(activity, event);
    }
  } else if (effects.activityEvents?.length) {
    throw new Error('activity-events-without-activity-state');
  }
  const ledger =
    state.ledger === undefined
      ? undefined
      : foldLedgerWorldEvents(state.ledger, effects.worldEvents);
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
  const memories = appendExperiences(state, effects.experiences ?? [], lineage);
  // tiered-history-v1: the same experiences, counted into their day.
  const tieredHistory =
    state.tieredHistory === undefined || !effects.experiences?.length
      ? state.tieredHistory
      : foldTieredHistory(state.tieredHistory, effects.experiences);
  // scale-engine-v3 (E4 in-place commit writes): a journal commit reads its residents through an
  // overlay and defers the same writes, in order, to the lineage-owned table (O(changes), not a
  // copy of every resident per commit); every other apply keeps the copy (or a preview overlay).
  // The packets of an ordered commit keep the copy path: each reads the residents the previous
  // packet wrote, so nothing of this table is deferred before the commit's last call.
  const residentsInPlace =
    lineage !== undefined && !orderedPacket && engineV3Switch('preciseBatchNarrowing');
  const residentsBase = state.residents;
  const changedResidents = keepDerivedPresence(state, effects.residents);
  const residents = residentsInPlace
    ? overlayWith(residentsBase, changedResidents)
    : upsert(state.residents, changedResidents, (resident) => resident.actorId);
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
  // appointments-v1: a change writes the complete table.
  let appointments = state.appointments;
  if (effects.appointments !== undefined) {
    if (appointments === undefined) throw Error('appointments-require-the-policy');
    appointments = effects.appointments;
  }
  // agreements-v1 (gen2): each event carries its record whole; replay folds the same events.
  let agreements = state.agreements;
  let agreementEventHistory = state.agreementEventHistory;
  if (effects.agreementEvents?.length) {
    if (agreements === undefined) throw Error('agreement-events-require-agreements');
    agreements = applyAgreementEvents(agreements, effects.agreementEvents);
    agreementEventHistory = appendAgreementEventHistory(
      agreementEventHistory,
      effects.agreementEvents,
      world.clock.now,
    );
  }
  // interrupt-filter-v1: a resident's edit replaces their whole list with a newer revision.
  let interruptPreferences = state.interruptPreferences;
  if (effects.interruptPreferences?.length) {
    const next: Record<string, InterruptFilterPreferences> = { ...interruptPreferences };
    for (const preferences of effects.interruptPreferences) {
      const previous = next[preferences.residentId];
      if (previous !== undefined && preferences.revision <= previous.revision)
        throw Error('interrupt-preferences-revision-stale');
      next[preferences.residentId] = preferences;
    }
    interruptPreferences = next;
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
  const presence = derivePresenceAfter({
    before: state,
    transits,
    world,
    residents,
    effects,
    incremental: engineV3Switch('incrementalPresenceIndex'),
    ...(residentsInPlace
      ? { writable: () => residents }
      : overlayDraftsOn()
        ? { writable: () => overlayTable(residents) }
        : orderedPacket && engineV3Switch('incrementalPresenceIndex')
          ? { ownedCopies: residentCopiesOf(draft) }
          : {}),
  });
  // What this commit reads of its residents, and what it commits (deferred when in place).
  const viewResidents = presence?.residents ?? residents;
  const finalResidents = residentsInPlace
    ? changedTable(residentsBase, overlayChanges(viewResidents), lineage)
    : viewResidents;
  return {
    ...state,
    ...(effects.cityChannels === undefined ? {} : { cityChannels: effects.cityChannels }),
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
    ...(appointments === undefined ? {} : { appointments }),
    ...(tieredHistory === undefined ? {} : { tieredHistory }),
    ...(inPerson === undefined ? {} : { inPerson }),
    ...(arrivedResidents ? { arrivedResidents } : {}),
    ...(balanceOfPayments === undefined ? {} : { balanceOfPayments }),
    ...(outsideBop === undefined || outsideBop === state.outsideBop ? {} : { outsideBop }),
    ...(w1 === undefined ? {} : { w1 }),
    ...(lifeCourse === state.lifeCourse ? {} : { lifeCourse }),
    ...(gen2 === state.gen2 ? {} : { gen2 }),
    ...(townStats === state.townStats ? {} : { townStats }),
    ...(w2b === undefined ? {} : { w2b }),
    ...(w3 === undefined ? {} : { w3 }),
    ...(agreements === undefined ? {} : { agreements }),
    ...(agreementEventHistory === undefined || agreementEventHistory === state.agreementEventHistory
      ? {}
      : { agreementEventHistory }),
    ...(activity === state.activity || activity === undefined ? {} : { activity }),
    ...(ledger === undefined || ledger === state.ledger ? {} : { ledger }),
    ...(interruptPreferences === undefined ? {} : { interruptPreferences }),
    reminders: pendingReminders(state.reminders, effects.reminders),
    ...referencedTurns(state, viewResidents, effects, lineage),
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
  // scale-engine-v3 E3: the same writes, in order, into an overlay instead of a copy.
  if (overlayDraftsOn()) {
    const next = overlayTable(table);
    for (const entry of changed) next[key(entry)] = entry;
    return next;
  }
  return { ...table, ...Object.fromEntries(changed.map((entry) => [key(entry), entry])) };
}
/**
 * resident-nearby-v1: a resident's stay (`presence`) is derived by this reducer from committed
 * movement (`derivePresenceAfter`), never written by a resident record a commit carries. Such a
 * record can be read before an earlier packet of the same commit moved its resident (an arrival in
 * a time advance, then a wake's attention update): written as is, it put the stay back at the old
 * place, and from then on the resident was "not here" for face-to-face talk wherever they went
 * (live-run-1: 29 of 40 stays frozen at the opening place, 110 `no-one-nearby`).
 */
function keepDerivedPresence(
  state: OpenSocietyState,
  changed: readonly ResidentRuntimeState[] | undefined,
): readonly ResidentRuntimeState[] | undefined {
  if (state.nearby === undefined || !changed?.length) return changed;
  return changed.map((entry) => {
    const current = state.residents[entry.actorId];
    if (current === undefined || current.presence === entry.presence) return entry;
    if (current.presence === undefined) {
      const rest = { ...entry };
      delete rest.presence;
      return rest;
    }
    return { ...entry, presence: current.presence };
  });
}
/** `table` read through an overlay holding the changed entries (written in `changed` order). */
function overlayWith<T extends { readonly actorId: string }>(
  table: Readonly<Record<string, T>>,
  changed: readonly T[] | undefined,
): Readonly<Record<string, T>> {
  const view = overlayTable(table);
  for (const entry of changed ?? []) view[entry.actorId] = entry;
  return view;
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
/**
 * The turn ids a table holds for one resident; built once per table object. A table a commit
 * lineage writes in place keeps its index current entry by entry (`referencedTurns`).
 */
const turnsByActor = new WeakMap<object, Map<string, string[]>>();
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
/** Writes turn changes in order, keeping the table's cached actor index current. */
function writeTurnChanges(
  table: Record<string, ResidentTurn>,
  changes: readonly KeyChange<ResidentTurn>[],
): void {
  const index = turnsByActor.get(table);
  for (const { id, value: turn } of changes) {
    const previous = table[id];
    if (turn === undefined) {
      if (previous === undefined) continue;
      const ids = index?.get(previous.actorId);
      if (ids !== undefined) {
        const at = ids.indexOf(id);
        if (at >= 0) ids.splice(at, 1);
        if (ids.length === 0) index!.delete(previous.actorId);
      }
      delete table[id];
      continue;
    }
    if (index !== undefined) {
      if (previous === undefined) {
        const ids = index.get(turn.actorId);
        if (ids === undefined) index.set(turn.actorId, [id]);
        else ids.push(id);
      } else if (previous.actorId !== turn.actorId) turnsByActor.delete(table);
    }
    table[id] = turn;
  }
}
/**
 * Merges changed turns, counts acted opportunities, and drops every turn its resident no longer
 * refers to (as `activeTurnId` or `lastFinishedTurnId`), so the table holds at most two turns per
 * resident. Only a resident's active turn is ever changed, so a dropped turn never comes back.
 * A changed resident's own ids come from the per-resident index, never a scan of the whole table.
 *
 * The changes are collected first and read through while deciding, then written: into a copy of
 * the table (most commits change no turn, and those keep the table), or, for a table the
 * journal's `CommitLineage` owns, into the table itself once the journal accepts the commit
 * (RFC W2a D15(f)). Either way the writes and their order are the ones the copy always received.
 */
function referencedTurns(
  state: OpenSocietyState,
  residents: OpenSocietyState['residents'],
  effects: OpenSocietyEffects,
  lineage: CommitLineage | undefined,
): Pick<OpenSocietyState, 'turns' | 'actedOpportunities'> {
  const table = lineage?.current(state.turns) ?? state.turns;
  let actedOpportunities = state.actedOpportunities;
  const changes: KeyChange<ResidentTurn>[] = [];
  const changed = new Map<string, ResidentTurn | undefined>();
  const read = (id: string) => (changed.has(id) ? changed.get(id) : table[id]);
  const change = (id: string, value: ResidentTurn | undefined) => {
    changes.push({ id, value });
    changed.set(id, value);
  };
  for (const turn of effects.turns ?? []) {
    actedOpportunities += acted(turn) - acted(read(turn.id));
    change(turn.id, turn);
  }
  const changedActors = new Set((effects.residents ?? []).map(({ actorId }) => actorId));
  const candidates = [
    ...(effects.turns ?? []).map((turn) => turn.id),
    ...[...changedActors].flatMap((actorId) => turnIdsOf(table, actorId)),
  ];
  for (const id of candidates) {
    const turn = id === undefined ? undefined : read(id);
    if (turn === undefined) continue;
    const owner = residents[turn.actorId];
    if (owner?.activeTurnId !== turn.id && owner?.lastFinishedTurnId !== turn.id)
      change(turn.id, undefined);
  }
  return { turns: changedTable(table, changes, lineage, writeTurnChanges), actedOpportunities };
}
/**
 * Counts each owner's new experiences and keeps the newest `memoryWindow` that are not historical
 * records. IDs must be unique per owner: this checks one commit's own experiences; the resident
 * history store checks them against every earlier one before the journal accepts a commit.
 */
function appendExperiences(
  state: OpenSocietyState,
  added: readonly ResidentExperience[],
  lineage: CommitLineage | undefined,
): OpenSocietyState['memories'] {
  if (!added.length) return state.memories;
  // The journal's lineage carries this table across commits too (see `CommitLineage`).
  const current = lineage?.current(state.memories) ?? state.memories;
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
  const changes: KeyChange<ResidentMemories>[] = [];
  for (const [ownerId, items] of byOwner) {
    const existing = current[ownerId];
    const kept = items.filter((entry) => !entry.canonicalSource && !entry.canonicalDocument);
    changes.push({
      id: ownerId,
      value: {
        total: (existing?.total ?? 0) + items.length,
        historical: (existing?.historical ?? 0) + items.length - kept.length,
        recent: [...(existing?.recent ?? []), ...kept].slice(-state.memoryWindow),
      },
    });
  }
  return changedTable(current, changes, lineage);
}

export function applyOpenSocietyCommit(
  state: OpenSocietyState,
  commit: OpenSocietyCommit,
  options: {
    readonly lineage?: CommitLineage;
    /** scale-engine-v3: the switches in force for this commit (same bytes with any of them). */
    readonly engine?: ScaleEngineV3Switches;
  } = {},
): OpenSocietyState {
  if (commit.sequence !== state.revision + 1) throw new Error('journal-sequence-gap');
  options.lineage?.assertSettled();
  // A committed state never holds an overlay (scale-engine-v3 E3): every table here is plain.
  const precise = options.engine?.preciseBatchNarrowing === true;
  return withEngineV3(options.engine, () =>
    withOverlayDrafts(false, () =>
      withPreciseBatchNarrowing(precise, () => {
        const next = applyEffectsInDraft(
          state,
          commit,
          createProjectionDraft(options.lineage?.worldTables),
          options.lineage,
        );
        const recorded = recordArchiveFacts(state, recordPublicFacts(state, next, commit), commit);
        return {
          ...recordReviewFacts(state, recorded, commit),
          revision: commit.sequence,
        };
      }),
    ),
  );
}
