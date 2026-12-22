/**
 * Memory architecture rework, phase 1: the shared contracts between the world read side
 * (`apps/worker`), the private experience graph and consolidation (`apps/residents`), active
 * recall, and the independent acceptance audit.
 *
 * This module is pure types plus a no-op implementation: no I/O, no clock, no randomness, no
 * imports from `world`, `worker` or `residents`. Lane A's world facts and necessary-facts result
 * are structurally compatible with the types below, so its output can be handed to a resident
 * driver without a second translation layer. Phase 1 keeps these contracts shadow-only: nothing
 * here changes prompts, briefs, tool tables or any archive bytes.
 */

export const PEER_FACT_CHANNELS = [
  'ledger-v1',
  'order',
  'credit',
  'employment',
  'agreement',
  'court-ruling',
  'review',
  'message-inbox',
  'message-sent',
  'inPerson',
  'encounterRecall',
  'household',
  'follow',
  'contact-book',
  'activity-v1',
] as const;
export type PeerFactChannel = (typeof PEER_FACT_CHANNELS)[number];

/** Channels beyond the legacy fifteen peer-fact channels that the full read side also carries. */
export type SupplementalFactChannel =
  | 'reminder'
  | 'authority'
  | 'wage-term'
  | 'appointment'
  | 'household-proposal';

export type AuthorizedFactChannel = PeerFactChannel | SupplementalFactChannel;

export const AUTHORIZED_FACT_PROJECTION_VERSION = 'authorized-fact-projection-v1' as const;
export const NECESSARY_FACTS_VERSION = 'necessary-facts-v1' as const;
export const MEMORY_WAKE_SNAPSHOT_VERSION = 'memory-wake-snapshot-v1' as const;
export const MEMORY_GRAPH_QUERY_RESULT_VERSION = 'memory-graph-query-result-v1' as const;

// ---------------------------------------------------------------------------------------------
// 1. Wake snapshot: what stays frozen for one wake's reads and writes.
// ---------------------------------------------------------------------------------------------

/**
 * One frozen wake snapshot. `townId` and `residentId` own the read boundary, `simTime` is the
 * simulated instant this wake reads at, `worldCommitSequence` is the committed world prefix the
 * projection may include, `privateSequence` is the resident's own append-only log length at wake
 * start (notes written during this wake become visible on the next wake), and `policyVersion` pins
 * the rule set that interprets the read. No wall-clock time or diagnostic state belongs here.
 */
export type MemoryWakeSnapshot = {
  readonly version: typeof MEMORY_WAKE_SNAPSHOT_VERSION;
  readonly townId: string;
  readonly residentId: string;
  readonly simTime: number;
  readonly worldCommitSequence: number;
  readonly privateSequence: number;
  readonly policyVersion: string;
  /** Optional stable wake/turn identifier from the existing resident protocol. */
  readonly wakeId?: string;
};

// ---------------------------------------------------------------------------------------------
// 2. Source keys, source nature and the unified query result.
// ---------------------------------------------------------------------------------------------

export const MEMORY_SOURCE_TYPES = [
  'authorized-world-fact',
  'experience',
  'own-note',
  'heard',
  'message',
  'encounter',
  'life-node',
  'peer-fact',
  'consolidation',
  'intention',
  'temperament',
  'perception',
  'world-projection',
] as const;
export type MemorySourceType = (typeof MEMORY_SOURCE_TYPES)[number];

/** How the resident came to know this item. Text never upgrades hearsay into a world fact. */
export const MEMORY_SOURCE_NATURES = [
  'world-fact',
  'firsthand',
  'hearsay',
  'own-note',
  'consolidation',
  'perception',
  'inference',
] as const;
export type MemorySourceNature = (typeof MEMORY_SOURCE_NATURES)[number];

/**
 * Legacy four-grade provenance kept separately from the broader source nature. `witnessed` and
 * `told` both fold into nature `firsthand`, so a graph result carries the grade explicitly rather
 * than making readers reconstruct it from summary text.
 */
export const MEMORY_PROVENANCE_GRADES = ['witnessed', 'told', 'hearsay', 'guess'] as const;
export type MemoryProvenanceGrade = (typeof MEMORY_PROVENANCE_GRADES)[number];

/**
 * Stable source key: town, resident, source type, source id and the fragment position within that
 * source (0 for a whole record, a non-negative index for a segment of a wake or message).
 */
