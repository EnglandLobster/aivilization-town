/**
 * `observation-facts-v3`: the W2a additions to the neutral fact stream (Wave 0).
 *
 * The v1 and v2 readers stay exactly as they are. This contract adds fact families for the W2a
 * mechanisms (attribute reveal, built stock, life course, charter, network, place field, visitors and
 * the interrupt filter). Track O implements the translation and the live map; Wave 1a/1b tracks
 * only produce the frozen event shapes.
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
  optionalNumber,
  optionalString,
} from './validation';
import {
  type ObservationFactBase,
  type ObservationFactSource,
  type ObservationUntranslatedCounts,
} from './observationFacts';

export const OBSERVATION_FACTS_VERSION_V3 = 'observation-facts-v3' as const;
export type ObservationFactsVersionV3 = typeof OBSERVATION_FACTS_VERSION_V3;

export const OBSERVATION_FACT_KINDS_V3 = [
  'attribute-reveal',
  'built-stock',
  'life-course',
  'charter',
  'network',
  'environment-field',
  'visitor',
  'interrupt',
] as const;
export type ObservationFactKindV3 = (typeof OBSERVATION_FACT_KINDS_V3)[number];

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
};

export type ObservationLifeCourseFact = ObservationFactBase & {
  readonly kind: 'life-course';
  readonly residentId: string;
  readonly change:
    | 'born'
    | 'stage-changed'
    | 'brain-threshold'
    | 'retired'
    | 'guardianship-established';
  readonly stage?: string;
  readonly guardianId?: string;
  readonly wardId?: string;
};

export type ObservationCharterFact = ObservationFactBase & {
  readonly kind: 'charter';
  readonly subjectId: string;
  readonly grantId: string;
  readonly change: 'granted' | 'suspended' | 'amended';
  readonly source?: string;
  readonly status?: string;
};

export type ObservationNetworkFact = ObservationFactBase & {
  readonly kind: 'network';
  readonly connectionId: string;
  readonly change: 'connection-opened' | 'billed' | 'rationed';
  readonly carrier?: string;
  readonly quantity?: number;
  readonly amount?: number;
};

export type ObservationEnvironmentFieldFact = ObservationFactBase & {
  readonly kind: 'environment-field';
  readonly locationId: string;
  readonly fieldKind: 'pollution' | 'noise' | 'waste-pile';
  readonly reading: number;
  readonly exposedResidentId?: string;
};

export type ObservationVisitorFact = ObservationFactBase & {
  readonly kind: 'visitor';
  readonly visitorId: string;
  readonly change: 'arrived' | 'departed';
  readonly walletId?: string;
};

export type ObservationInterruptFact = ObservationFactBase & {
  readonly kind: 'interrupt';
  readonly residentId: string;
  readonly change: 'batched' | 'woken';
  readonly messageCount?: number;
  readonly category?: string;
};

export type ObservationFactV3 =
  | ObservationAttributeRevealFact
  | ObservationBuiltStockFact
  | ObservationLifeCourseFact
  | ObservationCharterFact
  | ObservationNetworkFact
  | ObservationEnvironmentFieldFact
  | ObservationVisitorFact
  | ObservationInterruptFact;

export type ObservationFactStreamV3 = {
  readonly contract: ObservationFactsVersionV3;
  readonly source: ObservationFactSource;
  readonly window: { readonly from: number; readonly to: number };
  readonly facts: readonly ObservationFactV3[];
  readonly untranslated: ObservationUntranslatedCounts;
};

function factV3(value: unknown, path: string): ObservationFactV3 {
  const record = expectRecord(value, path);
  const kind = expectEnum(record, 'kind', path, OBSERVATION_FACT_KINDS_V3);
  switch (kind) {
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
      break;
    case 'life-course':
      expectString(record, 'residentId', path, { nonEmpty: true });
      expectEnum(record, 'change', path, [
        'born',
        'stage-changed',
        'brain-threshold',
        'retired',
        'guardianship-established',
      ] as const);
      optionalString(record, 'stage', path);
      optionalString(record, 'guardianId', path, { nonEmpty: true });
      optionalString(record, 'wardId', path, { nonEmpty: true });
      break;
    case 'charter':
      expectString(record, 'subjectId', path, { nonEmpty: true });
      expectString(record, 'grantId', path, { nonEmpty: true });
      expectEnum(record, 'change', path, ['granted', 'suspended', 'amended'] as const);
      optionalString(record, 'source', path);
      optionalString(record, 'status', path);
      break;
    case 'network':
      expectString(record, 'connectionId', path, { nonEmpty: true });
      expectEnum(record, 'change', path, ['connection-opened', 'billed', 'rationed'] as const);
      optionalString(record, 'carrier', path);
      optionalNumber(record, 'quantity', path, { minimum: 0 });
      optionalNumber(record, 'amount', path, { minimum: 0 });
      break;
    case 'environment-field':
      expectString(record, 'locationId', path, { nonEmpty: true });
      expectEnum(record, 'fieldKind', path, ['pollution', 'noise', 'waste-pile'] as const);
      expectNumber(record, 'reading', path, { minimum: 0 });
      optionalString(record, 'exposedResidentId', path, { nonEmpty: true });
      break;
    case 'visitor':
      expectString(record, 'visitorId', path, { nonEmpty: true });
      expectEnum(record, 'change', path, ['arrived', 'departed'] as const);
      optionalString(record, 'walletId', path, { nonEmpty: true });
      break;
    case 'interrupt':
      expectString(record, 'residentId', path, { nonEmpty: true });
      expectEnum(record, 'change', path, ['batched', 'woken'] as const);
      optionalNumber(record, 'messageCount', path, { integer: true, minimum: 0 });
      optionalString(record, 'category', path);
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
  // whole v2 parser and reject its own fact kinds.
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
