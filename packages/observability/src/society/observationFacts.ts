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
  optionalBoolean,
} from './validation';

// --- from observationFacts.ts ---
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

// --- from observationFactsV2.ts ---
/**
 * `observation-facts-v2`: the W1 additions to the neutral fact stream.
 *
 * The v1 reader stays exactly as it was; this contract adds fact families for process output,
 * spoilage, standing orders, leases, pledges and default transfers, port v3 settlements, definition
 * transfer postings and report periods. A v2 stream still accepts every v1 fact, so a producer that
 * only emits v1 facts is readable under both contracts.
 *
 * The same rules as v1 hold: facts are derived from committed events, neutral, ordered by
 * (commit, eventIndex, factId) and deterministic. Nothing is dropped silently; anything the ACL
 * cannot translate is counted.
 */

export const OBSERVATION_FACTS_VERSION_V2 = 'observation-facts-v2' as const;
export type ObservationFactsVersionV2 = typeof OBSERVATION_FACTS_VERSION_V2;

/** New W1 fact families; the v1 names remain valid in a v2 stream. */
export const OBSERVATION_FACT_KINDS_V2 = [
  'process-output',
  'spoilage',
  'standing-order',
  'lease',
  'pledge',
  'default-transfer',
  'port-trade-v3',
  'transfer-posting',
  'report-period',
] as const;
export type ObservationFactKindV2 = (typeof OBSERVATION_FACT_KINDS_V2)[number];

export type ObservationProcessOutputFact = ObservationFactBase & {
  readonly kind: 'process-output';
  readonly processId: string;
  readonly actorId: string;
  readonly locationId?: string;
  readonly outputs: Readonly<Record<string, number>>;
  readonly byproducts?: Readonly<Record<string, number>>;
};

export type ObservationSpoilageFact = ObservationFactBase & {
  readonly kind: 'spoilage';
  readonly commodity: string;
  readonly quantity: number;
  readonly batchId?: string;
  readonly processId?: string;
  readonly locationId?: string;
};

export type ObservationStandingOrderFact = ObservationFactBase & {
  readonly kind: 'standing-order';
  readonly orderId: string;
  readonly buyerId: string;
  readonly sellerId: string;
  readonly change: 'executed' | 'stopped';
  readonly commodity?: string;
  readonly reason?: string;
  readonly quantity?: number;
  readonly unitPrice?: number;
  readonly total?: number;
};

export type ObservationLeaseFact = ObservationFactBase & {
  readonly kind: 'lease';
  readonly leaseId: string;
  readonly parcelId: string;
  readonly change: 'signed' | 'transferred' | 'subleased' | 'rent-due' | 'breached';
  readonly lessorId?: string;
  readonly lesseeId?: string;
  readonly use?: string;
  readonly rent?: number;
  readonly parentLeaseId?: string;
};

export type ObservationPledgeFact = ObservationFactBase & {
  readonly kind: 'pledge';
  readonly pledgeId: string;
  readonly assetId: string;
  readonly assetKind: 'durable-batch' | 'inventory-batch' | 'lease';
  readonly debtorId: string;
  readonly lenderId: string;
  readonly change: 'registered' | 'released';
  readonly value?: number;
};

export type ObservationDefaultTransferFact = ObservationFactBase & {
  readonly kind: 'default-transfer';
  readonly contractId: string;
  readonly pledgeId: string;
  readonly assetId: string;
  readonly fromId: string;
  readonly toId: string;
};

export type ObservationPortTradeV3Fact = ObservationFactBase & {
  readonly kind: 'port-trade-v3';
  readonly commodity: string;
  readonly direction: 'import' | 'export';
  readonly quantity: number;
  readonly referencePrice: number;
  readonly unitPrice: number;
  readonly freight: number;
  readonly total: number;
  readonly insideTown: false;
};

export type ObservationTransferPostingFact = ObservationFactBase & {
  readonly kind: 'transfer-posting';
  readonly ruleId: string;
  readonly transferKind: 'superior-grant' | 'remittance';
  readonly period: string;
  readonly amount: number;
  readonly accountId: string;
  readonly householdId?: string;
};

export type ObservationReportPeriodFact = ObservationFactBase & {
  readonly kind: 'report-period';
  readonly period: string;
  readonly from: number;
  readonly to: number;
  readonly enterpriseIds?: readonly string[];
  readonly householdIds?: readonly string[];
};

export type ObservationFactV2 =
  | ObservationFact
  | ObservationProcessOutputFact
  | ObservationSpoilageFact
  | ObservationStandingOrderFact
  | ObservationLeaseFact
  | ObservationPledgeFact
  | ObservationDefaultTransferFact
  | ObservationPortTradeV3Fact
  | ObservationTransferPostingFact
  | ObservationReportPeriodFact;

export type ObservationFactStreamV2 = {
  readonly contract: typeof OBSERVATION_FACTS_VERSION | ObservationFactsVersionV2;
  readonly source: ObservationFactSource;
  readonly window: { readonly from: number; readonly to: number };
  readonly facts: readonly ObservationFactV2[];
  readonly untranslated: ObservationUntranslatedCounts;
};

const isV1Kind = (kind: string): boolean =>
  (OBSERVATION_FACT_KINDS_V2 as readonly string[]).includes(kind) === false;

function quantities(record: Record<string, unknown>, key: string, path: string): void {
  if (record[key] === undefined) return;
  const value = expectRecord(record[key], `${path}.${key}`);
  for (const [name, quantity] of Object.entries(value)) {
    if (name.trim() === '')
      throw new Error(`invalid-contract:${path}.${key}:expected-non-empty-good`);
    if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity < 0)
      throw new Error(`invalid-contract:${path}.${key}.${name}:expected-non-negative-number`);
  }
}