export type MemorySourceKey = {
  readonly townId: string;
  readonly residentId: string;
  readonly sourceType: MemorySourceType;
  readonly sourceId: string;
  readonly fragmentPosition: number;
};

/** The relation the resident holds in the described record. */
export type AuthorizedFactRole =
  | 'payer'
  | 'payee'
  | 'giver'
  | 'receiver'
  | 'buyer'
  | 'seller'
  | 'creditor'
  | 'debtor'
  | 'employer'
  | 'employee'
  | 'colleague'
  | 'proposer'
  | 'counterparty'
  | 'filer'
  | 'respondent'
  | 'judge'
  | 'sender'
  | 'recipient'
  | 'speaker'
  | 'addressee'
  | 'bystander'
  | 'author'
  | 'subject'
  | 'host'
  | 'guest'
  | 'member'
  | 'follower'
  | 'owner'
  | 'observer'
  | 'principal'
  | 'runner'
  | 'judge-respondent';

/** A graph/query role extends the world-fact roles with graph-side entity roles. */
export type MemoryQueryRole =
  | AuthorizedFactRole
  | 'self'
  | 'witness'
  | 'topic'
  | 'place'
  | 'goods'
  | 'activity'
  | 'event';

/**
 * How to look up the original evidence again. `authorized-fact-detail` asks the world read side
 * for the full record under the viewer's current permission; `source-fragment` dereferences the
 * resident's own private fragment; `world-record` names a committed world record; `none` states
 * why no original can be produced (never pretend a source is consultable when it is not).
 */
export type MemoryLookupBasis =
  | {
      readonly kind: 'authorized-fact-detail';
      readonly originalRef: string;
      readonly recordKind?: string;
    }
  | { readonly kind: 'source-fragment'; readonly sourceId: string; readonly originalRef?: string }
  | { readonly kind: 'world-record'; readonly originalRef: string }
  | { readonly kind: 'none'; readonly reason: string };

/**
 * The single result format every retrieval path returns (scene, voluntary recall, spontaneous
 * recall and necessary-facts projection wrappers share these core fields).
 */
export type MemoryQueryResult = {
  readonly sourceKey: MemorySourceKey;
  readonly role: MemoryQueryRole;
  /** When the fact or experience occurred in simulated time. */
  readonly occurredAt: number;
  /** When this resident learned it, when distinct from occurrence. */
  readonly learnedAt?: number;
  /** When the record became effective, when distinct from occurrence. */
  readonly validFrom?: number;
  /** When the record stopped being effective; absent while still valid or unknown. */
  readonly validUntil?: number;
  readonly nature: MemorySourceNature;
  /** Legacy four-grade source provenance; never upgraded by presentation or consolidation. */
  readonly provenance?: MemoryProvenanceGrade;
  readonly summary: string;
  readonly lookupBasis: MemoryLookupBasis;
};

// ---------------------------------------------------------------------------------------------
// 3. Graph query port: candidates for scene, voluntary and spontaneous paths.
// ---------------------------------------------------------------------------------------------

export const MEMORY_RETRIEVAL_LANES = ['scene', 'voluntary', 'spontaneous'] as const;
export type MemoryRetrievalLane = (typeof MEMORY_RETRIEVAL_LANES)[number];

/** Perceived scene cues for scene/spontaneous candidates (from existing perception only). */
export type MemorySceneCues = {
  readonly place?: string | { readonly id?: string; readonly name?: string };
  readonly people?: readonly string[];
  readonly goods?: readonly {
    readonly category?: string;
    readonly subcategory?: string;
    readonly product?: string;
    readonly experience?: string;
    readonly place?: string;
  }[];
  readonly season?: string;
  readonly festival?: string;
  readonly weather?: string;
  readonly date?: string;
  readonly activity?: string;
  readonly organization?: string;
  readonly event?: string;
  readonly attention?: {
    readonly critical?: boolean;
    readonly busy?: boolean;
  };
};

export type MemoryCandidateCue = {
  readonly kind:
    | 'person'
    | 'place'
    | 'goods'
    | 'time'
    | 'activity'
    | 'event'
    | 'organization'
    | 'keyword'
    | 'source'
    | 'range'
    | 'concern'
    | 'correction';
  readonly value?: string;
  readonly reason?: string;
};

export type MemoryFamiliarity = 'none' | 'familiarity' | 'snippet';

