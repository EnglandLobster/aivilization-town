import type { OpenSocietyGen2State } from './gen2/earnings';
import type { OutsideBopFold } from './outsideNode/bopFold';
import type { TownStatsState } from './gen2/townStats';
import type { TownStatsBulletin } from '@aivilization/observability';
import type { AgreementEvent, AgreementsState } from '@aivilization/agreements';
import type { AgreementEventHistoryState } from './agreementEventHistory';
import type {
  AffordanceTerms,
  ChildhoodTerms,
  EbikeTerms,
  HabitTerms,
  IndustryCatalogFreeze,
} from '@aivilization/world';
import type { TieredHistoryState } from './tieredHistory/tieredHistory';
import type { AppointmentsState } from './appointments/appointmentTypes';
import type { InterruptFilterPreferences } from '@aivilization/society';
import type { CanonicalRequestHistory } from '../canonicalRequestHistory';
import type {
  CanonicalCognitiveDocuments,
  CanonicalCognitiveDocument,
} from '../canonicalCognitiveDocuments';
import type {
  CanonicalMemoryContinuation,
  CanonicalMemoryEntry,
} from '../canonicalMemoryContinuation';
import type { CanonicalPolicyContinuation } from '../canonicalPolicyContinuation';
import type { ResourceControlPolicy } from '@aivilization/authority';
import type { SocietyEffectOrder } from './effectOrder';
import type { InterruptClock } from './interrupts/interruptTypes';
import type { ProgramConditionsPolicy, ProgramActionsPolicy } from '@aivilization/collaboration';
import type {
  CollectivesPolicy,
  CollectivesState,
  CollectiveEvent,
} from '@aivilization/collaboration';
import type { ResidentDeathCause, ResidentRhythmPolicy } from '@aivilization/society';
import type { SocietyKernelPolicy } from './kernelPolicy';
import type { SharedRecordsState, SharedRecordsEvent } from '@aivilization/information';
import type { CoordinationState, CoordinationEvent } from '@aivilization/collaboration';
import type {
  CollaborationEvent,
  CollaborationPolicy,
  CollaborationState,
} from '@aivilization/collaboration';
import type {
  OpenAgentAttestedReviewsPolicy,
  OpenAgentBodyPolicy,
  OpenAgentCityLedgersPolicy,
  OpenAgentFollowPolicy,
  OpenAgentHouseholdPolicy,
  OpenAgentInterruptsPolicy,
  OpenAgentMoodPolicy,
  OpenAgentNearbyPolicy,
  OpenAgentPolicy,
  OpenAgentReadableTimePolicy,
  OpenAgentRoutinesPolicy,
  OpenToolResult,
} from '@aivilization/agent-runtime';
import type {
  InPersonState,
  InPersonStatement,
  NearbyPresence,
  NearbyPresenceIndex,
} from './nearby/nearbyTypes';
import type { FollowState } from './follow/followTypes';
import type { ReviewEvent, ReviewStoreState } from './reviews/reviewTypes';
import type { ReviewFactIndex } from './facts/factIndex';
import type { HouseholdEvent, HouseholdRegistryState } from './household/householdTypes';
import type { ResidentBodyState } from './body/bodyTypes';
import type { ActivityEvent, ActivityState, LifeCourseState } from '@aivilization/society';
import type { LedgerState } from './ledger/ledger';
import type { ResidentRoutine } from './routines/routineTypes';
import type { ResidentAttentionState } from './interrupts/interruptTypes';
import type {
  GroupControlPolicy,
  CommunicationEvent,
  CommunicationPolicy,
  CommunicationState,
  InformationEvent,
  InformationPolicy,
  InformationState,
} from '@aivilization/information';
import type { CognitiveEvent, CognitiveState } from '@aivilization/memory';
import type { PlaceRead, PublicRegistriesPolicy, PublicRegistriesState } from './publicRegistries';
import type { TownArchivePolicy, TownArchiveState } from './townArchive';
import type { TownDefinition, WorldEvent, WorldProjection } from '@aivilization/world';
import type { LandTenureLedger } from '@aivilization/premises';
import type { SkillTierLedger } from '@aivilization/society';
import type { PortDayState } from '@aivilization/economy';
import type { W1FeatureKey } from './w1FeatureRegistry';
import type { W2aFeatureKey } from './featureRegistry';
import type { BalanceOfPaymentsState } from './boundary/types';
import type { BalanceOfPaymentsPolicy } from './boundary/policy';
import type { OpenSocietyW2bState } from './w2bStateAppliers';
import type { W2bEnabledFeature } from './w2bFeatureSelection';
import type { OpenSocietyW3State } from './w3StateAppliers';
import type {
  G2FeatureKey,
  IndustryFeatureKey,
  W3FeatureKey,
  W4FeatureKey,
  W5FeatureKey,
} from './featureRegistry';
import type { ScaleEnginePolicy } from './scaleEngine/policy';

