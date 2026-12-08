/**
 * `observation-facts-v1`: the neutral fact stream between the write side and the observer.
 *
 * The observer context does not read world events. The anti-corruption layer
 * (`apps/worker/src/openSociety/observation/facts/`) is the only read-side code that knows their
 * shape; it translates each committed event into one of the facts below. A write-side event that
 * changes shape therefore changes only the ACL, and a vitality metric or a front-end panel never
 * depends on a domain's event payload.
 *
 * Rules this contract fixes:
 *
 * - **Facts are derived, never invented.** Every fact carries the journal commit it came from and,
 *   when the ACL knows it, the event's index and type. A fact cannot exist without a committed
 *   origin; the observer never computes a fact that "should" have happened.
 * - **Facts are neutral.** No score, ranking, recommendation, reputation, faction, mood label or
 *   causal summary belongs here. Values are the recorded numbers and the resident's own words.
 * - **Facts are deterministic and ordered.** Ordering is (commit, eventIndex, factId), ascending;
 *   the same journal produces the same stream byte for byte.
 * - **Nothing is dropped silently.** Whatever the ACL could not translate is counted under
 *   `untranslated`, by write-side event type. A zero total is a claim; a hidden gap is not.
 * - **Reserved slots are fixed now.** `transgression` is part of the contract although no
 *   mechanism emits it yet (有限物理越界 arrived with a later wave): the DTO, the panels and the
 *   metrics can reserve the layer without a new contract version when the first such fact appears.
 *
 * Money and quantities are the recorded numbers in the town's own currency and commodity units.
 * `amount`/`total` are signed only where the write side records a signed change; magnitudes of a
 * flow are positive and its `direction` carries the sign.
 */
import {
  BOP_FLOW_CATEGORIES,
  BOP_FLOW_DIRECTIONS,
  OBSERVATION_SECTORS,
  type BopFlowCategory,
  type BopFlowDirection,
  type ObservationSector,
} from './sectors';
import {
  checked,
  expectArray,
  expectBoolean,
  expectCountMap,
  expectEnum,
  expectNumber,
  expectRecord,
  expectString,
  expectStringArray,
  optionalNumber,
  optionalString,
  optionalStringArray,
} from './validation';

export const OBSERVATION_FACTS_VERSION = 'observation-facts-v1' as const;
export type ObservationFactsVersion = typeof OBSERVATION_FACTS_VERSION;

export const OBSERVATION_FACT_KINDS = [
  'trade',
  'employment-change',
  'enterprise-lifecycle',
  'movement-arrival',
  'activity-stage',
  'in-person-speech',
  'direct-message',
  'attested-review',
  'proposal',
  'vote',
  'boundary-flow',
  'transgression',
] as const;
export type ObservationFactKind = (typeof OBSERVATION_FACT_KINDS)[number];

/**
 * The activity stages a body produces. The names are the observer's closed set; the ACL maps the
 * write side's own stage names onto it, so a renamed internal stage does not rename a panel.
 */
export const OBSERVATION_ACTIVITY_STAGES = [
  'idle',
  'leaving',
  'walking',
  'waiting-transit',
  'riding',
  'arrived',
  'fetching',
  'working',
  'sleeping',
  'studying',
  'eating',
  'trading',
  'delivering',
  'producing',
] as const;
export type ObservationActivityStage = (typeof OBSERVATION_ACTIVITY_STAGES)[number];

/** The reviewable fact families a resident's own words may be attached to. */
export const OBSERVATION_REVIEWED_FACT_KINDS = [
  'order',
  'employment',
  'medical',
  'office-act',
  'ruling',
  'registration',
  'other',
] as const;
export type ObservationReviewedFactKind = (typeof OBSERVATION_REVIEWED_FACT_KINDS)[number];

/**
 * The reserved transgression families. Only `adulteration` and `illegal-dumping` are agreed
 * starting points; the rest is the contract's room to grow without a new version. Taking
 * unattended property is deliberately absent: it is still undecided (SOCIETY_ARCHITECTURE §8).
 */