/** Structured entity references carried alongside a candidate (never raw source text). */
export type MemoryCandidateEntity = {
  readonly kind: string;
  readonly id?: string;
  readonly name?: string;
  readonly ambiguous?: true;
  readonly candidateIds?: readonly string[];
  readonly goods?: {
    readonly category?: string;
    readonly subcategory?: string;
    readonly product?: string;
    readonly experience?: string;
    readonly place?: string;
  };
};

/** Structured intention data for graph-backed scene cue validation (mirrors the state machine). */
export type MemoryCandidateIntention = {
  readonly id: string;
  readonly seq: number;
  readonly text: string;
  readonly horizon: 'now' | 'short' | 'medium' | 'long';
  readonly status: 'active' | 'shelved' | 'achieved' | 'failed' | 'abandoned';
  readonly cues?: {
    readonly people?: readonly string[];
    readonly place?: string;
    readonly opportunity?: string;
    readonly time?: string;
  };
  readonly createdAt: number;
  readonly updatedAt: number;
};

/** Structured life-spine node carried by a graph candidate (never reconstructed by readers). */
export type MemoryCandidateLifeNode = {
  readonly seq: number;
  readonly occurredAt: number;
  readonly learnedAt?: number;
  readonly invalidatedAt?: number;
  readonly text: string;
  readonly peerIds: readonly string[];
  readonly eventId?: string;
  readonly category?: string;
};

export type MemoryCandidateTemperamentChange = {
  readonly dimension: 'risk' | 'curiosity' | 'material' | 'competition';
  readonly wording: string;
  readonly at: number;
  readonly turnId: string;
};

export type MemoryCandidatePersonCard = {
  readonly id?: string;
  readonly name: string;
  readonly text: string;
  readonly guess?: string;
  readonly provenance?: MemoryProvenanceGrade;
  readonly relatedSeqs?: readonly number[];
};

export type MemoryGraphCandidate = MemoryQueryResult & {
  readonly cue?: MemoryCandidateCue;
  readonly familiarity?: MemoryFamiliarity;
  /** Graph record kind (episode, jot, person-card, door, worry, intention, life-node, ...). */
  readonly recordKind?: string;
  /** Monotonic version when the source keeps versions (intention/temperament). */
  readonly revision?: number;
  readonly intentStatus?: string;
  readonly turningPoint?: true;
  readonly entities?: readonly MemoryCandidateEntity[];
  readonly intention?: MemoryCandidateIntention;
  readonly lifeNode?: MemoryCandidateLifeNode;
  readonly temperamentChange?: MemoryCandidateTemperamentChange;
  readonly personCard?: MemoryCandidatePersonCard;
};

/**
 * A query against the resident's own graph. Lane `voluntary` serves active `recall` calls;
 * `scene` asks for card/experience short lines for the current scene; `spontaneous` asks for
 * candidates after the existing gating already decided this wake may surface at most one item.
 * All fields besides `snapshot` and `lane` are optional.
 */
export type MemoryGraphQuery = {
  readonly snapshot: MemoryWakeSnapshot;
  readonly lane: MemoryRetrievalLane;
  readonly text?: string;
  /**
   * Native OR terms for legacy multi-word active recall: a record matches when any term matches,
   * while `text` stays a conjunctive phrase/token match. Both may be combined (AND).
   */
  readonly terms?: readonly string[];
  readonly person?: string;
  readonly place?: string;
  readonly about?: string;
  readonly goods?: string;
  readonly category?: string;
  readonly subcategory?: string;
  readonly experience?: string;
  readonly time?: string;
  readonly activity?: string;
  /** Legacy grade filter (`witnessed` / `told` / `hearsay` / `guess`). */
  readonly provenance?: string;
  /** Explicit correction request: include superseded versions; with no text/terms, only corrections. */
  readonly correction?: boolean;
  /** Native source-type filter (for example only life-node or intention records). */
  readonly sourceTypes?: readonly MemorySourceType[];
  /** Include life-spine nodes (default true). */
  readonly includeLifeSpine?: boolean;
  readonly fromDay?: number;
  readonly toDay?: number;
  readonly fromMs?: number;
  readonly toMs?: number;
  /** Scene cues for `scene`/`spontaneous`; ignored as a filter for active `voluntary` calls. */
  readonly scene?: MemorySceneCues;
  /** Stable paging for active detail queries; default offset 0. */
  readonly offset?: number;
  readonly limit?: number;
  /** Source keys already shown in this wake, so no second path repeats an optional item. */
  readonly excludeSourceKeys?: readonly MemorySourceKey[];
};

