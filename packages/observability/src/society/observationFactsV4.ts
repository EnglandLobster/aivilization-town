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
  OBSERVATION_FACTS_VERSION_V3,
  parseObservationFactStreamV3,
  type ObservationFactV3,
} from './observationFactsV3';
import type {
  ObservationFactBase,
  ObservationFactSource,
  ObservationUntranslatedCounts,
} from './observationFacts';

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
