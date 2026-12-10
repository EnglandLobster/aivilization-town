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
import {
  checked,
  expectArray,
  expectCountMap,
  expectEnum,
  expectNumber,
  expectRecord,
  expectString,
  optionalBoolean,
  optionalNumber,
  optionalString,
  optionalStringArray,
} from './validation';
import {
  type ObservationFactBase,
  type ObservationFactSource,
  type ObservationUntranslatedCounts,
} from './observationFacts';
import { parseObservationFactV2, type ObservationFactV2 } from './observationFactsV2';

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
  readonly change: 'formed';
  readonly memberIds?: readonly string[];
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
  readonly change: 'arrived' | 'departed';
  readonly walletId?: string;
  readonly leftover?: number;
};

export type ObservationNetworkFact = ObservationFactBase & {
  readonly kind: 'network';
  readonly connectionId: string;
  readonly change: 'connection-opened' | 'billed' | 'rationed';
  readonly carrier?: string;
  readonly mode?: string;
  readonly quantity?: number;
  readonly amount?: number;
  readonly ruleId?: string;
};

export type ObservationWasteFact = ObservationFactBase & {
  readonly kind: 'waste';
  readonly locationId: string;
  readonly change: 'collected' | 'processed';
  readonly commodity?: string;
  readonly quantity?: number;
};

export type ObservationEnvironmentFieldFact = ObservationFactBase & {
  readonly kind: 'environment-field';
  readonly locationId: string;
  readonly fieldKind: 'pollution' | 'noise' | 'waste-pile';
  readonly reading: number;
  readonly exposedResidentId?: string;
  readonly effect?: number;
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
  | ObservationInterruptFact;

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
      expectEnum(record, 'change', path, ['formed'] as const);
      optionalStringArray(record, 'memberIds', path);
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
      expectEnum(record, 'change', path, ['arrived', 'departed'] as const);
      optionalString(record, 'walletId', path, { nonEmpty: true });
      optionalNumber(record, 'leftover', path, { minimum: 0 });
      break;
    case 'network':
      expectString(record, 'connectionId', path, { nonEmpty: true });
      expectEnum(record, 'change', path, ['connection-opened', 'billed', 'rationed'] as const);
      optionalString(record, 'carrier', path);
      optionalString(record, 'mode', path);
      optionalNumber(record, 'quantity', path, { minimum: 0 });
      optionalNumber(record, 'amount', path, { minimum: 0 });
      optionalString(record, 'ruleId', path);
      break;
    case 'waste':
      expectString(record, 'locationId', path, { nonEmpty: true });
      expectEnum(record, 'change', path, ['collected', 'processed'] as const);
      optionalString(record, 'commodity', path);
      optionalNumber(record, 'quantity', path, { minimum: 0 });
      break;
    case 'environment-field':
      expectString(record, 'locationId', path, { nonEmpty: true });
      expectEnum(record, 'fieldKind', path, ['pollution', 'noise', 'waste-pile'] as const);
      expectNumber(record, 'reading', path, { minimum: 0 });
      optionalString(record, 'exposedResidentId', path, { nonEmpty: true });
      optionalNumber(record, 'effect', path);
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