export type MemoryGraphQueryResult = {
  readonly version: typeof MEMORY_GRAPH_QUERY_RESULT_VERSION;
  readonly lane: MemoryRetrievalLane;
  readonly snapshot: MemoryWakeSnapshot;
  readonly items: readonly MemoryGraphCandidate[];
  /** Rows left after this page; 0 when the resident has seen every match. */
  readonly remaining: number;
  readonly nextOffset?: number;
};

export interface MemoryGraph {
  query(request: MemoryGraphQuery): MemoryGraphQueryResult;
}

export function emptyMemoryGraphQueryResult(
  request: Pick<MemoryGraphQuery, 'snapshot' | 'lane' | 'offset' | 'limit'>,
): MemoryGraphQueryResult {
  return {
    version: MEMORY_GRAPH_QUERY_RESULT_VERSION,
    lane: request.lane,
    snapshot: request.snapshot,
    items: [],
    remaining: 0,
  };
}

/** Phase-1 no-op graph: every lane returns an empty result, never scrapes logs or fabricates. */
export class NoopMemoryGraph implements MemoryGraph {
  query(request: MemoryGraphQuery): MemoryGraphQueryResult {
    return emptyMemoryGraphQueryResult(request);
  }
}

export const NOOP_MEMORY_GRAPH: MemoryGraph = new NoopMemoryGraph();

export function queryMemoryGraph(
  graph: MemoryGraph | undefined,
  request: MemoryGraphQuery,
): MemoryGraphQueryResult {
  return (graph ?? NOOP_MEMORY_GRAPH).query(request);
}

// ---------------------------------------------------------------------------------------------
// 4. Full authorized-fact projection and necessary-facts entry shape.
// ---------------------------------------------------------------------------------------------

/** A live world-authority scope that can be lost after a fact was already learned. */
export type FactPermissionScope =
  | { readonly kind: 'information-space'; readonly id: string }
  | { readonly kind: 'scoped-item'; readonly id: string; readonly subjectId?: string }
  | { readonly kind: 'enterprise'; readonly id: string }
  | { readonly kind: 'collective'; readonly id: string }
  | { readonly kind: 'program'; readonly id: string }
  | { readonly kind: 'mandate'; readonly id: string }
  | { readonly kind: 'office'; readonly id: string };

export type AuthorizedFactSource = {
  readonly channel: AuthorizedFactChannel;
  readonly recordKind: string;
  readonly recordId: string;
  readonly originalRef: string;
};

export type AuthorizedFact = {
  readonly factId: string;
  readonly viewerId: string;
  readonly peerId?: string;
  readonly peerName?: string;
  readonly participantIds?: readonly string[];
  readonly role: AuthorizedFactRole;
  readonly source: AuthorizedFactSource;
  readonly originalRef: string;
  readonly occurredAt: number;
  readonly learnedAt: number;
  readonly invalidatedAt?: number;
  readonly summary: string;
  readonly originalText?: string;
  readonly permissionScope?: FactPermissionScope;
};

export type AuthorizedFactProjection = {
  readonly version: typeof AUTHORIZED_FACT_PROJECTION_VERSION;
  readonly viewerId: string;
  readonly commitSequence: number;
  readonly simTime: number;
  readonly facts: readonly AuthorizedFact[];
};

export type AuthorizedFactsPresentationLimits = {
  readonly maxPeers: number;
  readonly factsPerPeer: number;
};

export type AuthorizedFactsPresentation = {
  readonly presentation: AuthorizedFactProjection;
  readonly totalFacts: number;
  readonly omittedPeers: number;
  readonly omittedFacts: number;
};

export type AuthorizedFactDetail = {
  readonly fact: AuthorizedFact;
  readonly access: 'full' | 'learned-only';
  readonly reason?: 'permission-revoked';
};

export type NecessaryDecisionType =
  | '签约或约定'
  | '借入借出'
  | '大额付款转账'
  | '雇人应聘'
  | '普通醒来';

export type NecessaryFactCategory =
  | 'contract'
  | 'unsettled-money'
  | 'due-soon'
  | 'overdue'
  | 'change-or-cancel'
  | 'reminder'
  | 'pending-response'
  | 'authority-permission'
  | 'wage-term'
  | 'breach-remedy';

/**
 * Which necessary-fact categories each decision type needs, in the order a brief should show them.
 * The one table shared by the world query (`queryNecessaryFacts`), the resident brief and the
 * pre-commit check, so "rendered for this decision" means the same everywhere.
 */