export const OPEN_SOCIETY_SCHEMA_VERSION = 'open-society-v1';
/**
 * The engine feature key a new town records when it enables commit groups (RFC W2a D15(d)). A town
 * without it syncs every commit, exactly as every town written before this policy did.
 */
export const JOURNAL_GROUP_COMMIT_VERSION = 'journal-group-commit-v1' as const;
export type JournalPolicy = { readonly version: typeof JOURNAL_GROUP_COMMIT_VERSION };
export type ResidentIdentity = {
  readonly id: string;
  readonly displayName: string;
  readonly background: string;
  readonly acquaintances?: readonly string[];
};

export type OpenSocietyManifest = {
  readonly canonicalRequestHistory?: CanonicalRequestHistory;
  readonly canonicalCognitiveDocuments?: CanonicalCognitiveDocuments;
  readonly canonicalMemoryContinuation?: CanonicalMemoryContinuation;
  readonly canonicalPolicyContinuation?: CanonicalPolicyContinuation;
  readonly groupControlPolicy?: GroupControlPolicy;
  readonly resourceControlPolicy?: ResourceControlPolicy;
  readonly programConditionsPolicy?: ProgramConditionsPolicy;
  readonly programActionsPolicy?: ProgramActionsPolicy;
  readonly collectivesPolicy?: CollectivesPolicy;
  /** public-registries-v1: official registers, wake signposts, only addressed group messages pushed. */
  readonly publicRegistriesPolicy?: PublicRegistriesPolicy;
  /** town-archive-v1: the town's public history, one line per committed public fact. */
  readonly townArchivePolicy?: TownArchivePolicy;
  /** balance-of-payments-v1: the optional boundary-flow sub-projection; absent keeps old bytes. */
  readonly balanceOfPaymentsPolicy?: BalanceOfPaymentsPolicy;
  /**
   * journal-group-commit-v1: consecutive commits inside one time advance or one tool-call window
   * share a single fsync; receipts and deliveries wait for the group to land. Absent (every town
   * written before this policy) keeps one fsync per commit and its manifest bytes unchanged.
   */
  readonly journalPolicy?: JournalPolicy;
  /**
   * The W1 features this town explicitly enabled. Present only when its definition carries `w1`:
   * absent keeps every pre-W1 manifest byte identical, and the runtime runs no W1 cadence.
   */
  readonly enabledW1Features?: readonly W1FeatureKey[];
  /**
   * The W2a features a definition's `w2` clauses enable (integration wiring). Present only when a
   * definition carries `w2`; absent keeps every v0 and county-v1 manifest byte identical.
   */
  readonly enabledW2aFeatures?: readonly W2aFeatureKey[];
  /**
   * The W2b features (and the two commercial-freedom keys) a definition's `w2b` clauses enable.
   * Present only when a definition carries `w2b`; absent keeps every earlier manifest identical.
   */
  readonly enabledW2bFeatures?: readonly W2bEnabledFeature[];
  /**
   * The W3 features a definition's `w3` clauses enable. Present only when a definition carries
   * `w3`; absent keeps every earlier manifest byte identical.
   */
  readonly enabledW3Features?: readonly W3FeatureKey[];
  /**
   * The W4 features a definition's `w4` clauses enable, chosen at founding only. Present only when
   * a definition carries `w4`; absent keeps every earlier manifest byte identical.
   */
  readonly enabledW4Features?: readonly W4FeatureKey[];
  /**
   * The W5 features this town founded with: its definition's `civ` clauses plus the founding-time
   * policies (`policy.bankDistribution`, `policy.scaleEngine`, `policy.body.inputTolerance`).
   * Present only when at least one is on; absent keeps every earlier manifest byte identical.
   */
  readonly enabledW5Features?: readonly W5FeatureKey[];
  /**
   * The generation-2 features this town founded with, from its definition's `gen2` clauses.
   * Present only when at least one is on; absent keeps every generation-1 manifest byte identical.
   */
  readonly enabledG2Features?: readonly G2FeatureKey[];
  /**
   * Tool surface chosen at founding (`'ai-native'` for new gen2 towns from Wave 3 onward). Absent
   * on historical archives so replay keeps their original tool set unchanged.
   */
  readonly toolSet?: 'ai-native' | 'gen2' | 'legacy';
  /**
   * The Industry S0 features a town explicitly enabled. Present only when at least one is on;
   * absent keeps every existing manifest byte identical. S0 writes no town with this field.
   */
  readonly enabledIndustryFeatures?: readonly IndustryFeatureKey[];
  /** Frozen seed goods / use-space / method catalog (`seed-catalog-v1`) for definitions with `industry`. */
  readonly industryCatalog?: IndustryCatalogFreeze;
  /**
   * `scale-engine-v2` (W4 block Ⅲ): the engine optimisations this town runs. Absent (every town,
   * Wave 0 included) runs the W2a S2 engine; present or absent, logs and snapshots are identical.
   */
  readonly scaleEnginePolicy?: ScaleEnginePolicy;
  readonly societyKernelPolicy?: SocietyKernelPolicy;
  readonly schemaVersion: typeof OPEN_SOCIETY_SCHEMA_VERSION;
  readonly simulationId: string;
  readonly seed: string;
  readonly policy: OpenAgentPolicy;
  readonly rhythm?: ResidentRhythmPolicy;
  readonly initialization?: 'settled' | 'newcomers';
  readonly informationPolicy: InformationPolicy;
  readonly collaborationPolicy?: CollaborationPolicy;
  readonly communicationPolicy?: CommunicationPolicy;
  readonly cognitionVersion: string;
  readonly worldPolicies: Readonly<Record<string, unknown>>;
  /**
   * What this town is (town-definition-v1). Absent means v0, so every town founded so far, and
   * every default new one, records no field and keeps its bytes. When present, the provenance
   * records `townDefinition: "<id>@<digest>"` and the town refuses to open unless both agree.
   */
  readonly townDefinition?: TownDefinition;
  readonly initialWorld: WorldProjection;
  /**
   * The household registry the town founded with (its opening's couples and families), recorded
   * at founding like `initialWorld`. Absent: founded empty (every town before it), so a later
   * change to how an opening's families are read never rewrites a town that already exists.
   */
  readonly initialHouseholds?: HouseholdRegistryState;
  readonly residents: readonly ResidentIdentity[];
  readonly provenance: Readonly<Record<string, string>> & { readonly townDefinition?: string };
};
export type ResidentExperience = {
  readonly id: string;
  readonly ownerId: string;
  readonly at: number;
  readonly kind: 'action' | 'observation' | 'message' | 'cognition';
  readonly summary: string;
  readonly sourceIds: readonly string[];
  readonly people: readonly string[];
  readonly provenance: 'firsthand' | 'message-claim' | 'self-belief' | 'legacy-record';
  readonly canonicalSource?: CanonicalMemoryEntry;
  readonly canonicalDocument?: CanonicalCognitiveDocument;
  readonly occurredAt?: number;
  readonly locationIds?: readonly string[];
};
export type ResidentReminder = {
  readonly id: string;
  readonly ownerId: string;
  readonly at: number;
  readonly text: string;
  readonly done: boolean;
};
export type ResidentTurn = {
  readonly id: string;
  readonly actorId: string;
  readonly startedAt: number;
  readonly reason: string;
  readonly calls: number;
  readonly status: 'running' | 'completed' | 'waiting' | 'provider-error' | 'budget-exhausted';
  readonly providerSummary?: string;
  readonly summary: string;
  readonly nextWakeAt: number;
  readonly sessionId?: string;
  /** The provider failed before any call and the opportunity was handed back for a retry. */
  readonly requeued?: true;
  /** reply-wake-v1: a reply opportunity to answer face-to-face speech (policy maxSteps is its daily reservation). */
  readonly replyWake?: { readonly speakerId: string; readonly maxSteps: number };
  /** Repeated identical failing calls stopped this wake (`loop-stopped`); shown next wake. */
  readonly loopStopped?: {
    readonly tool: string;
    readonly attempts: number;
    readonly error?: string;
  };
};
export type ResidentRuntimeState = {
  readonly actorId: string;
  readonly lastTurnOrdinal: number;
  readonly nextWakeAt: number;
  readonly wakeReason: string;
  readonly unreadMessageIds: readonly string[];
  readonly freeActivityIntervalMs?: number;
  readonly activeTurnId?: string;
  /** Latest finished turn, whose summary is the handoff into the next opportunity. */
  readonly lastFinishedTurnId?: string;
  /** Provider session of the latest turn that reported one; the next opportunity resumes it. */
  readonly sessionId?: string;
  /** resident-vitality-v1: the resident died (their body left the world at that instant). */
  readonly deceased?: { readonly at: number; readonly cause: ResidentDeathCause };
  /** resident-body-v1: at most one active intent. Absent in towns without the body policy. */
  readonly body?: ResidentBodyState;
  /** resident-routines-v1: the resident's own standing instructions. Absent when routines are off. */
  readonly routines?: readonly ResidentRoutine[];
  /** resident-interrupts-v1: pending signals, delivery counts and the reflection point. */
  readonly attention?: ResidentAttentionState;
  /**
   * resident-nearby-v1: where this resident's current stay began. Absent in towns without the
   * nearby policy; the per-location index is derived from these records, not stored twice.
   */
  readonly presence?: NearbyPresence;
};
/**
 * What the state keeps of one resident's experiences: how many there are and the newest few the
 * context shows. Every experience, with its full text, is in the resident history store
 * (`residentHistory.ts`), derived from the journal; read it through `memory.search`/`memory.read`.
 */