export const OBSERVATION_TRANSGRESSION_CATEGORIES = [
  'adulteration',
  'illegal-dumping',
  'unlicensed-trade',
  'other',
] as const;
export type ObservationTransgressionCategory =
  (typeof OBSERVATION_TRANSGRESSION_CATEGORIES)[number];

/** Where the stream came from: enough to match a fact to the town that produced it. */
export type ObservationFactSource = {
  readonly simulationId: string;
  readonly seed: string;
  readonly manifestDigest: string;
  readonly definitionId?: string;
  readonly definitionDigest?: string;
};

/** The committed origin of a fact: the journal commit and, when known, the event inside it. */
export type ObservationFactOrigin = {
  readonly commit: number;
  readonly eventIndex?: number;
  /** The write side's event type, kept only for tracing an untranslated or surprising fact. */
  readonly eventType?: string;
};

export type ObservationFactBase = {
  /** Stable within a stream and derived from the origin, so a replay yields the same id. */
  readonly factId: string;
  /** Simulation clock (milliseconds) at the commit that produced the fact. */
  readonly simulationTime: number;
  readonly origin: ObservationFactOrigin;
};

/** One side of a transaction, in the observer's sector vocabulary. */
export type ObservationParty = {
  readonly sector: ObservationSector;
  /** The resident, enterprise, account or place id when the fact names one. */
  readonly id?: string;
};

export type ObservationTradeFact = ObservationFactBase & {
  readonly kind: 'trade';
  readonly buyer: ObservationParty;
  readonly seller: ObservationParty;
  readonly commodity: string;
  readonly quantity: number;
  readonly total: number;
  readonly currency: string;
  /** Both sides inside the town: the intra-town trade share is a fold over this flag. */
  readonly insideTown: boolean;
  readonly venue?: 'counter' | 'order' | 'market' | 'outside-market' | 'other';
  readonly locationId?: string;
};

export type ObservationEmploymentChangeFact = ObservationFactBase & {
  readonly kind: 'employment-change';
  readonly change: 'joined' | 'left' | 'laid-off' | 'role-changed';
  readonly residentId: string;
  readonly enterpriseId: string;
  readonly role?: string;
};

export type ObservationEnterpriseLifecycleFact = ObservationFactBase & {
  readonly kind: 'enterprise-lifecycle';
  readonly change: 'founded' | 'closed' | 'bankrupt';
  readonly enterpriseId: string;
  /** Current owners; a later change of owners is a separate fact, not a rewrite of this one. */
  readonly ownerIds: readonly string[];
};

export type ObservationMovementArrivalFact = ObservationFactBase & {
  readonly kind: 'movement-arrival';
  readonly residentId: string;
  readonly toLocationId: string;
  readonly fromLocationId?: string;
  readonly travelMode?: 'walk' | 'public-transit' | 'other';
};

export type ObservationActivityStageFact = ObservationFactBase & {
  readonly kind: 'activity-stage';
  readonly residentId: string;
  readonly stage: ObservationActivityStage;
  readonly since: number;
  readonly locationId?: string;
  readonly legIndex?: number;
  readonly detail?: string;
};

/**
 * Somebody said something, in person or in a private message. `originalWords` is the speaker's
 * own text when the ACL may show it; the observer may see private facts, so redaction is a
 * presentation decision, not a reason to paraphrase. `statementId`/`messageId` point at the
 * write-side record when one exists.
 */
export type ObservationSpeechFact = ObservationFactBase & {
  readonly kind: 'in-person-speech' | 'direct-message';
  readonly speakerId: string;
  readonly recipientIds: readonly string[];
  readonly originalWords?: string;
  readonly locationId?: string;
  readonly messageId?: string;
};

export type ObservationAttestedReviewFact = ObservationFactBase & {
  readonly kind: 'attested-review';
  readonly reviewId: string;
  readonly authorId: string;
  readonly factKind: ObservationReviewedFactKind;
  readonly sourceId: string;
  readonly subjectId?: string;
  readonly stars?: number;
  readonly hasReply: boolean;
};