export const NECESSARY_DECISION_CATEGORIES: Readonly<
  Record<NecessaryDecisionType, readonly NecessaryFactCategory[]>
> = {
  签约或约定: [
    'contract',
    'pending-response',
    'due-soon',
    'overdue',
    'change-or-cancel',
    'breach-remedy',
    'reminder',
    'authority-permission',
  ],
  借入借出: [
    'unsettled-money',
    'due-soon',
    'overdue',
    'contract',
    'pending-response',
    'change-or-cancel',
    'breach-remedy',
    'reminder',
    'authority-permission',
  ],
  大额付款转账: [
    'unsettled-money',
    'due-soon',
    'overdue',
    'contract',
    'pending-response',
    'change-or-cancel',
    'breach-remedy',
    'reminder',
    'authority-permission',
    'wage-term',
  ],
  雇人应聘: [
    'wage-term',
    'contract',
    'pending-response',
    'change-or-cancel',
    'breach-remedy',
    'reminder',
    'authority-permission',
    'due-soon',
    'overdue',
    'unsettled-money',
  ],
  普通醒来: [
    'contract',
    'unsettled-money',
    'due-soon',
    'overdue',
    'change-or-cancel',
    'reminder',
    'pending-response',
    'authority-permission',
    'wage-term',
    'breach-remedy',
  ],
};

export type NecessaryFactItem = {
  readonly itemId: string;
  readonly category: NecessaryFactCategory;
  readonly line: string;
  readonly originalRef: string;
  readonly originalRefs: readonly string[];
  readonly details: {
    readonly lookup: 'authorized-fact-detail';
    readonly ref: string;
    readonly recordKind: string;
  };
  readonly peerId?: string;
  readonly participantIds: readonly string[];
  readonly role: AuthorizedFactRole;
  readonly source: AuthorizedFactSource;
  readonly occurredAt: number;
  readonly learnedAt: number;
  readonly dueAt?: number;
  readonly overdue?: boolean;
  readonly counterpartyRelated: boolean;
};

export type NecessaryFactsResult = {
  readonly version: typeof NECESSARY_FACTS_VERSION;
  readonly viewerId: string;
  readonly decisionType: NecessaryDecisionType;
  readonly counterpartyId?: string;
  readonly commitSequence: number;
  readonly simTime: number;
  readonly items: readonly NecessaryFactItem[];
};

/**
 * The resident-side request shape for the necessary-facts entry. Lane A's world function takes
 * its own state/manifest/overrides beside these fields and returns `NecessaryFactsResult` above;
 * a driver adapts those into this port without changing field semantics.
 */
export type NecessaryFactsRequest = {
  readonly snapshot: MemoryWakeSnapshot;
  readonly decisionType: NecessaryDecisionType;
  readonly counterpartyId?: string;
  /** Overrides `snapshot.simTime` when the caller needs an explicit read instant. */
  readonly now?: number;
};

export interface NecessaryFactsEntry {
  query(request: NecessaryFactsRequest): NecessaryFactsResult;
}

/** Phase-1 no-op entry: empty item list, still carrying the frozen wake snapshot coordinates. */
export function emptyNecessaryFactsResult(request: NecessaryFactsRequest): NecessaryFactsResult {
  return {
    version: NECESSARY_FACTS_VERSION,
    viewerId: request.snapshot.residentId,
    decisionType: request.decisionType,
    ...(request.counterpartyId === undefined ? {} : { counterpartyId: request.counterpartyId }),
    commitSequence: request.snapshot.worldCommitSequence,
    simTime: request.now ?? request.snapshot.simTime,
    items: [],
  };
}

export class NoopNecessaryFactsEntry implements NecessaryFactsEntry {
  query(request: NecessaryFactsRequest): NecessaryFactsResult {
    return emptyNecessaryFactsResult(request);
  }
}

export const NOOP_NECESSARY_FACTS: NecessaryFactsEntry = new NoopNecessaryFactsEntry();

/** Stable scope key used by revocation maps. */
export function permissionScopeKey(scope: FactPermissionScope): string {
  return `${scope.kind}:${scope.id}`;
}

/** Stable ref used by learned-before-revocation lists (always the `source.originalRef` form). */
export function authorizedFactRef(fact: Pick<AuthorizedFact, 'source'>): string {
  return fact.source.originalRef;
}