export type ResidentMemories = {
  /** Experiences ever recorded for this resident, historical records included. */
  readonly total: number;
  /** Historical records imported with the manifest; always the first ones. */
  readonly historical: number;
  /** The newest experiences that are not historical records, oldest first (`memoryWindow` at most). */
  readonly recent: readonly ResidentExperience[];
};
/**
 * The W1 application-layer ledgers and checkpoint cursors a town with `enabledW1Features` keeps. The
 * ledgers are folded from committed W1 events, so a reopen reproduces them exactly and the world
 * projection never carries a second copy. Absent on every town without W1 features.
 */
export type OpenSocietyW1State = {
  readonly skills: SkillTierLedger;
  readonly leases: LandTenureLedger;
  /** The port depth used on the simulated day the last trade fell in; a later day starts empty. */
  readonly portDay: PortDayState;
  readonly lastSpoilageCheckpointAt: number;
  readonly lastRentCheckpointAt: number;
  readonly lastTransferAt: number;
};

export type OpenSocietyState = {
  /** Copied from the manifest policy so capability availability can be read from state. */
  /** resident-body-v1: copied from the manifest policy; absent in towns without the body layer. */
  readonly body?: OpenAgentBodyPolicy;
  /** resident-routines-v1: copied from the manifest policy; absent when routines are off. */
  readonly routines?: OpenAgentRoutinesPolicy;
  /** resident-interrupts-v1: copied from the manifest policy; absent when the hook is off. */
  readonly interrupts?: OpenAgentInterruptsPolicy;
  /** resident-readable-time-v1: copied from the manifest policy; absent without readable time. */
  readonly readableTime?: OpenAgentReadableTimePolicy;
  /** resident-nearby-v1: copied from the manifest policy; absent when presence is off. */
  readonly nearby?: OpenAgentNearbyPolicy;
  /** resident-nearby-v1: derived from residents' `presence`; absent when presence is off. */
  readonly presenceIndex?: NearbyPresenceIndex;
  /**
   * resident-nearby-v1: face-to-face statements with their place and instant. Only the speaker and
   * the named recipients may read the text; a nearby look shows only who is speaking with whom.
   * Absent when presence is off.
   */
  readonly inPerson?: InPersonState;
  /** resident-mood-v1: copied from the manifest policy; absent when mood is off. */
  readonly mood?: OpenAgentMoodPolicy;
  /** city-apps-v2: copied from the manifest policy; absent while the town runs city-apps-v1. */
  readonly cityLedgers?: OpenAgentCityLedgersPolicy;
  /** attested-reviews-v1: copied from the manifest policy; absent without unified reviews. */
  readonly attestedReviews?: OpenAgentAttestedReviewsPolicy;
  /** attested-reviews-v1: the one review store; absent without unified reviews. */
  readonly reviews?: ReviewStoreState;
  /**
   * attested-reviews-v1: derived index of authoritative facts a review may attach to. It carries
   * only whitelisted party/date/safe fields, never money, wages, illness or private text.
   */
  readonly reviewFacts?: ReviewFactIndex;
  /** resident-follow-v1: copied from the manifest policy; absent when following is off. */
  readonly follow?: OpenAgentFollowPolicy;
  /** resident-follow-v1: edges and cursors; absent when following is off. */
  readonly followEdges?: FollowState;
  /** appointments-v1: every appointment still open or closed within a week; absent when off. */
  readonly appointments?: AppointmentsState;
  /** tiered-history-v1: each resident's experiences folded by day; absent when off. */
  readonly tieredHistory?: TieredHistoryState;
  /** household-registry-v1: copied from the manifest policy; absent when households are off. */
  readonly household?: OpenAgentHouseholdPolicy;
  /** household-registry-v1: partnerships, kin and agreements; absent when households are off. */
  readonly households?: HouseholdRegistryState;
  /**
   * agreements-v1 (gen2): every agreement, obligation and case; present exactly when the town
   * founded with the key. Two-party acts, loans, appointments and promises all live here.
   */
  readonly agreements?: AgreementsState;
  /**
   * agreements-v1 (gen2): compact raw-event history of agreement/obligation/case changes, so the
   * memory read side can surface changes instead of only the latest record. Absent on old states
   * and in towns that never committed an agreement event.
   */
  readonly agreementEventHistory?: AgreementEventHistoryState;
  /** habit-v2 (gen2): the definition's tolerance caps a habit or body intent may write. */
  readonly habitTerms?: HabitTerms;
  /** childhood-v1 (gen2): how children are cared for, think and may work. */
  readonly childhood?: ChildhoodTerms;
  /** ebike-mobility-v1 (gen2): household electric bikes, shop counter and charging terms. */
  readonly ebikes?: EbikeTerms;
  /** activity-v1 (gen2): generic activities, invitations and life-event occasions. */
  readonly activity?: ActivityState;
  /** ledger-v2 (gen2): generic read-side fold of committed money and goods movements. */
  readonly ledger?: LedgerState;
  /** affordance-menu-v1 (gen2): the menu terms; present exactly when the town founded with it. */
  readonly affordanceMenu?: AffordanceTerms;
  /**
   * interrupt-filter-v1: each resident's own edited sleep exception list. Absent for a resident
   * who has not edited theirs (the town's seeded list applies).
   */
  readonly interruptPreferences?: Readonly<Record<string, InterruptFilterPreferences>>;
  /**
   * resident-interrupts-v1: the authoritative calendar, wake grid and physiology facts both the
   * round planner and `advanceTime` read. Present exactly when the interrupt policy is enabled.
   */
  readonly interruptClock?: InterruptClock;
  readonly resourceControlPolicy?: ResourceControlPolicy;
  readonly collectives?: CollectivesState;
  readonly sharedRecords?: SharedRecordsState;
  readonly coordination?: CoordinationState;
  readonly collaboration?: CollaborationState;
  readonly communication?: CommunicationState;
  readonly cityChannels?: CityChannelDirectory;
  /** public-registries-v1; derived from committed facts at each commit (see recordPublicFacts). */
  readonly publicRegistries?: PublicRegistriesState;
  /** town-archive-v1; derived from committed facts at each commit (see recordArchiveFacts). */
  readonly townArchive?: TownArchiveState;
  /** balance-of-payments-v1: present exactly when the manifest enables the policy. */
  readonly balanceOfPayments?: BalanceOfPaymentsState;
  /** outside-world-node-v1: exact O(1) boundary-flow fold (lifetime + rolling 24h), lazy. */
  readonly outsideBop?: OutsideBopFold;
  /** W1 application ledgers; present exactly when the manifest explicitly enables W1 features. */
  readonly w1?: OpenSocietyW1State;
  /**
   * W2b information-side family folds (attestations, visibility, contacts, introductions,
   * notices); present exactly when a W2b information feature is enabled, so an older town keeps
   * its snapshot bytes unchanged.
   */
  readonly w2b?: OpenSocietyW2bState;
  /**
   * W3 information-side family folds (subscription visibility); present exactly when a W3
   * information feature is enabled, so an older town keeps its snapshot bytes unchanged.
   */
  readonly w3?: OpenSocietyW3State;
  /**
   * `life-course-v2` ledger (Track P), folded from the same committed facts the projection applies.
   * Present exactly when the manifest's definition enables the feature.
   */
  readonly lifeCourse?: LifeCourseState;
  /**
   * gen2 application state (residents' own earnings by day), folded from the committed money
   * movements. Present exactly when the definition carries `gen2.stakes` or `gen2.mood`.
   */
  readonly gen2?: OpenSocietyGen2State;
  /**
   * Periodic Town Statistics Bulletin ledger (gen2): period accumulator + published immutable
   * bulletins every 2 simulated days. Absent on towns without `townDefinition.gen2`.
   */
  readonly townStats?: TownStatsState;
  readonly revision: number;
  readonly worldSequence: number;
  readonly world: WorldProjection;
  readonly information: InformationState;
  readonly cognition: Readonly<Record<string, CognitiveState>>;
  /** Per resident; the experiences themselves are in the resident history store. */
  readonly memories: Readonly<Record<string, ResidentMemories>>;
  /** How many recent experiences `memories` keeps per resident (the manifest's `contextMemories`). */
  readonly memoryWindow: number;
  readonly residents: Readonly<Record<string, ResidentRuntimeState>>;
  /**
   * Residents who arrived after the town was created (resident-immigration-v1), by ID. The
   * manifest lists only the initial residents; absent until the first arrival.
   */
  readonly arrivedResidents?: Readonly<Record<string, ResidentIdentity>>;
  /** Pending reminders only. Done ones, and every earlier version, are in the history store. */
  readonly reminders: Readonly<Record<string, ResidentReminder>>;
  /**
   * Only the turns a resident still refers to: their latest (`activeTurnId`) and their latest
   * finished one (`lastFinishedTurnId`). Every turn ever is in the journal (`journalTurns`).
   */
  readonly turns: Readonly<Record<string, ResidentTurn>>;
  /** Finished turns that were not handed back, town-wide: opportunities in which someone acted. */
  readonly actedOpportunities: number;
};
export type OpenSocietyEffects = {
  readonly effectOrder?: SocietyEffectOrder;
  /**
   * The highest world sequence number used while this commit was computed, when it is recorded as
   * fewer world events than were computed (time settlement). IDs were minted from those numbers,
   * so the town's sequence continues after it and never issues one of them again.
   */
  readonly worldSequenceThrough?: number;
  readonly collectiveEvents?: readonly CollectiveEvent[];
  /** attested-reviews-v1: attributed statements attached to already-resolved facts. */
  readonly reviewEvents?: readonly ReviewEvent[];
  readonly sharedRecordsEvents?: readonly SharedRecordsEvent[];
  readonly coordinationEvents?: readonly CoordinationEvent[];
  readonly collaborationEvents?: readonly CollaborationEvent[];
  readonly communicationEvents?: readonly CommunicationEvent[];
  readonly cityChannels?: CityChannelDirectory;
  readonly worldEvents?: readonly WorldEvent[];
  readonly informationEvents?: readonly InformationEvent[];
  /** household-registry-v1: partnership, kin and agreement facts; absent when households are off. */
  readonly householdEvents?: readonly HouseholdEvent[];
  readonly cognitiveEvents?: readonly CognitiveEvent[];
  readonly experiences?: readonly ResidentExperience[];
  readonly residents?: readonly ResidentRuntimeState[];
  /** Identities of newcomers; their bodies arrive by world event in the same commit. */
  readonly arrivals?: readonly ResidentIdentity[];
  readonly reminders?: readonly ResidentReminder[];
  readonly turns?: readonly ResidentTurn[];
  /** public-registries-v1: the actor read these public places up to these counts. */
  readonly placeReads?: readonly PlaceRead[];
  /** resident-nearby-v1: new face-to-face statements to persist (speaker and recipients only). */
  readonly inPersonStatements?: readonly InPersonStatement[];
  /** resident-follow-v1: the complete edge/cursor record after a follow change or a read. */
  readonly followEdges?: FollowState;
  /** appointments-v1: the complete appointment table after a change. */
  readonly appointments?: AppointmentsState;
  /** agreements-v1 (gen2): agreement, obligation and case changes, each with its whole record. */
  readonly agreementEvents?: readonly AgreementEvent[];
  /** activity-v1 (gen2): activity and invitation facts. */
  readonly activityEvents?: readonly ActivityEvent[];
  /** interrupt-filter-v1: a resident's own edited exception list, as a whole new revision. */
  readonly interruptPreferences?: readonly InterruptFilterPreferences[];
  /** town-stats-bulletin-v1 (gen2): one immutable 2-day bulletin published at a period boundary. */
  readonly townStatsBulletin?: TownStatsBulletin;
};
/**
 * One party's consent to the exact terms of a two-party mechanism act, as the act's handler reads it
 * (gen2: both consents come from one accepted agreement; nothing of it is stored).
 */
export type FeatureConsent = {
  readonly key: string;
  readonly operation: string;
  readonly actorId: string;
  readonly counterpartyId: string;
  readonly termsDigest: string;
  readonly at: number;
};
export type CityChannelDirectory = {
  readonly version: string;
  readonly index: { readonly spaceId: string; readonly path: string };
  readonly apps: readonly {
    readonly id: string;
    readonly title: string;
    readonly description: string;
    readonly channels: readonly {
      readonly spaceId: string;
      readonly title: string;
      readonly guidePath: string;
    }[];
  }[];
};
export type OpenSocietyCommit = OpenSocietyEffects & {
  readonly schemaVersion: typeof OPEN_SOCIETY_SCHEMA_VERSION;
  readonly sequence: number;
  readonly actorId: string;
  readonly requestId: string;
  readonly fingerprint: string;
  readonly at: number;
  readonly capability: string;
  readonly result: OpenToolResult;
  readonly previousHash: string;
  readonly hash: string;
};