export type ObservationProposalFact = ObservationFactBase & {
  readonly kind: 'proposal';
  readonly proposalId: string;
  readonly topic: string;
  readonly phase: 'opened' | 'decided';
  readonly proposerId?: string;
  readonly outcome?: 'passed' | 'rejected' | 'lapsed' | 'invalidated' | 'executed';
  readonly forVotes?: number;
  readonly againstVotes?: number;
  readonly abstentions?: number;
};

export type ObservationVoteFact = ObservationFactBase & {
  readonly kind: 'vote';
  readonly proposalId: string;
  readonly voterId: string;
  readonly choice: 'for' | 'against' | 'abstain';
};

/**
 * A flow across the boundary of the circulating money set, already classified. The write side is
 * not asked to classify; the ACL applies the closed set and counts anything else as
 * `unclassified`. `monetary-authority` is a single named line, never folded into trade.
 */
export type ObservationBoundaryFlowFact = ObservationFactBase & {
  readonly kind: 'boundary-flow';
  readonly direction: BopFlowDirection;
  readonly category: BopFlowCategory;
  /** Positive magnitude; `direction` carries the sign. */
  readonly amount: number;
  readonly currency: string;
  readonly counterparty: 'outside' | 'monetary-authority';
  readonly commodity?: string;
  readonly accountId?: string;
  readonly reason?: string;
};

/** The reserved slot for a physical transgression. Empty until the mechanism exists. */
export type ObservationTransgressionFact = ObservationFactBase & {
  readonly kind: 'transgression';
  readonly category: ObservationTransgressionCategory;
  readonly actorId?: string;
  readonly locationId?: string;
  readonly detail?: string;
  readonly witnessedBy?: readonly string[];
};

export type ObservationFact =
  | ObservationTradeFact
  | ObservationEmploymentChangeFact
  | ObservationEnterpriseLifecycleFact
  | ObservationMovementArrivalFact
  | ObservationActivityStageFact
  | ObservationSpeechFact
  | ObservationAttestedReviewFact
  | ObservationProposalFact
  | ObservationVoteFact
  | ObservationBoundaryFlowFact
  | ObservationTransgressionFact;

/** Events the ACL could not translate, by write-side event type, with a total that agrees. */
export type ObservationUntranslatedCounts = {
  readonly total: number;
  readonly byEventType: Readonly<Record<string, number>>;
};

export type ObservationFactStream = {
  readonly contract: ObservationFactsVersion;
  readonly source: ObservationFactSource;
  readonly window: { readonly from: number; readonly to: number };
  readonly facts: readonly ObservationFact[];
  readonly untranslated: ObservationUntranslatedCounts;
};

function party(value: unknown, path: string): ObservationParty {
  const record = expectRecord(value, path);
  const sector = expectEnum(record, 'sector', path, OBSERVATION_SECTORS);
  const id = optionalString(record, 'id', path, { nonEmpty: true });
  return { sector, ...(id === undefined ? {} : { id }) };
}

function origin(value: unknown, path: string): ObservationFactOrigin {
  const record = expectRecord(value, path);
  expectNumber(record, 'commit', path, { integer: true, minimum: 0 });
  optionalNumber(record, 'eventIndex', path, { integer: true, minimum: 0 });
  optionalString(record, 'eventType', path);
  return checked<ObservationFactOrigin>(record);
}

function base(record: Record<string, unknown>, path: string): void {
  expectString(record, 'factId', path, { nonEmpty: true });
  expectNumber(record, 'simulationTime', path, { integer: true, minimum: 0 });
  origin(record.origin, `${path}.origin`);
}