// ---------------------------------------------------------------------------------------------
// 5. Phase-2 exchange between the layout (lane A) and the pre-commit check (lane B).
// ---------------------------------------------------------------------------------------------

/** The decisions the pre-commit check guards (design §4 "仅在漏掉对手时补一次"). */
export type HighRiskDecisionType = Exclude<NecessaryDecisionType, '普通醒来'>;

export const NECESSARY_DELIVERY_MARKS_VERSION = 'necessary-delivery-marks-v1' as const;

/**
 * One counterparty whose necessary facts were rendered IN FULL in one message of the current
 * request, for these decision types. A name, a roster line, a directory entry or a line cut by the
 * budget is not a mark; an item moved to details ("还有 N 条，用 recall_memory 查…") is not delivered
 * either. `普通醒来` means every category of the necessary query for that counterparty was
 * rendered, so it covers each high-risk decision type (its categories are a superset).
 */
export type NecessaryDeliveryMark = {
  readonly counterpartyId: string;
  readonly decisionTypes: readonly NecessaryDecisionType[];
};

/** The marks one rendered message carries; the layout returns them with its structured result. */
export type NecessaryDeliveryMarks = {
  readonly version: typeof NECESSARY_DELIVERY_MARKS_VERSION;
  readonly marks: readonly NecessaryDeliveryMark[];
};

type MarkedMessage = { readonly content?: unknown };
const deliveryMarks = new WeakMap<
  object,
  { readonly content: unknown; readonly marks: NecessaryDeliveryMarks }
>();

/**
 * Binds marks to the exact message object the layout built for this wake. They hold only while
 * that same object is sent with the same content: a fitted or compacted copy, a message read back
 * from disk in a later wake, or one whose content was shortened in place carries none. No
 * delivery history is kept anywhere else.
 */
export function attachNecessaryDeliveryMarks(
  message: MarkedMessage,
  marks: NecessaryDeliveryMarks,
): void {
  deliveryMarks.set(message, { content: message.content, marks });
}

/** The marks of one message of the current request, when it is the unchanged marked object. */
export function necessaryDeliveryMarksOf(
  message: MarkedMessage,
): NecessaryDeliveryMarks | undefined {
  const entry = deliveryMarks.get(message);
  return entry !== undefined && entry.content === message.content ? entry.marks : undefined;
}

/** Whether the marks say this counterparty's necessary facts for this decision were rendered. */
export function necessaryDeliveryCovers(
  marks: readonly NecessaryDeliveryMark[],
  counterpartyId: string,
  decisionType: HighRiskDecisionType,
): boolean {
  return marks.some(
    (mark) =>
      mark.counterpartyId === counterpartyId &&
      (mark.decisionTypes.includes(decisionType) || mark.decisionTypes.includes('普通醒来')),
  );
}

export const HIGH_RISK_ACTION_CHECK_VERSION = 'high-risk-action-check-v1' as const;

/** How the large-payment threshold was chosen (a trial parameter; never a trading rule). */
export type LargePaymentThresholdSource =
  | 'resident-daily-income'
  | 'occupation-base-wage'
  | 'town-base-wage-median';

/**
 * The world's read-only answer for one resolved action before it runs: what the action is (after
 * the town resolved menu handles, app acts and nested `feature.invoke` operations), whom it binds
 * the resident to, and the necessary facts about each of those counterparties. Nothing is
 * written. `action` absent: not a guarded action (browsing, ordinary shopping, a small payment,
 * fulfilling an existing obligation), or `skipped` says why it is not checked.
 */
export type HighRiskActionCheck = {
  readonly version: typeof HIGH_RISK_ACTION_CHECK_VERSION;
  readonly action?: {
    readonly decisionType: HighRiskDecisionType;
    /** The resolved capability, or `feature:<operation>`. */
    readonly capability: string;
    readonly counterpartyIds: readonly string[];
    readonly amountCents?: number;
  };
  readonly skipped?:
    | 'not-resolvable'
    | 'authority-refused'
    | 'no-counterparty'
    | 'below-large-threshold'
    | 'large-threshold-config-gap';
  readonly threshold?: {
    readonly cents: number;
    readonly source: LargePaymentThresholdSource;
  };
  /** One entry per counterparty of `action`, viewer-scoped like every necessary query. */
  readonly counterparties: readonly {
    readonly counterpartyId: string;
    readonly name: string;
    readonly facts: NecessaryFactsResult;
  }[];
};