/** Structural validation for one v2 (or older v1) fact. Exported so v3 can accept the same facts. */
export function parseObservationFactV2(
  value: unknown,
  path = 'observation-fact',
): ObservationFactV2 {
  const record = expectRecord(value, path);
  const kind = expectEnum(record, 'kind', path, [
    ...OBSERVATION_FACT_KINDS_V2,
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
  ] as const);
  if (isV1Kind(kind)) return parseObservationFact(value, path);
  switch (kind) {
    case 'process-output':
      expectString(record, 'processId', path, { nonEmpty: true });
      expectString(record, 'actorId', path, { nonEmpty: true });
      optionalString(record, 'locationId', path, { nonEmpty: true });
      expectRecord(record.outputs, `${path}.outputs`);
      quantities(record, 'outputs', path);
      quantities(record, 'byproducts', path);
      break;
    case 'spoilage':
      expectString(record, 'commodity', path, { nonEmpty: true });
      expectNumber(record, 'quantity', path, { minimum: 0 });
      optionalString(record, 'batchId', path, { nonEmpty: true });
      optionalString(record, 'processId', path, { nonEmpty: true });
      optionalString(record, 'locationId', path, { nonEmpty: true });
      break;
    case 'standing-order':
      expectString(record, 'orderId', path, { nonEmpty: true });
      expectString(record, 'buyerId', path, { nonEmpty: true });
      expectString(record, 'sellerId', path, { nonEmpty: true });
      expectEnum(record, 'change', path, ['executed', 'stopped'] as const);
      optionalString(record, 'commodity', path, { nonEmpty: true });
      optionalString(record, 'reason', path);
      optionalNumber(record, 'quantity', path, { minimum: 0 });
      optionalNumber(record, 'unitPrice', path, { minimum: 0 });
      optionalNumber(record, 'total', path, { minimum: 0 });
      break;
    case 'lease':
      expectString(record, 'leaseId', path, { nonEmpty: true });
      expectString(record, 'parcelId', path, { nonEmpty: true });
      expectEnum(record, 'change', path, [
        'signed',
        'transferred',
        'subleased',
        'rent-due',
        'breached',
      ] as const);
      optionalString(record, 'lessorId', path, { nonEmpty: true });
      optionalString(record, 'lesseeId', path, { nonEmpty: true });
      optionalString(record, 'use', path);
      optionalNumber(record, 'rent', path, { minimum: 0 });
      optionalString(record, 'parentLeaseId', path, { nonEmpty: true });
      break;
    case 'pledge':
      expectString(record, 'pledgeId', path, { nonEmpty: true });
      expectString(record, 'assetId', path, { nonEmpty: true });
      expectEnum(record, 'assetKind', path, ['durable-batch', 'inventory-batch', 'lease'] as const);
      expectString(record, 'debtorId', path, { nonEmpty: true });
      expectString(record, 'lenderId', path, { nonEmpty: true });
      expectEnum(record, 'change', path, ['registered', 'released'] as const);
      optionalNumber(record, 'value', path, { minimum: 0 });
      break;
    case 'default-transfer':
      expectString(record, 'contractId', path, { nonEmpty: true });
      expectString(record, 'pledgeId', path, { nonEmpty: true });
      expectString(record, 'assetId', path, { nonEmpty: true });
      expectString(record, 'fromId', path, { nonEmpty: true });
      expectString(record, 'toId', path, { nonEmpty: true });
      break;
    case 'port-trade-v3':
      expectString(record, 'commodity', path, { nonEmpty: true });
      expectEnum(record, 'direction', path, ['import', 'export'] as const);
      for (const key of ['quantity', 'referencePrice', 'unitPrice', 'freight', 'total'] as const)
        expectNumber(record, key, path, { minimum: 0 });
      if (record.insideTown !== false)
        throw new Error(`invalid-contract:${path}.insideTown:expected-false`);
      break;
    case 'transfer-posting':
      expectString(record, 'ruleId', path, { nonEmpty: true });
      expectEnum(record, 'transferKind', path, ['superior-grant', 'remittance'] as const);
      expectString(record, 'period', path, { nonEmpty: true });
      expectNumber(record, 'amount', path, { minimum: 0 });
      expectString(record, 'accountId', path, { nonEmpty: true });
      optionalString(record, 'householdId', path, { nonEmpty: true });
      break;
    case 'report-period':
      expectString(record, 'period', path, { nonEmpty: true });
      expectNumber(record, 'from', path, { integer: true, minimum: 0 });
      expectNumber(record, 'to', path, { integer: true, minimum: 0 });
      optionalStringArray(record, 'enterpriseIds', path);
      optionalStringArray(record, 'householdIds', path);
      break;
  }
  return checked<ObservationFactV2>(record);
}

/**
 * Structural validation for a v1 or v2 fact stream. A v1 stream is accepted unchanged (the v1
 * reader remains the authority for its own facts); a v2 stream validates the W1 families too.
 */
