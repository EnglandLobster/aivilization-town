/**
 * `observation-facts-v5`: the W3 additions to the neutral fact stream (Wave 0 skeleton).
 *
 * The v1–v4 readers stay exactly as they are. This contract adds one fact family for each W3
 * mechanism that becomes a committed fact (custody and judicial auctions, insolvency, assignments,
 * covenants, the constitution, public debt, ledger entries, composite artifacts, patents, formats,
 * permits, land grants, property, mortgages, districts, transit, diffusion, carriage, migrant
 * labour, naturalization and subscriptions). It also reclassifies the old v2b "leaves circulation"
 * fact pair as domestic custody on the read side, so the observer and BoP reconciliations close
 * inside the adjudication window without rewriting write-side replay.
 *
 * Wave 0 freezes the version, the fact-kind set, the denormalized fields and the structural shape.
 * The anti-corruption layer that fills it arrives with the W3 blocks; this module decides nothing.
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
  OBSERVATION_FACTS_VERSION_V4,
  parseObservationFactStreamV4,
  type ObservationFactStreamV4,
  type ObservationFactV4,
} from './observationFactsV4';
import type {
  ObservationFactBase,
  ObservationFactSource,
  ObservationUntranslatedCounts,
} from './observationFacts';

export const OBSERVATION_FACTS_VERSION_V5 = 'observation-facts-v5' as const;
export type ObservationFactsVersionV5 = typeof OBSERVATION_FACTS_VERSION_V5;

export const OBSERVATION_FACT_KINDS_V5 = [
  'custody',
  'judicial-auction',
  'insolvency',
  'claim-assignment',
  'covenant',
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

function baseFact(record: Readonly<Record<string, unknown>>, path: string): void {
  expectString(record, 'factId', path, { nonEmpty: true });
  expectNumber(record, 'simulationTime', path, { minimum: 0 });
  const origin = expectRecord(record['origin'], `${path}.origin`);
  expectNumber(origin, 'commit', `${path}.origin`, { integer: true, minimum: 0 });
  optionalNumber(origin, 'eventIndex', `${path}.origin`, { integer: true, minimum: 0 });
  optionalString(origin, 'eventType', `${path}.origin`);
}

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