export function parseObservationFact(value: unknown, path = 'observation-fact'): ObservationFact {
  const record = expectRecord(value, path);
  base(record, path);
  const kind = expectEnum(record, 'kind', path, OBSERVATION_FACT_KINDS);
  switch (kind) {
    case 'trade':
      party(record.buyer, `${path}.buyer`);
      party(record.seller, `${path}.seller`);
      expectString(record, 'commodity', path, { nonEmpty: true });
      expectNumber(record, 'quantity', path, { minimum: 0 });
      expectNumber(record, 'total', path, { minimum: 0 });
      expectString(record, 'currency', path, { nonEmpty: true });
      expectBoolean(record, 'insideTown', path);
      if (record.venue !== undefined)
        expectEnum(record, 'venue', path, [
          'counter',
          'order',
          'market',
          'outside-market',
          'other',
        ] as const);
      optionalString(record, 'locationId', path, { nonEmpty: true });
      break;
    case 'employment-change':
      expectEnum(record, 'change', path, ['joined', 'left', 'laid-off', 'role-changed'] as const);
      expectString(record, 'residentId', path, { nonEmpty: true });
      expectString(record, 'enterpriseId', path, { nonEmpty: true });
      optionalString(record, 'role', path);
      break;
    case 'enterprise-lifecycle':
      expectEnum(record, 'change', path, ['founded', 'closed', 'bankrupt'] as const);
      expectString(record, 'enterpriseId', path, { nonEmpty: true });
      expectStringArray(record, 'ownerIds', path);
      break;
    case 'movement-arrival':
      expectString(record, 'residentId', path, { nonEmpty: true });
      expectString(record, 'toLocationId', path, { nonEmpty: true });
      optionalString(record, 'fromLocationId', path, { nonEmpty: true });
      if (record.travelMode !== undefined)
        expectEnum(record, 'travelMode', path, ['walk', 'public-transit', 'other'] as const);
      break;
    case 'activity-stage':
      expectString(record, 'residentId', path, { nonEmpty: true });
      expectEnum(record, 'stage', path, OBSERVATION_ACTIVITY_STAGES);
      expectNumber(record, 'since', path, { integer: true, minimum: 0 });
      optionalString(record, 'locationId', path, { nonEmpty: true });
      optionalNumber(record, 'legIndex', path, { integer: true, minimum: 0 });
      optionalString(record, 'detail', path);
      break;
    case 'in-person-speech':
    case 'direct-message':
      expectString(record, 'speakerId', path, { nonEmpty: true });
      expectStringArray(record, 'recipientIds', path);
      optionalString(record, 'originalWords', path);
      optionalString(record, 'locationId', path, { nonEmpty: true });
      optionalString(record, 'messageId', path, { nonEmpty: true });
      break;
    case 'attested-review':
      expectString(record, 'reviewId', path, { nonEmpty: true });
      expectString(record, 'authorId', path, { nonEmpty: true });
      expectEnum(record, 'factKind', path, OBSERVATION_REVIEWED_FACT_KINDS);
      expectString(record, 'sourceId', path, { nonEmpty: true });
      optionalString(record, 'subjectId', path, { nonEmpty: true });
      optionalNumber(record, 'stars', path, { integer: true, minimum: 1, maximum: 5 });
      expectBoolean(record, 'hasReply', path);
      break;
    case 'proposal':
      expectString(record, 'proposalId', path, { nonEmpty: true });
      expectString(record, 'topic', path, { nonEmpty: true });
      expectEnum(record, 'phase', path, ['opened', 'decided'] as const);
      optionalString(record, 'proposerId', path, { nonEmpty: true });
      if (record.outcome !== undefined)
        expectEnum(record, 'outcome', path, [
          'passed',
          'rejected',
          'lapsed',
          'invalidated',
          'executed',
        ] as const);
      optionalNumber(record, 'forVotes', path, { integer: true, minimum: 0 });
      optionalNumber(record, 'againstVotes', path, { integer: true, minimum: 0 });
      optionalNumber(record, 'abstentions', path, { integer: true, minimum: 0 });
      break;
    case 'vote':
      expectString(record, 'proposalId', path, { nonEmpty: true });
      expectString(record, 'voterId', path, { nonEmpty: true });
      expectEnum(record, 'choice', path, ['for', 'against', 'abstain'] as const);
      break;
    case 'boundary-flow':
      expectEnum(record, 'direction', path, BOP_FLOW_DIRECTIONS);
      expectEnum(record, 'category', path, BOP_FLOW_CATEGORIES);
      expectNumber(record, 'amount', path, { minimum: 0 });
      expectString(record, 'currency', path, { nonEmpty: true });
      expectEnum(record, 'counterparty', path, ['outside', 'monetary-authority'] as const);
      optionalString(record, 'commodity', path);
      optionalString(record, 'accountId', path, { nonEmpty: true });
      optionalString(record, 'reason', path);
      break;
    case 'transgression':
      expectEnum(record, 'category', path, OBSERVATION_TRANSGRESSION_CATEGORIES);
      optionalString(record, 'actorId', path, { nonEmpty: true });
      optionalString(record, 'locationId', path, { nonEmpty: true });
      optionalString(record, 'detail', path);
      optionalStringArray(record, 'witnessedBy', path);
      break;
  }
  return checked<ObservationFact>(record);
}