export function parseObservationFactStreamV2(value: unknown): ObservationFactStreamV2 {
  const record = expectRecord(value, 'observation-facts');
  const contract = expectString(record, 'contract', 'observation-facts', { nonEmpty: true });
  if (contract !== OBSERVATION_FACTS_VERSION && contract !== OBSERVATION_FACTS_VERSION_V2)
    throw new Error(
      `invalid-contract:observation-facts.contract:expected-${OBSERVATION_FACTS_VERSION}-or-${OBSERVATION_FACTS_VERSION_V2}`,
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
  const facts = expectArray(record, 'facts', 'observation-facts', parseObservationFactV2);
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
  return checked<ObservationFactStreamV2>(record);
}

/** True when the value is a valid v1 or v2 stream; never throws. */
export function isObservationFactStreamV2(value: unknown): value is ObservationFactStreamV2 {
  try {
    parseObservationFactStreamV2(value);
    return true;
  } catch {
    return false;
  }
}

// --- from observationFactsV3.ts ---
/**
 * `observation-facts-v3`: the W2a additions to the neutral fact stream (Wave 0, completed by Track O).
 *
 * The v1 and v2 readers stay exactly as they are. This contract adds fact families for the W2a
 * mechanisms (attributes, charters, directives, built stock, life course, partnerships, guarantees,
 * presence services, visitors, utility networks, waste, place fields, subsidies, low-cash reminders
 * and the interrupt filter). A v3 stream still accepts every v1 and v2 fact unchanged, so a producer
 * that only emits older facts stays readable.
 *
 * Same rules as v1/v2: facts derive only from committed events, are neutral, ordered by
 * (commit, eventIndex, factId), deterministic, and anything untranslated is counted.
 */

export const OBSERVATION_FACTS_VERSION_V3 = 'observation-facts-v3' as const;
export type ObservationFactsVersionV3 = typeof OBSERVATION_FACTS_VERSION_V3;

export const OBSERVATION_FACT_KINDS_V3 = [
  'attribute-batch',
  'attribute-reveal',
  'built-stock',
  'life-course',
  'charter',
  'directive',
  'partnership',
  'guarantee',
  'presence-service',
  'visitor',
  'network',
  'waste',
  'environment-field',
  'subsidy',
  'low-cash-reminder',
  'interrupt',
  'skill-tier',
  'household-durable',
  'transfer-schedule',
] as const;
export type ObservationFactKindV3 = (typeof OBSERVATION_FACT_KINDS_V3)[number];

export type ObservationAttributeBatchFact = ObservationFactBase & {
  readonly kind: 'attribute-batch';
  readonly batchId: string;
  readonly commodity: string;
  readonly processId?: string;
  readonly ownerId?: string;
  readonly placeId?: string;
  readonly quantity?: number;
  /** The batch key serialized as a stable string; the attribute map itself is not reinterpreted. */
  readonly quantizedKey?: string;
};

export type ObservationAttributeRevealFact = ObservationFactBase & {
  readonly kind: 'attribute-reveal';
  readonly commodity: string;
  readonly batchId: string;
  readonly timing: 'on-use' | 'on-inspection';
  readonly revealedToId: string;
  readonly qualityTier?: number;
};

export type ObservationBuiltStockFact = ObservationFactBase & {
  readonly kind: 'built-stock';
  readonly buildingId: string;
  readonly parcelId: string;
  readonly change: 'completed' | 'renovated' | 'added-floor' | 'use-changed' | 'demolished';
  readonly areaM2?: number;
  readonly use?: string;
  readonly condition?: number;
  readonly floors?: number;
};

export type ObservationLifeCourseFact = ObservationFactBase & {
  readonly kind: 'life-course';
  readonly residentId: string;
  readonly change:
    | 'born'
    | 'stage-changed'
    | 'brain-threshold'
    | 'retired'
    | 'guardianship-established'
    | 'guardianship-custody'
    | 'pregnancy-started';
  readonly stage?: string;
  readonly guardianId?: string;
  readonly wardId?: string;
  readonly amount?: number;
  readonly partnerIds?: readonly string[];
  readonly dueAt?: number;
};

export type ObservationCharterFact = ObservationFactBase & {
  readonly kind: 'charter';
  readonly subjectId: string;
  readonly grantId: string;
  readonly change: 'granted' | 'suspended' | 'amended';
  readonly source?: string;
  readonly status?: string;
};

export type ObservationDirectiveFact = ObservationFactBase & {
  readonly kind: 'directive';
  readonly directiveId: string;
  readonly managerId: string;
  readonly workerId: string;
  readonly agreementId: string;
  readonly change: 'issued' | 'returned';
  readonly withinScope?: boolean;
  readonly reason?: string;
};

export type ObservationPartnershipFact = ObservationFactBase & {
  readonly kind: 'partnership';
  readonly enterpriseId: string;
  readonly partnershipId: string;
  readonly change: 'formed' | 'contributed' | 'distributed' | 'dissolved';
  readonly memberIds?: readonly string[];
  /** A distributed surplus's total, or a contributed transfer's total. */
  readonly amount?: number;
};

export type ObservationGuaranteeFact = ObservationFactBase & {
  readonly kind: 'guarantee';
  readonly guaranteeId: string;
  readonly contractId: string;
  readonly change: 'given' | 'recourse';
  readonly amount?: number;
};

export type ObservationPresenceServiceFact = ObservationFactBase & {
  readonly kind: 'presence-service';
  readonly reservationId: string;
  readonly serviceId: string;
  readonly slotKind: string;
  readonly customerId: string;
  readonly change: 'reserved' | 'released';
  readonly slotIndex?: number;
  readonly releasedBecause?: string;
};

export type ObservationVisitorFact = ObservationFactBase & {
  readonly kind: 'visitor';
  readonly visitorId: string;
  readonly change: 'arrived' | 'departed' | 'spent';
  readonly walletId?: string;
  readonly leftover?: number;
  /** A purchase's amount and the seller it paid (a boundary export). */
  readonly amount?: number;
  readonly sellerId?: string;
};

export type ObservationNetworkFact = ObservationFactBase & {
  readonly kind: 'network';
  readonly connectionId: string;
  readonly change:
    | 'connection-opened'
    | 'billed'
    | 'rationed'
    | 'period-settled'
    | 'outside-purchased'
    | 'asset-changed'
    | 'meter-reading';
  readonly carrier?: string;
  readonly mode?: string;
  readonly quantity?: number;
  readonly amount?: number;
  readonly ruleId?: string;
  readonly assetId?: string;
  readonly meterId?: string;
  readonly reading?: number;
  readonly periodStart?: number;
  readonly periodEnd?: number;
};

export type ObservationWasteFact = ObservationFactBase & {
  readonly kind: 'waste';
  readonly locationId: string;
  readonly change: 'collected' | 'processed' | 'generated';
  readonly commodity?: string;
  readonly quantity?: number;
  readonly source?: string;
};

export type ObservationEnvironmentFieldFact = ObservationFactBase & {
  readonly kind: 'environment-field';
  readonly locationId: string;
  readonly fieldKind: 'pollution' | 'noise' | 'waste-pile';
  readonly reading: number;
  readonly change?: 'settled' | 'source' | 'exposure';
  readonly exposedResidentId?: string;
  readonly effect?: number;
  readonly magnitude?: number;
  readonly source?: string;
};

export type ObservationSubsidyFact = ObservationFactBase & {
  readonly kind: 'subsidy';
  readonly industryTag: string;
  readonly period: string;
  readonly amount: number;
  readonly budgetAccountId: string;
  readonly recipientId: string;
  readonly change: 'paid' | 'refused';
};

export type ObservationLowCashReminderFact = ObservationFactBase & {
  readonly kind: 'low-cash-reminder';
  readonly enterpriseId: string;
  readonly balance: number;
  readonly threshold: number;
};

export type ObservationSkillTierFact = ObservationFactBase & {
  readonly kind: 'skill-tier';
  readonly change: 'apprenticeship-agreed' | 'practice' | 'certificate' | 'training';
  readonly apprenticeshipId?: string;
  readonly residentId?: string;
  readonly traineeId?: string;
  readonly industryTag?: string;
  readonly tier?: string;
  readonly hours?: number;
  readonly accumulatedHours?: number;
  readonly classroomId?: string;
};

export type ObservationHouseholdDurableFact = ObservationFactBase & {
  readonly kind: 'household-durable';
  readonly durableId: string;
  readonly ownerId: string;
  readonly change: 'acquired' | 'worn' | 'repaired' | 'replacement-needed';
  readonly commodity?: string;
  readonly wear?: number;
  readonly remainingDurability?: number;
  readonly threshold?: number;
};

export type ObservationTransferScheduleFact = ObservationFactBase & {
  readonly kind: 'transfer-schedule';
  readonly scheduleId: string;
  readonly transferKind: 'pension';
  readonly beneficiaryId: string;
  readonly period: string;
  readonly amount: number;
};

export type ObservationInterruptFact = ObservationFactBase & {
  readonly kind: 'interrupt';
  readonly residentId: string;
  readonly change: 'batched' | 'woken';
  readonly messageCount?: number;
  readonly category?: string;
  readonly senderId?: string;
};

export type ObservationFactV3 =
  | ObservationFactV2
  | ObservationAttributeBatchFact
  | ObservationAttributeRevealFact
  | ObservationBuiltStockFact
  | ObservationLifeCourseFact
  | ObservationCharterFact
  | ObservationDirectiveFact
  | ObservationPartnershipFact
  | ObservationGuaranteeFact
  | ObservationPresenceServiceFact
  | ObservationVisitorFact
  | ObservationNetworkFact
  | ObservationWasteFact
  | ObservationEnvironmentFieldFact
  | ObservationSubsidyFact
  | ObservationLowCashReminderFact
  | ObservationInterruptFact
  | ObservationSkillTierFact
  | ObservationHouseholdDurableFact
  | ObservationTransferScheduleFact;

export type ObservationFactStreamV3 = {
  readonly contract: ObservationFactsVersionV3;
  readonly source: ObservationFactSource;
  readonly window: { readonly from: number; readonly to: number };
  readonly facts: readonly ObservationFactV3[];
  readonly untranslated: ObservationUntranslatedCounts;
};

const V1_V2_KINDS: ReadonlySet<string> = new Set([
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
  'process-output',
  'spoilage',
  'standing-order',
  'lease',
  'pledge',
  'default-transfer',
  'port-trade-v3',
  'transfer-posting',
  'report-period',
]);

function v3Kind(value: unknown, path: string): ObservationFactKindV3 {
  const record = expectRecord(value, path);
  return expectEnum(record, 'kind', path, OBSERVATION_FACT_KINDS_V3);
}

function factV3(value: unknown, path: string): ObservationFactV3 {
  const record = expectRecord(value, path);
  const kind = expectString(record, 'kind', path, { nonEmpty: true });
  if (V1_V2_KINDS.has(kind)) return parseObservationFactV2(value, path);
  expectEnum(record, 'kind', path, OBSERVATION_FACT_KINDS_V3);
  switch (v3Kind(value, path)) {
    case 'attribute-batch':
      expectString(record, 'batchId', path, { nonEmpty: true });
      expectString(record, 'commodity', path, { nonEmpty: true });
      optionalString(record, 'processId', path, { nonEmpty: true });
      optionalString(record, 'ownerId', path, { nonEmpty: true });
      optionalString(record, 'placeId', path, { nonEmpty: true });
      optionalNumber(record, 'quantity', path, { minimum: 0 });
      optionalString(record, 'quantizedKey', path);
      break;
    case 'attribute-reveal':
      expectString(record, 'commodity', path, { nonEmpty: true });
      expectString(record, 'batchId', path, { nonEmpty: true });
      expectEnum(record, 'timing', path, ['on-use', 'on-inspection'] as const);
      expectString(record, 'revealedToId', path, { nonEmpty: true });
      optionalNumber(record, 'qualityTier', path);
      break;
    case 'built-stock':
      expectString(record, 'buildingId', path, { nonEmpty: true });
      expectString(record, 'parcelId', path, { nonEmpty: true });
      expectEnum(record, 'change', path, [
        'completed',
        'renovated',
        'added-floor',
        'use-changed',
        'demolished',
      ] as const);
      optionalNumber(record, 'areaM2', path, { minimum: 0 });
      optionalString(record, 'use', path);
      optionalNumber(record, 'condition', path, { minimum: 0 });
      optionalNumber(record, 'floors', path, { integer: true, minimum: 0 });
      break;
    case 'life-course':
      expectString(record, 'residentId', path, { nonEmpty: true });
      expectEnum(record, 'change', path, [
        'born',
        'stage-changed',
        'brain-threshold',
        'retired',
        'guardianship-established',
        'guardianship-custody',
        'pregnancy-started',
      ] as const);
      optionalString(record, 'stage', path);
      optionalString(record, 'guardianId', path, { nonEmpty: true });
      optionalString(record, 'wardId', path, { nonEmpty: true });
      optionalNumber(record, 'amount', path, { minimum: 0 });
      optionalStringArray(record, 'partnerIds', path);
      optionalNumber(record, 'dueAt', path, { integer: true, minimum: 0 });
      break;
    case 'charter':
      expectString(record, 'subjectId', path, { nonEmpty: true });
      expectString(record, 'grantId', path, { nonEmpty: true });
      expectEnum(record, 'change', path, ['granted', 'suspended', 'amended'] as const);
      optionalString(record, 'source', path);
      optionalString(record, 'status', path);
      break;
    case 'directive':
      expectString(record, 'directiveId', path, { nonEmpty: true });
      expectString(record, 'managerId', path, { nonEmpty: true });
      expectString(record, 'workerId', path, { nonEmpty: true });
      expectString(record, 'agreementId', path, { nonEmpty: true });
      expectEnum(record, 'change', path, ['issued', 'returned'] as const);
      optionalBoolean(record, 'withinScope', path);
      optionalString(record, 'reason', path);
      break;
    case 'partnership':
      expectString(record, 'enterpriseId', path, { nonEmpty: true });
      expectString(record, 'partnershipId', path, { nonEmpty: true });
      expectEnum(record, 'change', path, ['formed', 'contributed', 'distributed'] as const);
      optionalStringArray(record, 'memberIds', path);
      optionalNumber(record, 'amount', path, { minimum: 0 });
      break;
    case 'guarantee':
      expectString(record, 'guaranteeId', path, { nonEmpty: true });
      expectString(record, 'contractId', path, { nonEmpty: true });
      expectEnum(record, 'change', path, ['given', 'recourse'] as const);
      optionalNumber(record, 'amount', path, { minimum: 0 });
      break;
    case 'presence-service':
      expectString(record, 'reservationId', path, { nonEmpty: true });
      expectString(record, 'serviceId', path, { nonEmpty: true });
      expectString(record, 'slotKind', path, { nonEmpty: true });
      expectString(record, 'customerId', path, { nonEmpty: true });
      expectEnum(record, 'change', path, ['reserved', 'released'] as const);
      optionalNumber(record, 'slotIndex', path, { integer: true, minimum: 0 });
      optionalString(record, 'releasedBecause', path);
      break;
    case 'visitor':
      expectString(record, 'visitorId', path, { nonEmpty: true });
      expectEnum(record, 'change', path, ['arrived', 'departed', 'spent'] as const);
      optionalString(record, 'walletId', path, { nonEmpty: true });
      optionalNumber(record, 'leftover', path, { minimum: 0 });
      optionalNumber(record, 'amount', path, { minimum: 0 });
      optionalString(record, 'sellerId', path, { nonEmpty: true });
      break;
    case 'network':
      expectString(record, 'connectionId', path, { nonEmpty: true });
      expectEnum(record, 'change', path, [
        'connection-opened',
        'billed',
        'rationed',
        'period-settled',
        'outside-purchased',
        'asset-changed',
        'meter-reading',
      ] as const);
      optionalString(record, 'carrier', path);
      optionalString(record, 'mode', path);
      optionalNumber(record, 'quantity', path, { minimum: 0 });
      optionalNumber(record, 'amount', path, { minimum: 0 });
      optionalString(record, 'ruleId', path);
      optionalString(record, 'assetId', path, { nonEmpty: true });
      optionalString(record, 'meterId', path, { nonEmpty: true });
      optionalNumber(record, 'reading', path, { minimum: 0 });
      optionalNumber(record, 'periodStart', path, { minimum: 0 });
      optionalNumber(record, 'periodEnd', path, { minimum: 0 });
      break;
    case 'waste':
      expectString(record, 'locationId', path, { nonEmpty: true });
      expectEnum(record, 'change', path, ['collected', 'processed', 'generated'] as const);
      optionalString(record, 'commodity', path);
      optionalNumber(record, 'quantity', path, { minimum: 0 });
      optionalString(record, 'source', path);
      break;
    case 'environment-field':
      expectString(record, 'locationId', path, { nonEmpty: true });
      expectEnum(record, 'fieldKind', path, ['pollution', 'noise', 'waste-pile'] as const);
      expectNumber(record, 'reading', path, { minimum: 0 });
      if (record.change !== undefined)
        expectEnum(record, 'change', path, ['settled', 'source', 'exposure'] as const);
      optionalString(record, 'exposedResidentId', path, { nonEmpty: true });
      optionalNumber(record, 'effect', path);
      optionalNumber(record, 'magnitude', path, { minimum: 0 });
      optionalString(record, 'source', path);
      break;
    case 'subsidy':
      expectString(record, 'industryTag', path, { nonEmpty: true });
      expectString(record, 'period', path, { nonEmpty: true });
      expectNumber(record, 'amount', path, { minimum: 0 });
      expectString(record, 'budgetAccountId', path, { nonEmpty: true });
      expectString(record, 'recipientId', path, { nonEmpty: true });
      expectEnum(record, 'change', path, ['paid', 'refused'] as const);
      break;
    case 'low-cash-reminder':
      expectString(record, 'enterpriseId', path, { nonEmpty: true });
      expectNumber(record, 'balance', path);
      expectNumber(record, 'threshold', path, { minimum: 0 });
      break;
    case 'interrupt':
      expectString(record, 'residentId', path, { nonEmpty: true });
      expectEnum(record, 'change', path, ['batched', 'woken'] as const);
      optionalNumber(record, 'messageCount', path, { integer: true, minimum: 0 });
      optionalString(record, 'category', path);
      optionalString(record, 'senderId', path);
      break;
    case 'skill-tier':
      expectEnum(record, 'change', path, [
        'apprenticeship-agreed',
        'practice',
        'certificate',
        'training',
      ] as const);
      optionalString(record, 'apprenticeshipId', path, { nonEmpty: true });
      optionalString(record, 'residentId', path, { nonEmpty: true });
      optionalString(record, 'traineeId', path, { nonEmpty: true });
      optionalString(record, 'industryTag', path);
      optionalString(record, 'tier', path);
      optionalNumber(record, 'hours', path, { minimum: 0 });
      optionalNumber(record, 'accumulatedHours', path, { minimum: 0 });
      optionalString(record, 'classroomId', path, { nonEmpty: true });
      break;
    case 'household-durable':
      expectString(record, 'durableId', path, { nonEmpty: true });
      expectString(record, 'ownerId', path, { nonEmpty: true });
      expectEnum(record, 'change', path, [
        'acquired',
        'worn',
        'repaired',
        'replacement-needed',
      ] as const);
      optionalString(record, 'commodity', path);
      optionalNumber(record, 'wear', path);
      optionalNumber(record, 'remainingDurability', path);
      optionalNumber(record, 'threshold', path);
      break;
    case 'transfer-schedule':
      expectString(record, 'scheduleId', path, { nonEmpty: true });
      expectEnum(record, 'transferKind', path, ['pension'] as const);
      expectString(record, 'beneficiaryId', path, { nonEmpty: true });
      expectString(record, 'period', path, { nonEmpty: true });
      expectNumber(record, 'amount', path, { minimum: 0 });
      break;
  }
  return checked<ObservationFactV3>(record);
}

/** Structural validation for a v3 fact stream. */
export function parseObservationFactStreamV3(value: unknown): ObservationFactStreamV3 {
  const record = expectRecord(value, 'observation-facts');
  const contract = expectString(record, 'contract', 'observation-facts', { nonEmpty: true });
  if (contract !== OBSERVATION_FACTS_VERSION_V3)
    throw new Error(
      `invalid-contract:observation-facts.contract:expected-${OBSERVATION_FACTS_VERSION_V3}`,
    );
  // The source and window share the v1/v2 shape; validate them here so v3 does not import the
  // whole v2 stream parser and reject its own fact kinds.
  const source = expectRecord(record.source, 'observation-facts.source');
  for (const key of ['simulationId', 'seed', 'manifestDigest'] as const)
    expectString(source, key, 'observation-facts.source', { nonEmpty: true });
  optionalString(source, 'definitionId', 'observation-facts.source', { nonEmpty: true });
  optionalString(source, 'definitionDigest', 'observation-facts.source', { nonEmpty: true });
  const window = expectRecord(record.window, 'observation-facts.window');
  const from = expectNumber(window, 'from', 'observation-facts.window', { minimum: 0 });
  const to = expectNumber(window, 'to', 'observation-facts.window', { minimum: 0 });
  if (to < from)
    throw new Error('invalid-contract:observation-facts.window:expected-to-at-or-after-from');
  const facts = expectArray(record, 'facts', 'observation-facts', factV3);
  const untranslated = expectRecord(record.untranslated, 'observation-facts.untranslated');
  const total = expectNumber(untranslated, 'total', 'observation-facts.untranslated', {
    integer: true,
    minimum: 0,
  });
  const byEventType = expectCountMap(untranslated, 'byEventType', 'observation-facts.untranslated');
  if (Object.values(byEventType).reduce((sum, count) => sum + count, 0) !== total)
    throw new Error('invalid-contract:observation-facts.untranslated:total-does-not-add-up');
  let previous: { commit: number; eventIndex: number; factId: string } | undefined;
  for (const fact of facts) {
    const order = {
      commit: fact.origin.commit,
      eventIndex: fact.origin.eventIndex ?? 0,
      factId: fact.factId,
    };
    if (
      previous !== undefined &&
      (order.commit < previous.commit ||
        (order.commit === previous.commit &&
          (order.eventIndex < previous.eventIndex ||
            (order.eventIndex === previous.eventIndex && order.factId < previous.factId))))
    )
      throw new Error('invalid-contract:observation-facts.facts:not-ordered');
    previous = order;
  }
  return checked<ObservationFactStreamV3>(record);
}

// --- from observationFactsV4.ts ---
/**
 * `observation-facts-v4`: the W2b additions to the neutral fact stream (Wave 0 skeleton).
 *
 * The v1, v2 and v3 readers stay exactly as they are. This contract adds one fact family for each
 * W2b mechanism that becomes a committed fact (statistics, hazard, loss, insurance, adjudication,
 * attestation, conditions, visibility, research, invention, mastery, transfer, natural stock,
 * metered access, contacts, introductions, notices and encounter recall). A v4 stream still
 * accepts every older fact unchanged.
 *
 * Wave 0 freezes the version, the fact-kind set and the structural shape. The anti-corruption
 * layer that fills it arrives with Track M1; this module decides nothing.
 */

export const OBSERVATION_FACTS_VERSION_V4 = 'observation-facts-v4' as const;
export type ObservationFactsVersionV4 = typeof OBSERVATION_FACTS_VERSION_V4;

export const OBSERVATION_FACT_KINDS_V4 = [
  'statistics-publication',
  'hazard',
  'loss',
  'insurance',
  'attestation',
  'condition-source',
  'visibility',
  'research-trial',
  'invention',
  'mastery',
  'knowledge-transfer',
  'natural-stock',
  'metered-access',
  'contact',
  'introduction',
  'place-notice',
  'encounter',
  // S6: unified service-order facts (offers, orders, use rights, uses, occupancy, shipments,
  // repairs) appended without changing any existing kind's shape.
  'service-order',
] as const;
export type ObservationFactKindV4 = (typeof OBSERVATION_FACT_KINDS_V4)[number];

/** Every W2b fact shares the neutral base and a closed kind. Detail fields stay optional. */
export type ObservationW2bFact = ObservationFactBase & {
  readonly kind: ObservationFactKindV4;
  readonly subjectId?: string;
  readonly residentId?: string;
  readonly entityId?: string;
  readonly parcelId?: string;
  readonly placeId?: string;
  readonly artifactId?: string;
  readonly assetKind?: string;
  readonly assetId?: string;
  readonly orderId?: string;
  readonly change?: string;
  readonly amount?: number;
  readonly quantity?: number;
  readonly ratePpm?: number;
  readonly period?: string;
  readonly status?: string;
};

export type ObservationFactV4 = ObservationFactV3 | ObservationW2bFact;

export type ObservationFactStreamV4 = {
  readonly contract: ObservationFactsVersionV4;
  readonly source: ObservationFactSource;
  readonly window: { readonly from: number; readonly to: number };
  readonly facts: readonly ObservationFactV4[];
  readonly untranslated: ObservationUntranslatedCounts;
};

const V1_V3_KINDS: ReadonlySet<string> = new Set([
  // A fact from an older stream is handed to the v3 parser, which already owns its shape.
  ...new Set([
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
    'process-output',
    'spoilage',
    'standing-order',
    'lease',
    'pledge',
    'default-transfer',
    'port-trade-v3',
    'transfer-posting',
    'report-period',
    'attribute-batch',
    'attribute-reveal',
    'built-stock',
    'life-course',
    'charter',
    'directive',
    'partnership',
    'guarantee',
    'presence-service',
    'visitor',
    'network',
    'waste',
    'environment-field',
    'subsidy',
    'low-cash-reminder',
    'interrupt',
    'skill-tier',
    'household-durable',
    'transfer-schedule',
  ]),
]);

function baseFact(record: Readonly<Record<string, unknown>>, path: string): void {
  expectString(record, 'factId', path, { nonEmpty: true });
  expectNumber(record, 'simulationTime', path, { minimum: 0 });
  const origin = expectRecord(record['origin'], `${path}.origin`);
  expectNumber(origin, 'commit', `${path}.origin`, { integer: true, minimum: 0 });
  optionalNumber(origin, 'eventIndex', `${path}.origin`, { integer: true, minimum: 0 });
  optionalString(origin, 'eventType', `${path}.origin`);
}

function parseW2bFact(value: unknown, path: string): ObservationW2bFact {
  const record = expectRecord(value, path);
  baseFact(record, path);
  expectEnum(record, 'kind', path, OBSERVATION_FACT_KINDS_V4);
  for (const field of [
    'subjectId',
    'residentId',
    'entityId',
    'parcelId',
    'placeId',
    'artifactId',
    'assetKind',
    'assetId',
    'orderId',
    'change',
    'period',
    'status',
  ] as const)
    optionalString(record, field, path, { nonEmpty: true });
  for (const field of ['amount', 'quantity', 'ratePpm'] as const)
    optionalNumber(record, field, path, { minimum: 0 });
  return checked<ObservationW2bFact>(record);
}

function parseOldFact(
  value: unknown,
  source: ObservationFactSource,
  window: { readonly from: number; readonly to: number },
  path: string,
): ObservationFactV3 {
  // Reuse the frozen v3 reader rather than duplicate a second shape check for older facts.
  const stream = parseObservationFactStreamV3({
    contract: OBSERVATION_FACTS_VERSION_V3,
    source,
    window,
    facts: [value],
    untranslated: { total: 0, byEventType: {} },
  });
  const fact = stream.facts[0];
  if (fact === undefined) throw new Error(`invalid-contract:${path}:missing-fact`);
  return fact;
}

function factV4(
  value: unknown,
  source: ObservationFactSource,
  window: { readonly from: number; readonly to: number },
  path: string,
): ObservationFactV4 {
  const record = expectRecord(value, path);
  const kind = expectString(record, 'kind', path, { nonEmpty: true });
  if (V1_V3_KINDS.has(kind)) return parseOldFact(value, source, window, path);
  expectEnum(record, 'kind', path, OBSERVATION_FACT_KINDS_V4);
  return parseW2bFact(value, path);
}

/** Structural validation for a v4 fact stream. */
export function parseObservationFactStreamV4(value: unknown): ObservationFactStreamV4 {
  const record = expectRecord(value, 'observation-facts');
  const contract = expectString(record, 'contract', 'observation-facts', { nonEmpty: true });
  if (contract !== OBSERVATION_FACTS_VERSION_V4)
    throw new Error(
      `invalid-contract:observation-facts.contract:expected-${OBSERVATION_FACTS_VERSION_V4}`,
    );
  const source = expectRecord(record['source'], 'observation-facts.source');
  for (const key of ['simulationId', 'seed', 'manifestDigest'] as const)
    expectString(source, key, 'observation-facts.source', { nonEmpty: true });
  optionalString(source, 'definitionId', 'observation-facts.source', { nonEmpty: true });
  optionalString(source, 'definitionDigest', 'observation-facts.source', { nonEmpty: true });
  const window = expectRecord(record['window'], 'observation-facts.window');
  const from = expectNumber(window, 'from', 'observation-facts.window', { minimum: 0 });
  const to = expectNumber(window, 'to', 'observation-facts.window', { minimum: 0 });
  if (to < from)
    throw new Error('invalid-contract:observation-facts.window:expected-to-at-or-after-from');
  const typedSource = checked<ObservationFactSource>(source);
  const facts = expectArray(record, 'facts', 'observation-facts', (fact, path) =>
    factV4(fact, typedSource, { from, to }, path),
  );
  const untranslated = expectRecord(record['untranslated'], 'observation-facts.untranslated');
  const total = expectNumber(untranslated, 'total', 'observation-facts.untranslated', {
    integer: true,
    minimum: 0,
  });
  const byEventType = expectCountMap(untranslated, 'byEventType', 'observation-facts.untranslated');
  const counted = Object.values(byEventType).reduce((sum, count) => sum + count, 0);
  if (counted !== total)
    throw new Error('invalid-contract:observation-facts.untranslated:expected-total-sum');
  return {
    contract: OBSERVATION_FACTS_VERSION_V4,
    source: typedSource,
    window: { from, to },
    facts,
    untranslated: { total, byEventType },
  };
}

// --- from observationFactsV5.ts ---
/**
 * `observation-facts-v5`: the W3 additions to the neutral fact stream (Wave 0 skeleton).
 *
 * The v1–v4 readers stay exactly as they are. This contract adds one fact family for each W3
 * mechanism that becomes a committed fact (custody and judicial auctions, insolvency, assignments,
 * the constitution, public debt, ledger entries, composite artifacts, patents, formats,
 * permits, land grants, property, mortgages, districts, transit, diffusion, carriage, migrant
 * labour, naturalization and subscriptions). It also reclassifies the old v2b "leaves circulation"
 * fact pair as domestic custody on the read side, so the observer and BoP reconciliations close
 * inside the adjudication window without rewriting write-side replay.
 *
 * Wave 0 freezes the version, the fact-kind set, the denormalized fields and the structural shape.
 * The anti-corruption layer that fills it arrives with the W3 blocks; this module decides nothing.
 */

export const OBSERVATION_FACTS_VERSION_V5 = 'observation-facts-v5' as const;
export type ObservationFactsVersionV5 = typeof OBSERVATION_FACTS_VERSION_V5;

export const OBSERVATION_FACT_KINDS_V5 = [
  'custody',
  'judicial-auction',
  'insolvency',
  'claim-assignment',
  'constitution',
  'public-debt',
  'ledger-entry',
  'composite-invention',
  'patent',
  'franchise',
  'development-permit',
  'land-grant',
  'property',
  'mortgage',
  'district',
  'cross-district-transit',
  'field-diffusion',
  'private-carriage',
  'migrant-labour',
  'naturalization',
  'subscription',
  // W3.F: the canonical bank loan (`LoanIssued`/`LoanRepaid`), untranslated in v4 (W2b soak P2-1).
  'bank-loan',
] as const;
export type ObservationFactKindV5 = (typeof OBSERVATION_FACT_KINDS_V5)[number];

/** Every W3 fact shares the neutral base and a closed kind; detail fields stay optional. */
export type ObservationW3Fact = ObservationFactBase & {
  readonly kind: ObservationFactKindV5;
  readonly subjectId?: string;
  readonly residentId?: string;
  readonly entityId?: string;
  readonly caseId?: string;
  readonly parcelId?: string;
  readonly propertyId?: string;
  readonly districtId?: string;
  readonly placeId?: string;
  readonly artifactId?: string;
  readonly change?: string;
  readonly amount?: number;
  readonly quantity?: number;
  readonly period?: string;
  readonly status?: string;
  /** True on the read-side reclassification of a v2b out-of-circulation fact pair. */
  readonly readSideReclassification?: true;
};

export type ObservationFactV5 = ObservationFactV4 | ObservationW3Fact;

export type ObservationFactStreamV5 = {
  readonly contract: ObservationFactsVersionV5;
  readonly source: ObservationFactSource;
  readonly window: { readonly from: number; readonly to: number };
  readonly facts: readonly ObservationFactV5[];
  readonly untranslated: ObservationUntranslatedCounts;
};

function parseW3Fact(value: unknown, path: string): ObservationW3Fact {
  const record = expectRecord(value, path);
  baseFact(record, path);
  expectEnum(record, 'kind', path, OBSERVATION_FACT_KINDS_V5);
  for (const field of [
    'subjectId',
    'residentId',
    'entityId',
    'caseId',
    'parcelId',
    'propertyId',
    'districtId',
    'placeId',
    'artifactId',
    'change',
    'period',
    'status',
  ] as const)
    optionalString(record, field, path, { nonEmpty: true });
  for (const field of ['amount', 'quantity'] as const)
    optionalNumber(record, field, path, { minimum: 0 });
  if (record['readSideReclassification'] !== undefined) {
    if (record['readSideReclassification'] !== true)
      throw new Error(`invalid-contract:${path}.readSideReclassification:expected-true`);
  }
  return checked<ObservationW3Fact>(record);
}

function factV5(
  value: unknown,
  source: ObservationFactSource,
  window: { readonly from: number; readonly to: number },
  path: string,
): ObservationFactV5 {
  const record = expectRecord(value, path);
  const kind = expectString(record, 'kind', path, { nonEmpty: true });
  if ((OBSERVATION_FACT_KINDS_V5 as readonly string[]).includes(kind))
    return parseW3Fact(value, path);
  // Every older fact is parsed by the frozen v4 reader, never by a second shape check here.
  const stream: ObservationFactStreamV4 = parseObservationFactStreamV4({
    contract: OBSERVATION_FACTS_VERSION_V4,
    source,
    window,
    facts: [value],
    untranslated: { total: 0, byEventType: {} },
  });
  const fact = stream.facts[0];
  if (fact === undefined) throw new Error(`invalid-contract:${path}:missing-fact`);
  return fact;
}

/** Structural validation for a v5 fact stream. */
export function parseObservationFactStreamV5(value: unknown): ObservationFactStreamV5 {
  const record = expectRecord(value, 'observation-facts');
  const contract = expectString(record, 'contract', 'observation-facts', { nonEmpty: true });
  if (contract !== OBSERVATION_FACTS_VERSION_V5)
    throw new Error(
      `invalid-contract:observation-facts.contract:expected-${OBSERVATION_FACTS_VERSION_V5}`,
    );
  const source = expectRecord(record['source'], 'observation-facts.source');
  for (const key of ['simulationId', 'seed', 'manifestDigest'] as const)
    expectString(source, key, 'observation-facts.source', { nonEmpty: true });
  optionalString(source, 'definitionId', 'observation-facts.source', { nonEmpty: true });
  optionalString(source, 'definitionDigest', 'observation-facts.source', { nonEmpty: true });
  const window = expectRecord(record['window'], 'observation-facts.window');
  const from = expectNumber(window, 'from', 'observation-facts.window', { minimum: 0 });
  const to = expectNumber(window, 'to', 'observation-facts.window', { minimum: 0 });
  if (to < from)
    throw new Error('invalid-contract:observation-facts.window:expected-to-at-or-after-from');
  const typedSource = checked<ObservationFactSource>(source);
  const facts = expectArray(record, 'facts', 'observation-facts', (fact, path) =>
    factV5(fact, typedSource, { from, to }, path),
  );
  const untranslated = expectRecord(record['untranslated'], 'observation-facts.untranslated');
  const total = expectNumber(untranslated, 'total', 'observation-facts.untranslated', {
    integer: true,
    minimum: 0,
  });
  const byEventType = expectCountMap(untranslated, 'byEventType', 'observation-facts.untranslated');
  const counted = Object.values(byEventType).reduce((sum, count) => sum + count, 0);
  if (counted !== total)
    throw new Error('invalid-contract:observation-facts.untranslated:expected-total-sum');
  return {
    contract: OBSERVATION_FACTS_VERSION_V5,
    source: typedSource,
    window: { from, to },
    facts,
    untranslated: { total, byEventType },
  };
}

// --- from observationFactsV6.ts ---
/**
 * `observation-facts-v6`: the W4 additions to the neutral fact stream (W4 Wave 0 skeleton,
 * RFC W4 §5).
 *
 * A strict superset of v5; the v1–v5 readers stay exactly as they are. This contract adds one fact
 * family for each W4 mechanism that becomes a committed fact (15 kinds, append-only), and three
 * financial-account money-flow subjects: the W3 outside public debt (recorded as a transfer before
 * v6), the outside lender of last resort and the outside deposit-insurance fund. v6 also reads
 * `ResidentTimeSettled` exactly: the whole flow is the committed `moneySupply` change, so the
 * residual is zero without any write-side change.
 *
 * Wave 0 freezes the version, the fact-kind set and the structural shape. The anti-corruption
 * layer that fills it arrives with the W4 blocks; this module decides nothing.
 */

export const OBSERVATION_FACTS_VERSION_V6 = 'observation-facts-v6' as const;
export type ObservationFactsVersionV6 = typeof OBSERVATION_FACTS_VERSION_V6;

/** The 15 W4 fact kinds (append-only closed set). */
export const OBSERVATION_FACT_KINDS_V6 = [
  'bank-account',
  'bank-deposit-flow',
  'bank-transfer',
  'bank-credit',
  'bank-sheet',
  'bank-liquidity',
  'deposit-insurance',
  'bank-resolution',
  'pledge-enforcement',
  'tax',
  'fiscal-revenue',
  'public-service',
  'schooling',
  'branch',
  'district-office',
] as const;
export type ObservationFactKindV6 = (typeof OBSERVATION_FACT_KINDS_V6)[number];

/** The financial-account money-flow subjects v6 adds (BoP v4). */
export const OBSERVATION_FINANCIAL_FLOW_SUBJECTS_V6 = [
  'financial:public-debt',
  'financial:lender-of-last-resort',
  'financial:deposit-insurance',
] as const;
export type ObservationFinancialFlowSubjectV6 =
  (typeof OBSERVATION_FINANCIAL_FLOW_SUBJECTS_V6)[number];

/** Every W4 fact shares the neutral base and a closed kind; detail fields stay optional. */
export type ObservationW4Fact = ObservationFactBase & {
  readonly kind: ObservationFactKindV6;
  readonly subjectId?: string;
  readonly residentId?: string;
  readonly bankId?: string;
  readonly accountId?: string;
  readonly enterpriseId?: string;
  readonly branchId?: string;
  readonly districtId?: string;
  readonly placeId?: string;
  readonly caseId?: string;
  readonly tierId?: string;
  readonly change?: string;
  /** Integer cents (W4 amounts, RFC W4 D2). */
  readonly amountCents?: number;
  readonly amount?: number;
  readonly period?: string;
  readonly status?: string;
  readonly flowSubject?: ObservationFinancialFlowSubjectV6;
  /** Block Ⅲ (appended): a tax fact's base (`property-holding`, a folded per-event tax, …). */
  readonly base?: string;
  /**
   * Block Ⅲ (appended): a `bank-sheet` fact's published balance-sheet summary in integer cents,
   * the money panel's only source for deposits and ratios (a missing figure stays unknown).
   */
  readonly sheet?: ObservationBankSheetV6;
};

/** One bank's published monthly summary (lagged one month), integer cents (RFC W4 D2/D4). */
export type ObservationBankSheetV6 = {
  readonly reservesCents?: number;
  readonly demandDepositsCents?: number;
  readonly termDepositsCents?: number;
  readonly equityCents?: number;
  readonly riskWeightedAssetsCents?: number;
  readonly windowBalanceCents?: number;
  readonly insuredDepositsCents?: number;
};
const BANK_SHEET_FIELDS = [
  'reservesCents',
  'demandDepositsCents',
  'termDepositsCents',
  'equityCents',
  'riskWeightedAssetsCents',
  'windowBalanceCents',
  'insuredDepositsCents',
] as const;

export type ObservationFactV6 = ObservationFactV5 | ObservationW4Fact;

export type ObservationFactStreamV6 = {
  readonly contract: ObservationFactsVersionV6;
  readonly source: ObservationFactSource;
  readonly window: { readonly from: number; readonly to: number };
  readonly facts: readonly ObservationFactV6[];
  readonly untranslated: ObservationUntranslatedCounts;
};

function parseW4Fact(value: unknown, path: string): ObservationW4Fact {
  const record = expectRecord(value, path);
  expectString(record, 'factId', path, { nonEmpty: true });
  expectNumber(record, 'simulationTime', path, { minimum: 0 });
  const origin = expectRecord(record['origin'], `${path}.origin`);
  expectNumber(origin, 'commit', `${path}.origin`, { integer: true, minimum: 0 });
  optionalNumber(origin, 'eventIndex', `${path}.origin`, { integer: true, minimum: 0 });
  optionalString(origin, 'eventType', `${path}.origin`);
  expectEnum(record, 'kind', path, OBSERVATION_FACT_KINDS_V6);
  for (const field of [
    'subjectId',
    'residentId',
    'bankId',
    'accountId',
    'enterpriseId',
    'branchId',
    'districtId',
    'placeId',
    'caseId',
    'tierId',
    'change',
    'period',
    'status',
  ] as const)
    optionalString(record, field, path, { nonEmpty: true });
  optionalNumber(record, 'amountCents', path, { integer: true, minimum: 0 });
  optionalNumber(record, 'amount', path, { minimum: 0 });
  if (record['flowSubject'] !== undefined)
    expectEnum(record, 'flowSubject', path, OBSERVATION_FINANCIAL_FLOW_SUBJECTS_V6);
  optionalString(record, 'base', path, { nonEmpty: true });
  if (record['sheet'] !== undefined) {
    const sheet = expectRecord(record['sheet'], `${path}.sheet`);
    for (const key of Object.keys(sheet))
      if (!(BANK_SHEET_FIELDS as readonly string[]).includes(key))
        throw new Error(`invalid-contract:${path}.sheet.${key}:unknown-field`);
    for (const field of BANK_SHEET_FIELDS)
      optionalNumber(sheet, field, `${path}.sheet`, { integer: true });
  }
  return checked<ObservationW4Fact>(record);
}

function factV6(
  value: unknown,
  source: ObservationFactSource,
  window: { readonly from: number; readonly to: number },
  path: string,
): ObservationFactV6 {
  const record = expectRecord(value, path);
  const kind = expectString(record, 'kind', path, { nonEmpty: true });
  if ((OBSERVATION_FACT_KINDS_V6 as readonly string[]).includes(kind))
    return parseW4Fact(value, path);
  // Every older fact is parsed by the frozen v5 reader, never by a second shape check here.
  const stream: ObservationFactStreamV5 = parseObservationFactStreamV5({
    contract: OBSERVATION_FACTS_VERSION_V5,
    source,
    window,
    facts: [value],
    untranslated: { total: 0, byEventType: {} },
  });
  const fact = stream.facts[0];
  if (fact === undefined) throw new Error(`invalid-contract:${path}:missing-fact`);
  return fact;
}

/** Structural validation for a v6 fact stream. */
export function parseObservationFactStreamV6(value: unknown): ObservationFactStreamV6 {
  const record = expectRecord(value, 'observation-facts');
  const contract = expectString(record, 'contract', 'observation-facts', { nonEmpty: true });
  if (contract !== OBSERVATION_FACTS_VERSION_V6)
    throw new Error(
      `invalid-contract:observation-facts.contract:expected-${OBSERVATION_FACTS_VERSION_V6}`,
    );
  const source = expectRecord(record['source'], 'observation-facts.source');
  for (const key of ['simulationId', 'seed', 'manifestDigest'] as const)
    expectString(source, key, 'observation-facts.source', { nonEmpty: true });
  optionalString(source, 'definitionId', 'observation-facts.source', { nonEmpty: true });
  optionalString(source, 'definitionDigest', 'observation-facts.source', { nonEmpty: true });
  const window = expectRecord(record['window'], 'observation-facts.window');
  const from = expectNumber(window, 'from', 'observation-facts.window', { minimum: 0 });
  const to = expectNumber(window, 'to', 'observation-facts.window', { minimum: 0 });
  if (to < from)
    throw new Error('invalid-contract:observation-facts.window:expected-to-at-or-after-from');
  const typedSource = checked<ObservationFactSource>(source);
  const facts = expectArray(record, 'facts', 'observation-facts', (fact, path) =>
    factV6(fact, typedSource, { from, to }, path),
  );
  const untranslated = expectRecord(record['untranslated'], 'observation-facts.untranslated');
  const total = expectNumber(untranslated, 'total', 'observation-facts.untranslated', {
    integer: true,
    minimum: 0,
  });
  const byEventType = expectCountMap(untranslated, 'byEventType', 'observation-facts.untranslated');
  const counted = Object.values(byEventType).reduce((sum, count) => sum + count, 0);
  if (counted !== total)
    throw new Error('invalid-contract:observation-facts.untranslated:expected-total-sum');
  return {
    contract: OBSERVATION_FACTS_VERSION_V6,
    source: typedSource,
    window: { from, to },
    facts,
    untranslated: { total, byEventType },
  };
}

// --- from observationFactsV7.ts ---
/**
 * `observation-facts-v7`: the W5 additions to the neutral fact stream (W5 Wave 0 skeleton,
 * RFC W5 §5).
 *
 * A strict superset of v6; the v1–v6 readers stay exactly as they are. v7 adds one fact family per
 * W5 mechanism that becomes a committed fact (7 kinds, append-only). Every inter-town fact names the
 * counterpart town; it is still one town's own record (D11), never another town's state.
 *
 * Wave 0 freezes the version, the fact-kind set and the structural shape; the translators that fill
 * it arrive with blocks Ⅰ and Ⅱ. This module decides nothing.
 */

export const OBSERVATION_FACTS_VERSION_V7 = 'observation-facts-v7' as const;
export type ObservationFactsVersionV7 = typeof OBSERVATION_FACTS_VERSION_V7;

/** The 7 W5 fact kinds (append-only closed set). */
export const OBSERVATION_FACT_KINDS_V7 = [
  'federation',
  'inter-town-offer',
  'inter-town-contract',
  'inter-town-shipment',
  'inter-town-settlement',
  'gazette',
  'migration',
] as const;
export type ObservationFactKindV7 = (typeof OBSERVATION_FACT_KINDS_V7)[number];

/** Every W5 fact shares the neutral base and a closed kind; detail fields stay optional. */
export type ObservationInterTownFact = ObservationFactBase & {
  readonly kind: ObservationFactKindV7;
  /** The other town of the fact (`town:<id>` is the BoP v5 counterparty). */
  readonly counterpartTown?: string;
  readonly residentId?: string;
  readonly contractId?: string;
  readonly offerId?: string;
  readonly shipmentId?: string;
  readonly journeyId?: string;
  readonly envelopeId?: string;
  readonly commodity?: string;
  readonly quantity?: number;
  readonly change?: string;
  /** Integer cents. */
  readonly amountCents?: number;
  readonly status?: string;
};

export type ObservationFactV7 = ObservationFactV6 | ObservationInterTownFact;

export type ObservationFactStreamV7 = {
  readonly contract: ObservationFactsVersionV7;
  readonly source: ObservationFactSource;
  readonly window: { readonly from: number; readonly to: number };
  readonly facts: readonly ObservationFactV7[];
  readonly untranslated: ObservationUntranslatedCounts;
};

const TEXT_FIELDS = [
  'counterpartTown',
  'residentId',
  'contractId',
  'offerId',
  'shipmentId',
  'journeyId',
  'envelopeId',
  'commodity',
  'change',
  'status',
] as const;

function parseInterTownFact(value: unknown, path: string): ObservationInterTownFact {
  const record = expectRecord(value, path);
  expectString(record, 'factId', path, { nonEmpty: true });
  expectNumber(record, 'simulationTime', path, { minimum: 0 });
  const origin = expectRecord(record['origin'], `${path}.origin`);
  expectNumber(origin, 'commit', `${path}.origin`, { integer: true, minimum: 0 });
  optionalNumber(origin, 'eventIndex', `${path}.origin`, { integer: true, minimum: 0 });
  for (const field of TEXT_FIELDS) optionalString(record, field, path, { nonEmpty: true });
  optionalNumber(record, 'quantity', path, { minimum: 0 });
  optionalNumber(record, 'amountCents', path, { integer: true, minimum: 0 });
  return checked<ObservationInterTownFact>(record);
}

function factV7(
  value: unknown,
  source: ObservationFactSource,
  window: { readonly from: number; readonly to: number },
  path: string,
): ObservationFactV7 {
  const record = expectRecord(value, path);
  const kind = expectString(record, 'kind', path, { nonEmpty: true });
  if ((OBSERVATION_FACT_KINDS_V7 as readonly string[]).includes(kind))
    return parseInterTownFact(value, path);
  // Every older fact is parsed by the frozen v6 reader, never by a second shape check here.
  const fact = parseObservationFactStreamV6({
    contract: OBSERVATION_FACTS_VERSION_V6,
    source,
    window,
    facts: [value],
    untranslated: { total: 0, byEventType: {} },
  }).facts[0];
  if (fact === undefined) throw new Error(`invalid-contract:${path}:missing-fact`);
  return fact;
}

/** Structural validation for a v7 fact stream. */
export function parseObservationFactStreamV7(value: unknown): ObservationFactStreamV7 {
  const record = expectRecord(value, 'observation-facts');
  const contract = expectString(record, 'contract', 'observation-facts', { nonEmpty: true });
  if (contract !== OBSERVATION_FACTS_VERSION_V7)
    throw new Error(
      `invalid-contract:observation-facts.contract:expected-${OBSERVATION_FACTS_VERSION_V7}`,
    );
  // The envelope (source, window, untranslated) is v6's; reuse its reader on an empty stream.
  const shell = parseObservationFactStreamV6({
    ...record,
    contract: OBSERVATION_FACTS_VERSION_V6,
    facts: [],
  });
  const facts = expectArray(record, 'facts', 'observation-facts', (fact, path) =>
    factV7(fact, shell.source, shell.window, path),
  );
  return {
    contract: OBSERVATION_FACTS_VERSION_V7,
    source: shell.source,
    window: shell.window,
    facts,
    untranslated: shell.untranslated,
  };
}