/**
 * Structural validation for a fact stream. Throws `invalid-contract:<path>:<what>` on the first
 * problem; unknown properties are accepted so a newer producer stays readable here.
 */
export function parseObservationFactStream(value: unknown): ObservationFactStream {
  const record = expectRecord(value, 'observation-facts');
  const contract = expectString(record, 'contract', 'observation-facts', { nonEmpty: true });
  if (contract !== OBSERVATION_FACTS_VERSION)
    throw new Error(
      `invalid-contract:observation-facts.contract:expected-${OBSERVATION_FACTS_VERSION}`,
    );
  const source = expectRecord(record.source, 'observation-facts.source');
  expectString(source, 'simulationId', 'observation-facts.source', { nonEmpty: true });
  expectString(source, 'seed', 'observation-facts.source', { nonEmpty: true });
  expectString(source, 'manifestDigest', 'observation-facts.source', { nonEmpty: true });
  optionalString(source, 'definitionId', 'observation-facts.source', { nonEmpty: true });
  optionalString(source, 'definitionDigest', 'observation-facts.source', { nonEmpty: true });
  const window = expectRecord(record.window, 'observation-facts.window');
  const from = expectNumber(window, 'from', 'observation-facts.window', { minimum: 0 });
  const to = expectNumber(window, 'to', 'observation-facts.window', { minimum: 0 });
  if (to < from)
    throw new Error('invalid-contract:observation-facts.window:expected-to-at-or-after-from');
  const facts = expectArray(record, 'facts', 'observation-facts', parseObservationFact);
  const untranslated = expectRecord(record.untranslated, 'observation-facts.untranslated');
  const total = expectNumber(untranslated, 'total', 'observation-facts.untranslated', {
    integer: true,
    minimum: 0,
  });
  const byEventType = expectCountMap(untranslated, 'byEventType', 'observation-facts.untranslated');
  const counted = Object.values(byEventType).reduce((sum, count) => sum + count, 0);
  if (counted !== total)
    throw new Error('invalid-contract:observation-facts.untranslated:total-does-not-add-up');
  let previous: { commit: number; eventIndex: number; factId: string } | undefined;
  for (const [index, entry] of facts.entries()) {
    const order = {
      commit: entry.origin.commit,
      eventIndex: entry.origin.eventIndex ?? 0,
      factId: entry.factId,
    };
    if (
      previous !== undefined &&
      (order.commit < previous.commit ||
        (order.commit === previous.commit && order.eventIndex < previous.eventIndex) ||
        (order.commit === previous.commit &&
          order.eventIndex === previous.eventIndex &&
          order.factId <= previous.factId))
    )
      throw new Error(`invalid-contract:observation-facts.facts[${index}]:out-of-order`);
    previous = order;
  }
  return checked<ObservationFactStream>(record);
}

/** True when the value is a valid stream; never throws. */
export function isObservationFactStream(value: unknown): value is ObservationFactStream {
  try {
    parseObservationFactStream(value);
    return true;
  } catch {
    return false;
  }
}
